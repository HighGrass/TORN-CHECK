const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require("discord.js");
const subs = require("../subscriptions/store");
const { PLANS } = require("../subscriptions/plans");
const { buildSelectRow, buildEmbed } = require("../subscriptions/ui");
const { requireModerator } = require("../permissions");
const { addEmbedOptions, readEmbedOptions, applyEmbedOptions } = require("../embedOptions");

module.exports = {
  data: addEmbedOptions(new SlashCommandBuilder()
    .setName("plans").setDescription("Post the message where players can buy plans")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addChannelOption((o) => o.setName("channel").setDescription("Plans channel").addChannelTypes(ChannelType.GuildText).setRequired(true))),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    const style = readEmbedOptions(i);
    if (style.error) return i.editReply(style.error);

    const channel = i.options.getChannel("channel", true);
    for (const p of Object.values(PLANS)) {
      const role = await i.guild.roles.fetch(p.roleId).catch(() => null);
      if (!role) return i.editReply(`The ${p.name} role (${p.roleId}) doesn't exist in this server.`);
      if (!role.editable) return i.editReply(`I can't assign the ${p.name} role. Give me **Manage Roles** and put my role above it.`);
    }
    if (!channel.permissionsFor(i.guild.members.me).has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
      return i.editReply("I need Send Messages and Embed Links in that channel.");
    }

    const saved = await subs.getGuildConfig(i.guildId).catch(() => null);
    const msg = await channel.send({ embeds: [applyEmbedOptions(buildEmbed(saved && saved.text), style.opts)], components: [buildSelectRow()] });
    await subs.saveConfig(i.guildId, { channelId: channel.id, messageId: msg.id, style: style.opts });
    return i.editReply(`Message posted in ${channel}.`);
  }
};
