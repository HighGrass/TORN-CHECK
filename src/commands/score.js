const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { load, save, defaults } = require('../configStore');
const { requireModerator } = require('../permissions');
const { DEFAULT_BUY, DEFAULT_SETTINGS } = require('../scoreConfig');

const choices = (o) => Object.keys(o).map((k) => ({ name: k, value: k }));
const EPH = { flags: MessageFlags.Ephemeral };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('score').setDescription('Configure the deal score')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('set').setDescription('Change the ideal/weight of a criterion')
      .addStringOption((o) => o.setName('criterion').setDescription('Criterion').setRequired(true)
        .addChoices(...choices(DEFAULT_BUY)))
      .addNumberOption((o) => o.setName('ideal').setDescription('Ideal value'))
      .addNumberOption((o) => o.setName('weight').setDescription('Weight (0 = off)')))
    .addSubcommand((s) => s.setName('setting').setDescription('General settings')
      .addStringOption((o) => o.setName('name').setDescription('Setting').setRequired(true)
        .addChoices(...choices(DEFAULT_SETTINGS)))
      .addNumberOption((o) => o.setName('value').setDescription('Value').setRequired(true)))
    .addSubcommand((s) => s.setName('show').setDescription('Show configuration'))
    .addSubcommand((s) => s.setName('reset').setDescription('Restore default values')),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    const c = load();
    const sub = i.options.getSubcommand();

    if (sub === 'set') {
      const k = i.options.getString('criterion');
      const ideal = i.options.getNumber('ideal');
      const peso = i.options.getNumber('weight');
      if (ideal != null) c.buy[k].i = ideal;
      if (peso != null) c.buy[k].w = Math.max(0, peso);
      save(c);
      return i.reply({ content: `✅ ${k}: ideal=${c.buy[k].i}, weight=${c.buy[k].w}`, ...EPH });
    }
    if (sub === 'setting') {
      c.settings[i.options.getString('name')] = i.options.getNumber('value');
      save(c);
      return i.reply({ content: '✅ Saved.', ...EPH });
    }
    if (sub === 'reset') {
      save(defaults());
      return i.reply({ content: '♻️ Defaults restored.', ...EPH });
    }
    const lines = Object.keys(c.buy).map((k) => `\`${k.padEnd(6)}\` ideal **${c.buy[k].i}** · weight **${c.buy[k].w}**`);
    const st = Object.entries(c.settings).map(([k, v]) => `${k}=${v}`).join(' · ');
    return i.reply({ content: `${lines.join('\n')}\n\n${st}`, ...EPH });
  },
};
