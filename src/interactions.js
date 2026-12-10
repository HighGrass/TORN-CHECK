const { MessageFlags } = require('discord.js');
const { getCachedItem } = require('./dataSource');
const { bestProposal } = require('./topBoard');
const { buildDetail } = require('./detail');
const { load } = require('./configStore');

/** Botões numerados da mensagem do Top. Devolve true se tratou o clique. */
async function handleButton(i) {
  if (!i.customId.startsWith('tmcd:')) return false;
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const it = getCachedItem(i.customId.slice(5));
  if (!it) { await i.editReply('Os dados deste item ainda não estão disponíveis. Tenta daqui a pouco.'); return true; }
  const cfg = load();
  const r = bestProposal(it, cfg);
  if (!r) { await i.editReply('Este item já não tem propostas rentáveis.'); return true; }
  await i.editReply({ embeds: [buildDetail(r, cfg)] });
  return true;
}

module.exports = { handleButton };
