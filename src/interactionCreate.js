const { MessageFlags } = require("discord.js");

function createInteractionHandler({ commands, collections }) {
  return async interaction => {
    const command = commands.get(interaction.commandName);
    if (!command) return;

    const context = collections;

    try {
      if (interaction.isAutocomplete()) {
        if (typeof command.autocomplete !== "function") {
          return interaction.respond([]);
        }

        return await command.autocomplete(interaction, context);
      }

      if (!interaction.isChatInputCommand()) return;

      return await command.execute(interaction, context);
    } catch (error) {
      console.error(
        `Interaction error in /${interaction.commandName}:`,
        error
      );

      if (interaction.isAutocomplete()) {
        return interaction.respond([]).catch(() => {});
      }

      const message = "Something went wrong while running this command.";

      if (interaction.deferred || interaction.replied) {
        return interaction.editReply(message).catch(() => {});
      }

      return interaction.reply({
        content: message,
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }
  };
}

module.exports = createInteractionHandler;
