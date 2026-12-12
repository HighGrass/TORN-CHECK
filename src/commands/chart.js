const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { requireModerator } = require('../permissions');
const { TARGETS, getAll, update } = require('../chartService');
const { PRICES } = require('../chart');

const choices = (o) => Object.entries(o).map(([value, name]) => ({ name, value }));

const describe = (all) => Object.entries(TARGETS).map(([k, label]) => {
  const c = all[k];
  if (c.style === 'off') return `**${label}** → off`;
  return `**${label}** → ${c.style} · ${c.days} days · ${PRICES[c.price]}`;
}).join('\n');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('chart').setDescription('History charts on proposals (moderators)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('set').setDescription('Change the chart settings')
      .addStringOption((o) => o.setName('where').setDescription('Which proposals').setRequired(true)
        .addChoices({ name: 'Everywhere', value: 'everywhere' }, ...choices(TARGETS)))
      .addStringOption((o) => o.setName('style').setDescription('Chart style')
        .addChoices({ name: 'Off', value: 'off' }, { name: 'Compact', value: 'compact' }, { name: 'Full (price and stock)', value: 'full' }))
      .addIntegerOption((o) => o.setName('period').setDescription('Days of history')
        .addChoices(...[3, 7, 14, 30].map((d) => ({ name: `${d} days`, value: d }))))
      .addStringOption((o) => o.setName('price').setDescription('Which price').addChoices(...choices(PRICES))))
    .addSubcommand((s) => s.setName('status').setDescription('Show the chart settings')),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    let all = getAll();
    if (i.options.getSubcommand() === 'set') {
      const where = i.options.getString('where', true);
      const patch = {};
      const style = i.options.getString('style');
      const days = i.options.getInteger('period');
      const price = i.options.getString('price');
      if (style) patch.style = style;
      if (days) patch.days = days;
      if (price) patch.price = price;
      all = update(where === 'everywhere' ? Object.keys(TARGETS) : [where], patch);
    }
    return i.reply({ content: `${describe(all)}\n\nChannels update on their next cycle.`, flags: MessageFlags.Ephemeral });
  },
};
