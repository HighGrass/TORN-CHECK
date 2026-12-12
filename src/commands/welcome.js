const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder, MessageFlags } = require("discord.js");
const store = require("../balance/store");
const { requireModerator } = require("../permissions");
const { parseEmoji } = require("../balance/welcome");
const { addEmbedOptions, readEmbedOptions, applyEmbedOptions } = require("../embedOptions");

module.exports = {
  data: addEmbedOptions(new SlashCommandBuilder()
    .setName("welcome").setDescription("Post the registration message for the balance system")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addChannelOption((o) => o.setName("channel").setDescription("Where to post it").addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addRoleOption((o) => o.setName("role").setDescription("Role given to registered players").setRequired(true))
    .addStringOption((o) => o.setName("emoji").setDescription("Reaction emoji (default ✅)"))
    .addStringOption((o) => o.setName("text").setDescription("Custom message text"))),

  async execute(i) {
    if (!(await requireModerator(i))) return;
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    const channel = i.options.getChannel("channel", true);
    const role = i.options.getRole("role", true);
    const emoji = parseEmoji(i.options.getString("emoji"));
    const text = i.options.getString("text") ||
      "Please verify you are a Human by reacting on the button below. \n**You must first be verified in the official [Torn Discord](https://discord.gg/yBwfZGuc4).**";

    const style = readEmbedOptions(i);
    if (style.error) return i.editReply(style.error);

    const me = i.guild.members.me;
    if (!role.editable) return i.editReply("I can't assign that role. Give me **Manage Roles** and put my role above it.");
    if (!channel.permissionsFor(me).has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.AddReactions, PermissionFlagsBits.EmbedLinks])) {
      return i.editReply("I need Send Messages, Add Reactions and Embed Links in that channel.");
    }

    const embed = applyEmbedOptions(new EmbedBuilder().setTitle("Welcome to **Torn Check**!").setDescription(`${text}`), style.opts);
    const msg = await channel.send({ embeds: [embed] });
    try { await msg.react(emoji.key.match(/^\d+$/) ? emoji.key : emoji.display); }
    catch { await msg.delete().catch(() => {}); return i.editReply("I couldn't use that emoji (custom emojis must be from this server)."); }

    await store.saveWelcome(i.guildId, { channelId: channel.id, messageId: msg.id, roleId: role.id, emojiKey: emoji.key });
    return i.editReply(`Welcome message posted in ${channel}.`);
  }
};
