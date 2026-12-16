// Canal "best deals": uma mensagem por proposta com score >= threshold, removida quando deixa de existir.
const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const data = require('./dataSource');
const { enrich, computeScore } = require('./score');
const { proposalBlock, moreRow, headline } = require('./topBoard');
const { notifiedRole } = require('./notify/mention');
const { chartFor } = require('./chartService');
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

// Cada feed = um canal com o seu próprio ficheiro de estado, intervalo de score .
const FEEDS = {
  // Todas as propostas com lucro líquido positivo (score >= 1)
  all: {
    file: 'deals-all-state.json',
    empty: { channelId: '', threshold: 1, ceiling: 0, interval: 60, max: 25, deals: {} },
  },
  // Só as melhores (score >= 70). Mantém o ficheiro que já existia.
  top: {
    file: 'deals-state.json',
    empty: { channelId: '', threshold: 70, ceiling: 0, interval: 60, max: 25, deals: {} },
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

const render = async (name, r) => proposalBlock(r, null, 40, false, await chartFor(`deals-${name}`, r.it.id));
// Menção + resumo na notificação, e o botão "See more" em cada oferta
const message = async (channel, r, text) => ({
  ...headline(await notifiedRole(channel.guildId), r),
  embeds: [embedFor(r, text)],
  components: [moreRow(r.it.id)],
});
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
    const text = await render(name, r);
    if (text !== deal.text || checkedAt(r) !== deal.checkedAt || r.o.source !== deal.source) {
      try {
        await channel.messages.edit(deal.messageId, await message(channel, r, text));
        deal.text = text;
        deal.source = r.o.source; // a melhor oferta pode passar de Market para Bazaar (e vice-versa)
        deal.checkedAt = checkedAt(r);
      } catch (e) {
        if (e.code === UNKNOWN_MESSAGE) delete state.deals[key]; // apagada à mão: volta a ser publicada
        else console.error('[deals] edit:', e.message);
      }
    }
  } else if (r && await makeRoom(name, channel, state, r.score)) {
    const text = await render(name, r);
    const msg = await channel.send(await message(channel, r, text));
    require('./stats/channels').recordDeal(r); // contador total-deals
    state.deals[key] = { itemId: id, source: r.o.source, score: r.score, messageId: msg.id, text, checkedAt: checkedAt(r) };
  }
  saveState(name, state);
}

/**
 * Recebe os itens um a um e guarda só os ids e scores das melhores propostas novas
 * (no máximo `max`), nunca os itens completos.
 */
function collector(name, cfg, periodMs) {
  const state = getState(name);
  const tracked = new Set(Object.values(state.deals).map((d) => d.itemId));
  // propostas novas, só em dados acabados de recolher
  const freshMs = Math.max(120000, periodMs * 2);
  const best = [];
  return {
    name,
    best,
    add(it) {
      if (tracked.has(it.id) || Date.now() - it.at > freshMs) return;
      const r = [...proposals(it, cfg, state).values()][0];
      if (!r || !(r.score > 0)) return;
      best.push({ id: it.id, score: r.score });
      best.sort((a, b) => b.score - a.score);
      if (best.length > state.max) best.length = state.max;
    },
  };
}

/** Atualiza o canal de um feed com o que o collector encontrou. */
const publish = (client, { name, best }, verified = null) => exclusive(async () => {
  const state = getState(name);
  if (!state.channelId) return;
  const channel = await client.channels.fetch(state.channelId).catch(() => null);
  if (!channel) return;
  const cfg = load();

  const tracked = [...new Set(Object.values(state.deals).map((d) => d.itemId))];
  const ids = [...new Set(tracked.concat(best.map((x) => x.id)))];
  const byId = new Map();
  if (ids.length) await data.forEachItem((it) => byId.set(it.id, it), ids);
  for (const id of ids) {
    let item = byId.get(id) || null;
    // Antes de publicar ou manter uma proposta, confirma-a com dados atuais.
    if (item && proposals(item, cfg, state).size) {
      const published = tracked.includes(id);
      // Com `verified` (ciclo do scheduler) a oferta já foi confirmada uma única vez para todos os canais.
      item = verified && verified.has(id) ? verified.get(id)
        : await data.freshItem(id, published ? data.SHOWN_MAX_MS : data.NEW_MAX_MS);
      if (!item) continue; // não confirmada: não publica; a já publicada fica para a próxima volta
    }
    await syncItem(name, channel, state, id, item, cfg);
  }
});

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

module.exports = { FEEDS: Object.keys(FEEDS), refreshTracked, configure, getState, collector, publish, clearDealsOnStartup };
