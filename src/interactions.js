const { MessageFlags } = require('discord.js');
const { getItem } = require('./dataSource');
const { bestProposal } = require('./topBoard');
const { buildDetail } = require('./detail');
const { load } = require('./configStore');

/** Botões numerados da mensagem do Top. Devolve true se tratou o clique. */
async function handleButton(i) {
  if (!i.customId.startsWith('tmcd:')) return false;
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const it = await getItem(i.customId.slice(5));
  if (!it) { await i.editReply('Data for this item is not available yet. Try again shortly.'); return true; }
  const cfg = load();
  const r = bestProposal(it, cfg, true);
  if (!r) { await i.editReply('This item has no listings right now.'); return true; }
  await i.editReply({ embeds: [buildDetail(r, cfg)] });
  return true;
}

module.exports = { handleButton };
