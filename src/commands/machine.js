const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const { MACHINE } = require("../machines/plans");
const { runBuy, runRenew, runStatus } = require("../machines/ui");

const fmt = (n) => Number(n).toLocaleString("en-US");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("machine").setDescription("Scan Machines: power for your personal scan")
    .setDMPermission(false)
    .addSubcommand((s) => s.setName("buy").setDescription(`Buy Scan Machines ($${fmt(MACHINE.price)} each, 30 days, paid from your balance)`)
      .addIntegerOption((o) => o.setName("amount").setDescription("How many (default 1)").setMinValue(1).setMaxValue(MACHINE.max - 1)))
    .addSubcommand((s) => s.setName("renew").setDescription("Add 30 days to all your active machines"))
    .addSubcommand((s) => s.setName("status").setDescription("Show your machines and request power")),

  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const sub = i.options.getSubcommand();
    if (sub === "status") return i.editReply(await runStatus(i));
    if (sub === "renew") return i.editReply(await runRenew(i));
    return i.editReply(await runBuy(i, i.options.getInteger("amount") || 1));
  }
};
