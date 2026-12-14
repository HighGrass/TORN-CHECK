// Códigos promocionais (coleção promo_codes, _id = código em maiúsculas).
// { _id, type: 'money'|'plan', amount, plan, months, maxUses, uses, redeemedBy: [discordId], expiresAt|null,
//   createdBy, guildId, createdAt, lastRedeemedAt }
const crypto = require("node:crypto");
const balanceStore = require("../balance/store");
const subs = require("../subscriptions/store");

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 símbolos, sem 0/O/1/I (256 % 32 = 0: sem enviesamento)
const CODE_RE = /^[A-Z0-9][A-Z0-9-]{2,31}$/;

const normalize = (s) => String(s || "").trim().toUpperCase().replace(/\s+/g, "");

function generate() {
  const b = crypto.randomBytes(12);
  const chars = Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

function getCol() {
  const db = balanceStore.getDb();
  if (!db) throw new Error("database not ready");
  return db.collection("promo_codes");
}

/** Cria um código. def: { code?, type, amount?, plan?, months?, maxUses, expiresAt?, createdBy, guildId } */
async function create(def) {
  const col = getCol();
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = def.code || generate();
    try {
      await col.insertOne({
        _id: id, type: def.type, amount: def.amount ?? null, plan: def.plan ?? null, months: def.months ?? null,
        maxUses: def.maxUses, uses: 0, redeemedBy: [], expiresAt: def.expiresAt || null,
        createdBy: def.createdBy, guildId: def.guildId, createdAt: new Date(),
      });
      return { ok: true, code: id };
    } catch (e) {
      if (e && e.code === 11000) { if (def.code) return { error: "exists" }; continue; }
      throw e;
    }
  }
  return { error: "exists" };
}

async function diagnose(col, id, userId, guildId, session) {
  const d = await col.findOne({ _id: id }, { session });
  if (!d || d.guildId !== guildId) return "not_found";
  if (d.redeemedBy.includes(userId)) return "already_used";
  if (d.expiresAt && d.expiresAt <= new Date()) return "expired";
  if (d.uses >= d.maxUses) return "exhausted";
  return "not_found";
}

/**
 * Resgata um código. A "reserva" do código é uma única atualização atómica (nunca passa do limite de usos
 * nem é usada duas vezes pela mesma pessoa, mesmo com pedidos simultâneos). Se a recompensa falhar,
 * a reserva é desfeita. Devolve { ok, type, ... } ou { error }.
 */
function redeem(userId, guildId, raw) {
  const id = normalize(raw);
  if (!CODE_RE.test(id)) return Promise.resolve({ error: "not_found" });
  const col = getCol();

  return subs.withUserLock(userId, () => balanceStore.atomically(async (session) => {
    const now = new Date();
    const code = await col.findOneAndUpdate(
      {
        _id: id, guildId, redeemedBy: { $ne: userId },
        $and: [{ $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] }, { $expr: { $lt: ["$uses", "$maxUses"] } }],
      },
      { $inc: { uses: 1 }, $push: { redeemedBy: userId }, $set: { lastRedeemedAt: now } },
      { returnDocument: "after", session }
    );
    if (!code) return { error: await diagnose(col, id, userId, guildId, session) };

    const undo = () => col.updateOne({ _id: id }, { $inc: { uses: -1 }, $pull: { redeemedBy: userId } }, { session });
    try {
      if (code.type === "money") {
        const p = await balanceStore.credit(session, userId, code.amount, "promo_code", `Promo code ${id}`, `code:${id}`);
        if (!p) { await undo(); return { error: "no_profile" }; }
        return { ok: true, type: "money", code: id, amount: code.amount, balance: p.balance };
      }
      const g = await subs.grant(session, userId, guildId, code.plan, code.months);
      if (g.error) { await undo(); return g; }
      return { ok: true, type: "plan", code: id, plan: code.plan, months: code.months, action: g.action, sub: g.sub };
    } catch (e) {
      await undo().catch(() => {});
      throw e;
    }
  }));
}

/** Escreve no canal de registo (BALANCE_LOG_CHANNEL_ID), se existir. */
async function logLine(client, text) {
  const channelId = (require("../admin/log").channelId() || process.env.BALANCE_LOG_CHANNEL_ID || "").trim();
  if (!channelId) return;
  const ch = await client.channels.fetch(channelId).catch(() => null);
  if (ch) await ch.send({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
}

const mask = (code) => `${code.slice(0, 4)}-****`;

module.exports = { normalize, generate, CODE_RE, create, redeem, logLine, mask };
