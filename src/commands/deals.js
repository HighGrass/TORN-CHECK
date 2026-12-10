const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const { requireModerator } = require('../permissions');
const { configure, getState, FEEDS } = require('../deals');

const feedOption = (o) => o.setName('feed').setDescription('Which deals channel (default: top)')
  .addChoices({ name: 'all (every profitable deal)', value: 'all' }, { name: 'top (best deals)', value: 'top' });

module.exports = {
  data: new SlashCommandBuilder()
    .setName('deals').setDescription('Manage the best deals channel (moderators)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('channel').setDescription('Set the best deals channel')
      .addChannelOption((o) => o.setName('channel').setDescription('Text channel')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
      .addStringOption(feedOption))
    .addSubcommand((s) => s.setName('settings').setDescription('Change threshold, interval or limit')
      .addIntegerOption((o) => o.setName('threshold').setDescription('Minimum score (1-100)').setMinValue(1).setMaxValue(100))
      .addIntegerOption((o) => o.setName('interval').setDescription('Seconds between checks (30-3600)').setMinValue(30).setMaxValue(3600))
      .addIntegerOption((o) => o.setName('max').setDescription('Maximum deals shown (1-50)').setMinValue(1).setMaxValue(50))
      .addIntegerOption((o) => o.setName('ceiling').setDescription('Only scores BELOW this value (0 = no upper limit)').setMinValue(0).setMaxValue(101))
      .addStringOption(feedOption))
    .addSubcommand((s) => s.setName('status').setDescription('Show the current settings of both channels'))
    .addSubcommand((s) => s.setName('off').setDescription('Delete the deal messages and disable the channel')
      .addStringOption(feedOption)),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const sub = i.options.getSubcommand();
    const patch = {};
    const feed = i.options.getString('feed') || 'top';

    if (sub === 'channel') {
      const channel = i.options.getChannel('channel', true);
      const me = i.guild.members.me || await i.guild.members.fetchMe();
      const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory];
      if (!channel.permissionsFor(me)?.has(needed)) {
        return i.editReply('I need View Channel, Send Messages, Embed Links and Read Message History there.');
      }
      patch.channelId = channel.id;
    }
    if (sub === 'settings') {
      for (const name of ['threshold', 'interval', 'max', 'ceiling']) {
        const value = i.options.getInteger(name);
        if (value != null) patch[name] = value;
      }
    }
    if (sub === 'off') patch.channelId = '';

    const fmt = (name, s) =>
      `**${name}** → ${s.channelId ? `<#${s.channelId}>` : 'disabled'}\n` +
      `Score: **${s.threshold}${s.ceiling ? `–${s.ceiling - 1}` : '+'}** · Interval: **${s.interval}s** · Max: **${s.max}** · Active: **${Object.keys(s.deals).length}**`;

    if (sub === 'status') return i.editReply(FEEDS.map((n) => fmt(n, getState(n))).join('\n\n'));
    return i.editReply(fmt(feed, await configure(i.client, patch, feed)));
  },
};
