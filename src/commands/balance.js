const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const store = require("../balance/store");
const { isModerator } = require("../permissions");

const fmt = (n) => Number(n).toLocaleString("en-US");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("balance").setDescription("Show your balance")
    .setDMPermission(false)
    .addUserOption((o) => o.setName("user").setDescription("Another player (moderators only)")),

  async execute(i) {
    const target = i.options.getUser("user") || i.user;
    if (target.id !== i.user.id && !isModerator(i)) {
      return i.reply({ content: "⛔ Only moderators can see other players' balances.", flags: MessageFlags.Ephemeral });
    }
    const p = await store.getProfile(target.id);
    if (!p) {
      return i.reply({ content: target.id === i.user.id
        ? "You don't have a profile yet. React to the welcome message to create one."
        : "That user has no profile.", flags: MessageFlags.Ephemeral });
    }
    const last = await store.recentLedger(target.id, 5);
    const lines = last.map((l) => `• <t:${Math.floor(l.at.getTime() / 1000)}:R> ${l.amount >= 0 ? "+" : "-"}$${fmt(Math.abs(l.amount))} (${l.type})`);
    const torn = p.tornId ? `${p.tornName || "Linked"} [${p.tornId}]` : "not linked (use `/link`)";
    return i.reply({
      content: `**Balance${target.id === i.user.id ? "" : ` of ${target.username}`}:** $${fmt(p.balance)}\n**Torn:** ${torn}` +
        (lines.length ? `\n\n**Recent activity**\n${lines.join("\n")}` : ""),
      flags: MessageFlags.Ephemeral
    });
  }
};
