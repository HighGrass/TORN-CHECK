const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } = require("discord.js");
const store = require("./store");
const admin = require("../admin/log");

const BUTTON_ID = "giveaway:join";
const unix = (d) => Math.floor(d.getTime() / 1000);

const message = (g) => ({
  embeds: [new EmbedBuilder().setColor(0x2ecc71).setTitle(`🎉 Giveaway: ${store.prizeText(g)}`).setDescription(
    `**Winners:** ${g.winnerCount}\n**Entries:** ${g.entries?.length || 0}\n**Ends:** <t:${unix(g.endsAt)}:f> (<t:${unix(g.endsAt)}:R>)\n\n` +
    `**Who can enter:** ${store.accessText(g)}\n${g.auto ? "Players with an eligible plan are **entered automatically**.\n" : ""}Winners are drawn at random.`)],
  components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(BUTTON_ID).setLabel("Enter").setStyle(ButtonStyle.Success))]
});

const shown = new Map(); // id -> nº de inscritos que a mensagem mostra
const pending = new Set();

async function refresh(client, id) {
  const g = await store.syncAuto(id) || await store.get(id);
  if (!g || g.status !== "open" || shown.get(id) === g.entries.length) return;
  const channel = await client.channels.fetch(g.channelId);
  await channel.messages.edit(id, message(g));
  shown.set(id, g.entries.length);
}

// Junta vários cliques seguidos numa só edição da mensagem.
function scheduleRefresh(client, id) {
  if (pending.has(id)) return;
  pending.add(id);
  setTimeout(() => {
    pending.delete(id);
    refresh(client, id).catch((e) => console.error(`[giveaway] ${id}:`, e.message));
  }, 3000);
}

async function handleJoin(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const r = await store.enter(i.message.id, i.user.id);
  if (!r.error && !r.already) scheduleRefresh(i.client, i.message.id);
  return i.editReply(r.error ? `❌ ${r.error}` : r.already ? "You're already in this giveaway." : "✅ You're in. Good luck!");
}

// Fecha a mensagem original e anuncia o resultado.
async function announce(client, g, cancelled = false) {
  await admin.log(`🎉 Giveaway \`${g._id}\` (${store.prizeText(g)}) ${cancelled ? "cancelled" : `ended. Entries: ${g.entries.length}. Winners: ${g.winners.map((u) => `<@${u}>`).join(", ") || "none"}`}.`, { guildId: g.guildId });
  const channel = await client.channels.fetch(g.channelId).catch(() => null);
  if (!channel) return;
  const msg = await channel.messages.fetch(g._id).catch(() => null);
  const result = cancelled ? "Cancelled." : g.winners.length
    ? `**Winners:** ${g.winners.map((u) => `<@${u}>`).join(", ")}`
    : "No eligible entries, so there are no winners.";
  const embed = new EmbedBuilder().setColor(0x95a5a6).setTitle(`🎉 Giveaway ended: ${store.prizeText(g)}`).setDescription(result);
  if (msg) await msg.edit({ embeds: [embed], components: [] }).catch(() => {});
  if (!cancelled && g.winners.length) {
    await channel.send({ content: `🎉 Congratulations ${g.winners.map((u) => `<@${u}>`).join(", ")}! You won **${store.prizeText(g)}**.`,
      allowedMentions: { users: g.winners } }).catch((e) => console.error("[giveaway] anúncio:", e.message));
  }
}

let timer = null, stopped = false, chain = Promise.resolve();

// Um sorteio de cada vez (loop e /giveaway end partilham a fila).
function endGiveaway(client, id) {
  const next = chain.then(async () => {
    const g = await store.draw(id, async (giveaway, userId) => {
      const guild = await client.guilds.fetch(giveaway.guildId);
      // 10007/10013 = já não está no servidor
      return guild.members.fetch(userId).then(() => true, (e) => { if (e.code === 10007 || e.code === 10013) return false; throw e; });
    });
    if (!g) return false;
    await announce(client, g);
    await store.finish(id);
    return true;
  });
  chain = next.catch(() => {});
  return next;
}

function startGiveawayLoop(client) {
  stopped = false;
  const tick = async () => {
    try {
      for (const g of await store.listOpen()) {
        if (g.endsAt > new Date()) await refresh(client, g._id).catch((e) => console.error(`[giveaway] ${g._id}:`, e.message));
      }
      for (const g of await store.listDue(new Date())) {
        await endGiveaway(client, g._id).catch((e) => console.error(`[giveaway] ${g._id}:`, e.message));
      }
    } catch (e) { console.error("[giveaway] loop:", e.message); }
    if (!stopped) timer = setTimeout(tick, 30_000);
  };
  timer = setTimeout(tick, 5000);
}
function stopGiveawayLoop() { stopped = true; if (timer) clearTimeout(timer); }

module.exports = { BUTTON_ID, scheduleRefresh, message, handleJoin, announce, endGiveaway, startGiveawayLoop, stopGiveawayLoop };
