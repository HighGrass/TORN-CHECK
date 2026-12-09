const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const { getItemPrice } = require("../queries");

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatPrice(value) {
  return Number.isFinite(value)
    ? `$${Math.round(value).toLocaleString("en-US")}`
    : "Sem dados";
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName("item")
    .setDescription("Pesquisa informações de um item TORN pelo nome.")
    .addStringOption(option =>
      option
        .setName("nome")
        .setDescription("Escreve o nome ou parte do nome do item")
        .setRequired(true)
        .setAutocomplete(true)
    ),

  async autocomplete(interaction, { items }) {
    const focused = interaction.options.getFocused(true);
    if (focused.name !== "nome") return interaction.respond([]);

    const query = focused.value.trim();
    if (!query) return interaction.respond([]);

    const matches = await items
      .find(
        { itemName: { $regex: escapeRegex(query), $options: "i" } },
        { projection: { _id: 0, itemId: 1, itemName: 1 } }
      )
      .sort({ itemName: 1 })
      .limit(25)
      .toArray();

    return interaction.respond(
      matches
        .filter(item => item.itemName && Number.isInteger(Number(item.itemId)))
        .map(item => ({
          name: String(item.itemName).slice(0, 100),
          value: String(item.itemId)
        }))
    );
  },

  async execute(interaction, { items, snapshots }) {
    await interaction.deferReply();

    // The option stores the internal itemId, but the user only selects a name.
    const itemId = Number(interaction.options.getString("nome"));
    if (!Number.isSafeInteger(itemId) || itemId < 1) {
      return interaction.editReply(
        "Não consegui identificar esse item. Escolhe uma opção do autocomplete."
      );
    }

    const record = await getItemPrice(items, snapshots, itemId);
    if (!record) {
      return interaction.editReply(
        "Não encontrei esse item no catálogo. Confirma se a recolha do catálogo já terminou."
      );
    }

    const hasMarketData = Boolean(record.collectedAt);
    const embed = new EmbedBuilder()
      .setTitle(record.itemName || `Item ${itemId}`)
      .setColor(0x2ecc71)
      .addFields(
        { name: "ID", value: String(itemId), inline: true },
        { name: "Categoria", value: record.category || "N/D", inline: true },
        {
          name: "Menor preço",
          value: hasMarketData ? formatPrice(record.lowestPrice) : "Sem dados",
          inline: true
        },
        {
          name: "Preço médio",
          value: hasMarketData ? formatPrice(record.averagePrice) : "Sem dados",
          inline: true
        },
        {
          name: "Preço mediano",
          value: hasMarketData ? formatPrice(record.medianPrice) : "Sem dados",
          inline: true
        },
        {
          name: "Anúncios",
          value: hasMarketData ? String(record.listingCount ?? 0) : "Sem dados",
          inline: true
        },
        {
          name: "Quantidade disponível",
          value: hasMarketData ? String(record.totalQuantity ?? 0) : "Sem dados",
          inline: true
        },
        {
          name: "Última recolha",
          value: hasMarketData
            ? `${new Date(record.collectedAt).toLocaleString("pt-PT", {
                timeZone: "UTC"
              })} UTC`
            : "Ainda não existe recolha de mercado",
          inline: false
        }
      )
      .setFooter({ text: "TORN CHECK • Item Market Database" });

    return interaction.editReply({ embeds: [embed] });
  }
};
