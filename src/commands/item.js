const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { getFreshItem, searchItems } = require('../dataSource');
const { bestProposal } = require('../topBoard');
const { buildDetail } = require('../detail');
const { load } = require('../configStore');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('item').setDescription('Melhor proposta de um item, com o detalhe do score')
    .setDMPermission(false)
    .addStringOption((o) => o.setName('item').setDescription('Nome ou ID do item').setRequired(true).setAutocomplete(true)),

  async autocomplete(i) {
    const list = searchItems(i.options.getFocused(), 25);
    await i.respond(list.map((x) => ({ name: `${x.name} (${x.id})`.slice(0, 100), value: String(x.id) })));
  },

  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const q = i.options.getString('item', true).trim();
    const hit = /^\d+$/.test(q) ? { id: Number(q) } : searchItems(q, 1)[0];
    if (!hit) return i.editReply('❌ Item não encontrado. Escolhe uma das sugestões ou usa o ID.');
    let item;
    try { item = await getFreshItem(hit.id); }
    catch (e) { return i.editReply(`❌ Erro a obter o item: ${e.message}`); }
    if (!item) return i.editReply('❌ Sem dados de mercado para este item.');
    const cfg = load();
    const r = bestProposal(item, cfg);
    if (!r) return i.editReply(`ℹ️ **${item.name}** não tem propostas com lucro líquido positivo neste momento.`);
    return i.editReply({ embeds: [buildDetail(r, cfg)] });
  },
};
