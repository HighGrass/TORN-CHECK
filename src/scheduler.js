const { refreshTop } = require('./topBoard');
const { getItems: defaultGetItems } = require('./dataSource');

/**
 * getItems: async () => items[]  (a função do teu bot que devolve os itens com listings)
 * Atualiza o Top a cada `everyMs` (por omissão 60 s), sem sobreposição de ciclos.
 */
function startTopLoop(client, getItems = defaultGetItems, everyMs = 60000) {
  client.getItems = getItems;
  const tick = () => refreshNow(client).catch((e) => console.error('[top]', e));
  tick();
  return setInterval(tick, Math.max(15000, everyMs));
}

let busy = false;
async function refreshNow(client) {
  const source = typeof client.getItems === 'function' ? client.getItems : defaultGetItems;
  if (busy) return { ok: false, reason: 'busy' };
  busy = true;
  try { return await refreshTop(client, await source()); }
  finally { busy = false; }
}

module.exports = { startTopLoop, refreshNow };
