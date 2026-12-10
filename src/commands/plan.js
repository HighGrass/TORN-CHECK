const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const subs = require("../subscriptions/store");
const { PLANS } = require("../subscriptions/plans");
const { runPurchase } = require("../subscriptions/ui");

const fmt = (n) => Number(n).toLocaleString("en-US");
const ts = (d) => `<t:${Math.floor(d.getTime() / 1000)}:f> (<t:${Math.floor(d.getTime() / 1000)}:R>)`;

module.exports = {
  data: new SlashCommandBuilder()
    .setName("plan").setDescription("Subscription plans")
    .setDMPermission(false)
    .addSubcommand((s) => s.setName("buy").setDescription("Buy or renew a plan (paid from your balance)")
      .addStringOption((o) => o.setName("plan").setDescription("Plan to buy").setRequired(true)
        .addChoices(
          { name: `Economy – $${fmt(PLANS.economy.price)}/month`, value: "economy" },
          { name: `Prime – $${fmt(PLANS.prime.price)}/month`, value: "prime" }
        )))
    .addSubcommand((s) => s.setName("status").setDescription("Show your current plan")),

  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    if (i.options.getSubcommand() === "status") {
      const s = await subs.get(i.user.id);
      if (!s || s.expiresAt <= new Date()) return i.editReply("You don't have an active plan. Use `/plan buy` or the Plans channel to get one.");
      return i.editReply(`**Plan:** ${PLANS[s.plan].name}\n**Expires:** ${ts(s.expiresAt)}`);
    }
    return i.editReply(await runPurchase(i, i.options.getString("plan", true)));
  }
};
