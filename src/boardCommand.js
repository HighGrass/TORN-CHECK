const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags,
  ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
const { requireModerator } = require('./permissions');
const { refreshNow } = require('./scheduler');
const { clearBoard, BOARDS } = require('./topBoard');

const EPH = { flags: MessageFlags.Ephemeral };
/** Cria o comando de um canal de ranking (/top, /trends): mesmos subcomandos para todos. */
/** Campo opcional de link no formulário; só define valor se já existir um. */
function linkInput(id, label, value) {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setMaxLength(1000).setRequired(false);
  if (value) t.setValue(value);
  return new ActionRowBuilder().addComponents(t);
}

function createBoardCommand(name, label, { description, extraPermissions = [] }) {
  const { getBoard, saveBoard } = BOARDS[name].store;
  const REASONS = {
    'no-channel': `No channel set yet. Use \`/${name} channel\`.`,
    'channel-missing': 'The configured channel no longer exists or the bot cannot see it.',
    'no-source': 'The data source is not connected yet (startCycle).',
    busy: 'An update is already running. Try again in a few seconds.',
  };

  const MODAL_ID = `boardintro:${name}`;

  return {
    modalId: MODAL_ID,
    data: new SlashCommandBuilder()
      .setName(name).setDescription(description)
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .setDMPermission(false)
      .addSubcommand((s) => s.setName('channel').setDescription(`Set the ${label} channel`)
        .addChannelOption((o) => o.setName('channel').setDescription('Text channel')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)))
      .addSubcommand((s) => s.setName('refresh').setDescription(`Refresh the ${label} now`))
      .addSubcommand((s) => s.setName('status').setDescription(`Show the ${label} status`))
      .addSubcommand((s) => s.setName('intro').setDescription(`Edit the intro message at the top of the ${label} channel`))
      .addSubcommand((s) => s.setName('intro_reset').setDescription('Restore the default intro message'))
      .addSubcommand((s) => s.setName('clear').setDescription('Delete the message and unlink the channel')),

    /** Submissão do modal de /<canal> intro. */
    async modal(i) {
      if (!(await requireModerator(i))) return;
      const def = BOARDS[name].intro;
      const title = i.fields.getTextInputValue('title').trim();
      const text = i.fields.getTextInputValue('text').trim();
      const image = i.fields.getTextInputValue('image').trim();
      const thumb = i.fields.getTextInputValue('thumbnail').trim();
      for (const [label, v] of [['Image', image], ['Thumbnail', thumb]]) {
        if (v && !/^https?:\/\/\S+$/i.test(v)) return i.reply({ content: `❌ ${label} must be a link starting with http(s)://`, ...EPH });
      }
      // igual ao texto por defeito = guarda vazio, para acompanhar futuras alterações ao default
      saveBoard({ introTitle: title === def.title ? '' : title, introText: text === def.text ? '' : text,
        introImage: image, introThumb: thumb });
      await i.deferReply(EPH);
      const r = await refreshNow(i.client, name);
      return i.editReply(r.ok ? '✅ Intro message updated.' : `✅ Saved.\n⚠️ ${REASONS[r.reason] || 'Update failed.'}`);
    },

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

      if (sub === 'intro') {
        const b = getBoard();
        const def = BOARDS[name].intro;
        const modal = new ModalBuilder().setCustomId(MODAL_ID).setTitle(`${label}: intro message`)
          .addComponents(
            new ActionRowBuilder().addComponents(new TextInputBuilder()
              .setCustomId('title').setLabel('Title ({count} = number of deals)').setStyle(TextInputStyle.Short)
              .setMaxLength(256).setRequired(true).setValue((b.introTitle || def.title).slice(0, 256))),
            new ActionRowBuilder().addComponents(new TextInputBuilder()
              .setCustomId('text').setLabel('Text (Discord markdown allowed)').setStyle(TextInputStyle.Paragraph)
              .setMaxLength(4000).setRequired(true).setValue((b.introText || def.text).slice(0, 4000))),
            linkInput('image', 'Image link (optional, empty = none)', b.introImage),
            linkInput('thumbnail', 'Small image link (optional, empty = none)', b.introThumb));
        return i.showModal(modal);
      }

      if (sub === 'intro_reset') {
        await i.deferReply(EPH);
        saveBoard({ introTitle: '', introText: '', introImage: '', introThumb: '' });
        const r = await refreshNow(i.client, name);
        return i.editReply(r.ok ? '✅ Intro message restored to the default.' : `✅ Default restored.\n⚠️ ${REASONS[r.reason] || 'Update failed.'}`);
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
