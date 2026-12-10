require("dotenv").config();

const { Client, GatewayIntentBits, MessageFlags } = require("discord.js");
const { MongoClient } = require("mongodb");

const { collectAllItems } = require("./src/collector");
const loadCommands = require("./src/commands");
const createInteractionHandler = require("./src/handlers/interactionCreate");
const deployCommands = require("./src/handlers/deployCommands");

// ---- Sistema Top / Score / Item (ficheiros em src/board/) ----
const { startTopLoop } = require("./src/board/scheduler");
const { handleButton } = require("./src/board/interactions");
const boardCommands = [
  require("./src/board/commands/score"),
  require("./src/board/commands/top"),
  require("./src/board/commands/item")
];
const boardByName = new Map(boardCommands.map(c => [c.data.name, c]));

const REQUIRED_ENV = [
  "DISCORD_TOKEN",
  "DISCORD_CLIENT_ID",
  "TORN_API_KEY",
  "MONGODB_URI"
];

for (const name of REQUIRED_ENV) {
  if (!process.env[name]) {
    console.error(`Missing environment variable: ${name}`);
    process.exit(1);
  }
}

// Junta um comando ao que o loadCommands() devolveu (Map/Collection, array ou objeto),
// sem duplicar se já lá estiver. Assim o deployCommands() regista tudo de uma vez.
function addCommand(commands, cmd) {
  const name = cmd.data.name;
  if (commands instanceof Map) {
    if (!commands.has(name)) commands.set(name, cmd);
  } else if (Array.isArray(commands)) {
    if (!commands.some(c => c && c.data && c.data.name === name)) commands.push(cmd);
  } else if (commands && typeof commands === "object") {
    if (!commands[name]) commands[name] = cmd;
  }
}

async function safeReply(interaction, content) {
  const msg = { content, flags: MessageFlags.Ephemeral };
  try {
    if (interaction.replied || interaction.deferred) await interaction.followUp(msg);
    else await interaction.reply(msg);
  } catch {}
}

async function main() {
  const mongo = new MongoClient(process.env.MONGODB_URI);
  await mongo.connect();
  console.log("MongoDB connected.");

  const db = mongo.db(process.env.MONGODB_DB || "torn_market");
  const collections = {
    items: db.collection("items"),
    snapshots: db.collection("market_snapshots"),
    state: db.collection("collector_state")
  };

  await Promise.all([
    collections.items.createIndex({ itemId: 1 }, { unique: true }),
    collections.items.createIndex({ itemName: 1 }),
    collections.snapshots.createIndex({ itemId: 1, collectedAt: -1 }),
    collections.snapshots.createIndex({ collectedAt: -1 })
  ]);

  const commands = loadCommands();
  boardCommands.forEach(cmd => addCommand(commands, cmd));

  const client = new Client({
    intents: [GatewayIntentBits.Guilds]
  });

  let topInterval = null;
  client.once("clientReady", () => {
    console.log(`Discord bot online as ${client.user.tag}`);
    // Atualiza o Top de 60 em 60 s (o canal escolhe-se com /top channel).
    topInterval = startTopLoop(client);
  });

  const baseHandler = createInteractionHandler({ commands, collections });

  client.on("interactionCreate", async interaction => {
    // Botões do Top, autocomplete e comandos do sistema Top/Score/Item.
    // Tudo o resto segue para o handler que já tinhas.
    try {
      if (interaction.isButton() && interaction.customId.startsWith("tmcd:")) {
        await handleButton(interaction);
        return;
      }
      if (interaction.isAutocomplete() && boardByName.has(interaction.commandName)) {
        const cmd = boardByName.get(interaction.commandName);
        if (cmd.autocomplete) await cmd.autocomplete(interaction);
        return;
      }
      if (interaction.isChatInputCommand() && boardByName.has(interaction.commandName)) {
        await boardByName.get(interaction.commandName).execute(interaction);
        return;
      }
    } catch (error) {
      console.error("Board interaction failed:", error);
      if (!interaction.isAutocomplete()) await safeReply(interaction, "❌ Erro ao executar o comando.");
      return;
    }

    return baseHandler(interaction);
  });

  await deployCommands(commands);
  await client.login(process.env.DISCORD_TOKEN);

  // Avoid overlapping full catalogue scans.
  let collectorRunning = false;

  const runCollector = async () => {
    if (collectorRunning) {
      console.warn("Collector skipped: a previous scan is still running.");
      return;
    }

    collectorRunning = true;
    try {
      await collectAllItems(collections);
    } catch (error) {
      console.error("Collector cycle failed:", error);
    } finally {
      collectorRunning = false;
    }
  };

  void runCollector();

  const intervalMinutes = Math.max(
    10,
    Number(process.env.SCAN_INTERVAL_MINUTES || 360)
  );
  const interval = setInterval(runCollector, intervalMinutes * 60 * 1000);

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log("Shutting down...");
    clearInterval(interval);
    if (topInterval) clearInterval(topInterval);
    await client.destroy();
    await mongo.close();
    process.exit(0);
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch(error => {
  console.error("Fatal startup error:", error);
  process.exit(1);
});
