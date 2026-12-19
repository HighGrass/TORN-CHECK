// Purchase flow shared by /machine and the machines shop message.
const { ActionRowBuilder, StringSelectMenuBuilder, EmbedBuilder, MessageFlags } = require("discord.js");
const store = require("./store");
const subs = require("../subscriptions/store");
const { PLANS } = require("../subscriptions/plans");
const { MACHINE } = require("./plans");

const SELECT_ID = "machines:select";
const fmt = (n) => Number(n).toLocaleString("en-US");
const ts = (d) => `<t:${Math.floor(d.getTime() / 1000)}:f> (<t:${Math.floor(d.getTime() / 1000)}:R>)`;
const ERROR = "⚠️ I couldn't check your plan right now. Please try again in a minute.";

/** Machines the plan includes: 1 with an active Prime (subscription or Prime role), else 0. null = could not check. */
async function includedOf(i) {
  const roles = i.member && i.member.roles;
  const roleId = PLANS.prime.roleId;
  if (roles && (roles.cache ? roles.cache.has(roleId) : Array.isArray(roles) && roles.includes(roleId))) return MACHINE.primeIncluded;
  try {
    const sub = await subs.get(i.user.id);
    const plan = sub && PLANS[sub.plan];
    return plan && sub.expiresAt > new Date() && plan.rank >= PLANS.prime.rank ? MACHINE.primeIncluded : 0;
  } catch (e) {
    console.error("[machines] plan check failed:", e.message);
    return null;
  }
}

function buildSelectRow() {
  const opt = (n) => ({ label: `${n} machine${n > 1 ? "s" : ""} – $${fmt(n * MACHINE.price)}`, value: `buy:${n}`, emoji: "🖥️", description: "Paid from your balance. Lasts 30 days." });
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(SELECT_ID).setPlaceholder("Choose what to buy…").setMinValues(1).setMaxValues(1)
      .addOptions(opt(1), opt(2), opt(3), opt(4),
        { label: "Renew all my machines (+30 days)", value: "renew", emoji: "🔁", description: `$${fmt(MACHINE.price)} per active machine.` })
  );
}

function buildEmbed() {
  return new EmbedBuilder().setTitle("🖥️ Scan Machines").setDescription(
    `A **Scan Machine** powers your personal scan (\`/scan\`): each one gives you **${MACHINE.rpm} Torn requests per minute** (about ${MACHINE.rpm} items checked live each minute).\n\n` +
    `• **$${fmt(MACHINE.price)}** per machine, **30 days**, paid from your balance (\`/profile\`).\n` +
    `• **Prime** already includes **${MACHINE.primeIncluded}** machine while it is active.\n` +
    `• You can have up to **${MACHINE.max}** machines (the Prime one counts).\n` +
    `• With several machines you can scan **more items in one search**, or run **several searches at once** (different categories and items): the power is shared between your active searches.\n` +
    `• **Renew** adds +30 days to all your active machines. Machines that expire are removed.\n` +
    `• Check yours with \`/machine status\`. Start scanning with \`/scan\`.`
  );
}

function summary(doc, included) {
  const active = store.activeSlots(doc).sort((a, b) => a.expiresAt - b.expiresAt);
  const total = Math.min(MACHINE.max, included + active.length);
  const lines = [`**Machines:** ${total}/${MACHINE.max} · **Power:** ${total * MACHINE.rpm} requests/min`];
  if (included) lines.push(`💎 1 included with your Prime plan`);
  active.forEach((s, n) => lines.push(`🖥️ Machine ${n + 1}: expires ${ts(s.expiresAt)}`));
  if (!included && !active.length) lines.push("You have no machines. Use `/machine buy` or the shop message to get one.");
  return lines.join("\n");
}

async function runStatus(i) {
  const included = await includedOf(i);
  if (included === null) return ERROR;
  return summary(await store.get(i.user.id), included);
}

async function runBuy(i, qty) {
  const included = await includedOf(i);
  if (included === null) return ERROR;
  const r = await store.buy(i.user.id, i.guildId, qty, included);
  if (r.error === "no_profile") return "You don't have a profile yet. React to the welcome message to create one.";
  if (r.error === "insufficient") return `❌ Not enough balance. That costs **$${fmt(r.price)}** and you have **$${fmt(r.balance)}**.`;
  if (r.error === "max") return `❌ You already have the maximum of **${MACHINE.max}** machines. Use **renew** to add 30 days to them.`;
  if (r.error === "room") return `❌ You can only add **${r.room}** more machine${r.room === 1 ? "" : "s"} (max ${MACHINE.max}, the Prime one counts).`;
  if (r.error) return "Something went wrong.";
  return `✅ **${r.qty}** machine${r.qty > 1 ? "s" : ""} added for 30 days (-$${fmt(r.cost)}).\n**Balance:** $${fmt(r.balance)}\n\n${summary({ slots: r.slots }, included)}`;
}

async function runRenew(i) {
  const included = await includedOf(i);
  if (included === null) return ERROR;
  const r = await store.renew(i.user.id, i.guildId, included);
  if (r.error === "no_profile") return "You don't have a profile yet. React to the welcome message to create one.";
  if (r.error === "none") return "You have no purchased machines to renew. Use `/machine buy` first.";
  if (r.error === "insufficient") return `❌ Not enough balance. Renewing costs **$${fmt(r.price)}** and you have **$${fmt(r.balance)}**.`;
  if (r.error) return "Something went wrong.";
  return `✅ **${r.qty}** machine${r.qty > 1 ? "s" : ""} renewed by 30 days (-$${fmt(r.cost)}).\n**Balance:** $${fmt(r.balance)}\n\n${summary({ slots: r.slots }, included)}`;
}

async function handleMachineSelect(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const done = (text) => i.editReply({ content: text }).catch(() => {});
  const cfg = await store.getConfigByMessage(i.message.id);
  if (!cfg) return done("⚠️ This message is no longer active. Ask a moderator to post it again.");
  const v = i.values[0];
  try {
    if (v === "renew") return done(await runRenew(i));
    const m = /^buy:([1-4])$/.exec(v);
    if (m) return done(await runBuy(i, Number(m[1])));
  } catch (e) {
    console.error("[machines] purchase:", e);
    return done("⚠️ Something went wrong with your purchase. You were not charged twice; check `/profile` and try again.");
  }
}

module.exports = { SELECT_ID, buildSelectRow, buildEmbed, runBuy, runRenew, runStatus, handleMachineSelect };
