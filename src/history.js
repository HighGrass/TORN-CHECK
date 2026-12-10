// Histórico leve do preço médio (1 amostra / 30 min, 14 dias) para calcular tendência e estabilidade.
const fs = require('fs');
const path = require('path');
const FILE = path.join(process.cwd(), 'history.json');
const DAY = 86400000;

let H = {};
try { H = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { H = {}; }
let dirty = false;
function flush() { if (!dirty) return; try { fs.writeFileSync(FILE, JSON.stringify(H)); dirty = false; } catch { } }
setInterval(flush, 5 * 60000).unref();
process.on('exit', flush);
process.on('SIGINT', () => { flush(); process.exit(0); });

function record(id, avg) {
  if (!(avg > 0)) return;
  const a = H[id] || (H[id] = []), now = Date.now();
  if (!a.length || now - a[a.length - 1][0] >= 30 * 60000) {
    a.push([now, avg]);
    const cut = now - 14 * DAY;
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