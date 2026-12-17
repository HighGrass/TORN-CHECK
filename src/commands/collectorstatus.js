const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require("discord.js");
const collectorStatus = require("../stats/collectorStatus");
const { requireModerator } = require("../permissions");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("collectorstatus").setDescription("Post the public collector status message (moderators)")
    .addChannelOption((o) => o.setName("channel").setDescription("Where to post it (default: create #collector-status)")
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const channel = await collectorStatus.setup(i.guild, i.options.getChannel("channel"));
      return i.editReply(`✅ Status message posted in <#${channel.id}>. It updates every 5 minutes.`);
    } catch (e) {
      return i.editReply(`I could not post it: ${e.message}. I need Manage Channels (to create the channel) or Send Messages + Embed Links in the chosen channel.`);
    }
  }
};
