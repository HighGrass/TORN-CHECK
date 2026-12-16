const { SlashCommandBuilder, MessageFlags, AttachmentBuilder } = require("discord.js");
const { requireModerator } = require("../permissions");
const scan = require("../discordScan");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("discordscan").setDescription("Torn profile scan: Discord IDs found (moderators)")
    .setDMPermission(false)
    .addSubcommand((s) => s.setName("status").setDescription("Scan progress"))
    .addSubcommand((s) => s.setName("list").setDescription("List every Discord ID found (sent as a .txt file)")),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    if (i.options.getSubcommand() === "status") {
      const s = await scan.status();
      return i.editReply(
        `**Scanned:** ${s.scanned} profiles\n**Discord IDs found:** ${s.found}\n` +
        `**Next Torn ID:** ${s.next}\n**Last hour:** ${s.hour}/${s.limit}`
      );
    }

    const rows = await scan.listDiscordIds();
    if (!rows.length) return i.editReply("No Discord IDs found yet.");
    const text = rows.map((r) => `${r.discordId}\t${r.name || "?"} [${r.tornId}]`).join("\n");
    return i.editReply({
      content: `${rows.length} Discord ID(s) found.`,
      files: [new AttachmentBuilder(Buffer.from(text, "utf8"), { name: "discord-ids.txt" })]
    });
  }
};
