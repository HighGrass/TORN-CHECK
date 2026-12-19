const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const { requireModerator } = require("../permissions");
const settings = require("../settings");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("collector")
    .setDescription("Collector status and speed.")
    .setDMPermission(false)
    .addSubcommand((s) => s.setName("status").setDescription("Shows the status of automatic data collection."))
    .addSubcommand((s) => s.setName("speed").setDescription("Show or change the collection speed (moderators)")
      .addIntegerOption((o) => o.setName("percent").setDescription("100 = normal, 50 = half, 200 = double (5-200)")
        .setMinValue(5).setMaxValue(200))),

  async execute(interaction, { state }) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }); // a base de dados pode demorar mais de 3 s

    if (interaction.options.getSubcommand() === "speed") {
      if (!(await requireModerator(interaction))) return;
      const pct = interaction.options.getInteger("percent");
      if (pct != null) {
        settings.setSpeed(pct);
        await state.updateOne({ _id: "speed" }, { $set: { percent: pct, at: new Date() } }, { upsert: true });
      }
      return interaction.editReply(
        `${pct != null ? "✅ Speed updated.\n" : ""}**Speed:** ${Math.round(settings.speed() * 100)}%\n` +
        `**Torn API:** ${settings.tornRpm().toFixed(0)} requests/min (max 90)\n` +
        `Top, Trends and deals pick up the new speed on their next cycle.`
      );
    }
    const status = await state.findOne({ _id: "collector" });

    const message = status
      ? [
          `Status: **${status.status || "unknown"}**`,
          `Started: ${status.startedAt ? new Date(status.startedAt).toISOString() : "—"}`,
          `Items fetched since start: ${status.processed ?? 0}`,
          `Errors since start: ${status.errors ?? 0}`,
          `Last progress: ${status.lastProgressAt ? new Date(status.lastProgressAt).toISOString() : "—"}`,
          `Last item: ${status.lastItemName || "—"}`
        ].join("\n")
      : "The collector has not reported a status yet.";

    return interaction.editReply(message);
  }
};
