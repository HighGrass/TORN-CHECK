// Limite partilhado por TODOS os pedidos à API do Torn (Top, coletor, deals, /item, pagamentos).
// O Torn permite 100 pedidos/min por jogador, somando todas as chaves e ferramentas.
//
// Há duas filas: a prioritária (ações de utilizadores e pagamentos) e a normal (recolha de fundo).
// Quando há uma vaga livre, a prioritária passa sempre à frente. O ritmo total não muda.
const { tornRpm } = require('./settings');
const PAUSE_MS = 45000; // pausa geral depois de um "Too many requests"
let next = 0;
let pausedUntil = 0;
let timer = null;
const high = [];
const low = [];

const interval = () => 60000 / tornRpm();

function pump() {
  if (timer || (!high.length && !low.length)) return;
  const wait = Math.max(next, pausedUntil) - Date.now();
  if (wait > 0) {
    timer = setTimeout(() => { timer = null; pump(); }, wait);
    return;
  }
  const grant = (high.length ? high : low).shift();
  next = Date.now() + interval();
  grant();
  pump(); // agenda a vaga seguinte
}

/** Espera pela próxima vaga antes de fazer um pedido. `priority` = true passa à frente da recolha. */
function tornSlot(priority = false) {
  return new Promise((resolve) => {
    (priority ? high : low).push(resolve);
    pump();
  });
}

function tornTooMany() {
  if (Date.now() >= pausedUntil) console.warn(`[torn] rate limit: pausing for ${PAUSE_MS / 1000}s`);
  pausedUntil = Date.now() + PAUSE_MS;
}

module.exports = { tornSlot, tornTooMany };
