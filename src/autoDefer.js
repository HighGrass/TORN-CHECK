// Confirma TODOS os comandos ao Discord antes de qualquer trabalho (o prazo é de 3 segundos).
// Os comandos continuam a usar deferReply/reply/followUp como antes: aqui são adaptados.
const { MessageFlags } = require("discord.js");

const PUBLIC = new Set(["history"]); // resposta visível para todos
// Comandos que abrem um formulário não podem ser confirmados antes.
const opensModal = (i) => i.commandName === "say" || i.commandName === "plansedit" || i.options.getSubcommand(false) === "intro";

const strip = (options) => {
  if (typeof options === "string") return options;
  const { flags, ephemeral, ...rest } = options;
  return rest;
};

/** Devolve false se o Discord já não aceita a interação (o comando não deve correr). */
async function autoDefer(i) {
  if (!i.isChatInputCommand() || opensModal(i)) return true;
  try {
    await i.deferReply(PUBLIC.has(i.commandName) ? {} : { flags: MessageFlags.Ephemeral });
  } catch (e) {
    console.error(`[interação] /${i.commandName} não confirmado após ${Date.now() - i.createdTimestamp} ms: ${e.message}`);
    return false;
  }
  const followUp = i.followUp.bind(i);
  i.deferReply = async () => {};
  i.reply = (options) => i.editReply(strip(options));
  i.followUp = (options) => (i.replied ? followUp(options) : i.editReply(strip(options)));
  return true;
}

module.exports = { autoDefer };
