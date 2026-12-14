const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder, MessageFlags } = require("discord.js");
const store = require("../notify/notifyStore");
const { buildSelectRow } = require("../notify/notifyRole");
const { requireModerator } = require("../permissions");

const TIMEZONES = [
  { name: "Portugal (Europe/Lisbon)", value: "Europe/Lisbon" },
  { name: "UTC", value: "UTC" },
  { name: "USA - Eastern (New York)", value: "America/New_York" },
  { name: "USA - Central (Chicago)", value: "America/Chicago" },
  { name: "USA - Mountain (Denver)", value: "America/Denver" },
  { name: "USA - Arizona (Phoenix)", value: "America/Phoenix" },
  { name: "USA - Pacific (Los Angeles)", value: "America/Los_Angeles" },
  { name: "USA - Alaska (Anchorage)", value: "America/Anchorage" },
  { name: "USA - Hawaii (Honolulu)", value: "Pacific/Honolulu" }
];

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
    .addStringOption((o) => o.setName("timezone").setDescription("Default Europe/Lisbon").addChoices(...TIMEZONES)),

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
    if (!channel.permissionsFor(i.guild.members.me).has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
      return i.editReply("I need Send Messages and Embed Links in that channel.");
    }

    const cfg = { start, end, timezone };
    const msg = await channel.send({
      embeds: [new EmbedBuilder().setTitle("🔔 Notified role").setDescription(
        `Please select how would you like to be notified:\n\n\`\`🟢\`\` Always notified\n\`\`🟠\`\` Notified during the day in Europe \`\`${start}:00 to ${end}:00\`\`\n\`\`🟡\`\` Notified during the day in the USA \`\`${start}:00 to ${end}:00\`\`\n\`\`🔴\`\` Never notified — remove the role\n\nYou can always change this later.`)],
      components: [buildSelectRow(cfg)]
    });

    await store.saveConfig(i.guildId, { channelId: channel.id, messageId: msg.id, roleId: role.id, start, end, timezone });
    return i.editReply(`Message posted in ${channel}.`);
  }
};
