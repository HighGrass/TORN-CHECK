const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const { getItemHistory } = require("../queries");
const { searchItems } = require("../dataSource");
const { COLS, PRICES, bucketize, render } = require("../chart");

const DAY = 86400000;

const money = v => `$${Math.round(v).toLocaleString("en-US")}`;
const pct = v => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const day = t => new Date(t).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });

function buildHistory(rows, metric, days, now = Date.now()) {
  const from = now - days * DAY;
  const prices = bucketize(rows, metric, from, now);
  const known = prices.filter(v => v != null);
  if (!known.length) return null;

  const first = known[0], last = known[known.length - 1];
  const avg = known.reduce((a, b) => a + b, 0) / known.length;
  const min = Math.min(...known), max = Math.max(...known);
  const hours = days * 24 / COLS;

  const text = [
    `**${money(last)}** now · **${pct((last / first - 1) * 100)}** in the period · **${pct((last / avg - 1) * 100)}** vs average`,
    "",
    render(rows, { shape: "full", days, price: metric }, now),
    "",
    `${day(from)} ⟶ ${day(now)} · each column = ${hours >= 24 ? `${+(hours / 24).toFixed(1)} days` : `${hours}h`}`,
    "🟩 up · 🟥 down · 🟨 stable (±1%) · ⬜ no data",
  ].join("\n");

  return new EmbedBuilder()
    .setColor(last > first * 1.01 ? 0x2ecc71 : last < first * 0.99 ? 0xe74c3c : 0xf1c40f)
    .setDescription(text)
    .addFields(
      { name: "Min", value: money(min), inline: true },
      { name: "Average", value: money(avg), inline: true },
      { name: "Max", value: money(max), inline: true }
    )
    .setFooter({ text: `${rows.length} records` });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName("history")
    .setDescription("Price and stock chart of an item.")
    .addStringOption(option =>
      option.setName("item").setDescription("Item name or ID").setRequired(true).setAutocomplete(true))
    .addIntegerOption(option =>
      option.setName("period").setDescription("Default: 7 days")
        .addChoices(...[3, 7, 14, 30].map(d => ({ name: `${d} days`, value: d }))))
    .addStringOption(option =>
      option.setName("price").setDescription("Default: lowest price")
        .addChoices(...Object.entries(PRICES).map(([value, name]) => ({ name, value })))),

  async autocomplete(interaction) {
    const list = searchItems(interaction.options.getFocused(), 25);
    await interaction.respond(list.map(x => ({ name: `${x.name} (${x.id})`.slice(0, 100), value: String(x.id) })));
  },

  async execute(interaction, { snapshots }) {
    await interaction.deferReply();

    const query = interaction.options.getString("item").trim();
    const itemId = /^\d+$/.test(query) ? Number(query) : searchItems(query, 1)[0]?.id;
    if (!itemId) return interaction.editReply("Item not found. Pick a suggestion or use the ID.");

    const days = interaction.options.getInteger("period") || 7;
    const metric = interaction.options.getString("price") || "lowestPrice";
    const rows = await getItemHistory(snapshots, itemId, new Date(Date.now() - days * DAY));
    const embed = rows.length && buildHistory(rows, metric, days);

    if (!embed) return interaction.editReply("No history for that item in this period yet.");

    embed.setTitle(`History: ${rows[rows.length - 1].itemName || `Item ${itemId}`}`);
    return interaction.editReply({ embeds: [embed] });
  },

  buildHistory
};
