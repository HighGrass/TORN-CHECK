// Vista "View chart": gráfico detalhado em emojis + estatísticas, com botões de período e de preço.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const data = require('./dataSource');
const { load } = require('./configStore');
const { PRICES, renderMax, fmtDay } = require('./chart');
const { bestProposal, CHART_ID } = require('./topBoard');
const { money, sg, row, block } = require('./detail');

const PERIODS = [3, 7, 14, 30];
const DEFAULT_DAYS = 7;
// código curto no customId -> campo da BD
const PRICE_CODES = { l: 'lowestPrice', m: 'medianPrice', a: 'averagePrice' };
const PRICE_BUTTONS = { l: 'Lowest', m: 'Median', a: 'Torn avg' };
const W = 34; // largura dos blocos, cabe num telemóvel

/** "<itemId>" (botão do canal) ou "<itemId>:<dias>:<código>" (botões desta vista). */
function parseChartId(s) {
  const [itemId, d, p] = s.split(':');
  const days = PERIODS.includes(Number(d)) ? Number(d) : DEFAULT_DAYS;
  return { itemId, days, price: PRICE_CODES[p] ? p : 'l', inPlace: d !== undefined };
}

function controls(itemId, days, price, maxDays = 30) {
  // o sufixo (d/p) evita ids repetidos: o período e o preço ativos teriam o mesmo id
  const id = (d, p, row) => `${CHART_ID}${itemId}:${d}:${p}:${row}`;
  const style = (on) => (on ? ButtonStyle.Primary : ButtonStyle.Secondary);
  return [
    new ActionRowBuilder().addComponents(PERIODS.filter((d) => d <= maxDays).map((d) =>
      new ButtonBuilder().setCustomId(id(d, price, 'd')).setLabel(`${d}d`).setStyle(style(d === days)))),
    new ActionRowBuilder().addComponents(Object.entries(PRICE_BUTTONS).map(([c, label]) =>
      new ButtonBuilder().setCustomId(id(days, c, 'p')).setLabel(label).setStyle(style(c === price)))),
  ];
}

const statBlock = (s, fmt = money) => block([
  row('Now', fmt(s.now), W),
  row('Min', `${fmt(s.min)} · ${fmtDay(s.minAt)}`, W),
  row('Max', `${fmt(s.max)} · ${fmtDay(s.maxAt)}`, W),
  row('Average', fmt(s.avg), W),
  row('Change', sg(s.change), W),
]);

/** Devolve { embeds, components } (ou { content } se o item não existe), pronto para editReply. */
async function buildChartView(itemId, days, priceCode, maxDays = 30) {
  const it = await data.getItem(itemId);
  if (!it) return { content: 'Data for this item is not available yet. Try again shortly.', embeds: [], components: [] };

  const price = PRICE_CODES[priceCode];
  const rows = await data.history(it.id, new Date(Date.now() - days * 86400000));
  const r = renderMax(rows, { days, price });
  const components = controls(itemId, days, priceCode, maxDays);
  const embed = new EmbedBuilder().setTitle(`📈 ${it.name}`).setFooter({ text: `Item #${it.id} · times in UTC` });

  if (!r) {
    embed.setColor(0x95a5a6).setDescription(`No history for the last ${days} days yet.\nA data point is saved every few hours.`);
    return { content: '', embeds: [embed], components };
  }

  embed.setColor(r.change > 0.5 ? 0x2ecc71 : r.change < -0.5 ? 0xe74c3c : 0xf1c40f)
    .setDescription([r.header, r.chart, r.stock].filter(Boolean).join('\n\n'))
    .setFooter({ text: `Item #${it.id} · ${r.samples} data points · times in UTC` });

  for (const [k, label] of Object.entries(PRICES)) {
    if (r.stats[k]) embed.addFields({ name: label.toUpperCase() + (k === price ? ' (chart)' : ''), value: statBlock(r.stats[k]) });
  }
  if (r.stats.totalQuantity) embed.addFields({ name: 'STOCK (units)', value: statBlock(r.stats.totalQuantity, (n) => Math.round(n).toLocaleString('en-US')) });

  // Oferta atual face ao preço mais baixo do mercado
  const offer = bestProposal(it, load(), true);
  const lowest = r.stats.lowestPrice;
  if (offer && lowest) {
    const diff = (offer.o.price / lowest.now - 1) * 100;
    embed.addFields({ name: 'THIS OFFER', value: block([
      row('Offer price/unit', money(offer.o.price), W),
      row('Lowest now', money(lowest.now), W),
      row('Offer vs lowest', sg(diff), W),
      row('Position in range', `${Math.round(((offer.o.price - lowest.min) / Math.max(1, lowest.max - lowest.min)) * 100)}%`, W),
    ]) });
  }
  return { content: '', embeds: [embed], components };
}

module.exports = { buildChartView, parseChartId, PERIODS };
