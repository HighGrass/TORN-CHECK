// Fluxo de compra partilhado entre /plan buy e o menu do canal de planos.
const { ActionRowBuilder, StringSelectMenuBuilder, EmbedBuilder, MessageFlags } = require("discord.js");
const subs = require("./store");
const roles = require("./roles");
const { PLANS } = require("./plans");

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

function buildEmbed() {
  return new EmbedBuilder().setTitle("🛒 Plans").setDescription(
    `Pick a plan below. The price is taken from your balance (\`/profile\`).\n\n` +
    `\`\`⚪\`\` **Free** — offers below the free score ceiling, 2 cheapest listings, no price history, no alerts\n` +
    `\`\`🟢\`\` **Economy** — $${fmt(PLANS.economy.price)}/month: 5 listings, direct links, sales numbers, price history (14 days), watch-mode alerts\n` +
    `\`\`💎\`\` **Prime** — $${fmt(PLANS.prime.price)}/month: everything unlocked, seller names, 7-day sales chart, history (30 days), faster refresh, top offers\n\n` +
    `• Buying the same plan again adds **+1 month**.\n` +
    `• You can upgrade to a higher plan at any time (a new 30 days start right away).\n` +
    `• You can only switch to a lower plan after your current one ends.\n` +
    `• Check your plan with \`/plan status\`.`
  );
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

module.exports = { SELECT_ID, buildSelectRow, buildEmbed, runPurchase, handlePlanSelect };
