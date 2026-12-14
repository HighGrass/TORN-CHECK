const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require("discord.js");
const admin = require("../admin/log");
const ledger = require("../admin/ledger");
const words = require("../admin/words");
const warnings = require("../admin/warnings");
const { requireModerator } = require("../permissions");

const user = (s) => s.addUserOption((o) => o.setName("user").setDescription("Member").setRequired(true));
const word = (s) => s.addStringOption((o) => o.setName("word").setDescription("Word or phrase").setRequired(true).setMaxLength(50));

module.exports = {
  data: new SlashCommandBuilder()
    .setName("mod").setDescription("Administration (moderators)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName("channel").setDescription("Set the administration channel")
      .addChannelOption((o) => o.setName("channel").setDescription("Private staff channel").addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand((s) => user(s.setName("warn").setDescription("Warn a member"))
      .addStringOption((o) => o.setName("reason").setDescription("Reason").setRequired(true).setMaxLength(300)))
    .addSubcommand((s) => user(s.setName("warnings").setDescription("See a member's warnings")))
    .addSubcommand((s) => user(s.setName("clear").setDescription("Clear a member's warnings")))
    .addSubcommand((s) => word(s.setName("word-add").setDescription("Add a blocked word")))
    .addSubcommand((s) => word(s.setName("word-remove").setDescription("Remove a blocked word")))
    .addSubcommand((s) => s.setName("word-list").setDescription("List blocked words")),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const sub = i.options.getSubcommand();
    const done = (content) => i.editReply({ content: content.slice(0, 2000), allowedMentions: { parse: [] } });

    if (sub === "channel") {
      const ch = i.options.getChannel("channel", true);
      if (!ch.permissionsFor(i.guild.members.me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
        return done("I need View Channel and Send Messages there.");
      }
      if (!admin.channelId()) await ledger.skipHistory();
      await admin.setChannel(i.guildId, ch.id);
      await admin.log("✅ This is now the administration channel.", { guildId: i.guildId });
      return done(`Administration channel set to ${ch}.`);
    }
    if (sub === "word-add") return done((await words.add(i.options.getString("word", true))) ? "Word added." : "Too short.");
    if (sub === "word-remove") return done((await words.remove(i.options.getString("word", true))) ? "Word removed." : "Not in the list.");
    if (sub === "word-list") return done(`||${words.list().join(", ")}||`);

    const target = i.options.getUser("user", true);
    if (sub === "warn") {
      if (target.bot) return done("Bots can't be warned.");
      const n = await warnings.warn(i.guild, target.id, i.options.getString("reason", true), i.user.id);
      return done(`${target} now has ${n} warning(s).`);
    }
    if (sub === "clear") {
      await warnings.clear(i.guildId, target.id);
      await admin.log(`🧹 Warnings of <@${target.id}> cleared by <@${i.user.id}>.`, { guildId: i.guildId });
      return done(`Warnings cleared. If ${target} is muted, remove the timeout in Discord.`);
    }
    const doc = await warnings.get(i.guildId, target.id);
    return done(doc ? `${target}: **${doc.count}/${warnings.LIMIT}**\n` +
      doc.history.slice(-10).map((h) => `• <t:${Math.floor(h.at / 1000)}:R> ${h.reason}`).join("\n") : `${target} has no warnings.`);
  }
};
