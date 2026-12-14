// Role "Notified": escolha por menu de seleção (sempre / só durante o dia / desligar)
// e um único loop que atualiza em lote quem escolheu "só durante o dia".
const store = require("./notifyStore");
const balanceStore = require("../balance/store");
const torn = require("../balance/torn");
const { TORN_DISCORD_INVITE } = require("../balance/welcome");
const { ActionRowBuilder, StringSelectMenuBuilder, MessageFlags } = require("discord.js");

const TICK_MS = 60_000;
const BATCH = 5; // pedidos em paralelo; o discord.js trata do rate limit
let timer = null, stopped = false;

// Reações e loop passam pela mesma fila, para nunca se atropelarem na mesma role.
let queue = Promise.resolve();
const locked = (fn) => (queue = queue.catch(() => {}).then(fn));

// Dois "Sometimes": mesmas horas, fusos diferentes. "day" = América, "day_eu" = Europa.
const EUROPE_TZ = "Europe/Lisbon";
const usaTz = (cfg) => (/^(America|Pacific)\//.test(cfg.timezone) ? cfg.timezone : "America/New_York");
const MODES = { day_eu: () => EUROPE_TZ, day: usaTz };

function isDay(cfg, mode = "day", date = new Date()) {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: MODES[mode](cfg) }).format(date));
  return cfg.start < cfg.end ? h >= cfg.start && h < cfg.end : h >= cfg.start || h < cfg.end;
}

// REST direto: não precisa de carregar os membros nem de intents privilegiadas.
async function setRole(guild, userId, roleId, on) {
  const opts = { user: userId, role: roleId, reason: "Notified role" };
  await (on ? guild.members.addRole(opts) : guild.members.removeRole(opts));
}

const SELECT_ID = "notified:select";

// Menu de escolha (select menu) que fica anexado à mensagem do /notified.
function buildSelectRow(cfg) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(SELECT_ID)
      .setPlaceholder("Choose your notification mode…")
      .setMinValues(1).setMaxValues(1)
      .addOptions(
        { label: "Always", value: "always", emoji: "🟢", description: "Always have the Notified role" },
        { label: "Sometimes (Europe)", value: "day_eu", emoji: "🟠", description: `${cfg.start}:00 to ${cfg.end}:00 (${EUROPE_TZ})` },
        { label: "Sometimes (USA)", value: "day", emoji: "🟡", description: `${cfg.start}:00 to ${cfg.end}:00 (${usaTz(cfg)})` },
        { label: "Never", value: "off", emoji: "🔴", description: "Remove the Notified role" }
      )
  );
}

async function handleNotifySelect(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const done = (text) => interaction.editReply({ content: text }).catch(() => {});

  const cfg = await store.getConfigByMessage(interaction.message.id);
  if (!cfg) return done("⚠️ This message is no longer active. Ask a moderator to post it again.");
  const choice = interaction.values[0];
  if (!["always", "day", "day_eu", "off"].includes(choice)) return;
  const guild = interaction.guild;
  const user = interaction.user;

  // Para ativar é preciso estar registado no Torn (desligar é sempre permitido).
  if (choice !== "off") {
    const profile = await balanceStore.getProfile(user.id);
    if (!profile?.tornId) {
      let found;
      try { found = await torn.findByDiscordId(user.id); }
      catch (e) {
        console.error("[notify] Erro ao consultar o Torn:", e.message);
        return done("⚠️ I couldn't check your Torn account right now. Please try again in a minute.");
      }
      if (!found) {
        return done(`❌ You can't get this role yet: your Discord account isn't registered with Torn. Verify yourself in the official Torn Discord, then choose again: ${TORN_DISCORD_INVITE}`);
      }
    }
  }

  try {
    await locked(async () => {
      if (choice === "off") {
        await setRole(guild, user.id, cfg.roleId, false);
        await store.removeSubscriber(guild.id, user.id);
      } else {
        // grava primeiro: se a role falhar, a escolha não se perde
        await store.saveSubscriber(guild.id, user.id, choice);
        await setRole(guild, user.id, cfg.roleId, choice === "always" || isDay(cfg, choice));
      }
    });
  } catch (e) {
    console.error("[notify] Não consegui atualizar a role:", e.message);
    return done("⚠️ I couldn't update your role. Please try again or ask a moderator.");
  }

  return done(choice === "off" ? "🔴 You will no longer be notified."
    : choice === "always" ? "🟢 You now be notified at all times."
    : `${choice === "day_eu" ? "🟠" : "🟡"} You'll be notified from ${cfg.start}:00 to ${cfg.end}:00 (${MODES[choice](cfg)}).`);
}

// Só trabalha quando muda de dia para noite (ou o contrário): uma consulta e um loop.
async function syncGuild(client, guildId) {
  const cfg = await store.getConfig(guildId);
  if (!cfg) return;
  const applied = { ...cfg.applied };
  let guild;
  for (const mode of Object.keys(MODES)) {
    const on = isDay(cfg, mode);
    if (applied[mode] === on) continue;

    guild ||= await client.guilds.fetch(guildId);
    const users = await store.daySubscribers(guildId, mode);
    const gone = [];
    let failed = 0;
    for (let i = 0; i < users.length; i += BATCH) {
      await Promise.all(users.slice(i, i + BATCH).map(async ({ userId }) => {
        try { await setRole(guild, userId, cfg.roleId, on); }
        catch (e) {
          if (e.code === 10007 || e.code === 10013) gone.push(userId); // saiu do servidor
          else { failed++; console.error(`[notify] ${userId}:`, e.message); }
        }
      }));
    }
    if (gone.length) await store.removeSubscribers(guildId, gone);
    if (!failed) { // com falhas, tenta de novo no próximo minuto
      applied[mode] = on;
      await store.setApplied(guildId, applied);
    }
    console.log(`[notify] ${mode}: role ${on ? "dada" : "retirada"}: ${users.length - gone.length - failed} ok, ${failed} falhas.`);
  }
}

function startNotifyLoop(client) {
  stopped = false;
  const tick = async () => {
    try {
      for (const { _id } of await store.listConfigs()) {
        await locked(() => syncGuild(client, _id)).catch((e) => console.error("[notify] sync:", e.message));
      }
    } catch (e) { console.error("[notify] loop:", e.message); }
    if (!stopped) timer = setTimeout(tick, TICK_MS);
  };
  timer = setTimeout(tick, 3000);
}

function stopNotifyLoop() { stopped = true; if (timer) clearTimeout(timer); }

module.exports = { handleNotifySelect, buildSelectRow, SELECT_ID, startNotifyLoop, stopNotifyLoop, syncGuild, isDay };
