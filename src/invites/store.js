// Convites. Coleções: invites (_id = discordId do convidado), invite_stats (_id = discordId de quem convidou)
// Um convidado só conta uma vez na vida, e só depois de se verificar.
const balanceStore = require("../balance/store");
const subs = require("../subscriptions/store");

const PER_REWARD = 5;          // convidados verificados por recompensa
const REWARD_PLAN = "prime";
const REWARD_MONTHS = 1;

let invites = null, stats = null;

async function init(db) {
  invites = db.collection("invites");
  stats = db.collection("invite_stats");
  await invites.createIndex({ inviterId: 1, status: 1 });
}

// Guarda quem convidou. O primeiro registo ganha: sair e voltar a entrar não muda nada.
async function recordJoin(inviteeId, inviterId, guildId) {
  if (inviteeId === inviterId) return;
  if (await balanceStore.getProfile(inviteeId)) return; // já se tinha verificado antes
  await invites.updateOne(
    { _id: inviteeId },
    { $setOnInsert: { inviterId, guildId, status: "pending", joinedAt: new Date() } },
    { upsert: true }
  );
}

// Chamado quando o convidado se verifica. Devolve null se não houver nada a contar.
async function creditInvite(inviteeId) {
  const invite = await invites.findOne({ _id: inviteeId, status: "pending" });
  if (!invite) return null;
  const { inviterId, guildId } = invite;

  return subs.withUserLock(inviterId, () => balanceStore.atomically(async (session) => {
    const claimed = await invites.updateOne(
      { _id: inviteeId, status: "pending" },
      { $set: { status: "counted", countedAt: new Date() } },
      { session }
    );
    if (!claimed.modifiedCount) return null;

    const s = await stats.findOneAndUpdate(
      { _id: inviterId }, { $inc: { count: 1 } }, { upsert: true, returnDocument: "after", session }
    );
    const due = Math.floor(s.count / PER_REWARD) - (s.rewards || 0);
    let reward = null;
    if (due > 0) {
      const r = await subs.grant(session, inviterId, guildId, REWARD_PLAN, due * REWARD_MONTHS);
      if (r.ok) {
        await stats.updateOne({ _id: inviterId }, { $inc: { rewards: due } }, { session });
        reward = { months: due * REWARD_MONTHS, expiresAt: r.sub.expiresAt };
      }
    }
    return { inviterId, count: s.count, reward };
  }));
}

async function getSummary(discordId) {
  const s = await stats.findOne({ _id: discordId });
  const count = s?.count || 0;
  return {
    count,
    rewards: s?.rewards || 0,
    progress: count % PER_REWARD,
    pending: await invites.countDocuments({ inviterId: discordId, status: "pending" })
  };
}

module.exports = { init, recordJoin, creditInvite, getSummary, PER_REWARD };
