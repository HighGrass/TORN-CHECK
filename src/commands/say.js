// /say: enviar, editar e apagar mensagens do bot (moderadores).
//  /say send   -> escolhe o canal e as opções; o texto e o embed escrevem-se num formulário (várias linhas)
//  /say edit   -> abre o formulário já preenchido com a mensagem do bot
//  /say delete -> apaga uma mensagem do bot
const crypto = require('node:crypto');
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags, EmbedBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
const { requireModerator } = require('../permissions');

const EPH = { flags: MessageFlags.Ephemeral };
const MODAL_PREFIX = 'say:';
const DEFAULT_COLOR = 0x2ecc71;
const TARGETS = [ChannelType.GuildText, ChannelType.GuildAnnouncement,
  ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread];

// ---- opções escolhidas no comando, guardadas até o formulário ser submetido (15 min) ----
const pending = new Map();
function stash(data) {
  const now = Date.now();
  for (const [k, v] of pending) if (v.exp < now) pending.delete(k);
  const id = crypto.randomBytes(6).toString('hex');
  pending.set(id, { ...data, exp: now + 15 * 60000 });
  return id;
}
function take(id) {
  const v = pending.get(id);
  pending.delete(id);
  return v && v.exp > Date.now() ? v : null;
}

// ---- validação ----
const CLEAR = 'none'; // no /say edit, escrever "none" remove a imagem, miniatura ou rodapé
const isUrl = (s) => /^https?:\/\/\S+$/i.test(s);

/** "#2ecc71" / "2ecc71" -> número; undefined se vazio; null se inválido. */
function parseColor(s) {
  if (!s) return undefined;
  const m = s.trim().match(/^#?([0-9a-f]{6})$/i);
  return m ? parseInt(m[1], 16) : null;
}

/** Link da mensagem ou ID. Com ID usa o canal por defeito. */
function parseRef(s, defaultChannelId) {
  const t = (s || '').trim();
  const link = t.match(/channels\/(?:\d+|@me)\/(\d+)\/(\d+)/);
  if (link) return { channelId: link[1], messageId: link[2] };
  if (/^\d{15,25}$/.test(t)) return { channelId: defaultChannelId, messageId: t };
  return null;
}

const MENTIONS = {
  none: { parse: [] },
  all: { parse: ['users', 'roles'] },
  everyone: { parse: ['users', 'roles', 'everyone'] },
};

/** Lê e valida as opções de aspeto, partilhadas por send e edit. Devolve { opts } ou { error }. */
function readStyle(i) {
  const color = parseColor(i.options.getString('color'));
  if (color === null) return { error: '❌ Invalid color. Use a hex code like `#2ecc71`.' };
  const opts = { color };
  for (const k of ['image', 'thumbnail']) {
    const v = i.options.getString(k)?.trim();
    if (v && v.toLowerCase() !== CLEAR && !isUrl(v)) return { error: `❌ \`${k}\` must be a link starting with http(s)://` };
    if (v) opts[k] = v;
  }
  const footer = i.options.getString('footer')?.trim();
  if (footer) opts.footer = footer;
  return { opts };
}

async function fetchChannel(client, guildId, id) {
  const ch = await client.channels.fetch(id).catch(() => null);
  return ch && ch.guildId === guildId && ch.isTextBased() ? ch : null;
}

/** Encontra uma mensagem do próprio bot a partir de /say edit|delete. */
async function findOwnMessage(i) {
  const ref = parseRef(i.options.getString('message', true), (i.options.getChannel('channel') || i.channel).id);
  if (!ref) return { error: '❌ Use a message link or a message ID.' };
  const ch = await fetchChannel(i.client, i.guildId, ref.channelId);
  if (!ch) return { error: '❌ I cannot find that channel in this server.' };
  const msg = await ch.messages.fetch(ref.messageId).catch(() => null);
  if (!msg) return { error: '❌ Message not found (check the ID, or the channel option).' };
  if (msg.author.id !== i.client.user.id) return { error: '❌ I can only edit or delete my own messages.' };
  return { msg, ch };
}

const input = (id, label, style, max, value, required = false) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setMaxLength(max).setRequired(required);
  if (value) t.setValue(String(value).slice(0, max));
  return new ActionRowBuilder().addComponents(t);
};

const form = (token, title, v = {}) => new ModalBuilder().setCustomId(`${MODAL_PREFIX}${token}`).setTitle(title)
  .addComponents(
    input('text', 'Message text (above the embed)', TextInputStyle.Paragraph, 2000, v.text),
    input('title', 'Embed title (optional)', TextInputStyle.Short, 256, v.title),
    input('description', 'Embed text (optional, markdown allowed)', TextInputStyle.Paragraph, 4000, v.description));

/** Aplica título, descrição e aspeto a um embed (novo ou existente). */
function styleEmbed(e, { title, description }, o) {
  e.setTitle(title || null).setDescription(description || null);
  if (o.color != null) e.setColor(o.color);
  if (o.image) e.setImage(o.image.toLowerCase() === CLEAR ? null : o.image);
  if (o.thumbnail) e.setThumbnail(o.thumbnail.toLowerCase() === CLEAR ? null : o.thumbnail);
  if (o.footer) e.setFooter(o.footer.toLowerCase() === CLEAR ? null : { text: o.footer });
  return e;
}
const embedIsEmpty = (e) => { const d = e.data; return !d.title && !d.description && !d.image && !d.thumbnail && !d.footer && !(d.fields || []).length && !d.author; };

module.exports = {
  parseColor, parseRef, // exportados para testes
  data: new SlashCommandBuilder()
    .setName('say').setDescription('Send, edit or delete messages as the bot (moderators)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('send').setDescription('Send a message (text and/or embed) as the bot')
      .addChannelOption((o) => o.setName('channel').setDescription('Where to send it').addChannelTypes(...TARGETS).setRequired(true))
      .addStringOption((o) => o.setName('ping').setDescription('Which mentions are allowed to notify (default: none)')
        .addChoices({ name: 'None (no pings)', value: 'none' }, { name: 'Users and roles', value: 'all' }, { name: 'Users, roles and @everyone/@here', value: 'everyone' }))
      .addStringOption((o) => o.setName('color').setDescription('Embed color, hex like #2ecc71'))
      .addStringOption((o) => o.setName('image').setDescription('Embed image (link)'))
      .addStringOption((o) => o.setName('thumbnail').setDescription('Embed small image (link)'))
      .addStringOption((o) => o.setName('footer').setDescription('Embed footer text'))
      .addAttachmentOption((o) => o.setName('file').setDescription('File to attach'))
      .addStringOption((o) => o.setName('reply_to').setDescription('Reply to this message (link or ID, same channel)')))
    .addSubcommand((s) => s.setName('edit').setDescription("Edit one of the bot's messages")
      .addStringOption((o) => o.setName('message').setDescription('Message link or ID').setRequired(true))
      .addChannelOption((o) => o.setName('channel').setDescription('Channel of the message (only needed with an ID, default: here)').addChannelTypes(...TARGETS))
      .addStringOption((o) => o.setName('color').setDescription('New embed color, hex like #2ecc71'))
      .addStringOption((o) => o.setName('image').setDescription('New embed image (link, or "none" to remove)'))
      .addStringOption((o) => o.setName('thumbnail').setDescription('New small image (link, or "none" to remove)'))
      .addStringOption((o) => o.setName('footer').setDescription('New footer text (or "none" to remove)')))
    .addSubcommand((s) => s.setName('delete').setDescription("Delete one of the bot's messages")
      .addStringOption((o) => o.setName('message').setDescription('Message link or ID').setRequired(true))
      .addChannelOption((o) => o.setName('channel').setDescription('Channel of the message (only needed with an ID, default: here)').addChannelTypes(...TARGETS))),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    const sub = i.options.getSubcommand();

    if (sub === 'send') {
      const ch = i.options.getChannel('channel', true);
      const target = await fetchChannel(i.client, i.guildId, ch.id);
      if (!target) return i.reply({ content: '❌ That channel is not in this server.', ...EPH });
      const me = i.guild.members.me || await i.guild.members.fetchMe();
      const p = target.permissionsFor(me);
      const file = i.options.getAttachment('file');
      const need = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory', ...(file ? ['AttachFiles'] : [])];
      const miss = need.filter((x) => !p || !p.has(PermissionFlagsBits[x]));
      if (miss.length) return i.reply({ content: `❌ The bot is missing permissions in ${target}: ${miss.join(', ')}`, ...EPH });

      const style = readStyle(i);
      if (style.error) return i.reply({ content: style.error, ...EPH });
      if (style.opts.image?.toLowerCase() === CLEAR || style.opts.thumbnail?.toLowerCase() === CLEAR) {
        return i.reply({ content: '❌ "none" only works in `/say edit`.', ...EPH });
      }

      let replyTo = null;
      const replyArg = i.options.getString('reply_to');
      if (replyArg) {
        const ref = parseRef(replyArg, target.id);
        if (!ref || ref.channelId !== target.id) return i.reply({ content: '❌ `reply_to` must be a message in the target channel.', ...EPH });
        replyTo = ref.messageId;
      }

      const token = stash({ kind: 'send', userId: i.user.id, channelId: target.id, opts: style.opts, replyTo,
        ping: i.options.getString('ping') || 'none', fileUrl: file ? file.url : null });
      return i.showModal(form(token, `Send to #${target.name || 'channel'}`.slice(0, 45)));
    }

    // edit e delete trabalham sobre uma mensagem do próprio bot
    const found = await findOwnMessage(i);
    if (found.error) return i.reply({ content: found.error, ...EPH });
    const { msg } = found;

    if (sub === 'delete') {
      await msg.delete();
      return i.reply({ content: '🗑️ Message deleted.', ...EPH });
    }

    const style = readStyle(i);
    if (style.error) return i.reply({ content: style.error, ...EPH });
    const old = msg.embeds[0];
    const token = stash({ kind: 'edit', userId: i.user.id, channelId: msg.channelId, messageId: msg.id, opts: style.opts });
    return i.showModal(form(token, 'Edit message', { text: msg.content, title: old?.title, description: old?.description }));
  },

  /** Submissão do formulário de /say send e /say edit. */
  async modal(i) {
    if (!(await requireModerator(i))) return;
    const token = i.customId.slice(MODAL_PREFIX.length);
    const s = take(token);
    if (!s || s.userId !== i.user.id) return i.reply({ content: '⌛ This form expired. Run the command again.', ...EPH });

    const text = i.fields.getTextInputValue('text').trim();
    const fields = { title: i.fields.getTextInputValue('title').trim(), description: i.fields.getTextInputValue('description').trim() };
    await i.deferReply(EPH);

    try {
      const ch = await fetchChannel(i.client, i.guildId, s.channelId);
      if (!ch) return i.editReply('❌ The channel no longer exists.');

      if (s.kind === 'send') {
        const o = s.opts;
        const hasEmbed = fields.title || fields.description || o.image || o.thumbnail || o.footer;
        if (!text && !hasEmbed && !s.fileUrl) return i.editReply('❌ Nothing to send: write some text or an embed.');
        const payload = { allowedMentions: MENTIONS[s.ping] || MENTIONS.none };
        if (text) payload.content = text;
        if (hasEmbed) payload.embeds = [styleEmbed(new EmbedBuilder().setColor(o.color ?? DEFAULT_COLOR), fields, o)];
        if (s.fileUrl) payload.files = [s.fileUrl];
        if (s.replyTo) payload.reply = { messageReference: s.replyTo, failIfNotExists: false };
        const sent = await ch.send(payload);
        return i.editReply(`✅ Sent: ${sent.url}`);
      }

      // edit
      const msg = await ch.messages.fetch(s.messageId).catch(() => null);
      if (!msg) return i.editReply('❌ The message no longer exists.');
      const o = s.opts;
      const embeds = msg.embeds.map((e) => EmbedBuilder.from(e));
      const first = embeds[0] || new EmbedBuilder().setColor(o.color ?? DEFAULT_COLOR);
      styleEmbed(first, fields, o);
      if (embedIsEmpty(first)) embeds.shift(); else if (!embeds.length) embeds.push(first);
      if (!text && !embeds.length) return i.editReply('❌ A message cannot be empty. Keep some text or an embed (use `/say delete` to remove it).');
      await msg.edit({ content: text, embeds, allowedMentions: MENTIONS.none });
      return i.editReply(`✅ Updated: ${msg.url}`);
    } catch (e) {
      console.error('[say]', e);
      return i.editReply(`❌ Failed: ${e.message || 'unknown error'}`);
    }
  },
};
