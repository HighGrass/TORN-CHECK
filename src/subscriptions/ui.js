// Fluxo de compra partilhado entre /plan buy e o menu do canal de planos.
const { ActionRowBuilder, StringSelectMenuBuilder, EmbedBuilder, MessageFlags } = require("discord.js");
const subs = require("./store");
const roles = require("./roles");
const { PLANS } = require("./plans");
const { columnsEmbed } = require("../columns");

const SELECT_ID = "plans:select";
const fmt = (n) => Number(n).toLocaleString("en-US");
const ts = (d) => `<t:${Math.floor(d.getTime() / 1000)}:f> (<t:${Math.floor(d.getTime() / 1000)}:R>)`;

function buildSelectRow() {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(SELECT_ID)
      .setPlaceholder("Choose a plan to buy…")
      .setMinValues(1).setMaxValues(1)
      .addOptions(
        { label: `Economy – $${fmt(PLANS.economy.price)}/month`, value: "economy", emoji: "🟢", description: "Paid from your balance. Lasts 30 days." },
        { label: `Prime – $${fmt(PLANS.prime.price)}/month`, value: "prime", emoji: "💎", description: "Paid from your balance. Lasts 30 days." }
      )
  );
}

// Texto editável (/plansedit). Cada coluna é um texto: a 1.ª linha é o título, o resto é o conteúdo.
function defaultText() {
  const bullets = (l) => l.map((x) => `• ${x}`).join("\n");
  return {
    description:
      "Pick a plan below. The price is taken from your balance (`/profile`).\n\n" +
      "• Buying the same plan again adds **+1 month**.\n" +
      "• You can upgrade to a higher plan at any time (a new 30 days start right away).\n" +
      "• You can only switch to a lower plan after your current one ends.\n" +
      "• Check your plan with `/plan status`.",
    cols: [
      `⚪ Free\n**$0**\n\n` + bullets(["Offers below the free score ceiling", "2 cheapest listings", "Sales label only", "No price history", "No alerts"]),
      `🟢 Economy\n**$${fmt(PLANS.economy.price)}/month**\n\n` + bullets(["5 listings", "Direct links", "Sales numbers", "Price history (14 days)", "Watch-mode alerts"]),
      `💎 Prime\n**$${fmt(PLANS.prime.price)}/month**\n\n` + bullets(["Everything unlocked", "Seller names", "7-day sales chart", "Price history (30 days)", "Faster refresh", "Top offers"]),
    ],
  };
}

const splitCol = (raw) => {
  const t = String(raw || "").replace(/\r/g, "").trim(), i = t.indexOf("\n");
  return i < 0 ? { title: t, text: "" } : { title: t.slice(0, i).trim(), text: t.slice(i + 1).trim() };
};

/** text = { description, cols: [3 textos] } (ou nada = texto por defeito). */
function buildEmbed(text) {
  const t = text && Array.isArray(text.cols) ? text : defaultText();
  return columnsEmbed({ title: "🛒 Plans", description: t.description || undefined }, t.cols.map(splitCol));
}

// Corre a compra e devolve o texto de resposta para o utilizador.
async function runPurchase(interaction, planKey) {
  const plan = PLANS[planKey];
  const r = await subs.purchase(interaction.user.id, interaction.guildId, planKey);

  if (r.error === "no_profile") return "You don't have a profile yet. React to the welcome message to create one.";
  if (r.error === "insufficient") return `❌ Not enough balance. **${plan.name}** costs **$${fmt(r.price)}** and you have **$${fmt(r.balance)}**.`;
  if (r.error === "downgrade_blocked") {
    return `❌ You can't switch to a lower plan while **${PLANS[r.current].name}** is active. You can buy **${plan.name}** after it ends: ${ts(r.expiresAt)}.`;
  }
  if (r.error) return "Something went wrong.";

  // Débito e subscrição já estão gravados. Se a role falhar, o loop volta a tentar (roleApplied=false).
  let roleOk = true;
  try {
    await roles.applyPlanRole(interaction.guild, interaction.user.id, plan.key);
    await subs.markRoleApplied(interaction.user.id, plan.key);
  } catch (e) {
    roleOk = false;
    console.error("[plans] Não consegui dar a role:", e.message);
  }

  const verb = { new: "activated", extend: "extended by 1 month", upgrade: "upgraded (new 30 days started now)" }[r.action];
  return `✅ **${plan.name}** plan ${verb}.\n**Expires:** ${ts(r.sub.expiresAt)}\n**Balance:** $${fmt(r.balance)}` +
    (roleOk ? "" : "\n⚠️ I couldn't give you the role right now. I'll retry automatically within a minute.");
}

async function handlePlanSelect(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const done = (text) => interaction.editReply({ content: text }).catch(() => {});

  const cfg = await subs.getConfigByMessage(interaction.message.id);
  if (!cfg) return done("⚠️ This message is no longer active. Ask a moderator to post it again.");
  const planKey = interaction.values[0];
  if (!PLANS[planKey]) return;

  try { return done(await runPurchase(interaction, planKey)); }
  catch (e) {
    console.error("[plans] purchase:", e);
    return done("⚠️ Something went wrong with your purchase. You were not charged twice; check `/profile` and try again.");
  }
}

module.exports = { SELECT_ID, buildSelectRow, buildEmbed, defaultText, runPurchase, handlePlanSelect };
