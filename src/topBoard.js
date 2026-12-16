const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { computeScore, enrich } = require('./score');
const { load } = require('./configStore');
const { chartFor } = require('./chartService');
const data = require('./dataSource');
const { notifiedRole } = require('./notify/mention');
const topStore = require('./boardStore');
const MORE_ID = 'tmcd:more:';
const CHART_ID = 'tmcd:chart:';

const { prices, avgText, refLabel, unitProfit, unitText, arrow, money, signed, sg, bar, row, block, gapText, wallText } = require('./detail');

function computeBest(it, cfg, includeLosses) {
  let best = null;
  for (const l of it.listings || []) {
    const o = enrich(it, l, cfg.settings);
    if (!includeLosses && !(o.net > 0)) continue;
    const score = computeScore(o, cfg.buy, cfg.settings);
    if (!best || score > best.score) best = { it, o, score };
  }
  return best;
}

// Guarda o resultado por (config, item). No scan, `build()` recebe os itens já guardados mais o novo:
// sem isto, cada item novo obrigava a voltar a pontuar os ~10 anteriores, em todos os canais.
// As chaves são objetos (WeakMap): quando o scan acaba e larga os itens, a memória é libertada sozinha.
const bestMemo = new WeakMap(); // cfg -> WeakMap(item -> melhor proposta)

/** Melhor proposta (maior score, lucro líquido > 0) de UM item. */
function bestProposal(it, cfg, includeLosses = false) {
  if (includeLosses) return computeBest(it, cfg, true);
  let byItem = bestMemo.get(cfg);
  if (!byItem) bestMemo.set(cfg, byItem = new WeakMap());
  if (!byItem.has(it)) byItem.set(it, computeBest(it, cfg, false));
  return byItem.get(it);
}

/** Calcula o Top N: no máximo UMA proposta por item (a melhor). */
function buildTop(items, cfg = load()) {
  const { topN, minShowScore } = cfg.settings;
  return (items || []).map((it) => bestProposal(it, cfg)).filter(Boolean)
    .filter((r) => r.score >= minShowScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(10, Math.floor(topN) || 10))); // máx. 10: cabe numa só mensagem
}

/**
 * Top N dos itens em alta (trend7 > 0), ordenado pela subida do preço.
 * De cada item mostra a mesma melhor proposta que o Top usaria (lucro líquido > 0).
 */
function buildTrends(items, cfg = load()) {
  const { topN, minShowScore } = cfg.settings;
  return (items || []).filter((it) => it.trend7 >= 0.05) // abaixo disto aparecia como 0.0%
    .map((it) => bestProposal(it, cfg)).filter(Boolean)
    .filter((r) => r.score >= minShowScore)
    .sort((a, b) => b.it.trend7 - a.it.trend7 || b.score - a.score)
    .slice(0, Math.max(1, Math.min(10, Math.floor(topN) || 10)));
}

/** Botão que abre o detalhe de uma proposta. */
const moreRow = (itemId) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`${MORE_ID}${itemId}`).setLabel('See more').setStyle(ButtonStyle.Secondary),
  new ButtonBuilder().setCustomId(`${CHART_ID}${itemId}`).setLabel('View chart').setStyle(ButtonStyle.Secondary));

/** Texto visível na notificação: menção, score, item e lucro. */
const headline = (roleId, r) => ({
  content: `<@&${roleId}> **Score ${r.score.toFixed(0)}/100** · ${r.it.name} · Net ${signed(r.o.net)}`,
  allowedMentions: { roles: [roleId], parse: [] }, // só esta role pode ser mencionada
});

/** Um bloco por proposta. */
function proposalBlock(r, i, width, showTrend = false, chart = null) {
  const line = (label, value) => row(label, value, width);
  const { it, o } = r;
  const p = prices(it, o);
  const u = unitProfit(o);
  const text = `**${i == null ? '' : `${i + 1}. `}${it.name}**` + (o.link ? `  ·  [open](${o.link})` : '') + '\n' + block([
    `/${bar(r.score)} ${r.score.toFixed(0)}/100` + (showTrend ? ` · 7d ${sg(it.trend7)}` : ''),
    `Buy ${o.qty}x (${o.source})`,
    line('Offer price/unit', money(o.price)),
    line('Total price', money(o.investment)),
    '',
    line('Market avg', avgText(p.marketAvg, p.marketHave)),
    line('Bazaar avg', avgText(p.bazaarAvg, p.bazaarHave)),
    line('Torn average', money(it.avg)),
    line(refLabel(u, true), money(u?.avg)),
    '',
    line(`${arrow(u)}Profit/unit`, unitText(u)),
    line('Net profit', `${signed(o.net)} (${sg(o.roiPct)})`),
    '',
    line('Gap', gapText(o)),
    line('Walls', wallText(o) + (o.aboveWall ? ' !' : '')),
  ]);
  return chart ? `${text}\n${chart}` : text;
}

/** Substitui os marcadores do texto de introdução ({count} = nº de propostas). */
const fillIntro = (s, count) => String(s).replace(/\{count\}/gi, count);

/** Primeira mensagem do canal: título + texto editáveis com /<canal> intro. Sem menção. */
function introMessage(board, state, count) {
  const title = fillIntro(state.introTitle || board.intro.title, count).slice(0, 256);
  const text = fillIntro(state.introText || board.intro.text, count).slice(0, 4096);
  const embed = new EmbedBuilder().setColor(0x2ecc71).setTitle(title).setDescription(text);
  if (state.introImage) embed.setImage(state.introImage);
  if (state.introThumb) embed.setThumbnail(state.introThumb);
  return {
    content: '', // limpa a menção se esta mensagem já foi uma proposta
    embeds: [embed],
    components: [],
  };
}

// Quando cada oferta apareceu pela primeira vez em cada lista (enquanto lá continuar).
const found = new Map(); // nome da lista -> Map(oferta -> data)

function timeLines(name, top) {
  const before = found.get(name) || new Map(), now = new Map();
  const unix = (ms) => Math.floor(ms / 1000);
  const lines = top.map((r) => {
    const key = [r.it.id, r.o.source, r.o.price, r.o.who || ''].join(':');
    now.set(key, before.get(key) || Date.now());
    const checked = (r.o.source === 'Bazaar' && r.it.bazAt) || r.it.at || Date.now();
    return `🕒 Found <t:${unix(now.get(key))}:R> · Checked <t:${unix(checked)}:R>`;
  });
  found.set(name, now);
  return lines;
}

/** IDs dos itens que este canal está a mostrar agora. */
const shownIds = (name) => new Set([...(found.get(name)?.keys() || [])].map((k) => Number(k.split(':')[0])));

/** Mensagem 0 = introdução; depois uma mensagem por proposta, todas com a menção. */
function buildMessages(top, board, charts, roleId, state, times) {
  const embed = (text) => new EmbedBuilder().setColor(0x2ecc71).setDescription(text);
  const intro = introMessage(board, state, top.length);
  if (!top.length) return [intro, { content: '', embeds: [embed(board.empty)], components: [] }];
  // Mesmo limite do contador prime: o teto do canal hot (70 se não houver).
  const primeMin = board.hidePrime ? require('./deals').getState('all').ceiling || 70 : Infinity;
  // Bloqueada: sem item, preço, gráfico, botões nem menção.
  const locked = (r, i) => ({
    content: '',
    embeds: [embed(`🔒 **${i + 1}. Prime offer** · Score ${r.score.toFixed(0)}/100\nAvailable to **Prime** members.`)],
    components: [],
  });
  return [intro, ...top.map((r, i) => (r.score >= primeMin ? locked(r, i) : {
    ...headline(roleId, r),
    embeds: [embed(`${proposalBlock(r, i, 40, board.showTrend, charts[i])}\n${times[i]}`)],
    components: [moreRow(r.it.id)],
  }))];
}

// O que foi publicado em cada mensagem, para só editar o que mudou (menos pedidos ao Discord)
const published = new Map();

// Cada canal: o seu estado, a seleção das propostas e os textos. Tudo o resto é partilhado.
const BOARDS = {
  top: {
    store: topStore, build: buildTop, empty: 'No deals right now.',
    hidePrime: true, // canal público: as propostas prime aparecem bloqueadas
    intro: {
      title: 'Top {count} deals',
      text: 'The best buy offers on the market right now, ranked by score.\nUpdated automatically. Press **See more** on a deal for the full breakdown.',
    },
  },
  // O mesmo Top, completo, num canal só para Prime (/topprime). As permissões do canal são geridas no Discord.
  topprime: {
    store: topStore.prime, build: buildTop, empty: 'No deals right now.', chart: 'top',
    intro: {
      title: 'Prime Top {count} deals',
      text: 'The best buy offers on the market right now, Prime offers included.\nUpdated automatically. Press **See more** on a deal for the full breakdown.',
    },
  },
  trends: {
    store: topStore.trends, build: buildTrends, showTrend: true,
    hidePrime: true, // canal público: as propostas prime aparecem bloqueadas
    intro: {
      title: 'Top {count} trending deals',
      text: 'Items whose price is rising (7-day trend), each with its best profitable offer.\nUpdated automatically. Press **See more** on a deal for the full breakdown.',
    },
    empty: 'No rising items with a profitable offer right now.\nTrends need at least 1 day of price history.',
  },
};
// As mesmas Trends, completas, num canal só para Prime (/trendsprime).
BOARDS.trendsprime = {
  ...BOARDS.trends, store: topStore.primeTrends, hidePrime: false, chart: 'trends',
  intro: { title: 'Prime Top {count} trending deals', text: BOARDS.trends.intro.text },
};

/**
 * Atualiza (ou cria) a mensagem no canal configurado com /top channel ou /trends channel.
 * Devolve { ok, reason?, count? }.
 */
async function refreshTop(client, items, name = 'top', verified = null) {
  const kind = BOARDS[name];
  const { getBoard, saveBoard } = kind.store;
  const board = getBoard();
  if (!board.channelId) return { ok: false, reason: 'no-channel' };

  const ch = await client.channels.fetch(board.channelId).catch(() => null);
  if (!ch || !ch.isTextBased()) return { ok: false, reason: 'channel-missing' };

  // Antes de publicar, confirma cada proposta com dados atuais e volta a calcular a lista.
  const shown = new Set([...(found.get(name)?.keys() || [])].map((k) => Number(k.split(':')[0])));
  const confirmed = [];
  for (const r of kind.build(items)) {
    const wasShown = shown.has(r.it.id);
    // Com `verified` (ciclo do scheduler) a proposta já foi confirmada uma única vez para todos os canais.
    const fresh = verified && verified.has(r.it.id) ? verified.get(r.it.id)
      : await data.freshItem(r.it.id, wasShown ? data.SHOWN_MAX_MS : data.NEW_MAX_MS);
    if (fresh) confirmed.push(fresh);
    else if (wasShown) confirmed.push(r.it); // falha passageira: a que já lá está mantém-se
  }
  const top = kind.build(confirmed);
  const charts = [];
  for (const r of top) charts.push(await chartFor(kind.chart || name, r.it.id));
  const payloads = buildMessages(top, kind, charts, await notifiedRole(ch.guildId), board, timeLines(name, top));

  // messageId vazio (arranque ou canal novo) significa que os IDs antigos já não contam
  let ids = board.messageId ? [board.messageId, ...(board.extraIds || [])] : [];
  const save = () => saveBoard({ messageId: ids[0] || '', extraIds: ids.slice(1), lastUpdate: Date.now(), lastCount: top.length });
  const remove = async (list) => {
    for (const id of list) { published.delete(id); await ch.messages.delete(id).catch(() => {}); }
  };

  // Se alguma mensagem foi apagada à mão, publica todas de novo para manter a ordem
  if (ids.length) {
    const existing = await ch.messages.fetch({ limit: 50 });
    if (!ids.every((id) => existing.has(id))) { await remove(ids); ids = []; }
  }

  await remove(ids.splice(payloads.length)); // a lista encolheu
  for (let m = 0; m < payloads.length; m++) {
    const signature = JSON.stringify(payloads[m]);
    if (ids[m]) {
      if (published.get(ids[m]) !== signature) await ch.messages.edit(ids[m], payloads[m]);
    } else {
      const { content, ...rest } = payloads[m]; // o Discord não aceita content vazio
      ids[m] = (await ch.send(content ? payloads[m] : rest)).id;
      save(); // guarda já, para não perder o ID se o envio seguinte falhar
    }
    published.set(ids[m], signature);
  }
  save();
  return { ok: true, count: top.length };
}

/** Apaga a mensagem do Top (se existir) e, opcionalmente, desliga o canal. */
async function clearBoard(client, unlink, name = 'top') {
  const { getBoard, saveBoard } = BOARDS[name].store;
  const b = getBoard();
  if (b.channelId && b.messageId) {
    const ch = await client.channels.fetch(b.channelId).catch(() => null);
    if (ch) for (const id of [b.messageId, ...(b.extraIds || [])]) await ch.messages.delete(id).catch(() => {});
  }
  saveBoard(unlink ? { guildId: '', channelId: '', messageId: '', extraIds: [], lastUpdate: 0, lastCount: 0 } : { messageId: '', extraIds: [] });
}

module.exports = { introMessage, moreRow, headline, proposalBlock, refreshTop, clearBoard, buildTop, buildTrends, bestProposal, shownIds, BOARDS, MORE_ID, CHART_ID };
