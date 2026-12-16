// Histórico leve do preço médio (1 amostra / 3 h, 8 dias) para calcular tendência e estabilidade.
const fs = require('fs');
const path = require('path');
const FILE = path.join(process.cwd(), 'history.json');
const DAY = 86400000;
const SAMPLE_MS = 3 * 3600000;
const KEEP_MS = 8 * DAY;

// Lê o ficheiro item a item e reduz logo cada série: um ficheiro antigo e grande
// (amostras de 30 em 30 min) nunca fica inteiro em memória como objetos.
// Leitura e escrita são assíncronas e cedem o event loop, para nunca atrasarem comandos do Discord.
const H = {};
let dirty = false;
let loaded = false;
let flushing = false;
const yieldLoop = () => new Promise((r) => setImmediate(r));

async function load() {
  let text = '';
  try { text = await fs.promises.readFile(FILE, 'utf8'); } catch { /* sem ficheiro: começa vazio */ }
  const series = /"(\d+)":(\[(?:\[[^\[\]]*\],?)*\])/g;
  let n = 0;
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
    if (++n % 50 === 0) await yieldLoop(); // dá a vez a outras tarefas a cada 50 séries
  }
  loaded = true;
}
/** Resolve quando o histórico está carregado. A recolha só começa depois, para não misturar dados. */
const ready = load().catch((e) => { console.error('[history] falha a carregar:', e.message); loaded = true; });

// Só grava depois de carregar: gravar um histórico a meio apagava dados.
async function flush() {
  if (!dirty || !loaded || flushing) return;
  flushing = true;
  try {
    const tmp = FILE + '.tmp';
    await fs.promises.writeFile(tmp, JSON.stringify(H));
    await fs.promises.rename(tmp, FILE); // troca atómica: um corte a meio não corrompe o ficheiro
    dirty = false;
  } catch (e) { console.error('[history] falha a gravar:', e.message); }
  finally { flushing = false; }
}
// Única gravação síncrona: ao sair, o processo não espera por operações assíncronas.
function flushSync() { if (!dirty || !loaded) return; try { fs.writeFileSync(FILE, JSON.stringify(H)); dirty = false; } catch { } }
setInterval(flush, 5 * 60000).unref();
process.on('exit', flushSync);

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

module.exports = { record, metrics, ready };