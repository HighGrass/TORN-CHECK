const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { computeScore, enrich } = require('./score');
const { load } = require('./configStore');
const { chartFor } = require('./chartService');
const { notifiedRole } = require('./notify/mention');
const topStore = require('./boardStore');
const MORE_ID = 'tmcd:more:';

const { prices, avgText, refLabel, unitProfit, unitText, arrow, money, signed, sg, bar, row, block, gapText, wallText } = require('./detail');

/** Melhor proposta (maior score, lucro líquido > 0) de UM item. */
function bestProposal(it, cfg, includeLosses = false) {
  let best = null;
  for (const l of it.listings || []) {
    const o = enrich(it, l, cfg.settings);
    if (!includeLosses && !(o.net > 0)) continue;
    const score = computeScore(o, cfg.buy, cfg.settings);
    if (!best || score > best.score) best = { it, o, score };
  }
  return best;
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
  new ButtonBuilder().setCustomId(`${MORE_ID}${itemId}`).setLabel('See more').setStyle(ButtonStyle.Secondary));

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

/** Uma mensagem por proposta, todas com a menção. O título vai só na primeira. */
function buildMessages(top, board, charts, roleId) {
  const title = board.title(top.length);
  const embed = (text, first) => {
    const e = new EmbedBuilder().setColor(0x2ecc71).setDescription(text);
    return first ? e.setTitle(title) : e;
  };
  if (!top.length) return [{ content: '', embeds: [embed(board.empty, true)], components: [] }];
  return top.map((r, i) => ({
    ...headline(roleId, r),
    embeds: [embed(proposalBlock(r, i, 40, board.showTrend, charts[i]), i === 0)],
    components: [moreRow(r.it.id)],
  }));
}

// O que foi publicado em cada mensagem, para só editar o que mudou (menos pedidos ao Discord)
const published = new Map();

// Cada canal: o seu estado, a seleção das propostas e os textos. Tudo o resto é partilhado.
const BOARDS = {
  top: { store: topStore, build: buildTop, title: (n) => `Top ${n} deals`, empty: 'No deals right now.' },
  trends: {
    store: topStore.trends, build: buildTrends, showTrend: true,
    title: (n) => `Top ${n} trending deals`,
    empty: 'No rising items with a profitable offer right now.\nTrends need at least 1 day of price history.',
  },
};

/**
 * Atualiza (ou cria) a mensagem no canal configurado com /top channel ou /trends channel.
 * Devolve { ok, reason?, count? }.
 */
async function refreshTop(client, items, name = 'top') {
  const kind = BOARDS[name];
  const { getBoard, saveBoard } = kind.store;
  const board = getBoard();
  if (!board.channelId) return { ok: false, reason: 'no-channel' };

  const ch = await client.channels.fetch(board.channelId).catch(() => null);
  if (!ch || !ch.isTextBased()) return { ok: false, reason: 'channel-missing' };

  const top = kind.build(items);
  const charts = [];
  for (const r of top) charts.push(await chartFor(name, r.it.id));
  const payloads = buildMessages(top, kind, charts, await notifiedRole(ch.guildId));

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

module.exports = { moreRow, headline, proposalBlock, refreshTop, clearBoard, buildTop, buildTrends, bestProposal, BOARDS, MORE_ID };
