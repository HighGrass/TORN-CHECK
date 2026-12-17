// Publica na BD, só para o userscript, as propostas JÁ PONTUADAS e o acesso de cada jogador.
// O userscript nunca fala com o bot nem com a BD: lê estas coleções através de uma API só de leitura.
//
//   userscript_offers  _id = itemId   { name, at, avg, trend7, stability, offers: [ {score, price, qty, ...} ] }
//   userscript_meta    _id = 'feed'   { at, count, items, ceilings: { free, economy, prime } }
//   userscript_access  _id = tornId   { plan: 'free'|'economy'|'prime', exp: Date|null, at }
//
// Regra de plano (igual à dos canais do Discord): quem não é Prime não vê as propostas com score >= teto.
// O teto vem do canal "all" (/deals), ou de USERSCRIPT_FREE_MAX / USERSCRIPT_ECONOMY_MAX no .env.
// Só LÊ as coleções que o bot já tem (subscriptions, balance_profiles). Não pede nada ao Torn.
const data = require('./dataSource');
const { enrich, explain } = require('./score');
const { load } = require('./configStore');
const { PLANS } = require('./subscriptions/plans');

const PER_ITEM = () => Math.max(1, Math.min(10, Math.floor(Number(process.env.USERSCRIPT_PER_ITEM)) || 3));
const EVERY_MS = () => Math.max(30, Number(process.env.USERSCRIPT_PUBLISH_S) || 60) * 1000;
const OFF = () => /^(0|false|no|off)$/i.test(String(process.env.USERSCRIPT_FEED == null ? '1' : process.env.USERSCRIPT_FEED).trim());

let db = null, timer = null, first = null, running = false;
let accessLast = null; // Map tornId -> "plan|expMs" (o que já está publicado)

const num = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const r1 = (v) => (num(v) == null ? null : Math.round(Number(v) * 10) / 10);
const r0 = (v) => (num(v) == null ? null : Math.round(Number(v)));

/** Tetos de score por plano. null = sem limite. */
function ceilings() {
  let hot = 70;
  try { hot = Number(require('./deals').getState('all').ceiling) || 70; } catch { /* usa 70 */ }
  const env = (k, d) => { const n = Number(process.env[k]); return Number.isFinite(n) && n > 0 ? n : d; };
  const free = env('USERSCRIPT_FREE_MAX', hot);
  return { free, economy: env('USERSCRIPT_ECONOMY_MAX', free), prime: null };
}

function pack(o, ex) {
  const pts = {};
  ex.rows.forEach((r) => { if (r.state === 'ok') pts[r.k] = r1(r.pts); });
  const out = {
    score: r1(ex.score), price: o.price, qty: o.qty, source: o.source,
    investment: r0(o.investment), profit: r0(o.profit), net: r0(o.net), roi: r1(o.roiPct), unitNet: r0(o.unitNet),
    ref: r0(o.refAvg), refSource: o.refSource || null,
    gap: r1(o.gapPct), gapMin: !!o.gapMin, wall: r1(o.wallPct), aboveWall: !!o.aboveWall,
    pts,
  };
  if (o.who) out.who = String(o.who).slice(0, 80);
  if (o.link) out.link = String(o.link).slice(0, 300);
  if (o.seen) out.seen = Math.round(o.seen);
  return out;
}

async function publishOffers() {
  const cfg = load();
  const min = Number(cfg.settings.minShowScore) || 0, keep = PER_ITEM();
  const docs = [];
  await data.forEachItem((it) => {
    const found = [];
    for (const l of it.listings || []) {
      const o = enrich(it, l, cfg.settings);
      if (!(o.net > 0)) continue;
      const ex = explain(o, cfg.buy, cfg.settings);
      if (ex.score < min) continue;
      found.push({ o, ex });
    }
    if (!found.length) return;
    found.sort((a, b) => b.ex.score - a.ex.score || b.o.net - a.o.net);
    docs.push({
      _id: it.id, name: it.name, at: it.at, avg: r0(it.avg),
      trend7: r1(it.trend7), stability: r0(it.stability),
      offers: found.slice(0, keep).map((f) => pack(f.o, f.ex)),
    });
  });

  const offers = db.collection('userscript_offers');
  const ops = docs.map((d) => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } }));
  ops.push({ deleteMany: { filter: { _id: { $nin: docs.map((d) => d._id) } } } });
  await offers.bulkWrite(ops, { ordered: false });
  await db.collection('userscript_meta').replaceOne({ _id: 'feed' }, {
    _id: 'feed', at: Date.now(), items: docs.length,
    count: docs.reduce((n, d) => n + d.offers.length, 0), ceilings: ceilings(),
  }, { upsert: true });
}

/** Quem tem acesso e com que plano: todos os jogadores com Torn ID ligado (/link) são "free"; subscrição ativa sobe o plano. */
async function syncAccess() {
  const now = new Date();
  const rank = (p) => (PLANS[p] ? PLANS[p].rank : 0);
  const subs = new Map(); // discordId -> { plan, exp }
  for await (const s of db.collection('subscriptions').find({ expiresAt: { $gt: now } }, { projection: { plan: 1, expiresAt: 1 } })) {
    const cur = subs.get(s._id);
    if (rank(s.plan) > 0 && (!cur || rank(s.plan) > rank(cur.plan))) subs.set(s._id, { plan: s.plan, exp: s.expiresAt });
  }
  const want = new Map(); // tornId -> { plan, exp }
  for await (const p of db.collection('balance_profiles').find({ tornId: { $type: 'number' } }, { projection: { tornId: 1 } })) {
    const s = subs.get(p._id);
    want.set(p.tornId, s ? { plan: s.plan, exp: s.exp } : { plan: 'free', exp: null });
  }

  const sig = (v) => v.plan + '|' + (v.exp ? new Date(v.exp).getTime() : 0);
  const col = db.collection('userscript_access');
  const ops = [];
  for (const [id, v] of want) {
    if (!accessLast || accessLast.get(id) !== sig(v)) {
      ops.push({ updateOne: { filter: { _id: id }, update: { $set: { plan: v.plan, exp: v.exp, at: now } }, upsert: true } });
    }
  }
  if (!accessLast) ops.push({ deleteMany: { filter: { _id: { $nin: [...want.keys()] } } } });
  else {
    const gone = [...accessLast.keys()].filter((id) => !want.has(id));
    if (gone.length) ops.push({ deleteMany: { filter: { _id: { $in: gone } } } });
  }
  if (ops.length) await col.bulkWrite(ops, { ordered: false });
  accessLast = new Map([...want].map(([id, v]) => [id, sig(v)]));
}

async function tick() {
  if (running || !db) return;
  running = true;
  try { await syncAccess(); } catch (e) { console.error('[userscript] acesso:', e.message); }
  try { await publishOffers(); } catch (e) { console.error('[userscript] propostas:', e.message); }
  running = false;
}

function start(database) {
  if (OFF()) { console.log('[userscript] feed desligado (USERSCRIPT_FEED=0)'); return; }
  db = database;
  first = setTimeout(tick, 30000); first.unref();
  timer = setInterval(tick, EVERY_MS()); timer.unref();
  console.log(`[userscript] feed ativo: de ${EVERY_MS() / 1000}s em ${EVERY_MS() / 1000}s`);
}
function stop() { clearTimeout(first); clearInterval(timer); timer = first = null; }

module.exports = { start, stop, tick, publishOffers, syncAccess, ceilings };
