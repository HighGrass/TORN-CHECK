// Pedidos à API do Torn para o sistema de saldo (usa o limitador partilhado do bot).
const { tornSlot, tornTooMany } = require("../tornLimit");

const KEY = () => (process.env.TORN_API_KEY || "").trim();

async function tornGet(url, params = {}) {
  await tornSlot(true); // prioritário: pagamentos e ações de utilizadores passam à frente da recolha
  const qs = new URLSearchParams({ ...params, key: KEY() });
  const res = await fetch(`${url}${url.includes("?") ? "&" : "?"}${qs}`, { signal: AbortSignal.timeout(15000) });
  if (res.status === 429) { tornTooMany(); throw new Error("Torn API: HTTP 429"); }
  const json = await res.json();
  if (json && json.error) {
    if (json.error.code === 5) tornTooMany();
    const err = new Error(`Torn API error ${json.error.code}: ${json.error.error}`);
    err.code = json.error.code;
    throw err;
  }
  return json;
}

// Eventos recentes da conta dona da chave (inclui "X sent you $N").
async function getEvents(from) {
  const json = await tornGet("https://api.torn.com/user/", { selections: "events", from, limit: 100 });
  return Object.entries(json.events || {}).map(([id, e]) => ({ id, timestamp: e.timestamp, html: e.event || "" }));
}

// Confirma que o Discord ID está ligado a este jogador no Torn (verificação de identidade).
async function getDiscordLink(tornId) {
  const json = await tornGet(`https://api.torn.com/v2/user/${tornId}/discord`);
  const d = json.discord || {};
  return { discordId: d.discordID ? String(d.discordID) : null };
}

async function getProfile(tornId) {
  const json = await tornGet(`https://api.torn.com/user/${tornId}`, { selections: "profile" });
  return { tornId: json.player_id, name: json.name };
}

// Tenta resolver o jogador do Torn a partir do Discord ID (só funciona se verificado no Torn).
// null = não registado. Outros erros (API em baixo, limite, chave) são lançados.
async function findByDiscordId(discordId) {
  try {
    const p = await getProfile(discordId);
    return p.tornId ? p : null;
  } catch (e) {
    if (e.code === 6) return null; // "Incorrect ID": Discord sem conta Torn associada
    throw e;
  }
}

// "You were sent $5,000,000 from <a href=...XID=123>Nome</a> with the message: ..." -> pagamento
// Ancorado no início: texto escrito pelo remetente na mensagem nunca conta como pagamento.
function parseMoneyEvent(html) {
  const clean = (h) => h.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  const m = clean(html).match(/^You were sent \$([\d,]+) from (.+?)(?: with the message:? ?(.*?))?\.?$/i);
  if (!m) return null;
  // o link do remetente só é procurado antes da mensagem
  const sender = html.split(/with the message/i)[0];
  const idm = sender.match(/XID=(\d+)/i);
  return {
    tornId: idm ? Number(idm[1]) : null,
    tornName: idm ? m[2].trim() : null,
    amount: Number(m[1].replace(/,/g, "")),
    message: (m[3] || "").trim()
  };
}

module.exports = { getEvents, getDiscordLink, getProfile, findByDiscordId, parseMoneyEvent };
