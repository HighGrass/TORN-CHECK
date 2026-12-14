// Liga os eventos do Discord: filtro de mensagens e entradas/saídas.
const words = require("./words");
const warnings = require("./warnings");
const admin = require("./log");
const { isModerator } = require("../permissions");

async function check(message) {
  if (message.partial) message = await message.fetch().catch(() => null);
  if (!message?.guild || !message.author || message.author.bot || message.system) return;
  if (!words.find(message.content)) return;
  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!member || isModerator({ inGuild: () => true, member, memberPermissions: member.permissions })) return;

  // Só conta o aviso quem conseguir apagar: evita dois avisos pela mesma mensagem.
  let deleted = true;
  await message.delete().catch((e) => { deleted = e.code !== 10008; console.warn("[admin] delete:", e.message); });
  if (!deleted) return;
  await admin.log(`🚫 Offensive message by <@${message.author.id}> in <#${message.channelId}>:\n||${message.content.slice(0, 1500)}||`, { guildId: message.guild.id });
  await warnings.warn(message.guild, message.author.id, "Offensive language", "auto");
}

function startModeration(client) {
  const run = (m) => check(m).catch((e) => console.error("[admin] filtro:", e.message));
  client.on("messageCreate", run);
  client.on("messageUpdate", (_, m) => run(m));
  client.on("guildMemberAdd", (m) => admin.log(`📥 <@${m.id}> joined (account created <t:${Math.floor(m.user.createdTimestamp / 1000)}:R>).`, { guildId: m.guild.id }));
  client.on("guildMemberRemove", (m) => admin.log(`📤 <@${m.id}> (${m.user?.username || "unknown"}) left.`, { guildId: m.guild.id }));
}

module.exports = { startModeration, check };
