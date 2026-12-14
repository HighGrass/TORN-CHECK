// Camada de dados do sistema de saldo (MongoDB). Único sítio que escreve em saldos.
// Coleções: balance_profiles, balance_payments, balance_ledger, balance_config, balance_state
let db = null;
const col = {};
let txnSupported = true; // passa a false se a BD for standalone (sem replica set)

async function init(database) {
  db = database;
  col.profiles = db.collection("balance_profiles");  // _id = discordId
  col.payments = db.collection("balance_payments");  // _id = id do evento do Torn (idempotência)
  col.ledger = db.collection("balance_ledger");      // histórico de todos os movimentos
  col.config = db.collection("balance_config");      // _id = guildId (mensagem de entrada)
  col.state = db.collection("balance_state");        // cursor do poller

  // tornId único, mas só quando existe (vários perfis podem ter tornId = null)
  await col.profiles.createIndex({ tornId: 1 }, { unique: true, partialFilterExpression: { tornId: { $type: "number" } } });
  await col.payments.createIndex({ tornId: 1, status: 1 });
  await col.ledger.createIndex({ discordId: 1, at: -1 });
  await col.config.createIndex({ messageId: 1 });
}

// Corre fn numa transação Mongo (crédito + registo atómicos). Se a BD não suportar
// transações (standalone), corre sem sessão.
async function atomically(fn) {
  if (!txnSupported) return fn(undefined);
  const session = db.client.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await fn(session); });
    return result;
  } catch (e) {
    if (/Transaction numbers are only allowed|replica set|does not support transactions/i.test(String(e && e.message))) {
      txnSupported = false;
      console.warn("[balance] MongoDB sem transações (standalone): a operar sem atomicidade.");
      return fn(undefined);
    }
    throw e;
  } finally {
    await session.endSession();
  }
}

const getProfile = (discordId) => col.profiles.findOne({ _id: discordId });
const getProfileByTorn = (tornId) => col.profiles.findOne({ tornId });

async function ensureProfile(discordId, guildId) {
  const res = await col.profiles.findOneAndUpdate(
    { _id: discordId },
    { $setOnInsert: { discordId, guildId, tornId: null, tornName: null, balance: 0, createdAt: new Date() } },
    { upsert: true, returnDocument: "after" }
  );
  return res;
}

// Regista um pagamento detetado no Torn. Idempotente: o mesmo evento nunca é creditado duas vezes.
// p = { eventId, tornId|null, tornName, amount, message, timestamp }
async function recordPayment(p) {
  return atomically(async (session) => {
    const opt = { session };
    if (await col.payments.findOne({ _id: p.eventId }, { session, projection: { _id: 1 } })) return { duplicate: true };

    const profile = p.tornId ? await col.profiles.findOne({ tornId: p.tornId }, opt) : null;
    const base = { _id: p.eventId, ...p, createdAt: new Date() };
    delete base.eventId;

    if (!profile) {
      const status = p.tornId ? "unclaimed" : "unidentified"; // unidentified = envio anónimo
      await col.payments.insertOne({ ...base, status }, opt);
      return { status };
    }
    const updated = await col.profiles.findOneAndUpdate(
      { _id: profile._id }, { $inc: { balance: p.amount } }, { returnDocument: "after", session }
    );
    await col.payments.insertOne({ ...base, status: "credited", discordId: profile._id, creditedAt: new Date() }, opt);
    await col.ledger.insertOne({
      discordId: profile._id, type: "deposit", amount: p.amount, balanceAfter: updated.balance,
      ref: p.eventId, note: `Torn payment from ${p.tornName || p.tornId}`, at: new Date()
    }, opt);
    return { status: "credited", discordId: profile._id, balance: updated.balance };
  });
}

// Liga o perfil a um jogador do Torn e credita pagamentos que chegaram antes do registo.
async function linkTorn(discordId, tornId, tornName) {
  return atomically(async (session) => {
    const opt = { session };
    const profile = await col.profiles.findOne({ _id: discordId }, opt);
    if (!profile) return { error: "no_profile" };
    if (profile.tornId && profile.tornId !== tornId) return { error: "already_linked", tornId: profile.tornId };
    const owner = await col.profiles.findOne({ tornId }, opt);
    if (owner && owner._id !== discordId) return { error: "taken" };

    const pending = await col.payments.find({ tornId, status: "unclaimed" }, opt).toArray();
    const claimed = pending.reduce((s, x) => s + x.amount, 0);
    const updated = await col.profiles.findOneAndUpdate(
      { _id: discordId },
      { $set: { tornId, tornName: tornName || profile.tornName || null }, ...(claimed ? { $inc: { balance: claimed } } : {}) },
      { returnDocument: "after", session }
    );
    let running = updated.balance - claimed;
    for (const x of pending) {
      running += x.amount;
      await col.payments.updateOne({ _id: x._id }, { $set: { status: "credited", discordId, creditedAt: new Date() } }, opt);
      await col.ledger.insertOne({ discordId, type: "deposit", amount: x.amount, balanceAfter: running, ref: x._id, note: "Payment received before registration", at: new Date() }, opt);
    }
    return { ok: true, claimed, count: pending.length, balance: updated.balance };
  });
}

async function unlink(discordId) {
  return col.profiles.updateOne({ _id: discordId }, { $set: { tornId: null, tornName: null } });
}

// Ajuste manual de um moderador. type: add | remove | set
async function adjust(discordId, type, amount, by) {
  return atomically(async (session) => {
    const opt = { session };
    const profile = await col.profiles.findOne({ _id: discordId }, opt);
    if (!profile) return { error: "no_profile" };
    let delta, updated;
    if (type === "add") {
      delta = amount;
      updated = await col.profiles.findOneAndUpdate({ _id: discordId }, { $inc: { balance: amount } }, { returnDocument: "after", session });
    } else if (type === "remove") {
      delta = -amount;
      updated = await col.profiles.findOneAndUpdate({ _id: discordId, balance: { $gte: amount } }, { $inc: { balance: -amount } }, { returnDocument: "after", session });
      if (!updated) return { error: "insufficient", balance: profile.balance };
    } else {
      delta = amount - profile.balance;
      updated = await col.profiles.findOneAndUpdate({ _id: discordId }, { $set: { balance: amount } }, { returnDocument: "after", session });
    }
    await col.ledger.insertOne({ discordId, type: `admin_${type}`, amount: delta, balanceAfter: updated.balance, by, note: "Manual adjustment", at: new Date() }, opt);
    return { ok: true, balance: updated.balance };
  });
}

// Débito atómico para compras. Só debita se houver saldo suficiente (nunca fica negativo).
// Deve ser chamado dentro de atomically(). Devolve o perfil atualizado ou null se saldo insuficiente.
async function debit(session, discordId, amount, type, note, ref) {
  const updated = await col.profiles.findOneAndUpdate(
    { _id: discordId, balance: { $gte: amount } },
    { $inc: { balance: -amount } },
    { returnDocument: "after", session }
  );
  if (!updated) return null;
  await col.ledger.insertOne({ discordId, type, amount: -amount, balanceAfter: updated.balance, ref: ref || null, note, at: new Date() }, { session });
  return updated;
}

// Crédito atómico (códigos promocionais). Deve ser chamado dentro de atomically().
// Devolve o perfil atualizado ou null se o perfil não existe.
async function credit(session, discordId, amount, type, note, ref) {
  const updated = await col.profiles.findOneAndUpdate(
    { _id: discordId }, { $inc: { balance: amount } }, { returnDocument: "after", session }
  );
  if (!updated) return null;
  await col.ledger.insertOne({ discordId, type, amount, balanceAfter: updated.balance, ref: ref || null, note, at: new Date() }, { session });
  return updated;
}

const getDb = () => db;

const listUnclaimed = (limit = 15) => col.payments.find({ status: { $in: ["unclaimed", "unidentified"] } }).sort({ timestamp: -1 }).limit(limit).toArray();
const recentLedger = (discordId, limit = 5) => col.ledger.find({ discordId }).sort({ at: -1 }).limit(limit).toArray();

// ---- config da mensagem de entrada ----
const saveWelcome = (guildId, cfg) => col.config.updateOne({ _id: guildId }, { $set: { ...cfg, guildId } }, { upsert: true });
const getWelcomeByGuild = (guildId) => col.config.findOne({ _id: guildId });
const getWelcomeByMessage = (messageId) => col.config.findOne({ messageId });

// ---- cursor do poller ----
async function getCursor() { const d = await col.state.findOne({ _id: "payments" }); return d ? d.cursor : null; }
const setCursor = (cursor) => col.state.updateOne({ _id: "payments" }, { $set: { cursor } }, { upsert: true });

module.exports = {
  init, atomically, debit, credit, getDb, getProfile, getProfileByTorn, ensureProfile, recordPayment, linkTorn, unlink, adjust,
  listUnclaimed, recentLedger, saveWelcome, getWelcomeByGuild, getWelcomeByMessage, getCursor, setCursor
};
