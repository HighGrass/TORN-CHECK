const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { computeScore, enrich } = require('./score');
const { load } = require('./configStore');
const { getBoard, saveBoard } = require('./boardStore');
const ROLE_ID = '1580413255505940714';

const { prices, money, signed, sg, bar, row, block, gapText, wallText } = require('./detail');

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
function proposalBlock(r, i, width, { extras = false } = {}) {
  const line = (label, value) => row(label, value, width);
  const { it, o } = r;
  const p = prices(it);
  const price = (l) => (l ? money(l.price) : '—');
  return `**${i == null ? '' : `${i + 1}. `}${it.name}**` + (o.link ? `  ·  [open](${o.link})` : '') + '\n' + block([
    `/${bar(r.score)} ${r.score.toFixed(0)}/100`,
    line(`Buy ${o.qty}x (${o.source})`, money(o.price)),
    ...(extras ? [line('Total price', money(o.investment)), line('Avg market', money(it.avg))] : []),
    line('Market', price(p.market)),
    line('Bazaar', price(p.bazaar)),
    line('Reference', money(p.ref)),
    '',
    line('Net profit', `${signed(o.net)} (${sg(o.roiPct)})`),
    line('Gap', gapText(o)),
    line('Walls', wallText(o) + (o.aboveWall ? ' !' : '')),
  ]);
}

function buildEmbed(top) {
  // Usa o maior afastamento (até 40) em que todas as propostas cabem no limite do Discord (4096).
  const render = (width) => top.map((r, i) => proposalBlock(r, i, width)).join('\n');
  let width = 40;
  let desc = render(width);
  while (desc.length > 4096 && width > 30) desc = render(--width);
  desc = desc.slice(0, 4096);
  return new EmbedBuilder()
    .setTitle(`Top ${top.length} deals`)
    .setColor(0x2ecc71)
    .setDescription(desc || 'No deals right now.')
    .setFooter({ text: 'Press a number for details · ! = above a wall' })
    .setTimestamp();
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

  const top = buildTop(items);
  const embed = buildEmbed(top);

  if (board.messageId) {
    try {
      const msg = await ch.messages.fetch(board.messageId);
      await msg.edit({ content: `<@&${ROLE_ID}>`, allowedMentions: { roles: [ROLE_ID] }, embeds: [embed], components: buttonRows(top) });
      saveBoard({ lastUpdate: Date.now(), lastCount: top.length });
      return { ok: true, count: top.length };
    } catch { /* mensagem apagada: cria outra */ }
  }
  const sent = await ch.send({ content: `<@&${ROLE_ID}>`, allowedMentions: { roles: [ROLE_ID] }, embeds: [embed], components: buttonRows(top) });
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
