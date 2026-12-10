const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('clear').setDescription('Delete the latest messages in this channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .setDMPermission(false)
    .addIntegerOption((o) => o.setName('amount').setDescription('How many messages (1-100)')
      .setRequired(true).setMinValue(1).setMaxValue(100)),

  async execute(i) {
    const reply = (content) => i.editReply(content);
    await i.deferReply({ flags: MessageFlags.Ephemeral });

    if (!i.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
      return reply('You need the Manage Messages permission to use this command.');
    }
    const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageMessages];
    if (!i.appPermissions?.has(needed)) {
      return reply('I need View Channel, Read Message History and Manage Messages in this channel.');
    }

    const amount = i.options.getInteger('amount', true);
    // true = ignora mensagens com mais de 14 dias (o Discord não as apaga em massa)
    const deleted = await i.channel.bulkDelete(amount, true);
    return reply(`Deleted ${deleted.size} message(s).` +
      (deleted.size < amount ? ' Messages older than 14 days cannot be bulk deleted.' : ''));
  },
};
