// Fonte de dados: Item Market (API v2 do Torn) + Bazaars (weav3r.dev). Só leitura.
// ITEM_IDS=all  -> TODOS os itens transacionáveis do Torn (lista oficial, renovada a cada 24 h)
// ITEM_IDS=1,2  -> só esses IDs   |   vazio -> drogas + energy drinks
const history = require('./history');
const DEFAULT_IDS = [196,197,198,199,200,201,203,204,205,206,870,530,532,533,553,554,555,985,986,987];

const KEY = () => (process.env.TORN_API_KEY || '').trim();
const RAW = () => String(process.env.ITEM_IDS || '').trim();
const isAll = () => /^all$/i.test(RAW());
const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) && v !== '' && v != null ? Math.min(hi, Math.max(lo, n)) : d; };
const BATCH = () => Math.floor(num(process.env.TORN_BATCH, isAll() ? 60 : 40, 1, 80));  // pedidos Torn por ciclo (< 90/min)
const MIN_VALUE = () => num(process.env.MIN_VALUE, 0, 0, Infinity);                      // ignora itens abaixo deste valor de mercado
const MAX_AGE_MS = () => num(process.env.MAX_AGE_MIN, 45, 5, 1440) * 60000;              // dados mais velhos saem do Top
const GAP_MS = 750;                                                                      // ~80 pedidos/min ao Torn
const LIST_TTL_MS = 24 * 3600 * 1000;

// ---- Bazaars (weav3r.dev) ----
const BAZ_ON = () => !/^(0|false|no|off)$/i.test(String(process.env.BAZAAR == null ? '1' : process.env.BAZAAR).trim());
const BAZ_LIMIT = () => Math.floor(num(process.env.BAZ_LIMIT, 10, 1, 100));              // ofertas por item
const BAZ_SAFETY = () => num(process.env.BAZ_SAFETY, 50, 1, 100) / 100;                  // % do limite que usamos
const BAZ_BLOCK_MS = () => num(process.env.BAZ_BLOCK_S, 120, 10, 900) * 1000;            // pausa após um 429
const BAZ_MAX_LISTING_MIN = () => num(process.env.BAZ_MAX_LISTING_MIN, 0, 0, 100000);    // ignora ofertas mais velhas (0 = sem limite)
const BAZ_MIN_RATIO = 0.5, BAZ_MAX_RATIO = 2;                                            // descarta preços absurdos vs. média (como no userscript)
const bazKey = () => (process.env.WEAV3R_KEY || '').trim();
let bazKeyBad = false, bazBlockUntil = 0, bazCursor = 0;
const bazCeiling = () => {
  const reg = !!bazKey() && !bazKeyBad, l = BAZ_LIMIT();
  return l <= 10 ? (reg ? 120 : 60) : l <= 25 ? (reg ? 60 : 30) : (reg ? 30 : 15);
};
const bazMax = () => Math.max(1, Math.floor(bazCeiling() * BAZ_SAFETY()));               // pedidos/min

const names = new Map();   // id -> nome
const cache = new Map();    // id -> item do Item Market { ..., at }
const bazCache = new Map(); // id -> { at, list }
let cursor = 0;
let list = { at: 0, ids: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url) {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  const data = await res.json();
  if (data.error) { const e = new Error(`API ${data.error.code}: ${data.error.error}`); e.code = data.error.code; throw e; }
  return data;
}

async function loadAllIds(key) {
  if (list.ids.length && Date.now() - list.at < LIST_TTL_MS) return list.ids;
  const data = await getJSON(`https://api.torn.com/torn/?selections=items&key=${encodeURIComponent(key)}`);
  const min = MIN_VALUE();
  Object.entries(data.items || {}).forEach(([id, it]) => { if (it && it.name) names.set(Number(id), it.name); });
  const ids = Object.entries(data.items || {})
    .map(([id, it]) => ({ id: Number(id), value: Number(it.market_value) || 0, tradable: it.tradeable !== undefined ? it.tradeable : it.tradable }))
    .filter((it) => it.value > 0 && it.value >= min && it.tradable !== false && it.tradable !== 0)
    .sort((a, b) => b.value - a.value)
    .map((it) => it.id);
  if (!ids.length) throw new Error('a lista de itens do Torn veio vazia');
  list = { at: Date.now(), ids };
  console.log(`[data] ${ids.length} itens transacionáveis carregados`);
  return ids;
}

async function getIds(key) {
  if (isAll()) return loadAllIds(key);
  const l = RAW().split(/[\s,;]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return l.length ? [...new Set(l)] : DEFAULT_IDS;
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
  if (!data || !Array.isArray(data.listings)) throw new Error('formato inesperado');
  return data.listings.map((l) => ({
    price: Number(l.price), amount: Number(l.quantity), source: 'Bazaar',
    who: `${l.player_name || 'ID ' + l.player_id} [${l.player_id}]`,
    seen: toSec(l.last_checked),
    link: `https://www.torn.com/bazaar.php?userId=${l.player_id}&itemId=${l.item_id || id}&highlight=1#/`,
  })).filter((l) => l.price > 0 && l.amount > 0);
}

async function marketBatch(ids, key) {
  const n = Math.min(BATCH(), ids.length);
  for (let k = 0; k < n; k++) {
    const id = ids[cursor++ % ids.length];
    try {
      const it = await fetchItem(id, key);
      if (it.avg > 0) { cache.set(id, it); names.set(id, it.name); history.record(id, it.avg); } else cache.delete(id);
    } catch (e) {
      console.error(`[data] item ${id}: ${e.message}`);
      if ([2, 5, 8, 9, 13, 16, 18].includes(e.code)) break; // chave inválida / rate limit
    }
    await sleep(GAP_MS);
  }
}

async function bazBatch(ids) {
  if (Date.now() < bazBlockUntil) return;
  const n = Math.min(bazMax(), ids.length), gap = Math.ceil(60000 / bazMax());
  for (let k = 0; k < n; k++) {
    if (Date.now() < bazBlockUntil) break;
    const id = ids[bazCursor++ % ids.length];
    try {
      bazCache.set(id, { at: Date.now(), list: await fetchBazaar(id) });
    } catch (e) {
      if (e.status === 429) {
        const ms = Math.max(BAZ_BLOCK_MS(), (e.retryAfter || 0) * 1000);
        bazBlockUntil = Date.now() + ms;
        console.error(`[baz] 429 (limite): bazaars em pausa ${Math.round(ms / 1000)}s`);
        break;
      }
      if (e.status === 401 && bazKey() && !bazKeyBad) { bazKeyBad = true; console.error('[baz] WEAV3R_KEY rejeitada (401): a usar o limite anónimo'); continue; }
      console.error(`[baz] item ${id}: ${e.message}`);
    }
    await sleep(gap);
  }
}

// junta as ofertas de bazaar (recentes e com preço plausível) às do Item Market
function withBazaar(it, now, maxAge) {
  const b = bazCache.get(it.id);
  if (!b || now - b.at > maxAge) return it;
  const lo = it.avg * BAZ_MIN_RATIO, hi = it.avg * BAZ_MAX_RATIO, ml = BAZ_MAX_LISTING_MIN();
  const extra = b.list.filter((l) => l.price >= lo && l.price <= hi && (!ml || !l.seen || (now / 1000 - l.seen) / 60 <= ml));
  return extra.length ? Object.assign({}, it, { listings: it.listings.concat(extra).sort((a, c) => a.price - c.price) }) : it;
}

const decorate = (it) => Object.assign({}, it, history.metrics(it.id));
const view = (id) => { const it = cache.get(id); return it ? decorate(withBazaar(it, Date.now(), MAX_AGE_MS())) : null; };

/** Atualiza um lote por chamada (rotativo) e devolve os itens em cache ainda recentes. */
async function getItems() {
  const key = KEY();
  if (!key) throw new Error('Falta TORN_API_KEY no .env');
  const ids = await getIds(key);
  await Promise.all([marketBatch(ids, key), BAZ_ON() ? bazBatch(ids) : null]);

  const set = new Set(ids), now = Date.now(), maxAge = MAX_AGE_MS();
  for (const [id, it] of cache) if (!set.has(id) || now - it.at > maxAge) cache.delete(id);
  for (const [id, b] of bazCache) if (!set.has(id) || now - b.at > maxAge) bazCache.delete(id);
  return [...cache.keys()].map(view);
}

/** Item já em cache (com bazaars, histórico, tendência) — ou null. */
const getCachedItem = (id) => view(Number(id));

/** Item atualizado agora se a cache tiver mais de maxAgeMs (usado pelo /item). */
async function getFreshItem(id, maxAgeMs = 180000) {
  id = Number(id);
  const c = cache.get(id), key = KEY();
  if (c && Date.now() - c.at <= maxAgeMs) return view(id);
  if (!key) return c ? view(id) : null;
  const it = await fetchItem(id, key);
  if (!(it.avg > 0)) return null;
  cache.set(id, it); names.set(id, it.name); history.record(id, it.avg);
  if (BAZ_ON() && Date.now() >= bazBlockUntil) {
    try { bazCache.set(id, { at: Date.now(), list: await fetchBazaar(id) }); }
    catch (e) { if (e.status === 429) bazBlockUntil = Date.now() + Math.max(BAZ_BLOCK_MS(), (e.retryAfter || 0) * 1000); }
  }
  return view(id);
}

/** Pesquisa por nome ou ID (para autocomplete e /item). */
function searchItems(q, max = 25) {
  q = String(q || '').trim().toLowerCase();
  if (/^\d+$/.test(q)) return [{ id: Number(q), name: names.get(Number(q)) || 'Item ' + q }];
  const out = [];
  for (const [id, name] of names) { if (!q || String(name).toLowerCase().includes(q)) out.push({ id, name }); if (out.length >= max) break; }
  return out;
}

module.exports = { getItems, getCachedItem, getFreshItem, searchItems };
