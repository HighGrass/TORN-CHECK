// Coleção: subscriptions (_id = discordId). Um utilizador tem no máximo uma subscrição ativa.
// { discordId, guildId, plan, startedAt, expiresAt, roleApplied, updatedAt }
const balanceStore = require("../balance/store");
const { PLANS, PERIOD_MS } = require("./plans");

let col = null, cfgCol = null;

async function init(db) {
  col = db.collection("subscriptions");
  cfgCol = db.collection("plans_config"); // _id = guildId (mensagem de compra)
  await cfgCol.createIndex({ messageId: 1 });
  await col.createIndex({ expiresAt: 1 });
  await col.createIndex({ roleApplied: 1 });
}

// Fila por utilizador: compras, expirações e sincronização de roles nunca se atropelam.
const chains = new Map();
function withUserLock(userId, fn) {
  const prev = chains.get(userId) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  chains.set(userId, next);
  next.finally(() => { if (chains.get(userId) === next) chains.delete(userId); }).catch(() => {});
  return next;
}

const saveConfig = (guildId, cfg) => cfgCol.updateOne({ _id: guildId }, { $set: { ...cfg, guildId } }, { upsert: true });
const getGuildConfig = (guildId) => cfgCol.findOne({ _id: guildId });
const getConfigByMessage = (messageId) => cfgCol.findOne({ messageId });

const get = (discordId) => col.findOne({ _id: discordId });

// Compra/renovação/upgrade. Tudo (débito + subscrição + ledger) numa transação.
// Devolve { ok, action, sub, oldPlan, balance } ou { error, ... }
function purchase(discordId, guildId, planKey) {
  return withUserLock(discordId, async () => {
    const plan = PLANS[planKey];
    if (!plan) return { error: "invalid_plan" };

    return balanceStore.atomically(async (session) => {
      const now = new Date();
      const profile = await balanceStore.getProfile(discordId);
      if (!profile) return { error: "no_profile" };

      let sub = await col.findOne({ _id: discordId }, { session });
      const active = sub && sub.expiresAt > now;
      const current = active ? PLANS[sub.plan] : null;

      let action, expiresAt, startedAt;
      if (!active) {
        action = "new"; startedAt = now; expiresAt = new Date(now.getTime() + PERIOD_MS);
      } else if (current.key === plan.key) {
        action = "extend"; startedAt = sub.startedAt; expiresAt = new Date(sub.expiresAt.getTime() + PERIOD_MS);
      } else if (plan.rank > current.rank) {
        action = "upgrade"; startedAt = now; expiresAt = new Date(now.getTime() + PERIOD_MS);
      } else {
        return { error: "downgrade_blocked", current: current.key, expiresAt: sub.expiresAt };
      }

      const paid = await balanceStore.debit(session, discordId, plan.price, "purchase", `${plan.name} plan (${action})`, `plan:${plan.key}`);
      if (!paid) return { error: "insufficient", balance: profile.balance, price: plan.price };

      await col.updateOne(
        { _id: discordId },
        { $set: { discordId, guildId, plan: plan.key, startedAt, expiresAt, roleApplied: false, updatedAt: now } },
        { upsert: true, session }
      );
      sub = await col.findOne({ _id: discordId }, { session });
      return { ok: true, action, sub, oldPlan: active ? current.key : null, balance: paid.balance };
    });
  });
}

// Concede `months` meses de um plano sem pagamento (códigos promocionais).
// Mesmas regras da compra: novo, prolongar o mesmo plano, ou subir de plano (começa agora).
// Deve correr dentro de withUserLock + atomically. Devolve { ok, action, sub, oldPlan } ou { error }.
async function grant(session, discordId, guildId, planKey, months) {
  if (!col) throw new Error("subscriptions not initialised");
  const plan = PLANS[planKey];
  if (!plan) return { error: "invalid_plan" };

  const now = new Date();
  const length = months * PERIOD_MS;
  const before = await col.findOne({ _id: discordId }, { session });
  const active = before && before.expiresAt > now;
  const current = active ? PLANS[before.plan] : null;

  let action, startedAt, expiresAt;
  if (!active) {
    action = "new"; startedAt = now; expiresAt = new Date(now.getTime() + length);
  } else if (current.key === plan.key) {
    action = "extend"; startedAt = before.startedAt; expiresAt = new Date(before.expiresAt.getTime() + length);
  } else if (plan.rank > current.rank) {
    action = "upgrade"; startedAt = now; expiresAt = new Date(now.getTime() + length);
  } else {
    return { error: "downgrade_blocked", current: current.key, expiresAt: before.expiresAt };
  }

  await col.updateOne(
    { _id: discordId },
    { $set: { discordId, guildId, plan: plan.key, startedAt, expiresAt, roleApplied: false, updatedAt: now } },
    { upsert: true, session }
  );
  const sub = await col.findOne({ _id: discordId }, { session });
  return { ok: true, action, sub, oldPlan: active ? current.key : null };
}

// Definição manual por um moderador (/planadmin): sem pagamento e permite descer de plano.
const set = (discordId, guildId, plan, expiresAt) => col.updateOne(
  { _id: discordId },
  { $set: { discordId, guildId, plan, expiresAt, roleApplied: false, updatedAt: new Date() }, $setOnInsert: { startedAt: new Date() } },
  { upsert: true }
);

const isReady = () => !!col;

const markRoleApplied = (discordId, plan) =>
  col.updateOne({ _id: discordId, plan }, { $set: { roleApplied: true } });
const markRolePending = (discordId) => col.updateOne({ _id: discordId }, { $set: { roleApplied: false } });
const listExpired = (now) => col.find({ expiresAt: { $lte: now } }).toArray();
const listPendingRoles = (now) => col.find({ roleApplied: false, expiresAt: { $gt: now } }).toArray();
const listActive = (guildId) => col.find({ guildId, expiresAt: { $gt: new Date() } }).toArray();
const remove = (discordId) => col.deleteOne({ _id: discordId });

module.exports = { init, isReady, grant, saveConfig, getGuildConfig, getConfigByMessage, withUserLock, get, purchase, markRoleApplied, markRolePending, listExpired, listPendingRoles, listActive, remove, set };
