const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder, MessageFlags } = require("discord.js");
const store = require("../notify/notifyStore");
const { requireModerator } = require("../permissions");

const hour = (o, name, desc) => o.setName(name).setDescription(desc).setMinValue(0).setMaxValue(23);

module.exports = {
  data: new SlashCommandBuilder()
    .setName("notified").setDescription("Post the message to get the Notified role")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addChannelOption((o) => o.setName("channel").setDescription("Where to post it").addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addRoleOption((o) => o.setName("role").setDescription("The Notified role").setRequired(true))
    .addIntegerOption((o) => hour(o, "day_start", "Hour the day starts (default 8)"))
    .addIntegerOption((o) => hour(o, "day_end", "Hour the day ends (default 22)"))
    .addStringOption((o) => o.setName("timezone").setDescription("Default Europe/Lisbon")),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    const channel = i.options.getChannel("channel", true);
    const role = i.options.getRole("role", true);
    const start = i.options.getInteger("day_start") ?? 8;
    const end = i.options.getInteger("day_end") ?? 22;
    const timezone = i.options.getString("timezone") || "Europe/Lisbon";

    if (start === end) return i.editReply("The start and end hours must be different.");
    try { new Intl.DateTimeFormat("en-GB", { timeZone: timezone }); }
    catch { return i.editReply("Unknown timezone. Example: `Europe/Lisbon` or `UTC`."); }
    if (!role.editable) return i.editReply("I can't assign that role. Give me **Manage Roles** and put my role above it.");
    if (!channel.permissionsFor(i.guild.members.me).has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.AddReactions, PermissionFlagsBits.EmbedLinks])) {
      return i.editReply("I need Send Messages, Add Reactions and Embed Links in that channel.");
    }

    const msg = await channel.send({ embeds: [new EmbedBuilder().setTitle("🔔 Notified role").setDescription(
      `React to choose:\n\n✅ Always have the role\n☀️ Only during the day (${start}:00 to ${end}:00, ${timezone})\n🔕 Remove the role\n\nYou must be verified in the official Torn Discord.`)] });
    for (const e of ["✅", "☀️", "🔕"]) await msg.react(e);

    await store.saveConfig(i.guildId, { channelId: channel.id, messageId: msg.id, roleId: role.id, start, end, timezone });
    return i.editReply(`Message posted in ${channel}.`);
  }
};
