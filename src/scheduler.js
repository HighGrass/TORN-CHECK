// Um único ciclo para Top, Trends e deals: cada passagem pela BD serve todos.
const data = require('./dataSource');
const deals = require('./deals');
const { refreshTop, shownIds, BOARDS } = require('./topBoard');
const { load } = require('./configStore');
const { everyMs, boardSeconds } = require('./settings');

// Só uma passagem de cada vez (ciclo automático e comandos /top, /trends partilham a fila).
let queue = Promise.resolve();
const exclusive = (fn) => {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
};

/**
 * Confirma UMA vez cada item que vai ser publicado ou que já está publicado, em qualquer canal
 * (Top, Prime, Trends, hot deals, deals Prime), e devolve Map(id -> item confirmado | null).
 * Cada canal usa depois este resultado em vez de voltar a pedir os mesmos dados.
 * Se o mesmo item aparece em vários sítios, vale o prazo mais exigente.
 */
async function verifyCycle(boards, feeds) {
  const wanted = new Map(); // id -> idade máxima aceite (ms)
  const want = (id, ms) => wanted.set(id, Math.min(wanted.get(id) ?? Infinity, ms));

  // 1) Todas as ofertas já publicadas nos canais de deals.
  if (feeds.length) {
    for (const n of deals.FEEDS) {
      const st = deals.getState(n);
      if (st.channelId) Object.values(st.deals).forEach((d) => want(d.itemId, data.RECHECK_MS));
    }
  }
  // 2) Candidatas novas dos deals.
  for (const f of feeds) f.best.forEach((b) => want(b.id, data.NEW_MAX_MS));
  // 3) Top, Prime, Trends: as que já lá estão e as novas.
  for (const b of boards) {
    const shown = shownIds(b.name);
    for (const r of BOARDS[b.name].build(b.items)) {
      want(r.it.id, shown.has(r.it.id) ? data.SHOWN_MAX_MS : data.NEW_MAX_MS);
    }
  }

  const verified = new Map();
  for (const [id, maxAge] of wanted) verified.set(id, await data.freshItem(id, maxAge));
  return verified;
}

/** Lê os itens um a um e guarda apenas o que cada canal vai mostrar. */
async function scan(boardNames, feedNames) {
  const cfg = load();
  const boards = boardNames.map((name) => ({ name, items: [] }));
  const feeds = feedNames.map((name) => deals.collector(name, cfg, everyMs(deals.getState(name).interval)));
  if (!boards.length && !feeds.length) return { boards, feeds };

  await data.forEachItem((it) => {
    for (const b of boards) {
      // build() ordena e corta ao Top N: a lista nunca passa de 10 itens
      b.items = BOARDS[b.name].build(b.items.concat(it), cfg).map((r) => r.it);
    }
    for (const f of feeds) f.add(it);
  });
  return { boards, feeds };
}

const busy = new Set(); // um bloqueio por canal
async function refreshNow(client, name = 'top') {
  if (!BOARDS[name].store.getBoard().channelId) return { ok: false, reason: 'no-channel' };
  if (busy.has(name)) return { ok: false, reason: 'busy' };
  busy.add(name);
  try {
    return await exclusive(async () => {
      const { boards } = await scan([name], []);
      return refreshTop(client, boards[0].items, name);
    });
  } finally { busy.delete(name); }
}

const lastRun = new Map();
const due = (key, period) => Date.now() - (lastRun.get(key) || 0) >= period - 1000;

async function runCycle(client) {
  const boardPeriod = boardSeconds() * 1000; // 5 min, independente do SPEED
  const boardNames = Object.keys(BOARDS)
    .filter((n) => BOARDS[n].store.getBoard().channelId && due(n, boardPeriod));
  const feedNames = deals.FEEDS
    .filter((n) => deals.getState(n).channelId && due(`deals:${n}`, everyMs(deals.getState(n).interval)));
  const started = Date.now();
  boardNames.forEach((n) => lastRun.set(n, started));
  feedNames.forEach((n) => lastRun.set(`deals:${n}`, started));

  await exclusive(async () => {
    const t0 = Date.now();
    const { boards, feeds } = await scan(boardNames, feedNames);
    // Diagnóstico: quanto demora a leitura (CPU) e o resto (Discord/Torn). Ajuda a ligar picos do [saúde] ao ciclo.
    console.log(`[ciclo] leitura ${Date.now() - t0} ms · canais: ${boardNames.concat(feedNames).join(', ') || '-'}`);
    // Uma só verificação por item, partilhada por todos os canais (também as ofertas já publicadas).
    const t1 = Date.now();
    const verified = await verifyCycle(boards, feeds).catch((e) => { console.error('[verificação]', e.message); return new Map(); });
    console.log(`[ciclo] verificação ${Date.now() - t1} ms · ${verified.size} itens únicos (${[...verified.values()].filter(Boolean).length} confirmados)`);
    for (const b of boards) {
      await refreshTop(client, b.items, b.name, verified).catch((e) => console.error(`[${b.name}]`, e.message));
    }
    for (const f of feeds) {
      await deals.publish(client, f, verified).catch((e) => console.error(`[deals:${f.name}]`, e.message));
    }
    console.log(`[ciclo] concluído em ${Date.now() - t0} ms`);
  });
}

let timer = null;
let stopped = true;
function startCycle(client) {
  stopped = false;
  const tick = async () => {
    const started = Date.now();
    await runCycle(client).catch((e) => console.error('[cycle]', e.message));
    if (stopped) return;
    const periods = [boardSeconds() * 1000].concat(deals.FEEDS
      .map((n) => deals.getState(n))
      .filter((s) => s.channelId)
      .map((s) => everyMs(s.interval)));
    timer = setTimeout(tick, Math.max(5000, Math.min(...periods) - (Date.now() - started)));
  };
  timer = setTimeout(tick, 5000);
}
function stopCycle() { stopped = true; clearTimeout(timer); }

module.exports = { startCycle, stopCycle, refreshNow, verifyCycle };
