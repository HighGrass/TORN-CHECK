const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require("discord.js");
const stats = require("../stats/channels");
const { requireModerator } = require("../permissions");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("stats").setDescription("Create the voice channels that show the bot's numbers (moderators)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    if (!i.guild.members.me.permissions.has(PermissionFlagsBits.ManageChannels)) {
      return i.editReply("I need the **Manage Channels** permission.");
    }
    const values = await stats.setup(i.guild);
    return i.editReply("✅ Counted right now:\n" + Object.entries(values).map(([k, v]) => `• ${k === "total-deals" ? "deals found" : k.replace("-", " ")}: **${v}**`).join("\n") +
      "\nChannel names can take up to 5 minutes to catch up.");
  }
};
