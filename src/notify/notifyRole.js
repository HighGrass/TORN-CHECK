// Role "Notified": escolha por reação (sempre / só durante o dia / desligar)
// e um único loop que atualiza em lote quem escolheu "só durante o dia".
const store = require("./notifyStore");
const balanceStore = require("../balance/store");
const torn = require("../balance/torn");
const { reject, TORN_DISCORD_INVITE } = require("../balance/welcome");

const CHOICES = { "✅": "always", "☀": "day", "🔕": "off" };
const plain = (e) => (e || "").replace(/️/g, "");

const TICK_MS = 60_000;
const BATCH = 5; // pedidos em paralelo; o discord.js trata do rate limit
let timer = null, stopped = false;

// Reações e loop passam pela mesma fila, para nunca se atropelarem na mesma role.
let queue = Promise.resolve();
const locked = (fn) => (queue = queue.catch(() => {}).then(fn));

function isDay(cfg, date = new Date()) {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: cfg.timezone }).format(date));
  return cfg.start < cfg.end ? h >= cfg.start && h < cfg.end : h >= cfg.start || h < cfg.end;
}

// REST direto: não precisa de carregar os membros nem de intents privilegiadas.
async function setRole(guild, userId, roleId, on) {
  const opts = { user: userId, role: roleId, reason: "Notified role" };
  await (on ? guild.members.addRole(opts) : guild.members.removeRole(opts));
}

async function handleNotifyReaction(reaction, user) {
  if (user.bot) return;
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.message.partial) await reaction.message.fetch();
  } catch { return; }

  const cfg = await store.getConfigByMessage(reaction.message.id);
  if (!cfg) return;
  const choice = CHOICES[plain(reaction.emoji.name)];
  if (!choice) return;
  const guild = reaction.message.guild;

  // Para ativar é preciso estar registado no Torn (desligar é sempre permitido).
  if (choice !== "off") {
    const profile = await balanceStore.getProfile(user.id);
    if (!profile?.tornId) {
      let found;
      try { found = await torn.findByDiscordId(user.id); }
      catch (e) {
        console.error("[notify] Erro ao consultar o Torn:", e.message);
        return reject(reaction, user, "⚠️ I couldn't check your Torn account right now. Please try again in a minute.");
      }
      if (!found) {
        return reject(reaction, user, `❌ You can't get this role yet: your Discord account isn't registered with Torn. Verify yourself in the official Torn Discord, then react again: ${TORN_DISCORD_INVITE}`);
      }
    }
  }

  try {
    await locked(async () => {
      if (choice === "off") {
        await setRole(guild, user.id, cfg.roleId, false);
        await store.removeSubscriber(guild.id, user.id);
      } else {
        // grava primeiro: se a role falhar, a escolha não se perde
        await store.saveSubscriber(guild.id, user.id, choice);
        await setRole(guild, user.id, cfg.roleId, choice === "always" || isDay(cfg));
      }
    });
  } catch (e) {
    console.error("[notify] Não consegui atualizar a role:", e.message);
    return reject(reaction, user, "⚠️ I couldn't update your role. Please try again or ask a moderator.");
  }

  // Só fica marcada a escolha atual (assim pode voltar a escolher as outras).
  for (const r of reaction.message.reactions.cache.values()) {
    const name = plain(r.emoji.name);
    if (CHOICES[name] && name !== plain(reaction.emoji.name)) await r.users.remove(user.id).catch(() => {});
  }

  const text = choice === "off" ? "🔕 You will no longer have the Notified role."
    : choice === "always" ? "✅ You now have the Notified role at all times."
    : `☀️ You'll have the Notified role from ${cfg.start}:00 to ${cfg.end}:00 (${cfg.timezone}).`;
  await user.send(text).catch(() => {});
}

// Só trabalha quando muda de dia para noite (ou o contrário): uma consulta e um loop.
async function syncGuild(client, guildId) {
  const cfg = await store.getConfig(guildId);
  if (!cfg) return;
  const on = isDay(cfg);
  if (cfg.applied === on) return;

  const guild = await client.guilds.fetch(guildId);
  const users = await store.daySubscribers(guildId);
  const gone = [];
  let failed = 0;
  for (let i = 0; i < users.length; i += BATCH) {
    await Promise.all(users.slice(i, i + BATCH).map(async ({ userId }) => {
      try { await setRole(guild, userId, cfg.roleId, on); }
      catch (e) {
        if (e.code === 10007 || e.code === 10013) gone.push(userId); // saiu do servidor
        else { failed++; console.error(`[notify] ${userId}:`, e.message); }
      }
    }));
  }
  if (gone.length) await store.removeSubscribers(guildId, gone);
  if (!failed) await store.setApplied(guildId, on); // com falhas, tenta de novo no próximo minuto
  console.log(`[notify] Role ${on ? "dada" : "retirada"}: ${users.length - gone.length - failed} ok, ${failed} falhas.`);
}

function startNotifyLoop(client) {
  stopped = false;
  const tick = async () => {
    try {
      for (const { _id } of await store.listConfigs()) {
        await locked(() => syncGuild(client, _id)).catch((e) => console.error("[notify] sync:", e.message));
      }
    } catch (e) { console.error("[notify] loop:", e.message); }
    if (!stopped) timer = setTimeout(tick, TICK_MS);
  };
  timer = setTimeout(tick, 3000);
}

function stopNotifyLoop() { stopped = true; if (timer) clearTimeout(timer); }

module.exports = { handleNotifyReaction, startNotifyLoop, stopNotifyLoop, syncGuild, isDay };
