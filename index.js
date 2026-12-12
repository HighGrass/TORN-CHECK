require("dotenv").config();

const { Client, GatewayIntentBits, Partials, MessageFlags, Options } = require("discord.js");
const { MongoClient } = require("mongodb");

const { startFetcher } = require("./src/dataSource");
const loadCommands = require("./src/commands");
const createInteractionHandler = require("./src/handlers/interactionCreate");
const deployCommands = require("./src/handlers/deployCommands");

// ---- Sistema Top / Score / Item (ficheiros em src/) ----
const { startCycle, stopCycle } = require("./src/scheduler");
const { handleButton, MORE_ID, CHART_ID } = require("./src/interactions");
const { clearDealsOnStartup } = require("./src/deals");
const { BOARDS } = require("./src/topBoard");
const { clearChannelMessages } = require("./src/notificationCleanup");
// ---- Sistema de saldo (pagamentos automáticos + perfil por reação) ----
const balanceStore = require("./src/balance/store");
const { startPaymentLoop, stopPaymentLoop } = require("./src/balance/payments");
const { handleReactionAdd } = require("./src/balance/welcome");
// ---- Role Notified ----
const notifyStore = require("./src/notify/notifyStore");
const { handleNotifySelect, SELECT_ID, startNotifyLoop, stopNotifyLoop } = require("./src/notify/notifyRole");
const boardCommands = [
  require("./src/commands/score"),
  require("./src/commands/top"),
  require("./src/commands/item")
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
  } catch { }
}

async function main() {
  const mongo = new MongoClient(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 15000,
    connectTimeoutMS: 15000,
    maxPoolSize: 5
  });
  await mongo.connect();
  console.log("MongoDB connected.");

  const db = mongo.db(process.env.MONGODB_DB || "torn_market");
  const collections = {
    state: db.collection("collector_state"),
    latest: db.collection("market_latest"),
    snapshots: db.collection("market_snapshots")
  };

  await balanceStore.init(db);
  await notifyStore.init(db);

  await collections.latest.createIndex({ itemId: 1 }, { unique: true });
  await collections.snapshots.createIndex({ itemId: 1, collectedAt: -1 });

  // Único ponto de recolha de dados: tudo o resto lê o que ele guarda.
  await startFetcher(collections);

  const commands = loadCommands();
  boardCommands.forEach(cmd => addCommand(commands, cmd));

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessageReactions],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction],
    // O bot não precisa de guardar mensagens antigas em memória
    makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 10 })
  });

  client.once("clientReady", async () => {
    console.log(`Discord bot online as ${client.user.tag}`);
    startPaymentLoop(client); // independente da limpeza dos canais abaixo
    startNotifyLoop(client);
    let cleanupOk = true;
    try {
      // Limpa primeiro os canais de notificações para não misturar mensagens de sessões anteriores.
      for (const [name, { store }] of Object.entries(BOARDS)) {
        const board = store.getBoard();
        if (!board.channelId) continue;
        const channel = await client.channels.fetch(board.channelId).catch(() => null);
        if (channel) {
          const deleted = await clearChannelMessages(channel);
          console.log(`[${name}] ${deleted} mensagem(ns) apagada(s) no arranque.`);
        } else {
          console.warn(`[${name}] Canal configurado não encontrado.`);
        }
        store.saveBoard({ messageId: "", lastUpdate: 0, lastCount: 0 });
      }
      await clearDealsOnStartup(client);
    } catch (error) {
      cleanupOk = false;
      console.error("[notifications] Falha ao limpar canais no arranque:", error);
    }

    // Não publica notificações se a limpeza falhar: evita misturar mensagens antigas.
    if (!cleanupOk) {
      console.error("[notifications] Loops suspensos até a limpeza ser corrigida.");
      return;
    }
    startCycle(client);
  });

  client.on("messageReactionAdd", (reaction, user) =>
    handleReactionAdd(reaction, user).catch(e => console.error("[balance] reaction:", e)));

  const baseHandler = createInteractionHandler({ commands, collections });

  client.on("interactionCreate", async interaction => {
    // Botões do Top/Trends, autocomplete e comandos do sistema Top/Score/Item.
    // Tudo o resto segue para o handler que já tinhas.
    try {
      if (interaction.isStringSelectMenu() && interaction.customId === SELECT_ID) {
        await handleNotifySelect(interaction);
        return;
      }
      if (interaction.isButton() && (interaction.customId.startsWith(MORE_ID) || interaction.customId.startsWith(CHART_ID))) {
        await handleButton(interaction);
        return;
      }
      if (interaction.isModalSubmit() && interaction.customId.startsWith("say:")) {
        await commands.get("say").modal(interaction);
        return;
      }
      if (interaction.isModalSubmit() && interaction.customId.startsWith("boardintro:")) {
        const bname = interaction.customId.slice("boardintro:".length);
        const cmd = boardByName.get(bname) || commands.get(bname); // /trends vai pelo loadCommands
        if (cmd) await cmd.modal(interaction);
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
      if (!interaction.isAutocomplete()) await safeReply(interaction, "❌ Error while running the command.");
      return;
    }

    return baseHandler(interaction);
  });

  await deployCommands(commands);
  await client.login(process.env.DISCORD_TOKEN);

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log("Shutting down...");
    stopCycle();
    stopPaymentLoop();
    stopNotifyLoop();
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
