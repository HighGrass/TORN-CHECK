// Gráficos de colunas feitos com quadrados emoji. Sem dependências e sem imagens (poupa memória).
const COLS = 12; // cabe na largura de um telemóvel
const EMPTY = '⬛', MISSING = '⬜';
const FLAT_PCT = 0.01;     // variações até 1% contam como estável
const MIN_RANGE_PCT = 0.05; // a escala nunca é menor que 5% do preço, para o ruído não parecer uma queda

const median = (v) => {
  const s = [...v].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Divide [from, to] em COLS intervalos iguais; cada um fica com a mediana (ou null se não há dados). */
function bucketize(rows, field, from, to, cols = COLS) {
  const groups = Array.from({ length: cols }, () => []);
  for (const r of rows) {
    const v = r[field], t = new Date(r.collectedAt).getTime();
    if (!Number.isFinite(v) || t < from || t > to) continue;
    groups[Math.min(cols - 1, Math.floor((t - from) / (to - from) * cols))].push(v);
  }
  return groups.map((g) => (g.length ? median(g) : null));
}

/** Cor de cada coluna face à anterior com dados. */
function trendColors(values) {
  let prev = null;
  return values.map((v) => {
    if (v == null) return null;
    const change = prev == null ? 0 : v / prev - 1;
    prev = v;
    return change > FLAT_PCT ? '🟩' : change < -FLAT_PCT ? '🟥' : '🟨';
  });
}

/** Escala comum: do mínimo ao máximo, com uma amplitude mínima. */
function scale(values) {
  const v = values.filter((x) => x != null);
  let lo = Math.min(...v), hi = Math.max(...v);
  const min = (lo + hi) / 2 * MIN_RANGE_PCT;
  if (hi - lo < min) { const mid = (lo + hi) / 2; lo = mid - min / 2; hi = mid + min / 2; }
  return { lo: Math.max(0, lo), hi };
}

/** Uma linha de texto por nível (de cima para baixo). Cada coluna com dados tem pelo menos 1 quadrado. */
function columns(values, colors, height, lo, hi) {
  const levels = values.map((v) => (v == null ? 0
    : 1 + Math.round((hi > lo ? (v - lo) / (hi - lo) : 0) * (height - 1))));
  return Array.from({ length: height }, (_, i) => {
    const level = height - i;
    return levels.map((n, c) => (values[c] == null
      ? (level === 1 ? MISSING : EMPTY)
      : n >= level ? colors[c] : EMPTY)).join('');
  }).join('\n');
}

const PRICES = { lowestPrice: 'Lowest price', medianPrice: 'Median price', averagePrice: 'Torn average' };
const SHAPES = {
  mini: { cols: 10, height: 3 },    // listas Top/Trends
  compact: { cols: 12, height: 4 },
  full: { cols: 12, height: 7 },    // com gráfico de stock
};
const DAY = 86400000;
const money = (v) => `$${Math.round(v).toLocaleString('en-US')}`;
const pct = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;

/** Texto do gráfico (título com variação e escala + colunas), ou null se não há dados no período. */
function render(rows, { shape = 'compact', days = 7, price = 'lowestPrice' } = {}, now = Date.now()) {
  const { cols, height } = SHAPES[shape];
  const from = now - days * DAY;
  const values = bucketize(rows, price, from, now, cols);
  const known = values.filter((v) => v != null);
  if (!known.length) return null;
  const { lo, hi } = scale(values);
  const change = pct((known[known.length - 1] / known[0] - 1) * 100);
  const out = [
    `**${days}d ${PRICES[price].toLowerCase()}** ${change} · ${money(lo)} – ${money(hi)}`,
    columns(values, trendColors(values), height, lo, hi),
  ];
  if (shape === 'full') {
    const stock = bucketize(rows, 'totalQuantity', from, now, cols);
    const max = Math.max(0, ...stock.filter((v) => v != null));
    if (max > 0) out.push(`**Stock** · top ${Math.round(max).toLocaleString('en-US')} units`,
      columns(stock, stock.map(() => '🟦'), 3, 0, max));
  }
  return out.join('\n');
}

// ---- Vista detalhada (botão "View chart"): mais colunas, mais altura, escala e estatísticas ----
const MAX_SHAPE = { cols: 16, height: 10, stockHeight: 4 };
const fmtDay = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Estatísticas de um campo no período (valores reais, sem agrupar em colunas). */
function summary(rows, field, from, to) {
  const pts = rows.map((r) => ({ t: new Date(r.collectedAt).getTime(), v: r[field] }))
    .filter((p) => Number.isFinite(p.v) && p.t >= from && p.t <= to);
  if (!pts.length) return null;
  let min = pts[0], max = pts[0], sum = 0;
  for (const p of pts) { if (p.v < min.v) min = p; if (p.v > max.v) max = p; sum += p.v; }
  const first = pts[0].v, last = pts[pts.length - 1].v;
  return { now: last, min: min.v, minAt: min.t, max: max.v, maxAt: max.t, avg: sum / pts.length,
    change: first ? (last / first - 1) * 100 : 0, n: pts.length };
}

/**
 * Gráfico detalhado de um preço + gráfico de stock + estatísticas de todas as séries.
 * Devolve { header, chart, stock, stats, samples } ou null se não há dados no período.
 */
function renderMax(rows, { days = 7, price = 'lowestPrice' } = {}, now = Date.now()) {
  const { cols, height, stockHeight } = MAX_SHAPE;
  const from = now - days * DAY;
  const values = bucketize(rows, price, from, now, cols);
  if (!values.some((v) => v != null)) return null;
  const { lo, hi } = scale(values);
  const main = summary(rows, price, from, now);

  const chart = [
    `▲ ${money(hi)}`,
    columns(values, trendColors(values), height, lo, hi),
    `▼ ${money(lo)}`,
    `📅 ${fmtDay(from)} → ${fmtDay(now)} · UTC`,
  ].join('\n');

  let stock = null;
  const stockValues = bucketize(rows, 'totalQuantity', from, now, cols);
  const stockMax = Math.max(0, ...stockValues.filter((v) => v != null));
  if (stockMax > 0) {
    stock = [`**Stock** · units listed`, `▲ ${Math.round(stockMax).toLocaleString('en-US')}`,
      columns(stockValues, stockValues.map(() => '🟦'), stockHeight, 0, stockMax), '▼ 0'].join('\n');
  }

  const stats = {};
  for (const k of [...Object.keys(PRICES), 'totalQuantity']) stats[k] = summary(rows, k, from, now);
  return {
    header: `**${days}d ${PRICES[price].toLowerCase()}** ${pct(main.change)} · ${money(main.min)} – ${money(main.max)}`,
    chart, stock, stats, change: main.change, samples: main.n,
  };
}

module.exports = {
  renderMax, fmtDay, MAX_SHAPE,
  PRICES, render, COLS, bucketize, trendColors, scale, columns };
