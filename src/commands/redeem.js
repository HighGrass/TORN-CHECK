// /redeem: resgata um código promocional (dinheiro ou meses de um plano).
const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const promo = require("../promo/store");
const subs = require("../subscriptions/store");
const roles = require("../subscriptions/roles");
const balanceStore = require("../balance/store");
const { PLANS } = require("../subscriptions/plans");

const fmt = (n) => Number(n).toLocaleString("en-US");
const ts = (d) => `<t:${Math.floor(d.getTime() / 1000)}:f> (<t:${Math.floor(d.getTime() / 1000)}:R>)`;

// Anti-adivinhação: 5 códigos inválidos seguidos bloqueiam o jogador durante 10 minutos.
const MAX_FAILS = 5, WINDOW_MS = 10 * 60_000;
const fails = new Map();
function blockedFor(userId) {
  const now = Date.now();
  for (const [k, f] of fails) if (now > f.reset && now > f.until) fails.delete(k);
  const f = fails.get(userId);
  return f && f.until > now ? Math.ceil((f.until - now) / 60000) : 0;
}
function registerFail(userId) {
  const now = Date.now();
  let f = fails.get(userId);
  if (!f || now > f.reset) f = { n: 0, reset: now + WINDOW_MS, until: 0 };
  f.n++;
  if (f.n >= MAX_FAILS) f.until = now + WINDOW_MS;
  fails.set(userId, f);
}

const ERRORS = {
  not_found: "❌ Invalid code.",
  already_used: "❌ You already redeemed this code.",
  expired: "❌ This code has expired.",
  exhausted: "❌ This code has already been fully redeemed.",
  no_profile: "You don't have a profile yet. React to the welcome message to create one, then redeem the code.",
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName("redeem").setDescription("Redeem a promo code")
    .setDMPermission(false)
    .addStringOption((o) => o.setName("code").setDescription("Your promo code").setRequired(true).setMaxLength(40)),

  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    const wait = blockedFor(i.user.id);
    if (wait) return i.editReply(`⏳ Too many invalid codes. Try again in ${wait} minute${wait > 1 ? "s" : ""}.`);

    // Mesma regra do resto do sistema: é preciso ter perfil (registo verificado) para receber dinheiro ou planos.
    if (!(await balanceStore.getProfile(i.user.id))) return i.editReply(ERRORS.no_profile);

    let r;
    try { r = await promo.redeem(i.user.id, i.guildId, i.options.getString("code", true)); }
    catch (e) {
      console.error("[promo] redeem:", e);
      return i.editReply("⚠️ Something went wrong. The code was not used; try again in a moment.");
    }

    if (r.error === "not_found") registerFail(i.user.id);
    if (r.error === "downgrade_blocked") {
      return i.editReply(`❌ This code gives a lower plan than your active **${PLANS[r.current].name}** (until ${ts(r.expiresAt)}). The code was **not** used: redeem it after your plan ends.`);
    }
    if (r.error) return i.editReply(ERRORS[r.error] || "⚠️ Something went wrong. The code was not used.");

    fails.delete(i.user.id);

    if (r.type === "money") {
      await promo.logLine(i.client, `🎟️ ${i.user} redeemed code \`${promo.mask(r.code)}\`: +$${fmt(r.amount)}.`);
      return i.editReply(`✅ Code redeemed: **+$${fmt(r.amount)}** added to your balance.\n**Balance:** $${fmt(r.balance)}`);
    }

    // Plano: a subscrição já está gravada. Se a role falhar, o loop de planos volta a tentar (roleApplied=false).
    let roleOk = true;
    try {
      await roles.applyPlanRole(i.guild, i.user.id, r.plan);
      await subs.markRoleApplied(i.user.id, r.plan);
    } catch (e) {
      roleOk = false;
      console.error("[promo] Não consegui dar a role:", e.message);
    }
    const plan = PLANS[r.plan];
    const verb = { new: "activated", extend: "extended", upgrade: "upgraded (new period started now)" }[r.action];
    await promo.logLine(i.client, `🎟️ ${i.user} redeemed code \`${promo.mask(r.code)}\`: ${r.months}× **${plan.name}** (${r.action}).`);
    return i.editReply(
      `✅ Code redeemed: **${plan.name}** for **${r.months}** month${r.months > 1 ? "s" : ""} — plan ${verb}.\n**Expires:** ${ts(r.sub.expiresAt)}` +
      (roleOk ? "" : "\n⚠️ I couldn't give you the role right now. I'll retry automatically within a minute.")
    );
  },
};
