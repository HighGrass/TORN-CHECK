// Canal "best deals": uma mensagem por proposta com score >= threshold, removida quando deixa de existir.
const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const data = require('./dataSource');
const { enrich, computeScore } = require('./score');
const { proposalBlock } = require('./topBoard');
const { load } = require('./configStore');
const { clearChannelMessages } = require('./notificationCleanup');

const FILE = path.join(process.cwd(), 'deals-state.json');
const EMPTY = { channelId: '', threshold: 70, interval: 60, max: 25, deals: {} };
// Role avisada em cada proposta nova (pode ser trocada com DEALS_ROLE_ID no .env)
const roleId = () => (process.env.DEALS_ROLE_ID || '1580413255505940714').trim();
const UNKNOWN_CHANNEL = 10003, UNKNOWN_MESSAGE = 10008;

function getState() {
  try { return { ...EMPTY, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; }
  catch { return { ...EMPTY, deals: {} }; }
}
const saveState = (s) => fs.writeFileSync(FILE, JSON.stringify(s, null, 2));

// Garante que o ciclo e os comandos nunca alteram o estado ao mesmo tempo.
let queue = Promise.resolve();
const exclusive = (fn) => {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
};

const keyOf = (id, l) => `${id}|${l.source}|${l.who || ''}|${l.price}`;

/** Todas as ofertas de um item com lucro líquido positivo e score >= threshold. */
function proposals(it, cfg, threshold) {
  const out = new Map();
  for (const l of it.listings || []) {
    const o = enrich(it, l, cfg.settings);
    if (!(o.net > 0)) continue;
    const score = computeScore(o, cfg.buy, cfg.settings);
    if (score >= threshold) out.set(keyOf(it.id, l), { it, o, score });
  }
  return out;
}

const render = (r) => proposalBlock(r, null, 40);
// hora dos dados que confirmam a oferta
const checkedAt = (r) => (r.o.source === 'Bazaar' && r.it.bazAt) || r.it.at || Date.now();
const embedFor = (r, text) => new EmbedBuilder()
  .setColor(r.score >= 70 ? 0x2ecc71 : r.score >= 45 ? 0xf1c40f : 0xe74c3c)
  .setDescription(text)
  .setFooter({ text: `Item #${r.it.id} · checked` })
  .setTimestamp(checkedAt(r));

/**
 * Liga cada mensagem à oferta atual: a mesma, ou a do mesmo vendedor com preço novo.
 * O Item Market não identifica vendedores: aceita a oferta com preço mais próximo (até 5%).
 */
function matchDeals(state, id, current) {
  const mine = Object.keys(state.deals).filter((key) => state.deals[key].itemId === id);
  const free = new Map(current);
  mine.forEach((key) => free.delete(key));

  return mine.map((key) => {
    if (current.has(key)) return [key, current.get(key)];
    const parts = key.split('|');
    const source = parts[1], who = parts.slice(2, -1).join('|'), price = Number(parts[parts.length - 1]);
    const diff = (r) => Math.abs(r.o.price - price) / price;
    const [next] = [...free]
      .filter(([, r]) => r.o.source === source && (who ? r.o.who === who : diff(r) <= 0.05))
      .sort((a, b) => diff(a[1]) - diff(b[1]));
    if (!next) return [key, null];
    const [newKey, r] = next;
    free.delete(newKey);
    state.deals[newKey] = state.deals[key];
    delete state.deals[key];
    return [newKey, r];
  });
}

async function removeDeal(channel, state, key) {
  try { await channel.messages.delete(state.deals[key].messageId); }
  catch (e) { if (e.code !== UNKNOWN_MESSAGE) return console.error('[deals] delete:', e.message); } // tenta de novo depois
  delete state.deals[key];
  saveState(state);
}

/** Compara as mensagens de um item com as ofertas atuais: atualiza, apaga e publica. */
async function syncItem(channel, state, id, item, cfg) {
  const current = item ? proposals(item, cfg, state.threshold) : new Map();

  for (const [key, r] of matchDeals(state, id, current)) {
    const deal = state.deals[key];
    if (!r) {
      await removeDeal(channel, state, key);
      continue;
    }
    const text = render(r);
    if (text === deal.text && checkedAt(r) === deal.checkedAt) continue;
    try {
      await channel.messages.edit(deal.messageId, { embeds: [embedFor(r, text)] });
      deal.text = text;
      deal.checkedAt = checkedAt(r);
    } catch (e) {
      if (e.code === UNKNOWN_MESSAGE) delete state.deals[key]; // apagada à mão: volta a ser publicada
      else console.error('[deals] edit:', e.message);
    }
  }

  for (const [key, r] of [...current].sort((a, b) => b[1].score - a[1].score)) {
    if (state.deals[key] || Object.keys(state.deals).length >= state.max) continue;
    const text = render(r);
    const msg = await channel.send({
      content: `<@&${roleId()}>`,
      allowedMentions: { roles: [roleId()] }, // só esta role pode ser mencionada
      embeds: [embedFor(r, text)],
    });
    state.deals[key] = { itemId: id, source: r.o.source, messageId: msg.id, text, checkedAt: checkedAt(r) };
    saveState(state); // guarda logo, para não perder mensagens se o bot fechar
  }
  saveState(state);
}

async function cycle(client) {
  const state = getState();
  if (!state.channelId) return;
  const channel = await client.channels.fetch(state.channelId).catch(() => null);
  if (!channel) return;
  const cfg = load();

  // Só lê os dados já recolhidos: nenhum pedido às APIs.
  const tracked = [...new Set(Object.values(state.deals).map((d) => d.itemId))];

  // propostas novas, só em dados acabados de recolher
  const freshMs = Math.max(120, state.interval * 2) * 1000;
  const recent = await data.getItems();
  const found = recent
    .filter((it) => !tracked.includes(it.id) && Date.now() - it.at <= freshMs)
    .map((it) => ({ id: it.id, score: Math.max(0, ...[...proposals(it, cfg, state.threshold).values()].map((r) => r.score)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.id);

  const byId = new Map(recent.map((it) => [it.id, it]));
  for (const id of tracked.concat(found)) await syncItem(channel, state, id, byId.get(id) || null, cfg);
}

/** Antes de cada verificação, pede dados novos das ofertas publicadas. */
async function refreshTracked() {
  const { channelId, deals } = getState();
  if (!channelId) return;
  const list = Object.values(deals);
  const ids = (l) => [...new Set(l.map((d) => d.itemId))];
  await data.refresh(ids(list), ids(list.filter((d) => d.source === 'Bazaar')));
}


/** Limpa o canal hot-deals no arranque e descarta os IDs das mensagens anteriores. */
async function clearDealsOnStartup(client) {
  return exclusive(async () => {
    const state = getState();
    if (!state.channelId) return 0;
    const channel = await client.channels.fetch(state.channelId).catch(() => null);
    if (!channel) {
      console.warn('[deals] Canal hot-deals não encontrado; estado de mensagens reiniciado.');
      state.deals = {};
      saveState(state);
      return 0;
    }
    const deleted = await clearChannelMessages(channel);
    state.deals = {};
    saveState(state);
    console.log(`[deals] ${deleted} mensagem(ns) apagada(s) no arranque.`);
    return deleted;
  });
}

let timer = null;
let stopped = false;
function startDealsLoop(client) {
  stopped = false;
  const tick = async () => {
    await refreshTracked().then(() => exclusive(() => cycle(client))).catch((e) => console.error('[deals]', e.message));
    if (!stopped) timer = setTimeout(tick, getState().interval * 1000);
  };
  timer = setTimeout(tick, 5000);
}
function stopDealsLoop() { stopped = true; clearTimeout(timer); }

/** Altera as opções (/deals). Mudar ou desligar o canal apaga as mensagens antigas. */
const configure = (client, patch) => exclusive(async () => {
  const state = getState();
  if (patch.channelId !== undefined && patch.channelId !== state.channelId && state.channelId) {
    const old = await client.channels.fetch(state.channelId).catch((e) => {
      if (e.code !== UNKNOWN_CHANNEL) console.error('[deals]', e.message);
      return null;
    });
    if (old) for (const key of Object.keys(state.deals)) await removeDeal(old, state, key);
    state.deals = {};
  }
  Object.assign(state, patch);
  saveState(state);
  return state;
});

module.exports = { refreshTracked, startDealsLoop, stopDealsLoop, configure, getState, cycle, clearDealsOnStartup };
