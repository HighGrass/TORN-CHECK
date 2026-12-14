// Transações: todos os movimentos de saldo passam pelo balance_ledger, por isso basta segui-lo.
const balanceStore = require("../balance/store");
const admin = require("./log");

const fmt = (n) => Number(n).toLocaleString("en-US");
let timer = null, stopped = false;

async function tick() {
  if (!admin.channelId()) return;
  const col = balanceStore.getDb().collection("balance_ledger");
  const rows = await col.find({ adminLogged: { $ne: true } }).sort({ at: 1 }).limit(10).toArray();
  for (const r of rows) {
    // Os pagamentos do Torn já são anunciados pelo sistema de pagamentos.
    if (!String(r.note).startsWith("Torn payment")) {
      const ok = await admin.log(`💳 <@${r.discordId}> **${r.amount >= 0 ? "+" : "-"}$${fmt(Math.abs(r.amount))}** (${r.type}) · ${r.note}` +
        `${r.by ? ` · by <@${r.by}>` : ""} · balance $${fmt(r.balanceAfter)}`);
      if (!ok) return;
    }
    await col.updateOne({ _id: r._id }, { $set: { adminLogged: true } });
  }
}

// Ao configurar o canal pela primeira vez, o histórico antigo não é reenviado.
const skipHistory = () => balanceStore.getDb().collection("balance_ledger").updateMany({}, { $set: { adminLogged: true } });

function startLedgerLog() {
  stopped = false;
  const run = async () => {
    try { await tick(); } catch (e) { console.error("[admin] ledger:", e.message); }
    if (!stopped) timer = setTimeout(run, 10_000);
  };
  timer = setTimeout(run, 5000);
}
const stopLedgerLog = () => { stopped = true; if (timer) clearTimeout(timer); };

module.exports = { startLedgerLog, stopLedgerLog, skipHistory, tick };
