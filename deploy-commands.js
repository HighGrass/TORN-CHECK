require("dotenv").config();
const { REST, Routes, SlashCommandBuilder } = require("discord.js");

const commands = [
  new SlashCommandBuilder().setName("preco").setDescription("Consulta o último registo de mercado de um item TORN.")
    .addIntegerOption(o => o.setName("item_id").setDescription("ID do item").setRequired(true).setMinValue(1)),
  new SlashCommandBuilder().setName("historico").setDescription("Consulta o histórico de um item.")
    .addIntegerOption(o => o.setName("item_id").setDescription("ID do item").setRequired(true).setMinValue(1))
    .addIntegerOption(o => o.setName("limite").setDescription("Número de registos (máximo 20)").setMinValue(1).setMaxValue(20)),
  new SlashCommandBuilder().setName("coletor").setDescription("Mostra o estado da recolha automática.")
].map(c => c.toJSON());

(async () => {
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const route = process.env.DISCORD_GUILD_ID
    ? Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID, process.env.DISCORD_GUILD_ID)
    : Routes.applicationCommands(process.env.DISCORD_CLIENT_ID);
  await rest.put(route, { body: commands });
  console.log("Commands registered.");
})().catch(err => { console.error(err); process.exit(1); });
