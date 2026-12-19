// ÚNICO módulo que faz pedidos às APIs. Grava na MongoDB; o resto do bot só lê (cópia em memória da BD).
// Fonte de dados: Item Market (API v2 do Torn) + Bazaars (weav3r.dev). Só leitura.
// ITEM_IDS vazio ou all -> TODOS os itens transacionáveis do Torn (lista oficial, renovada a cada 24 h)
// ITEM_IDS=1,2  -> só esses IDs   
const history = require('./history');
const { centerOf } = require('./pricing');
const { getItemHistory } = require('./queries');
const settings = require('./settings');
const { tornSlot, tornTooMany } = require('./tornLimit');

const KEY = () => (process.env.TORN_API_KEY || '').trim();
const RAW = () => String(process.env.ITEM_IDS || '').trim();
const isAll = () => !RAW() || /^all$/i.test(RAW());
const { num } = settings;
const MIN_VALUE = () => num(process.env.MIN_VALUE, 0, 0, Infinity);                      // ignora itens abaixo deste valor de mercado
const MAX_AGE_MS = () => num(process.env.MAX_AGE_MIN, 60, 5, 1440) * 60000;              // dados mais velhos saem do Top (1 hora)
const LIST_TTL_MS = 24 * 3600 * 1000;

// ---- Bazaars (weav3r.dev) ----
const BAZ_ON = () => !/^(0|false|no|off)$/i.test(String(process.env.BAZAAR == null ? '1' : process.env.BAZAAR).trim());
const BAZ_LIMIT = () => Math.floor(num(process.env.BAZ_LIMIT, 10, 1, 100));              // ofertas por item
const BAZ_BLOCK_MS = () => num(process.env.BAZ_BLOCK_S, 120, 10, 900) * 1000;            // pausa após um 429
const BAZ_MAX_LISTING_MIN = () => num(process.env.BAZ_MAX_LISTING_MIN, 0, 0, 100000);    // ignora ofertas mais velhas (0 = sem limite)
// Só descarta preços absurdos (erros de digitação) face ao preço atual do mercado. Os limites são largos de propósito:
// as ofertas de bazaar muito abaixo do mercado são exatamente as que dão dinheiro.
const BAZ_MIN_RATIO = () => num(process.env.BAZ_MIN_RATIO, 0.25, 0.01, 1);
const BAZ_MAX_RATIO = () => num(process.env.BAZ_MAX_RATIO, 3, 1, 100);
const bazKey = () => (process.env.WEAV3R_KEY || '').trim();
let bazKeyBad = false, bazBlockUntil = 0, bazCursor = 0;
const bazCeiling = () => {
  const reg = !!bazKey() && !bazKeyBad, l = BAZ_LIMIT();
  return l <= 10 ? (reg ? 120 : 60) : l <= 25 ? (reg ? 60 : 30) : (reg ? 30 : 15);
};
const bazMax = () => Math.max(1, Math.floor(bazCeiling() * settings.bazaarShare()));               // pedidos/min

const names = new Map();   // id -> nome
const fetchedAt = new Map(); // id -> hora da última recolha (os dados em si ficam só na BD)
let cursor = 0;
let list = { at: 0, ids: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url) {
  await tornSlot();
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  const data = await res.json();
  if (data.error) { if (data.error.code === 5) tornTooMany(); const e = new Error(`API ${data.error.code}: ${data.error.error}`); e.code = data.error.code; throw e; }
  return data;
}

async function loadCatalogue(key) {
  if (list.ids.length && Date.now() - list.at < LIST_TTL_MS) return list.ids;
  const data = await getJSON(`https://api.torn.com/torn/?selections=items&key=${encodeURIComponent(key)}`);
  const min = MIN_VALUE();
  Object.entries(data.items || {}).forEach(([id, it]) => { if (it && it.name) names.set(Number(id), it.name); });
  const ids = Object.entries(data.items || {})
    .map(([id, it]) => ({ id: Number(id), value: Number(it.market_value) || 0, tradable: it.tradeable !== undefined ? it.tradeable : it.tradable }))
    .filter((it) => it.value > 0 && it.value >= min && it.tradable !== false && it.tradable !== 0)
    .sort((a, b) => b.value - a.value)
    .map((it) => it.id);
  if (!ids.length) throw new Error('Torn returned an empty item list');
  list = { at: Date.now(), ids };
  console.log(`[data] ${ids.length} tradable items loaded`);
  return ids;
}

async function getIds(key) {
  const all = await loadCatalogue(key);
  if (isAll()) return all;
  const l = RAW().split(/[\s,;]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return l.length ? [...new Set(l)] : all;
}

async function fetchItem(id, key) {
  const data = await getJSON(`https://api.torn.com/v2/market/${id}/itemmarket?limit=15&key=${encodeURIComponent(key)}`);
  const m = data.itemmarket || {};
  const avg = Number(m.item && m.item.average_price) || 0;
  const listings = (m.listings || [])
    .map((l) => ({
      price: Number(l.price), amount: Number(l.amount), source: 'Market',
      link: `https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID=${id}`,
    }))
    .filter((l) => l.price > 0 && l.amount > 0)
    .sort((a, b) => a.price - b.price);
  return { id, name: (m.item && m.item.name) || `Item ${id}`, avg, listings, at: Date.now() };
}

// last_checked pode vir em segundos, milissegundos ou texto ISO
function toSec(v) {
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) return n > 1e12 ? n / 1000 : n;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t / 1000 : 0;
}

async function fetchBazaar(id) {
  const k = bazKey() && !bazKeyBad ? `&apiKey=${encodeURIComponent(bazKey())}` : '';
  const res = await fetch(`https://weav3r.dev/api/marketplace/${id}?limit=${BAZ_LIMIT()}${k}`, {
    headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const e = new Error('HTTP ' + res.status); e.status = res.status;
    const ra = Number(res.headers && res.headers.get && res.headers.get('retry-after'));
    if (ra > 0) e.retryAfter = ra;
    throw e;
  }
  const data = await res.json();
  if (!data || !Array.isArray(data.listings)) throw new Error('unexpected format');
  return data.listings.map((l) => ({
    price: Number(l.price), amount: Number(l.quantity), source: 'Bazaar',
    who: `${l.player_name || 'ID ' + l.player_id} [${l.player_id}]`,
    seen: toSec(l.last_checked),
    link: `https://www.torn.com/bazaar.php?userId=${l.player_id}&itemId=${l.item_id || id}&highlight=1#/`,
  })).filter((l) => l.price > 0 && l.amount > 0);
}

// ---- Gravação na base de dados ----
let db = null; // { latest, snapshots, state }
const SNAPSHOT_MIN_MS = 6 * 3600 * 1000; // nunca dois registos do mesmo item em menos de 6 h

const median = (p) => (p.length % 2 ? p[(p.length - 1) / 2] : Math.round((p[p.length / 2 - 1] + p[p.length / 2]) / 2));

// Histórico para o /history. A verificação é feita na BD, por isso vale também após reiniciar.
async function saveSnapshot(it) {
  const recent = await db.snapshots.findOne({ itemId: it.id, collectedAt: { $gt: new Date(it.at - SNAPSHOT_MIN_MS) } });
  if (recent) return;
  const prices = it.listings.map((l) => l.price);
  await db.snapshots.insertOne({
    itemId: it.id, itemName: it.name, collectedAt: new Date(it.at), source: 'TORN_API_V2',
    lowestPrice: prices.length ? prices[0] : null,
    medianPrice: prices.length ? median(prices) : null,
    averagePrice: it.avg,
    listingCount: prices.length,
    totalQuantity: it.listings.reduce((n, l) => n + l.amount, 0),
  });
}

// ---- Estimativa de vendas ----
// O Torn não dá vendas. Estima-se pelas unidades que SAEM do Item Market entre duas recolhas seguidas do mesmo item
// (por preço: quantidade anterior - quantidade atual). Inclui listagens canceladas, por isso é uma estimativa.
// Só se comparam preços que as duas recolhas viam por inteiro (abaixo do preço mais alto da janela atual, se a janela está cheia).
const MARKET_WINDOW = 15;                          // = limit do pedido em fetchItem
const SALES_MAX_GAP_MS = 3 * 3600 * 1000;          // intervalos maiores (bot parado, item esquecido) não contam
const SALES_KEEP_DAYS = 35;
const DAY_MS = 86400000;

function unitsGone(prev, now) {
  const sum = (ls) => { const m = new Map(); for (const l of ls) m.set(l.price, (m.get(l.price) || 0) + l.amount); return m; };
  const a = sum(prev), b = sum(now);
  const ceil = now.length >= MARKET_WINDOW ? Math.max(...now.map((l) => l.price)) : Infinity;
  let units = 0;
  for (const [price, qty] of a) if (price < ceil) units += Math.max(0, qty - (b.get(price) || 0));
  return units;
}

async function recordSales(prev, it) {
  if (!db.sales || !prev || !Array.isArray(prev.listings) || !prev.listings.length || !it.listings.length) return;
  const gap = it.at - prev.at;
  if (!(gap > 0) || gap > SALES_MAX_GAP_MS) return;
  const units = unitsGone(prev.listings, it.listings);
  const dayStart = Math.floor(it.at / DAY_MS) * DAY_MS;
  await db.sales.updateOne(
    { _id: `${it.id}:${dayStart / DAY_MS}` },
    {
      $inc: { units, obsMs: gap, n: 1 },
      $setOnInsert: { itemId: it.id, day: new Date(dayStart), expireAt: new Date(dayStart + SALES_KEEP_DAYS * DAY_MS) },
    },
    { upsert: true },
  );
}

// Um único documento por item: cada recolha substitui os dados anteriores.
async function saveMarket(it) {
  fetchedAt.set(it.id, it.at); names.set(it.id, it.name); history.record(it.id, it.avg);
  // findOneAndUpdate devolve o documento ANTERIOR: serve para estimar as vendas sem um segundo pedido à BD.
  const before = await db.latest.findOneAndUpdate(
    { itemId: it.id },
    { $set: { market: it }, $unset: { snapAt: '' } },
    { upsert: true, returnDocument: 'before', projection: { 'market.at': 1, 'market.listings.price': 1, 'market.listings.amount': 1 } },
  );
  try { await recordSales(before && before.market, it); } catch (e) { console.warn(`[sales] item ${it.id}: ${e.message}`); }
  await saveSnapshot(it);
}

async function saveBazaar(id, entry) {
  await db.latest.updateOne({ itemId: id }, { $set: { bazaar: entry } }, { upsert: true });
}

// ---- Ciclo de recolha (um pedido de cada vez) ----
const priority = new Set(); // itens a atualizar primeiro (deals publicados, /item)
const bazPriority = new Set(); // o mesmo para os bazaars
const status = { startedAt: new Date(), processed: 0, errors: 0 };
const life = { processed: 0, errors: 0 }; // ainda não gravados no total "desde sempre" (collector_state.totalProcessed / totalErrors)
let turn = 0;

function prioritize(ids) {
  for (const id of ids) {
    const at = fetchedAt.get(Number(id));
    if (!at || Date.now() - at > 30000) priority.add(Number(id));
  }
}

// alterna entre os itens prioritários e a rotação normal, para nenhum ficar parado
function nextId(ids) {
  if (priority.size && (turn++ % 2 === 0 || !ids.length)) {
    const [id] = priority; priority.delete(id); return id;
  }
  return ids[cursor++ % ids.length];
}

/** Pede dados novos destes itens ao recolhedor e espera por eles (ou até ao tempo limite). */
async function refresh(marketIds, bazaarIds, timeoutMs = 120000) {
  const since = Date.now() - 30000, end = Date.now() + timeoutMs;
  const wanted = BAZ_ON() ? bazaarIds : [];
  for (;;) {
    const docs = await db.latest.find(
      { itemId: { $in: [...new Set([...marketIds, ...wanted])] } },
      { projection: { _id: 0, itemId: 1, 'market.at': 1, 'bazaar.at': 1 } },
    ).toArray();
    const byId = new Map(docs.map((d) => [d.itemId, d]));
    const market = marketIds.filter((id) => !(byId.get(id)?.market?.at >= since));
    const bazaar = wanted.filter((id) => !(byId.get(id)?.bazaar?.at >= since));
    if ((!market.length && !bazaar.length) || Date.now() >= end) return;
    market.forEach((id) => priority.add(id));
    bazaar.forEach((id) => bazPriority.add(id));
    await sleep(2000);
  }
}

async function marketStep(ids, key) {
  const id = nextId(ids);
  try {
    const it = await fetchItem(id, key);
    if (it.avg > 0) await saveMarket(it);
    else { fetchedAt.delete(id); await db.latest.deleteOne({ itemId: id }); }
    status.processed++; life.processed++; status.lastItemName = it.name;
  } catch (e) {
    status.errors++; life.errors++;
    (e.code === 17 || e.name === 'TimeoutError' ? console.warn : console.error)(`[data] item ${id}: ${e.message}`); // 17 = falha temporária do Torn: não vai para o canal de administração
    if ([2, 8, 9, 13, 16, 18].includes(e.code)) await sleep(60000); // chave inválida / bloqueio
  }
}

// Vigia: se a recolha ficar presa (ligação morta, pedido que nunca responde), arranca uma nova.
const STALL_MS = 3 * 60_000;
let generation = 0, lastBeat = Date.now(), step = 'a arrancar';

async function marketLoop() {
  const mine = ++generation; // uma volta antiga que acorde mais tarde termina sozinha
  while (mine === generation) {
    try {
      lastBeat = Date.now();
      const key = KEY();
      step = 'lista de itens';
      const ids = await getIds(key);
      step = 'recolha de um item';
      await marketStep(ids, key);
      step = 'gravação do estado';
      const sent = { ...life }; // só se tira do pendente depois de gravado
      await db.state.updateOne({ _id: 'collector' }, {
        $set: { ...status, status: 'running', lastProgressAt: new Date() },
        $inc: { totalProcessed: sent.processed, totalErrors: sent.errors },
        $setOnInsert: { trackingSince: new Date() },
      }, { upsert: true });
      life.processed -= sent.processed; life.errors -= sent.errors;
    } catch (e) {
      console.error('[data]', e.message);
      await sleep(30000);
    }
  }
}

function watchMarketLoop() {
  setInterval(() => {
    if (Date.now() - lastBeat < STALL_MS) return;
    console.error(`[recolha] parada há ${Math.round((Date.now() - lastBeat) / 60000)} min em "${step}". A arrancar de novo.`);
    lastBeat = Date.now();
    marketLoop();
  }, 60_000).unref();
}

async function bazLoop() {
  for (;;) {
    if (!list.ids.length || Date.now() < bazBlockUntil) { await sleep(2000); continue; }
    let id;
    try {
      const ids = await getIds(KEY());
      if (bazPriority.size) { [id] = bazPriority; bazPriority.delete(id); }
      else id = ids[bazCursor++ % ids.length];
      await saveBazaar(id, { at: Date.now(), list: await fetchBazaar(id) });
    } catch (e) {
      if (e.status === 429) {
        const ms = Math.max(BAZ_BLOCK_MS(), (e.retryAfter || 0) * 1000);
        bazBlockUntil = Date.now() + ms;
        console.error(`[baz] 429 (rate limit): bazaars paused for ${Math.round(ms / 1000)}s`);
      } else if (e.status === 401 && bazKey() && !bazKeyBad) {
        bazKeyBad = true;
        console.error('[baz] WEAV3R_KEY rejected (401): using the anonymous limit');
      } else (e.name === 'TimeoutError' ? console.warn : console.error)(`[baz] item ${id}: ${e.message}`);
    }
    await sleep(Math.ceil(60000 / bazMax()));
  }
}

/** Números do coletor para a mensagem pública de estado (só memória, sem pedidos). */
function getStats() {
  const now = Date.now(), maxAge = MAX_AGE_MS();
  let fresh = 0;
  for (const at of fetchedAt.values()) if (now - at <= maxAge) fresh++;
  const custom = isAll() ? 0 : new Set(RAW().split(/[\s,;]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0)).size;
  return {
    tracked: custom || list.ids.length || fetchedAt.size, fresh, maxAgeMin: Math.round(maxAge / 60000),
    rpm: settings.tornRpm(), speed: settings.speed(), queued: priority.size,
    bazaarOn: BAZ_ON(), bazaarPausedUntil: bazBlockUntil > now ? bazBlockUntil : 0,
  };
}

/** Carrega o que está na BD e arranca a recolha. */
async function startFetcher(collections) {
  db = collections; // definido de imediato: os comandos já podem ler a BD enquanto o resto carrega
  await history.ready; // histórico lido em segundo plano, antes de a recolha escrever nele
  const fields = { projection: { _id: 0, itemId: 1, 'market.name': 1, 'market.at': 1 } };
  for await (const doc of db.latest.find({}, fields)) {
    if (doc.market) { fetchedAt.set(doc.itemId, doc.market.at); names.set(doc.itemId, doc.market.name); }
  }
  console.log(`[data] ${fetchedAt.size} items found in the database`);
  marketLoop();
  watchMarketLoop();
  if (BAZ_ON()) bazLoop();
  reportHealth();
}

// De 5 em 5 minutos: a recolha está a andar? Sem dados recentes, os Top e os canais de propostas ficam vazios.
function reportHealth() {
  let done = 0, failed = 0;
  setInterval(() => {
    const ok = status.processed - done, errors = status.errors - failed;
    done = status.processed; failed = status.errors;
    const recent = [...fetchedAt.values()].filter((at) => Date.now() - at <= MAX_AGE_MS()).length;
    const line = `[recolha] ${ok} itens nos últimos 5 min · ${errors} erros · ${recent} de ${list.ids.length || fetchedAt.size} com dados recentes`;
    (ok ? console.log : console.error)(line); // parada: vai também para o canal de administração
  }, 5 * 60_000).unref();
}

// junta as ofertas de bazaar (com preço plausível) às do Item Market
function withBazaar(it, b) {
  if (!b) return it;
  // Âncora = preço real do Item Market agora. O Torn average pode estar atrasado (se o preço mudou, os
  // bazaars deixavam de passar o filtro e desapareciam todos); só é usado se o Market tiver poucas ofertas.
  const anchor = centerOf(it.listings) || it.avg;
  const now = Date.now(), lo = anchor * BAZ_MIN_RATIO(), hi = anchor * BAZ_MAX_RATIO(), ml = BAZ_MAX_LISTING_MIN();
  const extra = b.list.filter((l) => l.price >= lo && l.price <= hi && (!ml || !l.seen || (now / 1000 - l.seen) / 60 <= ml));
  return extra.length ? Object.assign({}, it, { listings: it.listings.concat(extra).sort((a, c) => a.price - c.price) }) : it;
}

const decorate = (it) => Object.assign({}, it, history.metrics(it.id));

// ---- Leituras: sempre diretamente da base de dados, sem pedidos às APIs ----
const fromDoc = (doc, now, maxAge) => {
  const baz = doc.bazaar && now - doc.bazaar.at <= maxAge ? doc.bazaar : null;
  return Object.assign(decorate(withBazaar(doc.market, baz)), { bazAt: baz?.at });
};

/**
 * Percorre os itens com dados recentes, UM de cada vez, sem nunca ter a base de dados toda em memória.
 * `ids` (opcional) limita a esses itens. Os deals e o Top não podem mostrar ofertas velhas.
 */
async function forEachItem(visit, ids) {
  const now = Date.now(), maxAge = MAX_AGE_MS();
  const query = { 'market.at': { $gte: now - maxAge } };
  if (ids) query.itemId = { $in: ids };
  for await (const doc of db.latest.find(query, { projection: { _id: 0 }, batchSize: 25 })) {
    visit(fromDoc(doc, now, maxAge));
  }
}

/** O último registo guardado de um item, mesmo antigo (it.at diz de quando é) — ou null. */
async function getItem(id) {
  const doc = await db.latest.findOne({ itemId: Number(id) });
  return doc && doc.market ? fromDoc(doc, Date.now(), MAX_AGE_MS()) : null;
}

// ---- Confirmação antes de publicar ----
const checking = new Map(); // id -> confirmação em curso (os vários canais partilham o mesmo pedido)

async function confirm(id, maxAge) {
  const doc = await db.latest.findOne({ itemId: id });
  const old = (d) => !d || Date.now() - d.at > maxAge;
  let market = doc?.market, baz = doc?.bazaar;
  if (old(market)) {
    market = await fetchItem(id, KEY());
    if (!(market.avg > 0)) return null;
    await saveMarket(market);
  }
  if (!BAZ_ON()) baz = null;
  else if (old(baz)) {
    baz = null; // se não der para confirmar, as ofertas de bazaar antigas não são usadas
    if (Date.now() >= bazBlockUntil) {
      try {
        baz = { at: Date.now(), list: await fetchBazaar(id) };
        await saveBazaar(id, baz);
      } catch (e) {
        if (e.status === 429) bazBlockUntil = Date.now() + BAZ_BLOCK_MS();
        console.warn(`[confirmar] bazaar ${id}: ${e.message}`);
      }
    }
  }
  return fromDoc({ market, bazaar: baz }, Date.now(), MAX_AGE_MS());
}

/** O item com dados com menos de `maxAge` ms (pede-os agora se preciso), ou null se não der para confirmar. */
function freshItem(id, maxAge) {
  id = Number(id);
  if (!checking.has(id)) {
    checking.set(id, confirm(id, maxAge)
      .catch((e) => { console.warn(`[confirmar] item ${id}: ${e.message}`); return null; })
      .finally(() => checking.delete(id)));
  }
  return checking.get(id);
}

// Proposta nova: dados de há 1 minuto no máximo. Já publicada: volta a confirmar de 5 em 5.
const NEW_MAX_MS = 60_000, SHOWN_MAX_MS = 5 * 60_000;
const RECHECK_MS = 30_000; // ofertas já publicadas nos deals: dados com mais de 30 s são pedidos de novo

/** Vendas estimadas por dia (UTC) dos últimos `days` dias: [{ d:'YYYY-MM-DD', units, obsMs }], dias sem recolha a 0. */
async function itemSales(id, days = 7) {
  if (!db || !db.sales) return [];
  const since = Math.floor(Date.now() / DAY_MS) * DAY_MS - (days - 1) * DAY_MS;
  const docs = await db.sales.find({ itemId: Number(id), day: { $gte: new Date(since) } }, { projection: { _id: 0, day: 1, units: 1, obsMs: 1 } }).toArray();
  const by = new Map(docs.map((x) => [new Date(x.day).toISOString().slice(0, 10), x]));
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(since + i * DAY_MS).toISOString().slice(0, 10), x = by.get(d);
    return { d, units: x ? Number(x.units) || 0 : 0, obsMs: x ? Number(x.obsMs) || 0 : 0 };
  });
}

/** Registos guardados de um item desde `since` (para os gráficos). */
const itemHistory = (id, since) => getItemHistory(db.snapshots, id, since);

/** Pesquisa por nome ou ID (para autocomplete e /item). */
function searchItems(q, max = 25) {
  q = String(q || '').trim().toLowerCase();
  if (/^\d+$/.test(q)) return [{ id: Number(q), name: names.get(Number(q)) || 'Item ' + q }];
  const out = [];
  for (const [id, name] of names) { if (!q || String(name).toLowerCase().includes(q)) out.push({ id, name }); if (out.length >= max) break; }
  return out;
}

module.exports = { getStats, freshItem, NEW_MAX_MS, SHOWN_MAX_MS, RECHECK_MS, startFetcher, refresh, prioritize, forEachItem, getItem, history: itemHistory, itemSales, searchItems, withBazaar };
