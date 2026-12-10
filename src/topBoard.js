const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { computeScore, enrich } = require('./score');
const { load } = require('./configStore');
const { getBoard, saveBoard } = require('./boardStore');

const fmt = (n) => '$' + Math.round(n).toLocaleString('en-US');

/** Melhor proposta (maior score, lucro líquido > 0) de UM item. */
function bestProposal(it, cfg) {
  let best = null;
  for (const l of it.listings || []) {
    const o = enrich(it, l, cfg.settings);
    if (!(o.net > 0)) continue;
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
    .slice(0, Math.max(1, Math.min(25, Math.floor(topN) || 10)));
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

function buildEmbed(top) {
  let desc = top.map((r, i) =>
    `**${i + 1}. ${r.it.name}** — score **${r.score.toFixed(0)}**\n` +
    `${r.o.source}${r.o.who ? ' (' + r.o.who + ')' : ''} · ${r.o.qty}x @ ${fmt(r.o.price)} (ref ${fmt(r.it.avg)}) · ` +
    `ROI ${r.o.roiPct.toFixed(1)}% · lucro líq. ${fmt(r.o.net)}` +
    (r.o.link ? ` · [abrir](${r.o.link})` : '')
  ).join('\n\n') || 'Sem propostas neste momento.';
  if (desc.length > 4000) desc = desc.slice(0, 3990) + '…';
  return new EmbedBuilder()
    .setTitle(`🏆 Top ${top.length} propostas`)
    .setColor(0x2ecc71)
    .setDescription(desc)
    .setFooter({ text: 'Ordenado por score · carrega num número para ver o detalhe' })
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
      await msg.edit({ embeds: [embed], components: buttonRows(top) });
      saveBoard({ lastUpdate: Date.now(), lastCount: top.length });
      return { ok: true, count: top.length };
    } catch { /* mensagem apagada: cria outra */ }
  }
  const sent = await ch.send({ embeds: [embed], components: buttonRows(top) });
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

module.exports = { refreshTop, clearBoard, buildTop, bestProposal };
