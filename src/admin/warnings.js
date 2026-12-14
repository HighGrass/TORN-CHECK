// Avisos (coleção warnings, _id = guildId:userId). Ao 3.º: mute + pedido de ban a um moderador.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, MessageFlags } = require("discord.js");
const admin = require("./log");
const { isModerator } = require("../permissions");

const LIMIT = 3;
const MUTE_MS = 28 * 24 * 60 * 60 * 1000 - 60_000; // máximo permitido pelo Discord (28 dias)
const PREFIX = "mod:";

let col = null;
async function init(db) { col = db.collection("warnings"); }
const key = (g, u) => `${g}:${u}`;
const get = (guildId, userId) => col.findOne({ _id: key(guildId, userId) });
const clear = (guildId, userId) => col.deleteOne({ _id: key(guildId, userId) });

const buttons = (userId) => [new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`${PREFIX}ban:${userId}`).setLabel("Ban").setStyle(ButtonStyle.Danger),
  new ButtonBuilder().setCustomId(`${PREFIX}unmute:${userId}`).setLabel("Unmute and reset warnings").setStyle(ButtonStyle.Secondary))];

async function warn(guild, userId, reason, by) {
  const doc = await col.findOneAndUpdate(
    { _id: key(guild.id, userId) },
    { $inc: { count: 1 }, $push: { history: { reason, by, at: new Date() } } },
    { upsert: true, returnDocument: "after" }
  );
  const member = await guild.members.fetch(userId).catch(() => null);
  await member?.send(`⚠️ You received a warning in **${guild.name}** (${doc.count}/${LIMIT}): ${reason}` +
    (doc.count >= LIMIT ? "\nYou have been muted while a moderator reviews your case." : "")).catch(() => {});
  await admin.log(`⚠️ <@${userId}> warning **${doc.count}/${LIMIT}** by ${by === "auto" ? "auto-filter" : `<@${by}>`}: ${reason}`, { guildId: guild.id });

  if (doc.count >= LIMIT) {
    let muted = true;
    try { await member.timeout(MUTE_MS, `${LIMIT} warnings`); }
    catch (e) { muted = false; console.warn("[admin] mute:", e.message); }
    await admin.log(`🔨 <@${userId}> reached ${doc.count} warnings and ` +
      (muted ? "was **muted** (up to 28 days)." : "**could NOT be muted** (check my permissions and role position).") +
      " Ban this member?", { guildId: guild.id, components: buttons(userId) });
  }
  return doc.count;
}

async function handleButton(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const [, action, userId] = i.customId.split(":");
  const allowed = isModerator(i) && (action !== "ban" || i.memberPermissions.has(PermissionFlagsBits.BanMembers));
  if (!allowed) return i.editReply("⛔ You don't have permission to do that.");
  try {
    if (action === "ban") await i.guild.members.ban(userId, { reason: `${LIMIT} warnings, confirmed by ${i.user.tag}` });
    else {
      const member = await i.guild.members.fetch(userId).catch(() => null);
      if (member) await member.timeout(null, `Unmuted by ${i.user.tag}`);
      await clear(i.guildId, userId);
    }
  } catch (e) {
    console.warn("[admin] action:", e.message);
    return i.editReply("I couldn't do that. Check my permissions and role position.");
  }
  await i.message.edit({ components: [] }).catch(() => {});
  await admin.log(`✅ <@${userId}> ${action === "ban" ? "**banned**" : "unmuted, warnings reset,"} by <@${i.user.id}>.`, { guildId: i.guildId });
  return i.editReply("Done.");
}

module.exports = { init, warn, get, clear, handleButton, PREFIX, LIMIT };
