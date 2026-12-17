// Canais de voz só para mostrar valores, atualizados de 5 em 5 minutos.
// (O Discord só permite mudar o nome de um canal 2 vezes em cada 10 minutos.)
const { ChannelType, PermissionFlagsBits } = require("discord.js");
const deals = require("../deals");
const collectorStatus = require("./collectorStatus");

const TICK_MS = 5 * 60_000 + 10_000; // mínimo seguro
const label = (key, value) => `${key === "total-deals" ? "deals found" : key.replace("-", " ")}: ${value.toLocaleString("en-US")}`;
let db = null, timer = null, stopped = false;
const init = (database) => { db = database; }; // coleções: stats_config (_id = guildId), stats_deals

// Cada oferta conta uma única vez, mesmo que seja publicada nos dois canais ou de novo após reiniciar.
function recordDeal(r) {
  if (!db) return;
  const id = [r.it.id, r.o.source, r.o.price, r.o.who || ""].join(":");
  db.collection("stats_deals").updateOne({ _id: id }, { $setOnInsert: { at: new Date() } }, { upsert: true })
    .catch((e) => console.error("[stats]", e.message));
}

// Conta as propostas que estão MESMO no canal (o registo interno pode ter entradas já sem mensagem).
async function published(guild, feed, minScore = 0) {
  const { channelId, deals: saved } = deals.getState(feed);
  const scores = new Map(Object.values(saved).map((d) => [d.messageId, d.score]));
  if (!channelId) return 0;
  const channel = await guild.client.channels.fetch(channelId);
  const messages = await channel.messages.fetch({ limit: 100, cache: false });
  return [...messages.values()].filter((m) =>
    m.author.id === guild.client.user.id && m.embeds[0]?.footer?.text?.startsWith("Item #") &&
    (!minScore || scores.get(m.id) >= minScore)).length;
}

async function values(guild) {
  const guildId = guild.id;
  // O canal Prime também mostra as hot: só conta como prime o que está acima do teto do canal hot.
  const primeMin = deals.getState("all").ceiling || 70;
  return {
    "traders": await db.collection("balance_profiles").countDocuments({}),
    "active-plans": await db.collection("subscriptions").countDocuments({ guildId, expiresAt: { $gt: new Date() } }),
    "total-deals": await db.collection("stats_deals").countDocuments({}),
    "hot-deals": await published(guild, "all"),
    "prime-deals": await published(guild, "top", primeMin)
  };
}

async function update(guild) {
  const cfg = await db.collection("stats_config").findOne({ _id: guild.id });
  if (!cfg) return;
  const current = await values(guild);
  console.log(`[stats] contagem: ${Object.entries(current).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  for (const [key, value] of Object.entries(current)) {
    if (!cfg.channels[key]) continue;
    const channel = await guild.channels.fetch(cfg.channels[key]).catch(() => null);
    const name = label(key, value);
    if (channel && channel.name !== name) {
      await channel.setName(name).catch((e) => console.error(`[stats] ${key}:`, e.message));
    }
  }
}

// Cria os canais que faltam (ninguém consegue entrar neles) e atualiza-os.
async function setup(guild) {
  const col = db.collection("stats_config");
  const channels = (await col.findOne({ _id: guild.id }))?.channels || {};
  for (const [key, value] of Object.entries(await values(guild))) {
    if (channels[key] && await guild.channels.fetch(channels[key]).catch(() => null)) continue;
    const channel = await guild.channels.create({
      name: label(key, value),
      type: ChannelType.GuildVoice,
      permissionOverwrites: [
        { id: guild.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.ManageChannels] },
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.Connect] }
      ]
    });
    channels[key] = channel.id;
    await col.updateOne({ _id: guild.id }, { $set: { channels } }, { upsert: true }); // guarda já
  }
  // Não espera pelas renomeações: o Discord pode atrasá-las vários minutos.
  update(guild).catch((e) => console.error("[stats]", e.message));
  return values(guild);
}

function startStatsLoop(client) {
  stopped = false;
  const tick = async () => {
    for (const guild of client.guilds.cache.values()) {
      // primeiro a mensagem do coletor: as renomeações de canais podem demorar minutos e não a devem atrasar
      await collectorStatus.update(guild).catch((e) => console.error("[collector-status]", e.message));
      await update(guild).catch((e) => console.error("[stats]", e.message));
    }
    if (!stopped) timer = setTimeout(tick, TICK_MS);
  };
  // primeira atualização depois de os canais de propostas voltarem a encher
  timer = setTimeout(tick, 2 * 60_000);
}
const stopStatsLoop = () => { stopped = true; if (timer) clearTimeout(timer); };

module.exports = { init, recordDeal, values, setup, update, startStatsLoop, stopStatsLoop };
