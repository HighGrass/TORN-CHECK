// Score = média ponderada de sub-scores 0-100:  Σ(sub_k · w_k) / Σ(w_k)
const { analyzeListing } = require('./analysis');
const { reference } = require('./pricing');

const clamp01 = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
const ratio = (v, ideal) => (ideal > 0 ? clamp01((v ?? 0) / ideal) : 0);

function trendScore(t, st) {
  t = Number(t) || 0;
  return t >= 0
    ? 50 + clamp01(t / (st.trendUp || 1)) * 50
    : 50 - clamp01(-t / (st.trendDown || 1)) * 50;
}
const freshScore = (age, ideal) =>
  age == null ? 0 : age <= ideal ? 100 : clamp01(ideal / age) * 100;

function subScores(o, cfg, st) {
  return {
    stab:  ratio(o.stability, cfg.stab.i) * 100,
    roi:   ratio(o.roiPct, cfg.roi.i) * 100,
    prof:  ratio(o.profit, cfg.prof.i) * 100,
    qty:   ratio(o.qty, cfg.qty.i) * 100,
    inv:   cfg.inv.i > 0 ? clamp01(1 - Math.abs(o.investment - cfg.inv.i) / cfg.inv.i) * 100 : 0,
    net:   ratio(o.net, cfg.net.i) * 100,
    gap:   ratio(o.gapPct, cfg.gap.i) * 100,
    wall:  o.aboveWall ? 0 : (1 - ratio(o.wallPct, cfg.wall.i)) * 100,
    trend: trendScore(o.trend7, st),
    fresh: freshScore(o.ageMin, cfg.fresh.i),
    src:   o.source === 'Market' ? 100 : clamp01(cfg.src.i / 100) * 100,
  };
}

// Critérios que dependem de dados que podem não existir: se faltarem, são ignorados
// (em vez de contarem 0) e os restantes pesos são renormalizados.
const NEEDS = { stab: 'stability', gap: 'gapPct', wall: 'wallPct', trend: 'trend7', fresh: 'ageMin' };

const short = (n) => {
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  return s + '$' + (a >= 1e9 ? (a / 1e9).toFixed(1) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(0) + 'k' : Math.round(a));
};
const pct = (x) => x.toFixed(1) + '%';
const META = {
  stab:  { n: 'Stability', f: (o) => o.stability, v: (x) => x.toFixed(0) + '%', i: (x) => x + '%' },
  roi:   { n: 'ROI',          f: (o) => o.roiPct,    v: pct, i: (x) => x + '%' },
  prof:  { n: 'Profit',        f: (o) => o.profit,    v: short, i: short },
  qty:   { n: 'Units',     f: (o) => o.qty,       v: (x) => String(x), i: (x) => String(x) },
  inv:   { n: 'Investment', f: (o) => o.investment, v: short, i: short },
  net:   { n: 'Net profit',   f: (o) => o.net,       v: short, i: short },
  gap:   { n: 'Gap',          f: (o) => o.gapPct,    v: (x, o) => (o.gapMin ? '≥' : '') + pct(x), i: (x) => x + '%' },
  wall:  { n: 'Walls',        f: (o) => o.wallPct,   v: (x, o) => x.toFixed(0) + '%' + (o.aboveWall ? '↑' : ''), i: (x) => x + '%' },
  trend: { n: '7d trend', f: (o) => o.trend7,    v: (x) => (x > 0 ? '+' : '') + pct(x), i: (x, st) => `-${st.trendDown}/+${st.trendUp}%` },
  fresh: { n: 'Age',        f: (o) => o.ageMin,    v: (x) => x.toFixed(0) + 'm', i: (x) => x + 'm' },
  src:   { n: 'Source',        f: (o) => o.source,    v: (x) => String(x), i: (x) => String(x) },
};

/** Decomposição do score: uma linha por critério + score final */
function explain(o, cfg, st) {
  const s = subScores(o, cfg, st);
  let den = 0;
  const rows = Object.keys(cfg).map((k) => {
    const w = Number(cfg[k].w) || 0, m = META[k] || { n: k, f: () => null, v: String, i: String };
    const raw = m.f(o), missing = NEEDS[k] && o[NEEDS[k]] == null;
    const state = w <= 0 ? 'off' : missing ? 'nodata' : 'ok';
    if (state === 'ok') den += w;
    return { k, name: m.n, val: raw == null ? 'n/a' : m.v(raw, o), ideal: m.i(cfg[k].i, st), w, sub: s[k] ?? 0, state, pts: 0 };
  });
  let score = 0;
  rows.forEach((r) => { if (r.state === 'ok' && den) { r.pts = r.sub * r.w / den; score += r.pts; } });
  return { rows, score };
}
const computeScore = (o, cfg, st) => explain(o, cfg, st).score;

// Oferta (listing) + dados do item -> métricas usadas no score (inclui gap e walls)
function enrich(item, listing, st) {
  const fee = (st.fee || 0) / 100;
  // Uma só referência para TODAS as contas de lucro: o avg mais baixo das ofertas atuais
  // (ou o Torn average se não houver ofertas suficientes). Assim Profit/unit, Net e ROI batem certo.
  const r = reference(item, listing);
  const ref = r.avg || 0;
  const qty = Number(listing.amount) || 0;
  const cost = listing.price * qty;
  const net = ref * qty * (1 - fee) - cost;
  const a = analyzeListing(item, listing);
  return {
    ...listing,
    qty,
    investment: cost,
    profit: (ref - listing.price) * qty,
    net,
    refAvg: r.avg,
    refSource: r.source,
    refLive: r.live,
    refCapped: r.capped,
    refMode: r.mode,
    unitNet: r.avg == null ? null : ref * (1 - fee) - listing.price, // lucro líquido por unidade
    roiPct: (ref * (1 - fee) / listing.price - 1) * 100,
    stability: item.stability,
    gapPct: item.gapPct ?? a.gapPct,
    gapMin: item.gapPct == null && a.gapMin,
    wallPct: item.wallPct ?? a.wallPct,
    aboveWall: item.aboveWall ?? a.aboveWall,
    trend7: item.trend7,
    ageMin: listing.seen ? (Date.now() / 1000 - listing.seen) / 60 : null,
    source: listing.source,
  };
}

module.exports = { computeScore, explain, enrich, subScores };
