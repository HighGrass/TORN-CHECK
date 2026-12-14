const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const store = require("../balance/store");
const subs = require("../subscriptions/store");
const invites = require("../invites/store");
const { PLANS } = require("../subscriptions/plans");
const { isModerator } = require("../permissions");

const fmt = (n) => Number(n).toLocaleString("en-US");
const unix = (d) => Math.floor(d.getTime() / 1000);

module.exports = {
  data: new SlashCommandBuilder()
    .setName("profile").setDescription("Show your profile")
    .setDMPermission(false)
    .addUserOption((o) => o.setName("user").setDescription("Another player (moderators only)")),

  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const target = i.options.getUser("user") || i.user;
    const own = target.id === i.user.id;
    if (!own && !isModerator(i)) return i.editReply("⛔ Only moderators can see other players' profiles.");

    const p = await store.getProfile(target.id);
    if (!p) return i.editReply(own ? "You don't have a profile yet. React to the welcome message to create one." : "That user has no profile.");

    const [sub, inv, last] = await Promise.all([
      subs.get(target.id), invites.getSummary(target.id), store.recentLedger(target.id, 5)
    ]);
    const plan = sub && sub.expiresAt > new Date()
      ? `${PLANS[sub.plan].name}, expires <t:${unix(sub.expiresAt)}:f> (<t:${unix(sub.expiresAt)}:R>)`
      : "Free Plan";
    const lines = last.map((l) => `• <t:${unix(l.at)}:R> ${l.amount >= 0 ? "+" : "-"}$${fmt(Math.abs(l.amount))} (${l.type})`);

    return i.editReply(
      `**Profile of ${target.username}**\n` +
      `**Torn:** ${p.tornId ? `${p.tornName || "Linked"} [${p.tornId}]` : "not linked (use `/link`)"}\n` +
      `**Balance:** $${fmt(p.balance)}\n` +
      `**Plan:** ${plan}\n` +
      `**Invites:** ${inv.count} verified (${inv.progress}/${invites.PER_REWARD} to the next Prime month)\n` +
      `**Waiting for verification:** ${inv.pending}\n` +
      `**Prime rewards earned:** ${inv.rewards}\n` +
      (p.createdAt ? `**Member since:** <t:${unix(p.createdAt)}:D>` : "") +
      (lines.length ? `\n\n**Recent activity**\n${lines.join("\n")}` : "")
    );
  }
};
