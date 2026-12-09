const { SlashCommandBuilder } = require("discord.js");
const { getCollectionStatus } = require("../collector");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("coletor")
    .setDescription("Mostra o estado da recolha automática."),

  async execute(interaction, { state }) {
    const status = await getCollectionStatus(state);

    const message = status
      ? [
          `Estado: **${status.status || "desconhecido"}**`,
          `Início: ${status.startedAt ? new Date(status.startedAt).toISOString() : "—"}`,
          `Última conclusão: ${status.lastCompletedAt ? new Date(status.lastCompletedAt).toISOString() : "—"}`,
          `Itens processados no último ciclo: ${status.processed ?? 0}`,
          `Erros no último ciclo: ${status.errors ?? 0}`,
          `Último item: ${status.lastItemName || "—"}`
        ].join("\n")
      : "O coletor ainda não publicou o estado.";

    return interaction.reply({ content: message, ephemeral: true });
  }
};
