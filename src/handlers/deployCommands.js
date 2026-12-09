const { REST, Routes } = require("discord.js");

async function deployCommands(commands) {
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);

  const route = process.env.DISCORD_GUILD_ID
    ? Routes.applicationGuildCommands(
        process.env.DISCORD_CLIENT_ID,
        process.env.DISCORD_GUILD_ID
      )
    : Routes.applicationCommands(process.env.DISCORD_CLIENT_ID);

  const body = [...commands.values()].map(command => command.data.toJSON());

  await rest.put(route, { body });
  console.log(`Registered ${body.length} Discord slash commands.`);
}

module.exports = deployCommands;
