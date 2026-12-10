const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { load, save, defaults } = require('../configStore');
const { requireModerator } = require('../permissions');
const { DEFAULT_BUY, DEFAULT_SETTINGS } = require('../scoreConfig');

const choices = (o) => Object.keys(o).map((k) => ({ name: k, value: k }));
const EPH = { flags: MessageFlags.Ephemeral };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('score').setDescription('Configurar o score das propostas')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('set').setDescription('Alterar ideal/peso de um critério')
      .addStringOption((o) => o.setName('criterio').setDescription('Critério').setRequired(true)
        .addChoices(...choices(DEFAULT_BUY)))
      .addNumberOption((o) => o.setName('ideal').setDescription('Valor ideal'))
      .addNumberOption((o) => o.setName('peso').setDescription('Peso (0 = desligado)')))
    .addSubcommand((s) => s.setName('setting').setDescription('Opções gerais')
      .addStringOption((o) => o.setName('nome').setDescription('Opção').setRequired(true)
        .addChoices(...choices(DEFAULT_SETTINGS)))
      .addNumberOption((o) => o.setName('valor').setDescription('Valor').setRequired(true)))
    .addSubcommand((s) => s.setName('show').setDescription('Ver configuração'))
    .addSubcommand((s) => s.setName('reset').setDescription('Repor valores padrão')),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    const c = load();
    const sub = i.options.getSubcommand();

    if (sub === 'set') {
      const k = i.options.getString('criterio');
      const ideal = i.options.getNumber('ideal');
      const peso = i.options.getNumber('peso');
      if (ideal != null) c.buy[k].i = ideal;
      if (peso != null) c.buy[k].w = Math.max(0, peso);
      save(c);
      return i.reply({ content: `✅ ${k}: ideal=${c.buy[k].i}, peso=${c.buy[k].w}`, ...EPH });
    }
    if (sub === 'setting') {
      c.settings[i.options.getString('nome')] = i.options.getNumber('valor');
      save(c);
      return i.reply({ content: '✅ Guardado.', ...EPH });
    }
    if (sub === 'reset') {
      save(defaults());
      return i.reply({ content: '♻️ Valores repostos.', ...EPH });
    }
    const lines = Object.keys(c.buy).map((k) => `\`${k.padEnd(6)}\` ideal **${c.buy[k].i}** · peso **${c.buy[k].w}**`);
    const st = Object.entries(c.settings).map(([k, v]) => `${k}=${v}`).join(' · ');
    return i.reply({ content: `${lines.join('\n')}\n\n${st}`, ...EPH });
  },
};
