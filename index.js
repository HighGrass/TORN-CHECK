require("dotenv").config();

const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const { MongoClient } = require("mongodb");
const { collectAllItems, getCollectionStatus } = require("./src/collector");
const { getItemPrice, getItemHistory } = require("./src/queries");

const required = ["DISCORD_TOKEN", "DISCORD_CLIENT_ID", "TORN_API_KEY", "MONGODB_URI"];
for (const name of required) {
  if (!process.env[name]) {
    console.error(`Missing environment variable: ${name}`);
    process.exit(1);
  }
}

const commands = [
  new SlashCommandBuilder()
    .setName("preco")
    .setDescription("Consulta o último registo de mercado de um item TORN.")
    .addIntegerOption(o => o.setName("item_id").setDescription("ID do item").setRequired(true).setMinValue(1)),
  new SlashCommandBuilder()
    .setName("historico")
    .setDescription("Consulta os últimos registos guardados de um item.")
    .addIntegerOption(o => o.setName("item_id").setDescription("ID do item").setRequired(true).setMinValue(1))
    .addIntegerOption(o => o.setName("limite").setDescription("Número de registos (máximo 20)").setMinValue(1).setMaxValue(20)),
  new SlashCommandBuilder()
    .setName("coletor")
    .setDescription("Mostra o estado da recolha automática.")
].map(c => c.toJSON());

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const route = process.env.DISCORD_GUILD_ID
    ? Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID, process.env.DISCORD_GUILD_ID)
    : Routes.applicationCommands(process.env.DISCORD_CLIENT_ID);
  await rest.put(route, { body: commands });
  console.log("Discord slash commands registered.");
}

async function main() {
  const mongo = new MongoClient(process.env.MONGODB_URI);
  await mongo.connect();
  const db = mongo.db(process.env.MONGODB_DB || "torn_market");
  const items = db.collection("items");
  const snapshots = db.collection("market_snapshots");
  const state = db.collection("collector_state");

  await Promise.all([
    items.createIndex({ itemId: 1 }, { unique: true }),
    snapshots.createIndex({ itemId: 1, collectedAt: -1 }),
    snapshots.createIndex({ collectedAt: -1 })
  ]);

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  client.once("ready", () => {
    console.log(`Discord bot online as ${client.user.tag}`);
  });

  client.on("interactionCreate", async interaction => {
    if (!interaction.isChatInputCommand()) return;
    try {
      if (interaction.commandName === "preco") {
        await interaction.deferReply();
        const itemId = interaction.options.getInteger("item_id");
        const record = await getItemPrice(items, snapshots, itemId);
        if (!record) return interaction.editReply("Ainda não existem dados para esse item.");
        const embed = new EmbedBuilder()
          .setTitle(record.itemName || `Item ${itemId}`)
          .setColor(0x2ecc71)
          .addFields(
            { name: "Menor preço", value: format(record.lowestPrice), inline: true },
            { name: "Mediana", value: format(record.medianPrice), inline: true },
            { name: "Média", value: format(record.averagePrice), inline: true },
            { name: "Anúncios", value: String(record.listingCount ?? 0), inline: true },
            { name: "Quantidade", value: String(record.totalQuantity ?? 0), inline: true },
            { name: "Recolhido em", value: new Date(record.collectedAt).toLocaleString("pt-PT", { timeZone: "UTC" }) + " UTC", inline: false }
          )
          .setFooter({ text: `TORN item ID: ${itemId}` });
        return interaction.editReply({ embeds: [embed] });
      }

      if (interaction.commandName === "historico") {
        await interaction.deferReply();
        const itemId = interaction.options.getInteger("item_id");
        const limit = interaction.options.getInteger("limite") || 10;
        const rows = await getItemHistory(snapshots, itemId, limit);
        if (!rows.length) return interaction.editReply("Ainda não existe histórico para esse item.");
        const name = rows[0].itemName || `Item ${itemId}`;
        const lines = rows.map(r => {
          const date = new Date(r.collectedAt).toLocaleString("pt-PT", { timeZone: "UTC" });
          return `\`${date} UTC\` — menor: **${format(r.lowestPrice)}** | mediana: **${format(r.medianPrice)}**`;
        });
        return interaction.editReply({ embeds: [new EmbedBuilder().setTitle(`Histórico: ${name}`).setDescription(lines.join("\n")).setColor(0x3498db)] });
      }

      if (interaction.commandName === "coletor") {
        const s = await getCollectionStatus(state);
        const text = s
          ? `Estado: **${s.status || "desconhecido"}**\nInício: ${s.startedAt ? new Date(s.startedAt).toISOString() : "—"}\nÚltima conclusão: ${s.lastCompletedAt ? new Date(s.lastCompletedAt).toISOString() : "—"}\nItens processados no último ciclo: ${s.processed ?? 0}\nErros no último ciclo: ${s.errors ?? 0}\nÚltimo item: ${s.lastItemName || "—"}`
          : "O coletor ainda não publicou o estado.";
        return interaction.reply({ content: text, ephemeral: true });
      }
    } catch (error) {
      console.error("Interaction error:", error);
      const message = "Ocorreu um erro ao consultar a base de dados.";
      if (interaction.deferred || interaction.replied) await interaction.editReply(message).catch(() => {});
      else await interaction.reply({ content: message, ephemeral: true }).catch(() => {});
    }
  });

  await registerCommands();
  await client.login(process.env.DISCORD_TOKEN);

  // The collector is deliberately sequential and rate-limited.
  // It starts after Discord and MongoDB are ready.
  const run = async () => {
    try {
      await collectAllItems({ items, snapshots, state });
    } catch (err) {
      console.error("Collector cycle failed:", err);
    }
  };
  run();
  const interval = Math.max(10, Number(process.env.SCAN_INTERVAL_MINUTES || 360)) * 60 * 1000;
  setInterval(run, interval);

  const shutdown = async () => {
    console.log("Shutting down...");
    await client.destroy();
    await mongo.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

function format(value) {
  return Number.isFinite(value) ? `$${Math.round(value).toLocaleString("en-US")}` : "N/D";
}

main().catch(err => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
