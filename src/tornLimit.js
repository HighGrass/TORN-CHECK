// Limite partilhado por TODOS os pedidos à API do Torn (Top, coletor, deals, /item).
// O Torn permite 100 pedidos/min por jogador, somando todas as chaves e ferramentas.
const PAUSE_MS = 45000; // pausa geral depois de um "Too many requests"
let next = 0;
let pausedUntil = 0;

const interval = () => 60000 / Math.min(90, Math.max(10, Number(process.env.TORN_RPM) || 70));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Espera pela próxima vaga antes de fazer um pedido. */
async function tornSlot() {
  for (;;) {
    const now = Date.now();
    const at = Math.max(next, pausedUntil);
    if (now >= at) { next = now + interval(); return; }
    await sleep(at - now);
  }
}

function tornTooMany() {
  if (Date.now() >= pausedUntil) console.warn(`[torn] rate limit: pausing for ${PAUSE_MS / 1000}s`);
  pausedUntil = Date.now() + PAUSE_MS;
}

module.exports = { tornSlot, tornTooMany };
