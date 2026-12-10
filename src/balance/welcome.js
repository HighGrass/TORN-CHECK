// Mensagem de entrada: reagir => recebe a role e cria o perfil.
const store = require("./store");
const torn = require("./torn");

// Aceita emoji unicode ou custom (<:nome:id>) e devolve { key, display }
function parseEmoji(input) {
  const s = (input || "✅").trim();
  const m = s.match(/^<a?:(\w+):(\d+)>$/);
  return m ? { key: m[2], display: s } : { key: s, display: s };
}

async function handleReactionAdd(reaction, user) {
  if (user.bot) return;
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.message.partial) await reaction.message.fetch();
  } catch { return; }

  const cfg = await store.getWelcomeByMessage(reaction.message.id);
  if (!cfg) return;
  const key = reaction.emoji.id || reaction.emoji.name;
  if (key !== cfg.emojiKey) return;

  const guild = reaction.message.guild;
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) return;

  const existing = await store.getProfile(user.id);
  const profile = await store.ensureProfile(user.id, guild.id);

  try { await member.roles.add(cfg.roleId, "Balance system registration"); }
  catch (e) { console.error("[balance] Não consegui dar a role:", e.message); }

  // Tenta ligar ao Torn automaticamente (só resulta se a conta estiver verificada no Discord do Torn)
  let linked = !!profile.tornId;
  if (!linked) {
    const found = await torn.findByDiscordId(user.id);
    if (found) {
      const r = await store.linkTorn(user.id, found.tornId, found.name).catch(() => null);
      linked = !!(r && r.ok);
    }
  }
  if (existing) return; // já tinha perfil: não volta a enviar a DM

  const msg = linked
    ? "✅ Your balance profile was created and linked to your Torn account. Send money to the bot's Torn account and it will be credited automatically. Use `/balance` to check it."
    : "✅ Your balance profile was created! To receive credit for your payments, link your Torn account with `/link torn_id:<your Torn ID>` (your Torn profile must be verified with Discord on Torn). Then send money to the bot's Torn account.";
  await user.send(msg).catch(() => {});
}

module.exports = { handleReactionAdd, parseEmoji };
