// Canal "best deals": uma mensagem por proposta com score >= threshold, removida quando deixa de existir.
const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const data = require('./dataSource');
const { enrich, computeScore } = require('./score');
const { proposalBlock } = require('./topBoard');
const { load } = require('./configStore');
const { clearChannelMessages } = require('./notificationCleanup');

const UNKNOWN_CHANNEL = 10003, UNKNOWN_MESSAGE = 10008;

// Garante que o ciclo e os comandos nunca alteram o estado ao mesmo tempo (partilhado por todos os feeds).
let queue = Promise.resolve();
const exclusive = (fn) => {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
};

// Cada feed = um canal com o seu próprio ficheiro de estado, intervalo de score e role a avisar.
const FEEDS = {
  // Todas as propostas com lucro líquido positivo (score >= 1), sem menção por omissão
  all: {
    file: 'deals-all-state.json',
    empty: { channelId: '', threshold: 1, ceiling: 0, interval: 60, max: 25, deals: {} },
    roleId: () => (process.env.DEALS_ALL_ROLE_ID || '').trim(),
  },
  // Só as melhores (score >= 70). Mantém o ficheiro e a role que já existiam.
  top: {
    file: 'deals-state.json',
    empty: { channelId: '', threshold: 70, ceiling: 0, interval: 60, max: 25, deals: {} },
    roleId: () => (process.env.DEALS_ROLE_ID || '1580413255505940714').trim(),
  },
};
const feedOf = (name) => {
  if (!FEEDS[name]) throw new Error(`Unknown deals feed: ${name}`);
  return FEEDS[name];
};

function getState(name = 'top') {
  const f = feedOf(name);
  try { return { ...f.empty, ...JSON.parse(fs.readFileSync(path.join(process.cwd(), f.file), 'utf8')) }; }
  catch { return { ...f.empty, deals: {} }; }
}
const saveState = (name, s) => fs.writeFileSync(path.join(process.cwd(), feedOf(name).file), JSON.stringify(s, null, 2));

/**
 * A MELHOR oferta de um item (maior score; empate: maior lucro líquido) com lucro líquido positivo
 * e threshold <= score (< ceiling, se definido). Devolve no máximo uma entrada, com chave = id do item:
 * cada feed nunca tem dois deals do mesmo item.
 */
function proposals(it, cfg, { threshold, ceiling }) {
  let best = null;
  for (const l of it.listings || []) {
    const o = enrich(it, l, cfg.settings);
    if (!(o.net > 0)) continue;
    const score = computeScore(o, cfg.buy, cfg.settings);
    if (score < threshold || (ceiling && score >= ceiling)) continue;
    if (!best || score > best.score || (score === best.score && o.net > best.o.net)) best = { it, o, score };
  }
  return new Map(best ? [[String(it.id), best]] : []);
}

const render = (r) => proposalBlock(r, null, 40, { extras: true });
// hora dos dados que confirmam a oferta
const checkedAt = (r) => (r.o.source === 'Bazaar' && r.it.bazAt) || r.it.at || Date.now();
const embedFor = (r, text) => new EmbedBuilder()
  .setColor(r.score >= 70 ? 0x2ecc71 : r.score >= 45 ? 0xf1c40f : 0xe74c3c)
  .setDescription(text)
  .setFooter({ text: `Item #${r.it.id} · checked` })
  .setTimestamp(checkedAt(r));

async function removeDeal(name, channel, state, key) {
  try { await channel.messages.delete(state.deals[key].messageId); }
  catch (e) { if (e.code !== UNKNOWN_MESSAGE) return console.error('[deals] delete:', e.message); } // tenta de novo depois
  delete state.deals[key];
  saveState(name, state);
}

/**
 * Garante uma vaga para um deal novo. Se o canal estiver cheio, apaga o deal de menor score
 * (só se for estritamente pior que o novo), para os melhores deals nunca ficarem de fora.
 */
async function makeRoom(name, channel, state, score) {
  if (Object.keys(state.deals).length < state.max) return true;
  const [worstKey, worst] = Object.entries(state.deals)
    .sort((a, b) => (a[1].score ?? -1) - (b[1].score ?? -1))[0] || [];
  if (!worst || (worst.score ?? -1) >= score) return false;
  await removeDeal(name, channel, state, worstKey);
  return Object.keys(state.deals).length < state.max;
}

/** Mantém no máximo UMA mensagem por item, sempre com a melhor oferta atual: atualiza, apaga ou publica. */
async function syncItem(name, channel, state, id, item, cfg) {
  const current = item ? proposals(item, cfg, state) : new Map();
  const key = String(id);
  const r = current.get(key) || null;

  // mensagens do item (o estado antigo podia ter várias, com chaves antigas): fica só a primeira
  const mine = Object.keys(state.deals).filter((k) => state.deals[k].itemId === id);
  for (const extra of mine.slice(1)) await removeDeal(name, channel, state, extra);
  if (mine.length && mine[0] !== key) { state.deals[key] = state.deals[mine[0]]; delete state.deals[mine[0]]; }

  const deal = mine.length ? state.deals[key] : null;
  if (deal && !r) {
    await removeDeal(name, channel, state, key);
  } else if (deal) {
    deal.score = r.score;
    const text = render(r);
    if (text !== deal.text || checkedAt(r) !== deal.checkedAt || r.o.source !== deal.source) {
      try {
        await channel.messages.edit(deal.messageId, { embeds: [embedFor(r, text)] });
        deal.text = text;
        deal.source = r.o.source; // a melhor oferta pode passar de Market para Bazaar (e vice-versa)
        deal.checkedAt = checkedAt(r);
      } catch (e) {
        if (e.code === UNKNOWN_MESSAGE) delete state.deals[key]; // apagada à mão: volta a ser publicada
        else console.error('[deals] edit:', e.message);
      }
    }
  } else if (r && await makeRoom(name, channel, state, r.score)) {
    const text = render(r);
    const role = feedOf(name).roleId();
    const msg = await channel.send({
      ...(role ? { content: `<@&${role}>`, allowedMentions: { roles: [role] } } : {}), // só esta role pode ser mencionada
      embeds: [embedFor(r, text)],
    });
    state.deals[key] = { itemId: id, source: r.o.source, score: r.score, messageId: msg.id, text, checkedAt: checkedAt(r) };
  }
  saveState(name, state);
}

async function cycle(client, name = 'top') {
  const state = getState(name);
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
    .map((it) => ({ id: it.id, score: Math.max(0, ...[...proposals(it, cfg, state).values()].map((r) => r.score)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.id);

  const byId = new Map(recent.map((it) => [it.id, it]));
  for (const id of new Set(tracked.concat(found))) await syncItem(name, channel, state, id, byId.get(id) || null, cfg);
}

/** Antes de cada verificação, pede dados novos das ofertas publicadas (união de todos os feeds, sem repetir). */
async function refreshTracked() {
  const deals = Object.keys(FEEDS).flatMap((n) => getState(n).channelId ? Object.values(getState(n).deals) : []);
  if (!deals.length) return;
  const ids = (l) => [...new Set(l.map((d) => d.itemId))];
  await data.refresh(ids(deals), ids(deals.filter((d) => d.source === 'Bazaar')));
}

/** Limpa os canais hot-deals no arranque e descarta os IDs das mensagens anteriores. */
async function clearDealsOnStartup(client) {
  return exclusive(async () => {
    let total = 0;
    for (const name of Object.keys(FEEDS)) {
      const state = getState(name);
      if (!state.channelId) continue;
      const channel = await client.channels.fetch(state.channelId).catch(() => null);
      if (!channel) {
        console.warn(`[deals:${name}] Canal não encontrado; estado de mensagens reiniciado.`);
        state.deals = {};
        saveState(name, state);
        continue;
      }
      const deleted = await clearChannelMessages(channel);
      state.deals = {};
      saveState(name, state);
      console.log(`[deals:${name}] ${deleted} mensagem(ns) apagada(s) no arranque.`);
      total += deleted;
    }
    return total;
  });
}

let timer = null;
let stopped = false;
function startDealsLoop(client) {
  stopped = false;
  const tick = async () => {
    await refreshTracked()
      .then(() => exclusive(async () => {
        for (const name of Object.keys(FEEDS)) {
          await cycle(client, name).catch((e) => console.error(`[deals:${name}]`, e.message));
        }
      }))
      .catch((e) => console.error('[deals]', e.message));
    // um único ciclo para todos os feeds: usa o intervalo mais curto dos feeds ativos
    const intervals = Object.keys(FEEDS).map(getState).filter((s) => s.channelId).map((s) => s.interval);
    if (!stopped) timer = setTimeout(tick, Math.min(60, ...intervals) * 1000);
  };
  timer = setTimeout(tick, 5000);
}
function stopDealsLoop() { stopped = true; clearTimeout(timer); }

/** Altera as opções de um feed (/deals). Mudar ou desligar o canal apaga as mensagens antigas. */
const configure = (client, patch, name = 'top') => exclusive(async () => {
  const state = getState(name);
  if (patch.channelId !== undefined && patch.channelId !== state.channelId && state.channelId) {
    const old = await client.channels.fetch(state.channelId).catch((e) => {
      if (e.code !== UNKNOWN_CHANNEL) console.error(`[deals:${name}]`, e.message);
      return null;
    });
    if (old) for (const key of Object.keys(state.deals)) await removeDeal(name, old, state, key);
    state.deals = {};
  }
  Object.assign(state, patch);
  saveState(name, state);
  return state;
});

module.exports = { FEEDS: Object.keys(FEEDS), refreshTracked, startDealsLoop, stopDealsLoop, configure, getState, cycle, clearDealsOnStartup };
