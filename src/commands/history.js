const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const { getItemHistory } = require("../queries");

function formatPrice(value) {
  return Number.isFinite(value)
    ? `$${Math.round(value).toLocaleString("en-US")}`
    : "N/A";
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName("history")
    .setDescription("Shows the latest saved records for an item.")
    .addIntegerOption(option =>
      option
        .setName("item_id")
        .setDescription("Item ID")
        .setRequired(true)
        .setMinValue(1)
    )
    .addIntegerOption(option =>
      option
        .setName("limit")
        .setDescription("Number of records (max 20)")
        .setMinValue(1)
        .setMaxValue(20)
    ),

  async execute(interaction, { snapshots }) {
    await interaction.deferReply();

    const itemId = interaction.options.getInteger("item_id");
    const limit = interaction.options.getInteger("limit") || 10;
    const rows = await getItemHistory(snapshots, itemId, limit);

    if (!rows.length) {
      return interaction.editReply("No history for that item yet.");
    }

    const lines = rows.map(row => {
      const date = new Date(row.collectedAt).toLocaleString("en-GB", {
        timeZone: "UTC"
      });

      return `\`${date} UTC\` — lowest: **${formatPrice(row.lowestPrice)}** | median: **${formatPrice(row.medianPrice)}**`;
    });

    const embed = new EmbedBuilder()
      .setTitle(`History: ${rows[0].itemName || `Item ${itemId}`}`)
      .setDescription(lines.join("\n"))
      .setColor(0x3498db);

    return interaction.editReply({ embeds: [embed] });
  }
};
