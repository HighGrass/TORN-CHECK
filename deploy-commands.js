// Registo manual dos comandos: node src/deployCommands.js
// Também pode ser importado: const deploy = require("./src/deployCommands");
require("dotenv").config();

const loadCommands = require("./commands");
const deployCommands = require("./handlers/deployCommands");

function collectCommands() {
  const commands = loadCommands();
  const boardCommands = [
    require("./board/commands/score"),
    require("./board/commands/top"),
    require("./board/commands/item")
  ];

  for (const cmd of boardCommands) {
    const name = cmd.data.name;
    if (commands instanceof Map) {
      if (!commands.has(name)) commands.set(name, cmd);
    } else if (Array.isArray(commands)) {
      if (!commands.some(c => c && c.data && c.data.name === name)) commands.push(cmd);
    } else if (commands && typeof commands === "object") {
      if (!commands[name]) commands[name] = cmd;
    }
  }
  return commands;
}

if (require.main === module) {
  deployCommands(collectCommands()).catch(error => {
    console.error("Deploy failed:", error);
    process.exit(1);
  });
}

module.exports = { collectCommands, deployCommands };