const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { getItem, searchItems, prioritize } = require('../dataSource');
const { bestProposal } = require('../topBoard');
const { buildDetail } = require('../detail');
const { load } = require('../configStore');
const { addChart } = require('../chartService');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('item').setDescription('Best deal for an item, with score details')
    .setDMPermission(false)
    .addStringOption((o) => o.setName('item').setDescription('Item name or ID').setRequired(true).setAutocomplete(true)),

  async autocomplete(i) {
    const list = searchItems(i.options.getFocused(), 25);
    await i.respond(list.map((x) => ({ name: `${x.name} (${x.id})`.slice(0, 100), value: String(x.id) })));
  },

  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const q = i.options.getString('item', true).trim();
    const hit = /^\d+$/.test(q) ? { id: Number(q) } : searchItems(q, 1)[0];
    if (!hit) return i.editReply('❌ Item not found. Pick a suggestion or use the ID.');
    let item = await getItem(hit.id);
    if (!item) {
      prioritize([hit.id]); // ainda não recolhido: passa à frente e espera até 10 s
      for (let n = 0; n < 10 && !item; n++) {
        await new Promise((r) => setTimeout(r, 1000));
        item = await getItem(hit.id);
      }
    }
    if (!item) return i.editReply('ℹ️ This item has no market data yet. Try again in a moment.');
    const cfg = load();
    const r = bestProposal(item, cfg, true);
    if (!r) return i.editReply(`ℹ️ **${item.name}** has no listings right now.`);
    return i.editReply({ embeds: [await addChart(buildDetail(r, cfg), r.it.id)] });
  },
};
