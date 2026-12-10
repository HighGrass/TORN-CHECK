// Análise do "livro" de ofertas de um item: gap, walls e estatísticas de mercado.
// NOTA: são aproximações das definições descritas no userscript (a função original não veio no ficheiro).
const WIN = 0.03;          // janela de ±3% à volta do preço
const WALL_MIN_PCT = 25;   // uma wall tem de juntar pelo menos 25% do stock listado...
const WALL_MULT = 2.5;     // ...e ser >= 2.5x a oferta mediana
const WALL_TOP = 3;
const GAP_MAX_MULT = 3;    // ofertas acima de 3x o preço são outliers e ignoradas no gap (o gap nunca passa de +200%)

const units = (a) => a.reduce((s, l) => s + (Number(l.amount) || 0), 0);
const bookOf = (item) => (item.listings || []).filter((l) => l.price > 0 && l.amount > 0).slice().sort((a, b) => a.price - b.price);
const inWin = (book, p) => book.filter((l) => l.price >= p * (1 - WIN) && l.price <= p * (1 + WIN));

const wallCache = new WeakMap();
function findWalls(item) {
  if (wallCache.has(item)) return wallCache.get(item);
  const book = bookOf(item), total = units(book);
  let out = [];
  if (total > 0 && book.length >= 3) {
    const amts = book.map((l) => l.amount).sort((a, b) => a - b);
    const med = amts[Math.floor(amts.length / 2)] || 1;
    const flagged = [];
    book.forEach((l) => {
      const w = inWin(book, l.price), u = units(w);
      if (u / total * 100 >= WALL_MIN_PCT && u >= WALL_MULT * med) flagged.push({ lo: Math.min(...w.map((x) => x.price)), hi: Math.max(...w.map((x) => x.price)) });
    });
    flagged.sort((a, b) => a.lo - b.lo);
    const merged = [];
    for (const w of flagged) {
      const last = merged[merged.length - 1];
      if (last && w.lo <= last.hi) last.hi = Math.max(last.hi, w.hi); else merged.push({ lo: w.lo, hi: w.hi });
    }
    out = merged.map((w) => { const u = units(book.filter((x) => x.price >= w.lo && x.price <= w.hi)); return { lo: w.lo, hi: w.hi, units: u, pct: u / total * 100 }; })
      .sort((a, b) => b.units - a.units).slice(0, WALL_TOP);
  }
  wallCache.set(item, out);
  return out;
}

/** gap/wall de UMA oferta dentro do livro do item */
function analyzeListing(item, listing) {
  const book = bookOf(item), total = units(book);
  const p = listing.price, q = Number(listing.amount) || 0;
  let gapPct = null, gapMin = false;
  const cap = p * GAP_MAX_MULT;
  const above = book.filter((l) => l.price > p);
  const near = above.filter((l) => l.price <= cap); // ofertas com preço absurdo não contam
  let acc = 0;
  for (const l of near) { acc += l.amount; if (acc >= q) { gapPct = (l.price / p - 1) * 100; break; } }
  if (gapPct == null && near.length) { gapPct = (near[near.length - 1].price / p - 1) * 100; gapMin = true; } // limite inferior: o livro visível acaba antes
  // só há ofertas acima do limite: o gap é pelo menos (cap - 1), nunca o preço do outlier
  if (gapPct == null && above.length) { gapPct = (GAP_MAX_MULT - 1) * 100; gapMin = true; }
  const walls = findWalls(item);
  return {
    gapPct, gapMin,
    wallPct: total > 0 ? units(inWin(book, p)) / total * 100 : null,
    aboveWall: walls.some((w) => w.hi < p * (1 - WIN)),
  };
}

/** estatísticas gerais do mercado do item */
function itemStats(item) {
  const book = bookOf(item), ref = Number(item.avg) || 0;
  if (!book.length) return null;
  const mk = book.filter((l) => l.source === 'Market'), bz = book.filter((l) => l.source !== 'Market');
  const p = book.map((l) => l.price);
  const med = p.length > 1 ? (p.length % 2 ? p[(p.length - 1) / 2] : (p[p.length / 2 - 1] + p[p.length / 2]) / 2) : null;
  return {
    ref, low: p[0], lowPct: ref > 0 ? (p[0] / ref - 1) * 100 : null,
    uM: units(mk), uB: units(bz),
    below: units(book.filter((l) => l.price < ref)),
    sellers: mk.length + new Set(bz.map((l) => l.who)).size,
    gap2: p.length > 1 ? (p[1] / p[0] - 1) * 100 : null,
    med: med && p[0] > 0 ? (med / p[0] - 1) * 100 : null,
    top: book.slice(0, 5),
    walls: findWalls(item),
  };
}

module.exports = { analyzeListing, itemStats, findWalls };
