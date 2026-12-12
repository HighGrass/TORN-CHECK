// Histórico leve do preço médio (1 amostra / 3 h, 8 dias) para calcular tendência e estabilidade.
const fs = require('fs');
const path = require('path');
const FILE = path.join(process.cwd(), 'history.json');
const DAY = 86400000;
const SAMPLE_MS = 3 * 3600000;
const KEEP_MS = 8 * DAY;

// Lê o ficheiro item a item e reduz logo cada série: um ficheiro antigo e grande
// (amostras de 30 em 30 min) nunca fica inteiro em memória como objetos.
const H = {};
let dirty = false;

function load() {
  let text;
  try { text = fs.readFileSync(FILE, 'utf8'); } catch { return; }
  const series = /"(\d+)":(\[(?:\[[^\[\]]*\],?)*\])/g;
  for (let m; (m = series.exec(text));) {
    let all;
    try { all = JSON.parse(m[2]); } catch { continue; }
    let last = 0;
    H[m[1]] = all.filter(([t]) => {
      if (Date.now() - t > KEEP_MS || t - last < SAMPLE_MS) return false;
      last = t;
      return true;
    });
    if (H[m[1]].length !== all.length) dirty = true;
  }
}
load();

function flush() { if (!dirty) return; try { fs.writeFileSync(FILE, JSON.stringify(H)); dirty = false; } catch { } }
setInterval(flush, 5 * 60000).unref();
process.on('exit', flush);
process.on('SIGINT', () => { flush(); process.exit(0); });

function record(id, avg) {
  if (!(avg > 0)) return;
  const a = H[id] || (H[id] = []), now = Date.now();
  if (!a.length || now - a[a.length - 1][0] >= SAMPLE_MS) {
    a.push([now, avg]);
    const cut = now - KEEP_MS;
    while (a.length && a[0][0] < cut) a.shift();
    dirty = true;
  }
}

/** trend7 (% semanal), stability (0-100), volatility (% desvio) — vazio se ainda não há >= 1 dia de dados */
function metrics(id) {
  const a = H[id] || [], now = Date.now();
  if (a.length < 2) return { histDays: 0 };
  const span = (now - a[0][0]) / DAY;
  if (span < 1) return { histDays: span };
  const target = now - 7 * DAY;
  let base = a[0];
  for (const s of a) if (s[0] <= now - DAY && Math.abs(s[0] - target) < Math.abs(base[0] - target)) base = s;
  const days = Math.max(1, (now - base[0]) / DAY);
  const last = a[a.length - 1][1];
  const out = { histDays: span, trend7: (last / base[1] - 1) * 100 * 7 / days };
  const pts = a.filter((s) => now - s[0] <= 7 * DAY).map((s) => s[1]);
  if (pts.length >= 6) {
    const mean = pts.reduce((x, y) => x + y, 0) / pts.length;
    const sd = Math.sqrt(pts.reduce((x, y) => x + (y - mean) * (y - mean), 0) / pts.length);
    out.volatility = sd / mean * 100;
    out.stability = Math.max(0, Math.min(100, 100 - out.volatility * 10));
  }
  return out;
}

module.exports = { record, metrics };