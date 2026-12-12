const { MessageFlags } = require('discord.js');
const { getItem } = require('./dataSource');
const { bestProposal, MORE_ID } = require('./topBoard');
const { buildDetail } = require('./detail');
const { load } = require('./configStore');
const { addChart } = require('./chartService');

/** Botão "See more" de uma proposta do Top/Trends: detalhe privado. */
async function handleButton(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const it = await getItem(i.customId.slice(MORE_ID.length));
  if (!it) return i.editReply('Data for this item is not available yet. Try again shortly.');
  const cfg = load();
  const r = bestProposal(it, cfg, true);
  if (!r) return i.editReply('This item has no listings right now.');
  return i.editReply({ embeds: [await addChart(buildDetail(r, cfg), r.it.id)] });
}

module.exports = { handleButton, MORE_ID };
