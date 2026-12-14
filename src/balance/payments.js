// Poller: lê os eventos da conta do bot no Torn e credita automaticamente quem lhe enviou dinheiro.
const store = require("./store");
const torn = require("./torn");
const { everyMs, num } = require("../settings");

const POLL_MS = () => everyMs(num(process.env.PAYMENT_POLL_SECONDS, 30, 15, 3600));
const fmt = (n) => Number(n).toLocaleString("en-US");
let timer = null, stopped = false, running = false;

async function notify(client, p, result) {
  const channelId = (require("../admin/log").channelId() || process.env.BALANCE_LOG_CHANNEL_ID || "").trim();
  const who = `${p.tornName || "Unknown"} [${p.tornId ?? "anonymous"}]`;
  let line;
  if (result.status === "credited") line = `💰 **$${fmt(p.amount)}** from ${who} credited to <@${result.discordId}>. New balance: **$${fmt(result.balance)}**`;
  else if (result.status === "unclaimed") line = `⚠️ **$${fmt(p.amount)}** from ${who} received, but this player has no linked profile. It will be credited when they use \`/link\`.`;
  else line = `⚠️ **$${fmt(p.amount)}** received from an anonymous sender (event ${p.eventId}). Needs manual review.`;

  if (channelId) {
    const ch = await client.channels.fetch(channelId).catch(() => null);
    if (ch) await ch.send({ content: line, allowedMentions: { parse: [] } }).catch(() => {});
  }
  if (result.status === "credited") {
    const user = await client.users.fetch(result.discordId).catch(() => null);
    if (user) await user.send(`Thank you for using **Torn Check**! **$${fmt(p.amount)}**. Your balance is now **$${fmt(result.balance)}**.`).catch(() => {});
  }
}

async function poll(client) {
  let cursor = await store.getCursor();
  const now = Math.floor(Date.now() / 1000);
  if (cursor == null) { // primeira execução: ignora o histórico antigo
    await store.setCursor(now);
    console.log("[balance] Poller iniciado; só serão creditados pagamentos a partir de agora.");
    return;
  }
  // margem de 2 min: o id do evento garante que nada é creditado duas vezes
  const events = (await torn.getEvents(Math.max(0, cursor - 120))).sort((a, b) => a.timestamp - b.timestamp);

  let maxTs = cursor;
  for (const ev of events) {
    const money = torn.parseMoneyEvent(ev.html);
    if (money && money.amount > 0) {
      const p = { eventId: ev.id, timestamp: ev.timestamp, ...money };
      const result = await store.recordPayment(p);
      if (!result.duplicate) {
        console.log(`[balance] Payment ${ev.id}: $${money.amount} from ${money.tornId} -> ${result.status}`);
        await notify(client, p, result).catch((e) => console.error("[balance] notify:", e.message));
      }
    }
    if (ev.timestamp > maxTs) maxTs = ev.timestamp;
  }
  if (maxTs > cursor) await store.setCursor(maxTs);
}

function startPaymentLoop(client) {
  stopped = false;
  const tick = async () => {
    if (stopped) return;
    if (!running) {
      running = true;
      try { await poll(client); } catch (e) { console.error("[balance] poll failed:", e.message); }
      running = false;
    }
    if (!stopped) timer = setTimeout(tick, POLL_MS());
  };
  timer = setTimeout(tick, 3000);
  console.log(`[balance] Deteção de pagamentos ativa (a cada ${POLL_MS() / 1000}s).`);
}

function stopPaymentLoop() { stopped = true; if (timer) clearTimeout(timer); }

module.exports = { startPaymentLoop, stopPaymentLoop };
