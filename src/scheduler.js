const { refreshTop, BOARDS } = require('./topBoard');
const { getItems: defaultGetItems } = require('./dataSource');

/**
 * getItems: async () => items[]  (a função do teu bot que devolve os itens com listings)
 * Atualiza o Top e o Trends a cada `everyMs` (por omissão 60 s), sem sobreposição de ciclos.
 */
function startTopLoop(client, getItems = defaultGetItems, everyMs = 60000) {
  client.getItems = getItems;
  const tick = () => Object.keys(BOARDS).forEach((name) =>
    refreshNow(client, name).catch((e) => console.error(`[${name}]`, e)));
  tick();
  return setInterval(tick, Math.max(15000, everyMs));
}

const busy = new Set(); // um bloqueio por canal
async function refreshNow(client, name = 'top') {
  const source = typeof client.getItems === 'function' ? client.getItems : defaultGetItems;
  if (busy.has(name)) return { ok: false, reason: 'busy' };
  busy.add(name);
  try { return await refreshTop(client, await source(), name); }
  finally { busy.delete(name); }
}

module.exports = { startTopLoop, refreshNow };
