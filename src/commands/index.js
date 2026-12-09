const fs = require("node:fs");
const path = require("node:path");

function loadCommands() {
  const commands = new Map();
  const directory = __dirname;

  for (const file of fs.readdirSync(directory)) {
    if (!file.endsWith(".js") || file === "index.js") continue;

    const command = require(path.join(directory, file));

    if (!command.data?.name || typeof command.execute !== "function") {
      throw new Error(
        `Invalid command module "${file}": expected data.name and execute().`
      );
    }

    if (commands.has(command.data.name)) {
      throw new Error(`Duplicate slash command: ${command.data.name}`);
    }

    commands.set(command.data.name, command);
  }

  return commands;
}

module.exports = loadCommands;
