// Mensagem de entrada: reagir => recebe a role e cria o perfil.
const store = require("./store");
const torn = require("./torn");

// Aceita emoji unicode ou custom (<:nome:id>) e devolve { key, display }
function parseEmoji(input) {
  const s = (input || "✅").trim();
  const m = s.match(/^<a?:(\w+):(\d+)>$/);
  return m ? { key: m[2], display: s } : { key: s, display: s };
}

const TORN_DISCORD_INVITE = "https://discord.gg/yBwfZGuc4";

// Recusa a verificação: tira a reação (para poder tentar de novo) e avisa por DM.
// Com as DMs fechadas, avisa no canal e apaga o aviso passado um minuto.
async function reject(reaction, user, text) {
  await reaction.users.remove(user.id)
    .catch((e) => console.error("[balance] Não consegui remover a reação:", e.message));
  try { await user.send(text); }
  catch {
    const notice = await reaction.message.channel
      .send({ content: `<@${user.id}> ${text}`, allowedMentions: { users: [user.id] } })
      .catch(() => null);
    if (notice) setTimeout(() => notice.delete().catch(() => {}), 60_000).unref();
  }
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

  // Seja qual for o resultado, a reação do utilizador é sempre removida no fim.
  try { await processWelcome(reaction, user, cfg); }
  finally {
    await reaction.users.remove(user.id)
      .catch((e) => console.error("[balance] Não consegui remover a reação:", e.message));
  }
}

async function processWelcome(reaction, user, cfg) {
  const guild = reaction.message.guild;
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) return;

  const existing = await store.getProfile(user.id);

  // Só deixa verificar quem já está registado no Discord do Torn.
  let found = null;
  if (!existing?.tornId) {
    try { found = await torn.findByDiscordId(user.id); }
    catch (e) {
      console.error("[balance] Erro ao consultar o Torn:", e.message);
      return reject(reaction, user, "⚠️ I couldn't check your Torn account right now. Please try again in a minute.");
    }
    if (!found) {
      return reject(reaction, user, `❌ You can't verify yet: your Discord account isn't registered with Torn. Join the official Torn Discord and verify yourself there, then react again: ${TORN_DISCORD_INVITE}`);
    }
    const owner = await store.getProfileByTorn(found.tornId);
    if (owner && owner._id !== user.id) {
      return reject(reaction, user, "❌ That Torn account is already linked to another profile. Please ask a moderator for help.");
    }
  }

  await store.ensureProfile(user.id, guild.id);
  if (found) {
    const r = await store.linkTorn(user.id, found.tornId, found.name).catch((e) => ({ error: e.message }));
    if (!r.ok) {
      console.error("[balance] Não consegui ligar a conta Torn:", r.error);
      return reject(reaction, user, "⚠️ I couldn't link your Torn account. Please try again in a minute.");
    }
  }

  try { await member.roles.add(cfg.roleId, "Balance system registration"); }
  catch (e) { console.error("[balance] Não consegui dar a role:", e.message); }

  if (existing) return; // já tinha perfil: não volta a enviar a DM

  await user.send("✅ Your balance profile was created and linked to your Torn account. Send money to the bot's Torn account and it will be credited automatically. Use `/balance` to check it.").catch(() => {});
}

module.exports = { handleReactionAdd, parseEmoji, reject, TORN_DISCORD_INVITE };
