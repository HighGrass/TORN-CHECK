const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder, MessageFlags } = require("discord.js");
const store = require("../balance/store");
const { requireModerator } = require("../permissions");
const { parseEmoji } = require("../balance/welcome");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("welcome").setDescription("Post the registration message for the balance system")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addChannelOption((o) => o.setName("channel").setDescription("Where to post it").addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addRoleOption((o) => o.setName("role").setDescription("Role given to registered players").setRequired(true))
    .addStringOption((o) => o.setName("emoji").setDescription("Reaction emoji (default ✅)"))
    .addStringOption((o) => o.setName("text").setDescription("Custom message text")),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    const channel = i.options.getChannel("channel", true);
    const role = i.options.getRole("role", true);
    const emoji = parseEmoji(i.options.getString("emoji"));
    const text = i.options.getString("text") ||
      "React below to join the balance system. You'll get the member role and a balance profile. Then link your Torn account with `/link` and send money to the bot's Torn account to top up automatically.";

    const me = i.guild.members.me;
    if (!role.editable) return i.editReply("I can't assign that role. Give me **Manage Roles** and put my role above it.");
    if (!channel.permissionsFor(me).has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.AddReactions, PermissionFlagsBits.EmbedLinks])) {
      return i.editReply("I need Send Messages, Add Reactions and Embed Links in that channel.");
    }

    const msg = await channel.send({ embeds: [new EmbedBuilder().setTitle("💰 Balance system").setDescription(`${text}\n\nReact with ${emoji.display} to register.`)] });
    try { await msg.react(emoji.key.match(/^\d+$/) ? emoji.key : emoji.display); }
    catch { await msg.delete().catch(() => {}); return i.editReply("I couldn't use that emoji (custom emojis must be from this server)."); }

    await store.saveWelcome(i.guildId, { channelId: channel.id, messageId: msg.id, roleId: role.id, emojiKey: emoji.key });
    return i.editReply(`Welcome message posted in ${channel}.`);
  }
};
