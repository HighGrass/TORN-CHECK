// Mensagem pública (um embed) com o estado do coletor. É editada no MESMO ciclo (5 min) dos canais de estatísticas.
// Config: stats_config  _id = "status:<guildId>"  { channelId, messageId }   (criada pelo comando /collectorstatus)
const { EmbedBuilder, ChannelType, PermissionFlagsBits } = require("discord.js");
const data = require("../dataSource");

const STALL_MS = 3 * 60_000;
let db = null;
const init = (database) => { db = database; };

const n = (v) => Math.round(Number(v) || 0).toLocaleString("en-US");
const ms = (d) => (d ? new Date(d).getTime() : 0);
const rel = (t, f = "R") => (t ? `<t:${Math.floor(t / 1000)}:${f}>` : "—");
const pct = (a, b) => (b > 0 ? `${(a / b * 100).toFixed(1)}%` : "—");
const dur = (min) => (min < 1 ? "<1 min" : min < 90 ? `${Math.round(min)} min` : `${(min / 60).toFixed(1)} h`);

async function build() {
  const [st, items, snaps] = await Promise.all([
    db.collection("collector_state").findOne({ _id: "collector" }),
    db.collection("market_latest").estimatedDocumentCount(),
    db.collection("market_snapshots").estimatedDocumentCount(),
  ]);
  const s = data.getStats(), now = Date.now();
  const lastProgress = ms(st && st.lastProgressAt), started = ms(st && st.startedAt);
  const running = !!st && now - lastProgress <= STALL_MS;

  const sessionMin = started ? (now - started) / 60000 : 0;
  const rate = sessionMin >= 5 ? (st.processed || 0) / sessionMin : s.rpm;   // itens/min reais (ou o limite, no arranque)
  const total = Number(st && st.totalProcessed) || 0, totalErr = Number(st && st.totalErrors) || 0;

  const bazaar = !s.bazaarOn ? "⚪ Off" : s.bazaarPausedUntil ? `⏸️ Paused, back ${rel(s.bazaarPausedUntil)}` : "✅ Active";

  return new EmbedBuilder()
    .setTitle("📡 Collector status")
    .setColor(running ? 0x2ecc71 : 0xe74c3c)
    .addFields(
      { name: "Status", value: `${running ? "🟢 Running" : "🔴 Stalled"}\nUp since ${rel(started)}`, inline: true },
      { name: "Items checked (all time)", value: `**${n(total)}**\nsince ${rel(ms(st && st.trackingSince), "D")}`, inline: true },
      { name: "This session", value: n(st && st.processed), inline: true },
      { name: "Errors", value: `${n(totalErr)} all time (${pct(totalErr, total + totalErr)})\n${n(st && st.errors)} this session`, inline: true },
      { name: "Fresh data", value: `${n(s.fresh)} / ${n(s.tracked)} items (${pct(s.fresh, s.tracked)})\nless than ${s.maxAgeMin} min old`, inline: true },
      { name: "Speed", value: `≈ ${rate.toFixed(0)} items/min (limit ${s.rpm.toFixed(0)})\nfull cycle ≈ ${dur(rate > 0 ? s.tracked / rate : 0)}`, inline: true },
      { name: "Bazaars", value: bazaar, inline: true },
      { name: "Database", value: `${n(items)} items · ${n(snaps)} history records`, inline: true },
      { name: "Last item", value: `${(st && st.lastItemName) || "—"}\n${rel(lastProgress)}`, inline: true },
    )
    .setFooter({ text: `Updates every 5 min · speed ${Math.round(s.speed * 100)}%` })
    .setTimestamp();
}

const key = (guild) => ({ _id: `status:${guild.id}` });

/** Edita a mensagem (ou volta a criá-la se alguém a apagou). Sem config = não faz nada. */
async function update(guild) {
  if (!db) return;
  const cfg = await db.collection("stats_config").findOne(key(guild));
  if (!cfg) return;
  const channel = await guild.channels.fetch(cfg.channelId).catch(() => null);
  if (!channel) return;
  const payload = { embeds: [await build()] };
  const msg = await channel.messages.fetch(cfg.messageId).catch(() => null);
  if (msg) { await msg.edit(payload); return; }
  const sent = await channel.send(payload);
  await db.collection("stats_config").updateOne(key(guild), { $set: { messageId: sent.id } });
}

/** Cria a mensagem. Sem canal indicado, cria #collector-status (todos veem, só o bot escreve). */
async function setup(guild, channel) {
  const me = guild.members.me;
  if (!channel) {
    channel = await guild.channels.create({
      name: "collector-status", type: ChannelType.GuildText,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.AddReactions] },
        { id: me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory] },
      ],
    });
  }
  const sent = await channel.send({ embeds: [await build()] });
  await db.collection("stats_config").updateOne(key(guild), { $set: { channelId: channel.id, messageId: sent.id } }, { upsert: true });
  return channel;
}

module.exports = { init, build, update, setup };
