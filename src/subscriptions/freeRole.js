// Cargo "Free Plan": todos os verificados sem plano ativo têm-no; quem tem plano não.
const store = require("./store");
const balanceStore = require("../balance/store");

const FREE_ROLE_ID = "1581796418815791155";
const TICK_MS = 60 * 60_000; // compras e expirações já tratam do cargo na hora; isto é só a rede de segurança
let timer = null, stopped = false;

async function syncMember(member, verifiedRoleId) {
  if (member.user.bot) return;
  await store.withUserLock(member.id, async () => { // nunca se cruza com uma compra ou expiração
    const sub = await store.get(member.id);
    const hasPlan = !!sub && sub.expiresAt > new Date();
    const has = member.roles.cache.has(FREE_ROLE_ID);
    const verified = verifiedRoleId
      ? member.roles.cache.has(verifiedRoleId)
      : !!(await balanceStore.getProfile(member.id));
    const want = !hasPlan && verified;
    if (has === want) return;
    const opts = { user: member.id, role: FREE_ROLE_ID, reason: "Free Plan" };
    await (want ? member.guild.members.addRole(opts) : member.guild.members.removeRole(opts));
  });
}

async function syncGuild(guild) {
  const verifiedRoleId = (await balanceStore.getWelcomeByGuild(guild.id))?.roleId;
  let after = "0", failed = 0;
  for (;;) {
    const page = await guild.members.list({ limit: 1000, after, cache: false });
    for (const member of page.values()) {
      await syncMember(member, verifiedRoleId).catch((e) => { if (!failed++) console.error("[free plan]", e.message); });
    }
    if (page.size < 1000) return;
    after = page.lastKey();
  }
}

function startFreeRoleLoop(client) {
  stopped = false;
  const tick = async () => {
    for (const guild of client.guilds.cache.values()) {
      await syncGuild(guild).catch((e) => console.error("[free plan]", e.message));
    }
    if (!stopped) timer = setTimeout(tick, TICK_MS);
  };
  timer = setTimeout(tick, 8000);
}
const stopFreeRoleLoop = () => { stopped = true; if (timer) clearTimeout(timer); };

module.exports = { FREE_ROLE_ID, syncMember, syncGuild, startFreeRoleLoop, stopFreeRoleLoop };
