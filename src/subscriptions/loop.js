// Job de expiração: remove as roles de planos expirados e volta a tentar roles que falharam ao dar.
// Corre 3s depois do arranque (apanha expirações ocorridas com o bot offline) e depois todos os minutos.
const store = require("./store");
const roles = require("./roles");
const { PLANS } = require("./plans");

const TICK_MS = 60_000;
let timer = null, stopped = false;

async function logLine(client, text) {
  const channelId = (require("../admin/log").channelId() || process.env.BALANCE_LOG_CHANNEL_ID || "").trim();
  if (!channelId) return;
  const ch = await client.channels.fetch(channelId).catch(() => null);
  if (ch) await ch.send({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
}

async function expireOne(client, candidate) {
  await store.withUserLock(candidate._id, async () => {
    const sub = await store.get(candidate._id); // lê de novo: pode ter renovado entretanto
    if (!sub || sub.expiresAt > new Date()) return;
    try {
      const guild = await client.guilds.fetch(sub.guildId);
      await roles.removeAllPlanRoles(guild, sub.discordId);
    } catch (e) {
      if (!roles.isGone(e)) throw e; // se saiu do servidor, só apaga a subscrição
    }
    await store.remove(sub._id);
    console.log(`[plans] ${sub.plan} expirou para ${sub.discordId}.`);
    await logLine(client, `⌛ **${PLANS[sub.plan].name}** plan of <@${sub.discordId}> expired. Role removed.`);
    const user = await client.users.fetch(sub.discordId).catch(() => null);
    if (user) await user.send(`Your **${PLANS[sub.plan].name}** plan has expired. Use \`/plan buy\` to renew it.`).catch(() => {});
  });
}

async function retryRole(client, candidate) {
  await store.withUserLock(candidate._id, async () => {
    const sub = await store.get(candidate._id);
    if (!sub || sub.roleApplied || sub.expiresAt <= new Date()) return;
    try {
      const guild = await client.guilds.fetch(sub.guildId);
      await roles.applyPlanRole(guild, sub.discordId, sub.plan);
    } catch (e) {
      if (!roles.isGone(e)) throw e;
    }
    await store.markRoleApplied(sub._id, sub.plan);
  });
}

async function tick(client) {
  const now = new Date();
  for (const sub of await store.listExpired(now)) {
    await expireOne(client, sub).catch((e) => console.error(`[plans] expire ${sub._id}:`, e.message));
  }
  for (const sub of await store.listPendingRoles(now)) {
    await retryRole(client, sub).catch((e) => console.error(`[plans] role retry ${sub._id}:`, e.message));
  }
}

function startPlanLoop(client) {
  stopped = false;
  const run = async () => {
    try { await tick(client); } catch (e) { console.error("[plans] loop:", e.message); }
    if (!stopped) timer = setTimeout(run, TICK_MS);
  };
  timer = setTimeout(run, 3000);
  console.log("[plans] Expiração de planos ativa (a cada 60s).");
}

function stopPlanLoop() { stopped = true; if (timer) clearTimeout(timer); }

module.exports = { startPlanLoop, stopPlanLoop };
