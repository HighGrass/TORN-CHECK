const { MessageFlags } = require('discord.js');
const { getItem } = require('./dataSource');
const { bestProposal, MORE_ID, CHART_ID } = require('./topBoard');
const { buildChartView, parseChartId } = require('./chartView');
const { buildDetail } = require('./detail');
const { load } = require('./configStore');
const { addChart } = require('./chartService');
const { planOf } = require('./primeAccess');

/** Botão "See more" de uma proposta do Top/Trends: detalhe privado. */
async function handleButton(i) {
  if (i.customId.startsWith(CHART_ID)) return handleChart(i);
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const it = await getItem(i.customId.slice(MORE_ID.length));
  if (!it) return i.editReply('Data for this item is not available yet. Try again shortly.');
  const cfg = load();
  const r = bestProposal(it, cfg, true);
  if (!r) return i.editReply('This item has no listings right now.');
  return i.editReply({ embeds: [await addChart(buildDetail(r, cfg), r.it.id)] });
}

/**
 * Botão "View chart" (Economy 14 dias, Prime 30). Na mensagem do canal abre uma resposta privada; os botões dessa resposta
 * (período e preço) editam-na no lugar.
 */
async function handleChart(i) {
  const { itemId, days, price, inPlace } = parseChartId(i.customId.slice(CHART_ID.length));
  if (inPlace) await i.deferUpdate(); else await i.deferReply({ flags: MessageFlags.Ephemeral });
  // Histórico: Economy (até 14 dias) e Prime (até 30). Verifica também nos botões, caso o plano tenha expirado.
  const plan = await planOf(i);
  if (plan === null) { try { await i.editReply({ content: '⚠️ I couldn\'t check your plan right now. Please try again in a minute.', embeds: [], components: [] }); } catch { } return; }
  if (plan === 'free') { try { await i.editReply({ content: '🔒 Price history needs the **Economy** or **Prime** plan.', embeds: [], components: [] }); } catch { } return; }
  const maxDays = plan === 'prime' ? 30 : 14;
  return i.editReply(await buildChartView(itemId, Math.min(days, maxDays), price, maxDays));
}

module.exports = { handleButton, MORE_ID, CHART_ID };
