const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require("discord.js");
const store = require("../giveaways/store");
const ui = require("../giveaways/ui");
const { requireModerator } = require("../permissions");

const idOption = (s) => s.addStringOption((o) => o.setName("id").setDescription("Giveaway message ID").setRequired(true));

module.exports = {
  data: new SlashCommandBuilder()
    .setName("giveaway").setDescription("Manage giveaways (moderators)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName("create").setDescription("Start a giveaway")
      .addChannelOption((o) => o.setName("channel").setDescription("Where to post it").addChannelTypes(ChannelType.GuildText).setRequired(true))
      .addStringOption((o) => o.setName("prize").setDescription("Prize type").setRequired(true).addChoices(
        { name: "Balance", value: "money" }, { name: "Economy plan", value: "economy" }, { name: "Prime plan", value: "prime" }))
      .addIntegerOption((o) => o.setName("amount").setDescription("Money, or number of months, per winner").setRequired(true).setMinValue(1))
      .addIntegerOption((o) => o.setName("winners").setDescription("Number of winners").setRequired(true).setMinValue(1).setMaxValue(20))
      .addIntegerOption((o) => o.setName("minutes").setDescription("Duration in minutes (1440 = 1 day)").setRequired(true).setMinValue(1).setMaxValue(43200))
      .addStringOption((o) => o.setName("access").setDescription("Who can enter (default: Economy or Prime)").addChoices(
        { name: "Economy or Prime", value: "plans" }, { name: "Economy only", value: "economy" },
        { name: "Prime only", value: "prime" }, { name: "Everyone verified", value: "everyone" }))
      .addBooleanOption((o) => o.setName("auto").setDescription("Enter eligible plan holders automatically")))
    .addSubcommand((s) => idOption(s.setName("end").setDescription("Draw the winners now")))
    .addSubcommand((s) => idOption(s.setName("cancel").setDescription("Cancel without winners")))
    .addSubcommand((s) => s.setName("list").setDescription("Open giveaways")),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const sub = i.options.getSubcommand();

    if (sub === "list") {
      const rows = (await store.listOpen()).filter((g) => g.guildId === i.guildId);
      return i.editReply(rows.length
        ? rows.map((g) => `• \`${g._id}\` ${store.prizeText(g)} · ${g.entries.length} entries · <t:${Math.floor(g.endsAt / 1000)}:R>`).join("\n").slice(0, 2000)
        : "No open giveaways.");
    }

    if (sub === "create") {
      const channel = i.options.getChannel("channel", true);
      const g = {
        guildId: i.guildId, channelId: channel.id, createdBy: i.user.id,
        access: i.options.getString("access") || "plans",
        auto: i.options.getBoolean("auto") || false,
        type: i.options.getString("prize", true), amount: i.options.getInteger("amount", true),
        winnerCount: i.options.getInteger("winners", true),
        endsAt: new Date(Date.now() + i.options.getInteger("minutes", true) * 60_000)
      };
      if (g.type !== "money" && g.amount > 12) return i.editReply("Plan prizes are limited to 12 months.");
      if (!channel.permissionsFor(i.guild.members.me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
        return i.editReply("I need View Channel, Send Messages and Embed Links in that channel.");
      }
      if (g.access === "prime" && g.type === "economy") return i.editReply("Prime members can't receive an Economy prize. Change the prize or the access.");
      const msg = await channel.send(ui.message(g));
      await store.create({ _id: msg.id, ...g });
      if (g.auto) ui.scheduleRefresh(i.client, msg.id);
      await require("../admin/log").log(`🎁 <@${i.user.id}> started giveaway \`${msg.id}\` (${store.prizeText(g)}, ${g.winnerCount} winner(s)) in ${channel}.`, { guildId: i.guildId });
      return i.editReply(`Giveaway started in ${channel}. ID: \`${msg.id}\``);
    }

    const id = i.options.getString("id", true).trim();
    const g = await store.get(id);
    if (!g || g.guildId !== i.guildId) return i.editReply("Giveaway not found.");
    if (sub === "cancel") {
      if (!(await store.cancel(id))) return i.editReply("That giveaway is no longer open.");
      await ui.announce(i.client, g, true);
      return i.editReply("Giveaway cancelled.");
    }
    return i.editReply((await ui.endGiveaway(i.client, id)) ? "Winners drawn." : "That giveaway is no longer open.");
  }
};
