const { REST, Routes } = require("discord.js");

function toList(commands) {
  if (!commands) return [];
  if (typeof commands.values === "function" && !Array.isArray(commands)) return [...commands.values()];
  if (Array.isArray(commands)) return commands;
  return Object.values(commands);
}

function toBody(commands) {
  return toList(commands)
    .map(c => (c && c.data ? (typeof c.data.toJSON === "function" ? c.data.toJSON() : c.data) : null))
    .filter(Boolean);
}

async function deployCommands(commands) {
  const clientId = process.env.DISCORD_CLIENT_ID;
  const guildId = process.env.DISCORD_GUILD_ID || process.env.GUILD_ID;
  const body = toBody(commands);

  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const route = guildId
    ? Routes.applicationGuildCommands(clientId, guildId)
    : Routes.applicationCommands(clientId);

  await rest.put(route, { body });
  console.log(
    `Slash commands registered (${guildId ? "guild" : "global"}): ${body.map(c => c.name).join(", ")}`
  );
}

module.exports = deployCommands;
module.exports.toBody = toBody;