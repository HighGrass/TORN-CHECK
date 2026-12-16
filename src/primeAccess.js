// Quem conta como Prime: moderadores, quem tem o cargo Prime, ou quem tem uma subscrição Prime ativa.
const { MessageFlags } = require("discord.js");
const subs = require("./subscriptions/store");
const { PLANS } = require("./subscriptions/plans");
const { isModerator } = require("./permissions");

const LOCKED = "🔒 This is only for **Prime** members. Upgrade your plan to unlock it.";
const ERROR = "⚠️ I couldn't check your plan right now. Please try again in a minute.";

/** true = tem acesso · false = não tem · null = não foi possível verificar (erro na BD). */
async function hasPrime(i) {
  if (isModerator(i)) return true;
  const roles = i.member && i.member.roles;
  const roleId = PLANS.prime.roleId;
  if (roles && (roles.cache ? roles.cache.has(roleId) : Array.isArray(roles) && roles.includes(roleId))) return true;
  try {
    const sub = await subs.get(i.user.id);
    const plan = sub && PLANS[sub.plan];
    return !!plan && sub.expiresAt > new Date() && plan.rank >= PLANS.prime.rank;
  } catch (e) {
    console.error("[prime] verificação falhou:", e.message);
    return null;
  }
}

/**
 * Para interações já confirmadas (deferReply/deferUpdate): devolve true se pode continuar;
 * senão substitui a resposta por um aviso (privado) e devolve false.
 */
async function requirePrime(i) {
  const ok = await hasPrime(i);
  if (ok === true) return true;
  const content = ok === null ? ERROR : LOCKED;
  try { await i.editReply({ content, embeds: [], components: [] }); } catch { }
  return false;
}

module.exports = { hasPrime, requirePrime, LOCKED };
