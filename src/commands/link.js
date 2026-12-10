const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const store = require("../balance/store");
const torn = require("../balance/torn");

const fmt = (n) => Number(n).toLocaleString("en-US");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("link").setDescription("Link your Torn account to your balance profile")
    .setDMPermission(false)
    .addIntegerOption((o) => o.setName("torn_id").setDescription("Your Torn player ID").setRequired(true).setMinValue(1)),

  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const tornId = i.options.getInteger("torn_id", true);

    if (!(await store.getProfile(i.user.id))) return i.editReply("You don't have a profile yet. React to the welcome message first.");

    // Verifica que este Discord é mesmo o dono dessa conta Torn (evita roubar pagamentos alheios)
    let name = null;
    try {
      const link = await torn.getDiscordLink(tornId);
      if (!link.discordId) return i.editReply("That Torn account has no Discord linked. Verify yourself in the official Torn Discord first, then try again.");
      if (link.discordId !== i.user.id) return i.editReply("That Torn account is linked to a different Discord account.");
      name = (await torn.getProfile(tornId).catch(() => null))?.name || null;
    } catch (e) {
      console.error("[link]", e.message);
      return i.editReply("I couldn't verify that Torn account right now. Try again in a minute.");
    }

    let r;
    try { r = await store.linkTorn(i.user.id, tornId, name); }
    catch (e) { if (e.code === 11000) r = { error: "taken" }; else throw e; }

    if (r.error === "already_linked") return i.editReply(`Your profile is already linked to Torn ID ${r.tornId}. Ask a moderator to unlink it.`);
    if (r.error === "taken") return i.editReply("That Torn account is already linked to another profile.");
    if (r.error) return i.editReply("Something went wrong.");
    return i.editReply(`✅ Linked to **${name || tornId}** [${tornId}].` +
      (r.count ? `\n💰 ${r.count} earlier payment(s) credited: **$${fmt(r.claimed)}**. Balance: **$${fmt(r.balance)}**.` : ""));
  }
};
