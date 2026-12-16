const { SlashCommandBuilder, MessageFlags, AttachmentBuilder } = require("discord.js");
const { requireModerator } = require("../permissions");
const scan = require("../discordScan");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("discordscan").setDescription("Torn profile scan: Discord IDs found (moderators)")
    .setDMPermission(false)
    .addSubcommand((s) => s.setName("status").setDescription("Scan progress"))
    .addSubcommand((s) => s.setName("list").setDescription("List every Discord ID found (sent as a .txt file)"))
    .addSubcommand((s) => s.setName("settings").setDescription("Show or change the scan speed")
      .addIntegerOption((o) => o.setName("per_hour").setDescription(`Profiles scanned per hour (1-${scan.MAX_PER_HOUR})`)
        .setMinValue(1).setMaxValue(scan.MAX_PER_HOUR))
      .addIntegerOption((o) => o.setName("start_id").setDescription("Torn ID to start scanning from (the scan moves there now)")
        .setMinValue(1))),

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

    if (i.options.getSubcommand() === "settings") {
      const wantedRate = i.options.getInteger("per_hour");
      const wantedStart = i.options.getInteger("start_id");
      if (wantedRate != null) await scan.setPerHour(wantedRate);
      if (wantedStart != null) await scan.setStartId(wantedStart);
      const rate = scan.getPerHour();
      const s = await scan.status();
      return i.editReply(
        `${wantedRate != null || wantedStart != null ? "✅ Settings updated.\n" : ""}` +
        `**Scan speed:** ${rate} profiles/hour (1 every ${Math.round(3600 / rate)} s)\n` +
        `**Torn API:** about ${rate}-${rate * 2} requests/hour\n` +
        `**Base Torn ID:** ${scan.getStartId()}\n**Next Torn ID:** ${s.next}\n` +
        `**Maximum speed allowed:** ${scan.MAX_PER_HOUR}/hour`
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
