// Descobre que convite foi usado comparando o número de usos antes e depois de cada entrada.
const store = require("./store");
const admin = require("../admin/log");

const cache = new Map();   // guildId -> Map(code -> { uses, maxUses, inviterId })
const deleted = new Map(); // guildId -> [{ inviterId, at }] convites que se esgotaram agora mesmo
const queue = new Map();   // guildId -> Promise (uma entrada de cada vez)

const entry = (i) => ({ uses: i.uses || 0, maxUses: i.maxUses || 0, inviterId: i.inviterId || i.inviter?.id || null });

async function refresh(guild) {
  const list = await guild.invites.fetch({ cache: false });
  const map = new Map(list.map((i) => [i.code, entry(i)]));
  cache.set(guild.id, map);
  return map;
}

async function findInviter(guild) {
  const before = cache.get(guild.id);
  const list = await guild.invites.fetch({ cache: false });
  const after = new Map(list.map((i) => [i.code, entry(i)]));
  const recent = (deleted.get(guild.id) || []).filter((d) => Date.now() - d.at < 10_000);
  deleted.set(guild.id, []);
  if (!before) { cache.set(guild.id, after); return null; }

  const used = [...after].filter(([code, i]) => i.uses > (before.get(code)?.uses || 0));
  // Entradas quase simultâneas: conta um uso de cada vez para a seguinte ainda o ver.
  for (const [code, i] of used) if (used.length === 1) after.set(code, { ...i, uses: (before.get(code)?.uses || 0) + 1 });
  cache.set(guild.id, after);

  if (used.length === 1) return used[0][1].inviterId;
  if (!used.length && recent.length === 1) return recent[0].inviterId; // convite de uso limitado
  return null; // ambíguo ou vanity URL: não se atribui a ninguém
}

function onMemberAdd(member) {
  if (member.user.bot) return;
  const id = member.guild.id;
  const next = (queue.get(id) || Promise.resolve()).then(async () => {
    const inviterId = await findInviter(member.guild);
    if (inviterId && inviterId !== member.client.user.id) {
      await store.recordJoin(member.id, inviterId, id);
      await admin.log(`✉️ <@${member.id}> was invited by <@${inviterId}>.`, { guildId: id });
    }
  }).catch((e) => console.error("[invites] join:", e.message));
  queue.set(id, next);
}

async function startInviteTracking(client) {
  client.on("guildMemberAdd", onMemberAdd);
  client.on("inviteCreate", (i) => cache.get(i.guild?.id)?.set(i.code, entry(i)));
  client.on("inviteDelete", (i) => {
    const old = cache.get(i.guild?.id)?.get(i.code);
    if (!old) return;
    cache.get(i.guild.id).delete(i.code);
    if (old.maxUses && old.uses === old.maxUses - 1) {
      deleted.set(i.guild.id, [...(deleted.get(i.guild.id) || []), { inviterId: old.inviterId, at: Date.now() }]);
    }
  });
  for (const guild of client.guilds.cache.values()) {
    await refresh(guild).catch((e) => console.error(`[invites] Sem acesso aos convites (falta Manage Server?): ${e.message}`));
  }
}

module.exports = { startInviteTracking };
