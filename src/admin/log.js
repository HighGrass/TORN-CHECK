// Canal de administração: um único sítio por onde passam todas as notificações.
let col = null, client = null;
const channels = new Map(); // guildId -> channelId

async function init(db) {
  col = db.collection("admin_config"); // _id = guildId
  for (const c of await col.find({}).toArray()) if (c.channelId) channels.set(c._id, c.channelId);
}

async function setChannel(guildId, channelId) {
  await col.updateOne({ _id: guildId }, { $set: { channelId } }, { upsert: true });
  channels.set(guildId, channelId);
}

const channelId = () => channels.values().next().value || "";

// Sem guildId (ex.: pagamentos, erros) vai para todos os canais configurados.
async function log(content, { guildId, components } = {}) {
  if (!client) return false;
  const ids = guildId ? [channels.get(guildId)] : [...channels.values()];
  let sent = false;
  for (const id of ids.filter(Boolean)) {
    try {
      const ch = await client.channels.fetch(id);
      await ch.send({ content: content.slice(0, 2000), components, allowedMentions: { parse: [] } });
      sent = true;
    } catch (e) { console.warn("[admin] Não consegui escrever no canal:", e.message); }
  }
  return sent;
}

// Reencaminha os console.error para o canal, sem segredos e sem inundar.
const SECRETS = ["DISCORD_TOKEN", "TORN_API_KEY", "MONGODB_URI", "WEAV3R_KEY"];
const clean = (text) => SECRETS.reduce((t, k) => process.env[k] ? t.split(process.env[k]).join("***") : t, text)
  .replace(/mongodb(\+srv)?:\/\/\S+/g, "mongodb://***").replace(/([?&]key=)[^&\s]+/g, "$1***");
const recent = new Map();
let minute = 0, count = 0;

function forwardErrors() {
  const original = console.error.bind(console);
  console.error = (...args) => {
    original(...args);
    const text = clean(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ")).slice(0, 1500);
    const now = Date.now(), m = Math.floor(now / 60_000);
    if (m !== minute) { minute = m; count = 0; }
    for (const [k, t] of recent) if (now - t > 600_000) recent.delete(k);
    if (recent.has(text) || count >= 5) return; // o mesmo erro só de 10 em 10 min, máx. 5 por minuto
    recent.set(text, now); count++;
    log(`🛠️ **Bot error**\n\`\`\`\n${text.replace(/```/g, "'''")}\n\`\`\``).catch(() => {});
  };
}

const start = (c) => { client = c; };

module.exports = { init, start, setChannel, channelId, log, forwardErrors };
