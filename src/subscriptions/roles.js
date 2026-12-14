// Atribuição/remoção das roles dos planos (REST direto, sem precisar de carregar membros).
const { PLANS } = require("./plans");
const { FREE_ROLE_ID } = require("./freeRole");

const ALL_ROLE_IDS = Object.values(PLANS).map((p) => p.roleId);

async function setRole(guild, userId, roleId, on) {
  const opts = { user: userId, role: roleId, reason: "Subscription plan" };
  await (on ? guild.members.addRole(opts) : guild.members.removeRole(opts));
}

// Deixa o membro só com a role do plano indicado (remove as dos outros planos).
async function applyPlanRole(guild, userId, planKey) {
  for (const p of Object.values(PLANS)) {
    if (p.key !== planKey) await setRole(guild, userId, p.roleId, false);
  }
  await setRole(guild, userId, PLANS[planKey].roleId, true);
  // Se falhar, a verificação periódica do Free Plan corrige.
  await setRole(guild, userId, FREE_ROLE_ID, false).catch((e) => console.error("[free plan]", e.message));
}

async function removeAllPlanRoles(guild, userId) {
  for (const id of ALL_ROLE_IDS) await setRole(guild, userId, id, false);
  await setRole(guild, userId, FREE_ROLE_ID, true).catch((e) => console.error("[free plan]", e.message));
}

// 10007 = Unknown Member (saiu do servidor), 10011 = Unknown Role
const isGone = (e) => e && (e.code === 10007);

module.exports = { applyPlanRole, removeAllPlanRoles, isGone };
