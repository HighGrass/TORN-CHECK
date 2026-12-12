// Role mencionada nas propostas: a escolhida no /notified (guardada na BD).
const store = require("./notifyStore");

// Só usada enquanto o /notified ainda não tiver sido executado neste servidor.
const fallback = () => (process.env.DEALS_ROLE_ID || "1580413255505940714").trim();

async function notifiedRole(guildId) {
  const cfg = await store.getConfig(guildId).catch(() => null);
  return cfg?.roleId || fallback();
}

module.exports = { notifiedRole };
