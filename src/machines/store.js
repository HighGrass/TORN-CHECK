// Collection: scan_machines (_id = discordId). Only PURCHASED machines are stored; the Prime one is computed.
// { discordId, guildId, slots: [{ expiresAt }], updatedAt }   (one slot = one machine, 30 days)
// The scan bot reads this collection (read-only) to know each user's request budget.
const balanceStore = require("../balance/store");
const { MACHINE } = require("./plans");

let col = null, cfgCol = null;

async function init(db) {
  col = db.collection("scan_machines");
  cfgCol = db.collection("machine_shop_config"); // _id = guildId (shop message)
  await cfgCol.createIndex({ messageId: 1 });
}

// One queue per user: purchases and renewals never overlap.
const chains = new Map();
function withUserLock(userId, fn) {
  const prev = chains.get(userId) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  chains.set(userId, next);
  next.finally(() => { if (chains.get(userId) === next) chains.delete(userId); }).catch(() => {});
  return next;
}

const saveConfig = (guildId, cfg) => cfgCol.updateOne({ _id: guildId }, { $set: { ...cfg, guildId } }, { upsert: true });
const getConfigByMessage = (messageId) => cfgCol.findOne({ messageId });

const get = (discordId) => col.findOne({ _id: discordId });
const activeSlots = (doc, now = new Date()) => ((doc && doc.slots) || []).filter((s) => s.expiresAt > now);

/** Total machines in use: Prime one + purchased active ones, never above the max. */
const totalOf = (doc, included, now = new Date()) => Math.min(MACHINE.max, included + activeSlots(doc, now).length);

/** Buy `qty` new machines (30 days each). `included` = machines the plan already gives (0 or 1). */
function buy(discordId, guildId, qty, included) {
  return withUserLock(discordId, () => balanceStore.atomically(async (session) => {
    const now = new Date();
    const profile = await balanceStore.getProfile(discordId);
    if (!profile) return { error: "no_profile" };
    const doc = await col.findOne({ _id: discordId }, { session });
    const active = activeSlots(doc, now);
    const room = MACHINE.max - included - active.length;
    if (room <= 0) return { error: "max", have: included + active.length };
    if (qty > room) return { error: "room", room };

    const cost = qty * MACHINE.price;
    const paid = await balanceStore.debit(session, discordId, cost, "purchase", `Scan Machine x${qty}`, `machine:buy:${qty}`);
    if (!paid) return { error: "insufficient", balance: profile.balance, price: cost };

    const added = Array.from({ length: qty }, () => ({ expiresAt: new Date(now.getTime() + MACHINE.periodMs) }));
    const slots = [...active, ...added];
    await col.updateOne({ _id: discordId }, { $set: { discordId, guildId, slots, updatedAt: now } }, { upsert: true, session });
    return { ok: true, action: "buy", qty, cost, slots, included, balance: paid.balance };
  }));
}

/** +30 days on EVERY active purchased machine (price = machines x 300k). */
function renew(discordId, guildId, included) {
  return withUserLock(discordId, () => balanceStore.atomically(async (session) => {
    const now = new Date();
    const profile = await balanceStore.getProfile(discordId);
    if (!profile) return { error: "no_profile" };
    const doc = await col.findOne({ _id: discordId }, { session });
    const active = activeSlots(doc, now);
    if (!active.length) return { error: "none" };

    const cost = active.length * MACHINE.price;
    const paid = await balanceStore.debit(session, discordId, cost, "purchase", `Scan Machine renewal x${active.length}`, `machine:renew:${active.length}`);
    if (!paid) return { error: "insufficient", balance: profile.balance, price: cost };

    const slots = active.map((s) => ({ expiresAt: new Date(s.expiresAt.getTime() + MACHINE.periodMs) }));
    await col.updateOne({ _id: discordId }, { $set: { slots, updatedAt: now } }, { session });
    return { ok: true, action: "renew", qty: active.length, cost, slots, included, balance: paid.balance };
  }));
}

module.exports = { init, get, activeSlots, totalOf, buy, renew, saveConfig, getConfigByMessage };
