// Loop de pesquisa de perfis do Torn: guarda o Discord ID ligado a cada jogador.
// Máximo de 30 perfis por hora (teto fixo, não depende do SPEED). Percorre os IDs por ordem.
// Coleções Mongo: discord_scan (_id = tornId), discord_scan_state (_id = "cursor")
const { getDiscordLink, getProfile } = require("./balance/torn");

const MAX_PER_HOUR = 30;
const HOUR = 3600_000;
// Erros que não adiantam repetir (chave inválida, sem permissão, conta bloqueada...)
const FATAL = new Set([2, 10, 13, 16, 18, 19]);

let col = null;
let state = null;
let timer = null;
let stopped = true;

const perHour = () => {
  const n = Number(process.env.SCAN_PER_HOUR);
  return Number.isFinite(n) && n >= 1 ? Math.min(MAX_PER_HOUR, Math.floor(n)) : MAX_PER_HOUR;
};

async function init(db) {
  col = db.collection("discord_scan");
  state = db.collection("discord_scan_state");
  await col.createIndex({ discordId: 1 }, { partialFilterExpression: { discordId: { $type: "string" } } });
  await col.createIndex({ scannedAt: -1 });
}

async function getCursor() {
  const s = await state.findOne({ _id: "cursor" });
  if (s) return s.next;
  const start = Math.max(1, Number(process.env.SCAN_START_ID) || 1);
  await state.updateOne({ _id: "cursor" }, { $setOnInsert: { next: start } }, { upsert: true });
  return start;
}

// Garante o limite mesmo com reinícios: conta o que já foi feito na última hora.
const usedLastHour = () => col.countDocuments({ scannedAt: { $gte: new Date(Date.now() - HOUR) } });

/** Pesquisa UM perfil. Devolve { done, tornId, discordId?, reason? }. */
async function scanOne() {
  if ((await usedLastHour()) >= perHour()) return { done: false, reason: "hourly-limit" };

  const tornId = await getCursor();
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
  await state.updateOne({ _id: "cursor" }, { $set: { next: tornId + 1 } });
  return { done: true, tornId, discordId };
}

function start() {
  stopped = false;
  const gap = HOUR / perHour(); // 120 s com 30/hora
  const tick = async () => {
    if (stopped) return;
    try {
      const r = await scanOne();
      if (r.done) console.log(`[discordscan] ${r.tornId} -> ${r.discordId || "sem discord"}`);
      else if (r.fatal) { console.error(`[discordscan] parado: ${r.reason}`); return; }
      else if (r.reason === "range-finished") { console.log("[discordscan] intervalo concluído."); return; }
      else console.warn(`[discordscan] adiado: ${r.reason}`);
    } catch (e) { console.error("[discordscan]", e.message); }
    if (!stopped) timer = setTimeout(tick, gap);
  };
  timer = setTimeout(tick, 15_000);
  console.log(`[discordscan] ativo: ${perHour()} perfis/hora (1 a cada ${Math.round(gap / 1000)} s).`);
}

function stop() { stopped = true; clearTimeout(timer); }

const listDiscordIds = () =>
  col.find({ discordId: { $type: "string" } }, { projection: { _id: 0, tornId: 1, name: 1, discordId: 1 } })
    .sort({ tornId: 1 }).toArray();

async function status() {
  const [scanned, found, next, hour] = await Promise.all([
    col.countDocuments({}), col.countDocuments({ discordId: { $type: "string" } }),
    getCursor(), usedLastHour()
  ]);
  return { scanned, found, next, hour, limit: perHour() };
}

module.exports = { init, start, stop, status, listDiscordIds, MAX_PER_HOUR };
