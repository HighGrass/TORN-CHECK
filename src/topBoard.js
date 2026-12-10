const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { computeScore, enrich } = require('./score');
const { load } = require('./configStore');
const { getBoard, saveBoard } = require('./boardStore');
const ROLE_ID = '1580413255505940714';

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
function buildTop(items) {
  const cfg = load();
  const { topN, minShowScore } = cfg.settings;
  return (items || []).map((it) => bestProposal(it, cfg)).filter(Boolean)
    .filter((r) => r.score >= minShowScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(10, Math.floor(topN) || 10))); // máx. 10: cabe numa só mensagem
}

/** Botões 1..N (5 por linha) que abrem o detalhe do score de cada proposta. */
function buttonRows(top) {
  const rows = [];
  for (let i = 0; i < top.length; i += 5) {
    rows.push(new ActionRowBuilder().addComponents(top.slice(i, i + 5).map((r, j) =>
      new ButtonBuilder().setCustomId(`tmcd:${r.it.id}`).setLabel(String(i + j + 1)).setStyle(ButtonStyle.Secondary))));
  }
  return rows;
}

/** Um bloco por proposta. */
function proposalBlock(r, i, width) {
  const line = (label, value) => row(label, value, width);
  const { it, o } = r;
  const p = prices(it, o);
  const u = unitProfit(o);
  return `**${i == null ? '' : `${i + 1}. `}${it.name}**` + (o.link ? `  ·  [open](${o.link})` : '') + '\n' + block([
    `/${bar(r.score)} ${r.score.toFixed(0)}/100`,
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
}

// Limites do Discord: 4096 caracteres por embed e 6000 no total da mensagem (máx. 10 embeds).
const EMBED_DESC_MAX = 4000, MESSAGE_MAX = 5800;

/**
 * Divide as propostas por vários embeds, sempre com blocos INTEIROS (nunca corta um bloco ao meio,
 * senão o último ficava sem o fecho do bloco de código e aparecia desformatado).
 * Se mesmo assim não couber tudo na mensagem, descarta as últimas propostas.
 * Devolve { embeds, shown } com shown = nº de propostas incluídas (os botões usam o mesmo nº).
 */
function buildEmbeds(top) {
  const footer = 'Press a number for details · ! = above a wall';
  const blocks = top.map((r, i) => proposalBlock(r, i, 40));

  let shown = blocks.length;
  const size = (n) => blocks.slice(0, n).reduce((t, b) => t + b.length + 1, 0) + footer.length + 30;
  while (shown > 1 && size(shown) > MESSAGE_MAX) shown--;
  const title = `Top ${shown} deals`;

  const chunks = [];
  let cur = '';
  for (const b of blocks.slice(0, shown)) {
    if (cur && cur.length + b.length + 1 > EMBED_DESC_MAX) { chunks.push(cur); cur = ''; }
    cur += (cur ? '\n' : '') + b;
  }
  if (cur) chunks.push(cur);
  if (!chunks.length) chunks.push('No deals right now.');

  const embeds = chunks.map((text, i) => {
    const e = new EmbedBuilder().setColor(0x2ecc71).setDescription(text);
    if (i === 0) e.setTitle(title);
    if (i === chunks.length - 1) e.setFooter({ text: footer }).setTimestamp();
    return e;
  });
  return { embeds, shown: Math.min(shown, top.length) };
}

/**
 * Atualiza (ou cria) a mensagem do Top no canal configurado com /top channel.
 * Devolve { ok, reason?, count? }.
 */
async function refreshTop(client, items) {
  const board = getBoard();
  if (!board.channelId) return { ok: false, reason: 'no-channel' };

  const ch = await client.channels.fetch(board.channelId).catch(() => null);
  if (!ch || !ch.isTextBased()) return { ok: false, reason: 'channel-missing' };

  const all = buildTop(items);
  const { embeds, shown } = buildEmbeds(all);
  const top = all.slice(0, shown); // só as propostas que couberam (botões iguais às mostradas)

  if (board.messageId) {
    try {
      const msg = await ch.messages.fetch(board.messageId);
      await msg.edit({ content: `<@&${ROLE_ID}>`, allowedMentions: { roles: [ROLE_ID] }, embeds, components: buttonRows(top) });
      saveBoard({ lastUpdate: Date.now(), lastCount: top.length });
      return { ok: true, count: top.length };
    } catch { /* mensagem apagada: cria outra */ }
  }
  const sent = await ch.send({ content: `<@&${ROLE_ID}>`, allowedMentions: { roles: [ROLE_ID] }, embeds, components: buttonRows(top) });
  saveBoard({ messageId: sent.id, lastUpdate: Date.now(), lastCount: top.length });
  return { ok: true, count: top.length };
}

/** Apaga a mensagem do Top (se existir) e, opcionalmente, desliga o canal. */
async function clearBoard(client, unlink) {
  const b = getBoard();
  if (b.channelId && b.messageId) {
    const ch = await client.channels.fetch(b.channelId).catch(() => null);
    if (ch) await ch.messages.delete(b.messageId).catch(() => {});
  }
  saveBoard(unlink ? { guildId: '', channelId: '', messageId: '', lastUpdate: 0, lastCount: 0 } : { messageId: '' });
}

module.exports = { proposalBlock, refreshTop, clearBoard, buildTop, bestProposal };
