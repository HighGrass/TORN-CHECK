const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const { requireModerator } = require('./permissions');
const { refreshNow } = require('./scheduler');
const { clearBoard, BOARDS } = require('./topBoard');

const EPH = { flags: MessageFlags.Ephemeral };
/** Cria o comando de um canal de ranking (/top, /trends): mesmos subcomandos para todos. */
function createBoardCommand(name, label, { description, extraPermissions = [] }) {
  const { getBoard, saveBoard } = BOARDS[name].store;
  const REASONS = {
    'no-channel': `No channel set yet. Use \`/${name} channel\`.`,
    'channel-missing': 'The configured channel no longer exists or the bot cannot see it.',
    'no-source': 'The data source is not connected yet (startTopLoop).',
    busy: 'An update is already running. Try again in a few seconds.',
  };

  return {
    data: new SlashCommandBuilder()
      .setName(name).setDescription(description)
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .setDMPermission(false)
      .addSubcommand((s) => s.setName('channel').setDescription(`Set the ${label} channel`)
        .addChannelOption((o) => o.setName('channel').setDescription('Text channel')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)))
      .addSubcommand((s) => s.setName('refresh').setDescription(`Refresh the ${label} now`))
      .addSubcommand((s) => s.setName('status').setDescription(`Show the ${label} status`))
      .addSubcommand((s) => s.setName('clear').setDescription('Delete the message and unlink the channel')),

    async execute(i) {
      if (!(await requireModerator(i))) return;
      const sub = i.options.getSubcommand();

      if (sub === 'channel') {
        const ch = i.options.getChannel('channel', true);
        if (ch.guildId !== i.guildId) return i.reply({ content: '❌ That channel is not in this server.', ...EPH });
        const me = i.guild.members.me || await i.guild.members.fetchMe();
        const p = ch.permissionsFor(me);
        const need = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory', ...extraPermissions];
        const miss = need.filter((x) => !p || !p.has(PermissionFlagsBits[x]));
        if (miss.length) return i.reply({ content: `❌ The bot is missing permissions in ${ch}: ${miss.join(', ')}`, ...EPH });

        const old = getBoard();
        if (old.channelId && old.channelId !== ch.id) await clearBoard(i.client, false, name); // apaga a mensagem do canal antigo
        saveBoard({ guildId: i.guildId, channelId: ch.id, messageId: '' });

        await i.deferReply(EPH);
        const r = await refreshNow(i.client, name);
        return i.editReply(`✅ Channel set for ${label}: ${ch}` + (r.ok ? ` (${r.count} deals posted).` : `\n⚠️ ${REASONS[r.reason] || 'Posting failed.'}`));
      }

      if (sub === 'refresh') {
        await i.deferReply(EPH);
        const r = await refreshNow(i.client, name);
        return i.editReply(r.ok ? `✅ Updated (${r.count} deals).` : `❌ ${REASONS[r.reason] || 'Update failed.'}`);
      }

      if (sub === 'clear') {
        await i.deferReply(EPH);
        await clearBoard(i.client, true, name);
        return i.editReply('🗑️ Message deleted and channel unlinked.');
      }

      const b = getBoard();
      return i.reply({
        content: b.channelId
          ? `📍 Channel: <#${b.channelId}>\n🕒 Last update: ${b.lastUpdate ? `<t:${Math.floor(b.lastUpdate / 1000)}:R>` : 'never'}\n📊 Deals: ${b.lastCount}`
          : `No channel set. Use \`/${name} channel\`.`,
        ...EPH,
      });
    },
  };
}

module.exports = { createBoardCommand };
