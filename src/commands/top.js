const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const { requireModerator } = require('../permissions');
const { getBoard, saveBoard } = require('../boardStore');
const { refreshNow } = require('../scheduler');
const { clearBoard } = require('../topBoard');

const EPH = { flags: MessageFlags.Ephemeral };
const REASONS = {
  'no-channel': 'Ainda não há canal definido. Usa `/top channel`.',
  'channel-missing': 'O canal configurado já não existe ou o bot não o consegue ver.',
  'no-source': 'O bot ainda não tem a fonte de dados ligada (startTopLoop).',
  busy: 'Já há uma atualização em curso. Tenta daqui a uns segundos.',
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName('top').setDescription('Gerir o canal do Top de propostas (moderadores)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('channel').setDescription('Definir o canal do Top')
      .addChannelOption((o) => o.setName('canal').setDescription('Canal de texto')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)))
    .addSubcommand((s) => s.setName('refresh').setDescription('Atualizar o Top agora'))
    .addSubcommand((s) => s.setName('status').setDescription('Ver o estado do Top'))
    .addSubcommand((s) => s.setName('clear').setDescription('Apagar a mensagem e desligar o canal')),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    const sub = i.options.getSubcommand();

    if (sub === 'channel') {
      const ch = i.options.getChannel('canal', true);
      if (ch.guildId !== i.guildId) return i.reply({ content: '❌ Esse canal não é deste servidor.', ...EPH });
      const me = i.guild.members.me || await i.guild.members.fetchMe();
      const p = ch.permissionsFor(me);
      const need = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory'];
      const miss = need.filter((x) => !p || !p.has(PermissionFlagsBits[x]));
      if (miss.length) return i.reply({ content: `❌ Ao bot faltam permissões em ${ch}: ${miss.join(', ')}`, ...EPH });

      const old = getBoard();
      if (old.channelId && old.channelId !== ch.id) await clearBoard(i.client, false); // apaga a mensagem do canal antigo
      saveBoard({ guildId: i.guildId, channelId: ch.id, messageId: '' });

      await i.deferReply(EPH);
      const r = await refreshNow(i.client);
      return i.editReply(`✅ Canal do Top definido: ${ch}` + (r.ok ? ` (publicadas ${r.count} propostas).` : `\n⚠️ ${REASONS[r.reason] || 'Falhou a publicação.'}`));
    }

    if (sub === 'refresh') {
      await i.deferReply(EPH);
      const r = await refreshNow(i.client);
      return i.editReply(r.ok ? `✅ Atualizado (${r.count} propostas).` : `❌ ${REASONS[r.reason] || 'Falhou a atualização.'}`);
    }

    if (sub === 'clear') {
      await i.deferReply(EPH);
      await clearBoard(i.client, true);
      return i.editReply('🗑️ Mensagem apagada e canal desligado.');
    }

    const b = getBoard();
    return i.reply({
      content: b.channelId
        ? `📍 Canal: <#${b.channelId}>\n🕒 Última atualização: ${b.lastUpdate ? `<t:${Math.floor(b.lastUpdate / 1000)}:R>` : 'nunca'}\n📊 Propostas: ${b.lastCount}`
        : 'Sem canal definido. Usa `/top channel`.',
      ...EPH,
    });
  },
};
