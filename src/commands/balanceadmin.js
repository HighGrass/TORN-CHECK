const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require("discord.js");
const store = require("../balance/store");
const { requireModerator } = require("../permissions");

const fmt = (n) => Number(n).toLocaleString("en-US");
const withUserAmount = (s, desc) => s.setDescription(desc)
  .addUserOption((o) => o.setName("user").setDescription("Player").setRequired(true))
  .addIntegerOption((o) => o.setName("amount").setDescription("Amount").setRequired(true).setMinValue(0));

module.exports = {
  data: new SlashCommandBuilder()
    .setName("balanceadmin").setDescription("Manage player balances (moderators)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) => withUserAmount(s.setName("add"), "Add money to a player"))
    .addSubcommand((s) => withUserAmount(s.setName("remove"), "Remove money from a player"))
    .addSubcommand((s) => withUserAmount(s.setName("set"), "Set a player's balance"))
    .addSubcommand((s) => s.setName("unlink").setDescription("Unlink a player's Torn account")
      .addUserOption((o) => o.setName("user").setDescription("Player").setRequired(true)))
    .addSubcommand((s) => s.setName("unclaimed").setDescription("Payments received from players without a linked profile")),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    const sub = i.options.getSubcommand();
    const reply = (content) => i.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

    if (sub === "unclaimed") {
      const rows = await store.listUnclaimed();
      if (!rows.length) return reply("No unclaimed payments.");
      return reply(rows.map((p) => `• $${fmt(p.amount)} from ${p.tornName || "?"} [${p.tornId ?? "anonymous"}] — <t:${p.timestamp}:R> (${p.status})`).join("\n"));
    }

    const user = i.options.getUser("user", true);
    if (sub === "unlink") {
      const r = await store.unlink(user.id);
      return reply(r.matchedCount ? `Unlinked ${user}.` : "That user has no profile.");
    }

    const r = await store.adjust(user.id, sub, i.options.getInteger("amount", true), i.user.id);
    if (r.error === "no_profile") return reply("That user has no profile.");
    if (r.error === "insufficient") return reply(`Not enough balance (has $${fmt(r.balance)}).`);
    return reply(`✅ ${user} balance is now **$${fmt(r.balance)}**.`);
  }
};
