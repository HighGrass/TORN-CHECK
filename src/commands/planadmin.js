// /planadmin: moderadores definem, prolongam, encurtam ou removem o plano de um utilizador (sem cobrar).
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require("discord.js");
const subs = require("../subscriptions/store");
const roles = require("../subscriptions/roles");
const { PLANS } = require("../subscriptions/plans");
const admin = require("../admin/log");
const { requireModerator } = require("../permissions");

const DAY = 86400000;
const when = (d) => `<t:${Math.floor(d.getTime() / 1000)}:f>`;
const user = (s) => s.addUserOption((o) => o.setName("user").setDescription("Player").setRequired(true));

module.exports = {
  data: new SlashCommandBuilder()
    .setName("planadmin").setDescription("Edit a player's plan (moderators)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) => user(s.setName("set").setDescription("Give or replace a plan, starting now"))
      .addStringOption((o) => o.setName("plan").setDescription("Plan").setRequired(true)
        .addChoices(...Object.values(PLANS).map((p) => ({ name: p.name, value: p.key }))))
      .addIntegerOption((o) => o.setName("days").setDescription("Duration in days").setRequired(true).setMinValue(1).setMaxValue(3650)))
    .addSubcommand((s) => user(s.setName("days").setDescription("Add or remove days from the active plan"))
      .addIntegerOption((o) => o.setName("amount").setDescription("Days (negative to remove)").setRequired(true).setMinValue(-3650).setMaxValue(3650)))
    .addSubcommand((s) => user(s.setName("remove").setDescription("Remove the plan"))),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const sub = i.options.getSubcommand();
    const target = i.options.getUser("user", true);
    if (target.bot) return i.editReply("Bots can't have plans.");

    const result = await subs.withUserLock(target.id, async () => {
      const current = await subs.get(target.id);
      const active = current && current.expiresAt > new Date();
      if (sub !== "set" && !active) return { error: `${target} has no active plan.` };

      let plan = current?.plan, expiresAt;
      if (sub === "set") {
        plan = i.options.getString("plan", true);
        expiresAt = new Date(Date.now() + i.options.getInteger("days", true) * DAY);
      } else if (sub === "days") {
        expiresAt = new Date(current.expiresAt.getTime() + i.options.getInteger("amount", true) * DAY);
      }

      if (sub === "remove" || expiresAt <= new Date()) {
        // Tira as roles primeiro: se falhar, o plano fica registado e pode tentar-se de novo.
        try { await roles.removeAllPlanRoles(i.guild, target.id); }
        catch (e) { if (!roles.isGone(e)) return { error: "I couldn't remove the role. Check my permissions; nothing was changed." }; }
        await subs.remove(target.id);
        return { text: `removed the **${PLANS[current.plan].name}** plan of ${target}.` };
      }

      await subs.set(target.id, i.guildId, plan, expiresAt);
      let note = "";
      try {
        await roles.applyPlanRole(i.guild, target.id, plan);
        await subs.markRoleApplied(target.id, plan);
      } catch (e) {
        console.warn("[planadmin] role:", e.message);
        note = "\n⚠️ The role wasn't applied yet; the bot will retry.";
      }
      return { text: `set ${target} to **${PLANS[plan].name}** until ${when(expiresAt)}.`, note };
    });

    if (result.error) return i.editReply(result.error);
    await admin.log(`🧾 <@${i.user.id}> ${result.text}`, { guildId: i.guildId });
    return i.editReply(`✅ You ${result.text}${result.note || ""}`);
  }
};
