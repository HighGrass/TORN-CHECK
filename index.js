require("dotenv").config();

const { Client, GatewayIntentBits } = require("discord.js");
const { MongoClient } = require("mongodb");

const { collectAllItems } = require("./src/collector");
const loadCommands = require("./src/commands");
const createInteractionHandler = require("./src/handlers/interactionCreate");
const deployCommands = require("./src/handlers/deployCommands");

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
  const client = new Client({
    intents: [GatewayIntentBits.Guilds]
  });

  client.once("clientReady", () => {
    console.log(`Discord bot online as ${client.user.tag}`);
  });

  client.on(
    "interactionCreate",
    createInteractionHandler({ commands, collections })
  );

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
