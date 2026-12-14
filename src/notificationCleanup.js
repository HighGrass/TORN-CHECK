const { PermissionFlagsBits } = require('discord.js');

/**
 * Apaga todas as mensagens de um canal, incluindo mensagens com mais de 14 dias.
 * O Discord só permite bulkDelete para mensagens recentes; as antigas são apagadas individualmente.
 */
async function clearChannelMessages(channel) {
  if (!channel?.isTextBased() || !channel.messages) return 0;
  const permissions = channel.permissionsFor(channel.client.user);
  const needed = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.ManageMessages
  ];
  if (!permissions?.has(needed)) {
    throw new Error(`Missing View Channel / Read Message History / Manage Messages in #${channel.name || channel.id}`);
  }

  let deleted = 0;
  while (true) {
    const batch = await channel.messages.fetch({ limit: 100 });
    if (!batch.size) break;

    const recent = batch.filter(message => Date.now() - message.createdTimestamp < 14 * 24 * 60 * 60 * 1000);
    const old = batch.filter(message => !recent.has(message.id));

    if (recent.size) {
      // Com uma só mensagem, o bulkDelete falha se ela já tiver sido apagada: não é um erro.
      try { deleted += (await channel.bulkDelete(recent, true)).size; }
      catch (error) { if (error.code !== 10008) throw error; }
    }
    for (const message of old.values()) {
      try {
        await message.delete();
        deleted++;
      } catch (error) {
        if (error.code !== 10008) throw error; // Unknown Message: já apagada
      }
    }
  }
  return deleted;
}

module.exports = { clearChannelMessages };
