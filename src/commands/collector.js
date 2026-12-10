const { SlashCommandBuilder, MessageFlags } = require("discord.js");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("collector")
    .setDescription("Shows the status of automatic data collection."),

  async execute(interaction, { state }) {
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

    return interaction.reply({ content: message, flags: MessageFlags.Ephemeral });
  }
};
