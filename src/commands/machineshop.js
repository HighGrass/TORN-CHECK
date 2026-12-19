const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require("discord.js");
const store = require("../machines/store");
const { buildSelectRow, buildEmbed } = require("../machines/ui");
const { requireModerator } = require("../permissions");
const { addEmbedOptions, readEmbedOptions, applyEmbedOptions } = require("../embedOptions");

module.exports = {
  data: addEmbedOptions(new SlashCommandBuilder()
    .setName("machineshop").setDescription("Post the message where players can buy Scan Machines")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addChannelOption((o) => o.setName("channel").setDescription("Shop channel").addChannelTypes(ChannelType.GuildText).setRequired(true))),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    const style = readEmbedOptions(i);
    if (style.error) return i.editReply(style.error);

    const channel = i.options.getChannel("channel", true);
    if (!channel.permissionsFor(i.guild.members.me).has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
      return i.editReply("I need Send Messages and Embed Links in that channel.");
    }
    const msg = await channel.send({ embeds: [applyEmbedOptions(buildEmbed(), style.opts)], components: [buildSelectRow()] });
    await store.saveConfig(i.guildId, { channelId: channel.id, messageId: msg.id });
    return i.editReply(`Message posted in ${channel}.`);
  }
};
