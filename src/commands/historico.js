const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const { getItemHistory } = require("../queries");

function formatPrice(value) {
  return Number.isFinite(value)
    ? `$${Math.round(value).toLocaleString("en-US")}`
    : "N/D";
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName("historico")
    .setDescription("Consulta os últimos registos guardados de um item.")
    .addIntegerOption(option =>
      option
        .setName("item_id")
        .setDescription("ID do item")
        .setRequired(true)
        .setMinValue(1)
    )
    .addIntegerOption(option =>
      option
        .setName("limite")
        .setDescription("Número de registos (máximo 20)")
        .setMinValue(1)
        .setMaxValue(20)
    ),

  async execute(interaction, { snapshots }) {
    await interaction.deferReply();

    const itemId = interaction.options.getInteger("item_id");
    const limit = interaction.options.getInteger("limite") || 10;
    const rows = await getItemHistory(snapshots, itemId, limit);

    if (!rows.length) {
      return interaction.editReply("Ainda não existe histórico para esse item.");
    }

    const lines = rows.map(row => {
      const date = new Date(row.collectedAt).toLocaleString("pt-PT", {
        timeZone: "UTC"
      });

      return `\`${date} UTC\` — menor: **${formatPrice(row.lowestPrice)}** | mediana: **${formatPrice(row.medianPrice)}**`;
    });

    const embed = new EmbedBuilder()
      .setTitle(`Histórico: ${rows[0].itemName || `Item ${itemId}`}`)
      .setDescription(lines.join("\n"))
      .setColor(0x3498db);

    return interaction.editReply({ embeds: [embed] });
  }
};
