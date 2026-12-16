// Loop de pesquisa de perfis do Torn: guarda o Discord ID ligado a cada jogador.
// Velocidade por defeito: 30 perfis/hora; o teto é MAX_PER_HOUR (não depende do SPEED). Percorre os IDs por ordem.
// Coleções Mongo: discord_scan (_id = tornId), discord_scan_state (_id = "cursor")
const { getDiscordLink, getProfile } = require("./balance/torn");

const DEFAULT_PER_HOUR = 30; // usado enquanto não definires nada
const MAX_PER_HOUR = 120;    // teto do /discordscan settings e do SCAN_PER_HOUR
const HOUR = 3600_000;
// ID de Torn por onde o scan começa (pode ser mudado com SCAN_START_ID no .env)
const DEFAULT_START_ID = 4380776;
// Erros que não adiantam repetir (chave inválida, sem permissão, conta bloqueada...)
const FATAL = new Set([2, 10, 13, 16, 18, 19]);

let col = null;
let state = null;
let timer = null;
let stopped = true;

const clampRate = (n) => Math.min(MAX_PER_HOUR, Math.max(1, Math.floor(n)));
let startOverride = null; // ID base definido com /discordscan settings
let epoch = 0;            // muda sempre que o ID base é mexido, para um scan a meio não repor o cursor antigo
let running = false;
let override = null; // valor definido com /discordscan settings (guardado no Mongo, sobrevive a reinícios)

// ID base: /discordscan settings > SCAN_START_ID no .env > DEFAULT_START_ID.
const startId = () => startOverride ?? Math.max(1, Number(process.env.SCAN_START_ID) || DEFAULT_START_ID);

// Prioridade: /discordscan settings > SCAN_PER_HOUR no .env > máximo.
const perHour = () => {
  if (override != null) return override;
  const n = Number(process.env.SCAN_PER_HOUR);
  return Number.isFinite(n) && n >= 1 ? clampRate(n) : DEFAULT_PER_HOUR;
};

function ensureReady() {
  if (!col || !state) throw new Error("discordScan não inicializado: falta chamar discordScan.init(db) no index.js");
}

async function init(db) {
  col = db.collection("discord_scan");
  state = db.collection("discord_scan_state");
  await col.createIndex({ discordId: 1 }, { partialFilterExpression: { discordId: { $type: "string" } } });
  await col.createIndex({ scannedAt: -1 });
  const cfg = await state.findOne({ _id: "settings" });
  if (cfg && Number.isFinite(cfg.perHour)) override = clampRate(cfg.perHour);
  if (cfg && Number.isFinite(cfg.startId) && cfg.startId >= 1) startOverride = Math.floor(cfg.startId);
}

async function getCursor() {
  ensureReady();
  const start = startId();
  const s = await state.findOne({ _id: "cursor" });
  // Se o cursor guardado estiver abaixo do início definido (ex.: ficou em 4 de um scan antigo),
  // salta para o início. Nunca recua se já tiver passado dele.
  if (s && Number.isFinite(s.next) && s.next >= start) return s.next;
  await state.updateOne({ _id: "cursor" }, { $set: { next: start } }, { upsert: true });
  return start;
}

// Garante o limite mesmo com reinícios: conta o que já foi feito na última hora.
const usedLastHour = () => (ensureReady(), col).countDocuments({ scannedAt: { $gte: new Date(Date.now() - HOUR) } });

/** Pesquisa UM perfil. Devolve { done, tornId, discordId?, reason? }. */
async function scanOne() {
  if ((await usedLastHour()) >= perHour()) return { done: false, reason: "hourly-limit" };

  const tornId = await getCursor();
  const epoch0 = epoch;
  const end = Number(process.env.SCAN_END_ID);
  if (end && tornId > end) return { done: false, reason: "range-finished" };

  let discordId = null, name = null, exists = true;
  try {
    ({ discordId } = await getDiscordLink(tornId));
    if (discordId) name = (await getProfile(tornId).catch(() => null))?.name || null;
  } catch (e) {
    if (e.code === 6) exists = false;                       // ID sem jogador: segue para o próximo
    else if (FATAL.has(e.code)) return { done: false, reason: `fatal:${e.message}`, fatal: true };
    else return { done: false, reason: e.message };         // limite/rede: tenta o mesmo ID mais tarde
  }

  await col.updateOne(
    { _id: tornId },
    { $set: { tornId, discordId, name, exists, scannedAt: new Date() } },
    { upsert: true }
  );
  if (epoch === epoch0) await state.updateOne({ _id: "cursor" }, { $set: { next: tornId + 1 } }); // se o ID base mudou a meio, não o sobrepõe
  return { done: true, tornId, discordId };
}

const gap = () => HOUR / perHour(); // 120 s com 30/hora

async function tick() {
  timer = null; // enquanto corre, não há espera pendente a reagendar
  if (stopped) return;
  running = true;
  try {
    const r = await scanOne();
    if (r.done) console.log(`[discordscan] ${r.tornId} -> ${r.discordId || "sem discord"}`);
    else if (r.fatal) { console.error(`[discordscan] parado: ${r.reason}`); return; }
    else if (r.reason === "range-finished") { console.log("[discordscan] intervalo concluído."); return; }
    else console.warn(`[discordscan] adiado: ${r.reason}`);
  } catch (e) { console.error("[discordscan]", e.message); }
  finally { running = false; }
  if (!stopped) timer = setTimeout(tick, gap()); // usa sempre a velocidade atual
}

function start() {
  stopped = false;
  timer = setTimeout(tick, 15_000);
  console.log(`[discordscan] ativo: ${perHour()} perfis/hora (1 a cada ${Math.round(gap() / 1000)} s).`);
}

/** Muda a velocidade (perfis/hora), guarda no Mongo e aplica já à espera em curso. */
async function setPerHour(n) {
  ensureReady();
  override = clampRate(n);
  await state.updateOne({ _id: "settings" }, { $set: { perHour: override } }, { upsert: true });
  if (!stopped && timer) { clearTimeout(timer); timer = setTimeout(tick, gap()); }
  return override;
}

/** Muda o ID base: o scan passa a continuar a partir deste ID (pode ser maior ou menor que o atual). */
async function setStartId(id) {
  ensureReady();
  const n = Math.max(1, Math.floor(Number(id)));
  epoch++;
  startOverride = n;
  await state.updateOne({ _id: "settings" }, { $set: { startId: n } }, { upsert: true });
  await state.updateOne({ _id: "cursor" }, { $set: { next: n } }, { upsert: true });
  // Se o scan tinha parado (intervalo concluído), volta a andar.
  if (!stopped && !timer && !running) timer = setTimeout(tick, gap());
  return n;
}

function stop() { stopped = true; clearTimeout(timer); }

const listDiscordIds = () =>
  (ensureReady(), col).find({ discordId: { $type: "string" } }, { projection: { _id: 0, tornId: 1, name: 1, discordId: 1 } })
    .sort({ tornId: 1 }).toArray();

async function status() {
  ensureReady();
  const [scanned, found, next, hour] = await Promise.all([
    col.countDocuments({}), col.countDocuments({ discordId: { $type: "string" } }),
    getCursor(), usedLastHour()
  ]);
  return { scanned, found, next, hour, limit: perHour() };
}

module.exports = { init, start, stop, status, listDiscordIds, setPerHour, getPerHour: perHour, setStartId, getStartId: startId, MAX_PER_HOUR };
