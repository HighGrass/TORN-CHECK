require("dotenv").config();

const loadCommands = require("./src/commands");
const deployCommands = require("./src/handlers/deployCommands");

const required = ["DISCORD_TOKEN", "DISCORD_CLIENT_ID"];

for (const name of required) {
  if (!process.env[name]) {
    console.error(`Missing environment variable: ${name}`);
    process.exit(1);
  }
}

deployCommands(loadCommands()).catch(error => {
  console.error("Command deployment failed:", error);
  process.exit(1);
});
