// Mensagem de entrada: reagir => recebe a role e cria o perfil.
const store = require("./store");
const torn = require("./torn");
const invites = require("../invites/store");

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

async function rewardInviter(invitee) {
  const r = await invites.creditInvite(invitee.id);
  if (!r) return;
  await require("../admin/log").log(`🤝 <@${invitee.id}> verified. <@${r.inviterId}> now has ${r.count} verified invite(s)` +
    (r.reward ? ` and earned ${r.reward.months} month(s) of Prime.` : "."));
  const inviter = await invitee.client.users.fetch(r.inviterId).catch(() => null);
  if (!inviter) return;
  // A role do Prime é dada pelo loop dos planos (até 1 minuto).
  await inviter.send(`🎉 ${invitee.username} verified with your invite. Verified invites: **${r.count}**.` +
    (r.reward ? `\n💎 You earned **${r.reward.months} month(s) of Prime**!` : "")).catch(() => {});
}

// Quem saiu e voltou recupera a role do plano ainda ativo; sem plano recebe o Free Plan.
async function restorePlanRoles(guild, userId, verifiedRoleId) {
  const subs = require("../subscriptions/store");
  const hasPlan = await subs.withUserLock(userId, async () => {
    const sub = await subs.get(userId);
    if (!sub || sub.expiresAt <= new Date()) return false;
    try { await require("../subscriptions/roles").applyPlanRole(guild, userId, sub.plan); }
    catch (e) { await subs.markRolePending(userId); throw e; } // o loop dos planos volta a tentar
    return true;
  });
  if (!hasPlan) {
    const member = await guild.members.fetch({ user: userId, force: true });
    await require("../subscriptions/freeRole").syncMember(member, verifiedRoleId);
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

  // Conta o convite (só tem efeito uma vez, na primeira verificação do convidado).
  await rewardInviter(user).catch((e) => console.error("[invites] reward:", e.message));

  await restorePlanRoles(guild, user.id, cfg.roleId).catch((e) => console.error("[plans] repor roles:", e.message));

  if (existing) return; // já tinha perfil: não volta a enviar a DM

  await user.send("✅ Your balance profile was created and linked to your Torn account. Send money to the bot's Torn account and it will be credited automatically. Use `/profile` to check it.").catch(() => {});
}

module.exports = { handleReactionAdd, parseEmoji, reject, TORN_DISCORD_INVITE };
