// Giveaways (coleção giveaways, _id = id da mensagem). status: open -> drawing -> ended | cancelled
const crypto = require("node:crypto");
const balanceStore = require("../balance/store");
const subs = require("../subscriptions/store");
const { PLANS } = require("../subscriptions/plans");

let col = null;
async function init(db) {
  col = db.collection("giveaways");
  await col.createIndex({ status: 1, endsAt: 1 });
}

const fmt = (n) => Number(n).toLocaleString("en-US");
const prizeText = (g) => g.type === "money" ? `$${fmt(g.amount)}` : `${g.amount} month(s) of ${PLANS[g.type].name}`;

// Quem pode participar. Giveaways antigos, sem "access", continuam a exigir um plano.
const ACCESS = {
  plans: "Economy or Prime members",
  economy: "Economy members only",
  prime: "Prime members only",
  everyone: "all verified members"
};
const accessText = (g) => ACCESS[g.access || "plans"];

// null se pode participar/ganhar; senão a razão. Exige sempre perfil.
async function ineligible(userId, g) {
  if (!(await balanceStore.getProfile(userId))) return "You need a verified profile to enter.";
  const sub = await subs.get(userId);
  const plan = sub && sub.expiresAt > new Date() ? sub.plan : null;
  const access = g.access || "plans";
  if (access !== "everyone" && (!plan || (access !== "plans" && plan !== access))) {
    return `This giveaway is for ${accessText(g)}.`;
  }
  if (g.type !== "money" && plan && PLANS[plan].rank > PLANS[g.type].rank) return "You already have a higher plan than this prize.";
  return null;
}

const create = (g) => col.insertOne({ ...g, status: "open", entries: [], winners: [], paid: [], createdAt: new Date() });
const get = (id) => col.findOne({ _id: id });
const listOpen = () => col.find({ status: "open" }).toArray();
const listDue = (now) => col.find({ $or: [{ status: "open", endsAt: { $lte: now } }, { status: "drawing" }] }).toArray();

async function enter(id, userId) {
  const g = await get(id);
  if (!g || g.status !== "open" || g.endsAt <= new Date()) return { error: "This giveaway has ended." };
  const why = await ineligible(userId, g);
  if (why) return { error: why };
  const r = await col.updateOne({ _id: id, status: "open" }, { $addToSet: { entries: userId } });
  return { already: !r.modifiedCount };
}

// Sorteios automáticos: inscreve quem tem passe elegível e retira quem deixou de o ser.
async function syncAuto(id) {
  const g = await get(id);
  if (!g || !g.auto || g.status !== "open") return g;
  const candidates = new Set([...g.entries, ...(await subs.listActive(g.guildId)).map((s) => s._id)]);
  for (const u of candidates) {
    const ok = !(await ineligible(u, g));
    if (ok !== g.entries.includes(u)) {
      await col.updateOne({ _id: id, status: "open" }, ok ? { $addToSet: { entries: u } } : { $pull: { entries: u } });
    }
  }
  return get(id);
}

async function cancel(id) {
  const r = await col.updateOne({ _id: id, status: "open" }, { $set: { status: "cancelled" } });
  return !!r.modifiedCount;
}

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Paga um vencedor uma única vez, mesmo que o bot reinicie a meio.
const pay = (g, userId) => subs.withUserLock(userId, () => balanceStore.atomically(async (session) => {
  const claim = await col.updateOne({ _id: g._id, paid: { $ne: userId } }, { $addToSet: { paid: userId } }, { session });
  if (!claim.modifiedCount) return;
  const r = g.type === "money"
    ? await balanceStore.credit(session, userId, g.amount, "giveaway", "Giveaway prize", `giveaway:${g._id}`)
    : await subs.grant(session, userId, g.guildId, g.type, g.amount);
  if (!r || r.error) console.error(`[giveaway] ${g._id}: prémio não entregue a ${userId} (${r?.error || "sem perfil"})`);
}));

// Sorteia (só uma vez) e paga. Devolve o giveaway com os vencedores, ou null se não há nada a fazer.
async function draw(id, isMember = async () => true) {
  let g = await syncAuto(id);
  if (!g || (g.status !== "open" && g.status !== "drawing")) return null;
  if (g.status === "open") {
    const eligible = [];
    for (const u of g.entries) if (!(await ineligible(u, g)) && (await isMember(g, u))) eligible.push(u);
    const winners = shuffle(eligible).slice(0, g.winnerCount);
    await col.updateOne({ _id: id, status: "open" }, { $set: { status: "drawing", winners } });
    g = await get(id);
    if (g.status !== "drawing") return null;
  }
  for (const u of g.winners) await pay(g, u);
  return g;
}

const finish = (id) => col.updateOne({ _id: id }, { $set: { status: "ended", endedAt: new Date() } });

module.exports = { init, create, get, listOpen, listDue, enter, cancel, draw, finish, prizeText, accessText, syncAuto };
