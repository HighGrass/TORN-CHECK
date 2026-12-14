// /createcode: cria códigos promocionais (dinheiro ou meses de um plano). Só moderadores.
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require("discord.js");
const { requireModerator } = require("../permissions");
const promo = require("../promo/store");
const subs = require("../subscriptions/store");
const { PLANS } = require("../subscriptions/plans");

const fmt = (n) => Number(n).toLocaleString("en-US");

// Opções comuns (opcionais): têm de vir depois das obrigatórias de cada subcomando.
const common = (s) => s
  .addStringOption((o) => o.setName("code").setDescription("Custom code (letters, numbers, dashes; 3-32). Default: random").setMinLength(3).setMaxLength(32))
  .addIntegerOption((o) => o.setName("uses").setDescription("How many different players can redeem it (default 1)").setMinValue(1).setMaxValue(10000))
  .addIntegerOption((o) => o.setName("expires_in_days").setDescription("Code stops working after this many days (default: never)").setMinValue(1).setMaxValue(365));

module.exports = {
  data: new SlashCommandBuilder()
    .setName("createcode").setDescription("Create a promo code (moderators)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) => common(s.setName("money").setDescription("A code that gives money to the player's balance")
      .addIntegerOption((o) => o.setName("amount").setDescription("Money given per redemption").setRequired(true).setMinValue(1).setMaxValue(1_000_000_000_000))))
    .addSubcommand((s) => common(s.setName("plan").setDescription("A code that gives months of a subscription plan")
      .addStringOption((o) => o.setName("plan").setDescription("Plan given").setRequired(true)
        .addChoices(...Object.values(PLANS).map((p) => ({ name: p.name, value: p.key }))))
      .addIntegerOption((o) => o.setName("months").setDescription("Months given (1 month = 30 days)").setRequired(true).setMinValue(1).setMaxValue(24)))),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral }); // o Discord só espera 3 segundos
    const reply = (content) => i.editReply({ content, allowedMentions: { parse: [] } });
    const type = i.options.getSubcommand();

    if (type === "plan" && !subs.isReady()) {
      return reply("❌ The subscription system isn't running in this bot (its store is not initialised in `index.js`), so plan codes can't be redeemed yet.");
    }

    let code;
    const custom = i.options.getString("code");
    if (custom) {
      code = promo.normalize(custom);
      if (!promo.CODE_RE.test(code)) return reply("❌ A custom code can only have letters, numbers and dashes (3-32 characters).");
    }

    const days = i.options.getInteger("expires_in_days");
    const def = {
      code, type, createdBy: i.user.id, guildId: i.guildId,
      maxUses: i.options.getInteger("uses") || 1,
      expiresAt: days ? new Date(Date.now() + days * 86400000) : null,
    };
    if (type === "money") def.amount = i.options.getInteger("amount", true);
    else { def.plan = i.options.getString("plan", true); def.months = i.options.getInteger("months", true); }

    let r;
    try { r = await promo.create(def); }
    catch (e) { console.error("[promo] create:", e); return reply("⚠️ Couldn't save the code. Try again."); }
    if (r.error) return reply("❌ That code already exists. Pick another one or leave it empty for a random code.");

    const reward = type === "money" ? `**$${fmt(def.amount)}** to the balance` : `**${def.months}** month${def.months > 1 ? "s" : ""} of **${PLANS[def.plan].name}**`;
    const exp = def.expiresAt ? `<t:${Math.floor(def.expiresAt.getTime() / 1000)}:R>` : "never";
    await promo.logLine(i.client, `🎟️ ${i.user} created a promo code (${type}) worth ${type === "money" ? `$${fmt(def.amount)}` : `${def.months}× ${PLANS[def.plan].name}`}, ${def.maxUses} use${def.maxUses > 1 ? "s" : ""}.`);

    return reply(
      `✅ Code created:\n\`\`\`\n${r.code}\n\`\`\`` +
      `**Reward:** ${reward}\n**Uses:** ${def.maxUses} (one per player)\n**Expires:** ${exp}\n` +
      `Players redeem it with \`/redeem code:${r.code}\`.`
    );
  },
};
