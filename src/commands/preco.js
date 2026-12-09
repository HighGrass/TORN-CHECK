const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const { getItemPrice } = require("../queries");

function formatPrice(value) {
  return Number.isFinite(value)
    ? `$${Math.round(value).toLocaleString("en-US")}`
    : "N/D";
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName("preco")
    .setDescription("Consulta o último registo de mercado de um item TORN.")
    .addIntegerOption(option =>
      option
        .setName("item_id")
        .setDescription("ID do item")
        .setRequired(true)
        .setMinValue(1)
    ),

  async execute(interaction, { items, snapshots }) {
    await interaction.deferReply();

    const itemId = interaction.options.getInteger("item_id");
    const record = await getItemPrice(items, snapshots, itemId);

    if (!record || !record.collectedAt) {
      return interaction.editReply(
        "Ainda não existem dados de mercado para esse item."
      );
    }

    const embed = new EmbedBuilder()
      .setTitle(record.itemName || `Item ${itemId}`)
      .setColor(0x2ecc71)
      .addFields(
        { name: "Menor preço", value: formatPrice(record.lowestPrice), inline: true },
        { name: "Mediana", value: formatPrice(record.medianPrice), inline: true },
        { name: "Média", value: formatPrice(record.averagePrice), inline: true },
        { name: "Anúncios", value: String(record.listingCount ?? 0), inline: true },
        { name: "Quantidade", value: String(record.totalQuantity ?? 0), inline: true },
        {
          name: "Recolhido em",
          value: `${new Date(record.collectedAt).toLocaleString("pt-PT", {
            timeZone: "UTC"
          })} UTC`,
          inline: false
        }
      )
      .setFooter({ text: `TORN item ID: ${itemId}` });

    return interaction.editReply({ embeds: [embed] });
  }
};
