const { PermissionFlagsBits, MessageFlags } = require('discord.js');

/**
 * Moderador = Administrator, Manage Server, OU ter o cargo MOD_ROLE_ID (opcional, no .env).
 * Esta verificação corre SEMPRE dentro do comando, por isso continua a proteger
 * mesmo que um admin altere as permissões do comando nas definições do servidor.
 */
function isModerator(i) {
  if (!i.inGuild() || !i.member) return false;
  const perms = i.memberPermissions;
  if (perms && (perms.has(PermissionFlagsBits.Administrator) || perms.has(PermissionFlagsBits.ManageGuild))) return true;
  const roleId = (process.env.MOD_ROLE_ID || '').trim();
  if (!roleId) return false;
  const roles = i.member.roles;
  return !!(roles && (roles.cache ? roles.cache.has(roleId) : Array.isArray(roles) && roles.includes(roleId)));
}

// Devolve true se pode continuar; caso contrário responde e devolve false.
async function requireModerator(i) {
  if (isModerator(i)) return true;
  const msg = { content: '⛔ This command is for moderators only.', flags: MessageFlags.Ephemeral };
  try { i.replied || i.deferred ? await i.followUp(msg) : await i.reply(msg); } catch {}
  return false;
}

module.exports = { isModerator, requireModerator };
