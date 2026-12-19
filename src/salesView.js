// Campo "SALES ACTIVITY" do detalhe (/item e botão "See more"). Mesmas regras de plano e mesmos cálculos que a API do userscript
// (api/item.js): Free = etiqueta · Economy = + números · Prime = + tabela dos 7 dias.
const { itemSales } = require('./dataSource');
const { itemStats } = require('./analysis');
const { bar } = require('./detail');

const DOS = [1, 3, 10, 30];
const LABELS = ['Sells very fast', 'Sells fast', 'Sells steadily', 'Sells slowly'];
const ICONS = ['🟢', '🟢', '🟡', '🔴'];
const EARLY_H = 12;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function level(perDay, units, obsH, stock) {
  const early = !(obsH >= EARLY_H);
  if (perDay == null) return { icon: '⚪', text: 'Collecting data', early: true, dos: null };
  if (!(units > 0)) return early ? { icon: '⚪', text: 'No sales seen yet', early, dos: null } : { icon: '🔴', text: 'Not selling', early, dos: null };
  const dos = stock / perDay, i = DOS.findIndex((x) => dos <= x);
  return i >= 0 ? { icon: ICONS[i], text: LABELS[i], early, dos } : { icon: '🔴', text: 'Barely sells', early, dos };
}

const daysText = (d) => (d < 1 ? Math.max(1, Math.round(d * 24)) + 'h' : d < 100 ? d.toFixed(1) + 'd' : '99d+');
const rate = (x) => (x < 10 ? x.toFixed(1) : String(Math.round(x)));

/** Texto do campo (ou null sem dados), conforme o plano ('free' | 'economy' | 'prime'). */
function salesText(rows, stock, plan) {
  const days = rows.map((r) => ({ d: r.d, units: r.units, obsH: r.obsMs / 3600000 }));
  const units = days.reduce((n, x) => n + x.units, 0), obsH = days.reduce((n, x) => n + x.obsH, 0);
  const perDay = obsH >= 1 ? Math.round(units / obsH * 24 * 10) / 10 : null;
  const lv = level(perDay, units, obsH, stock);
  const head = `${lv.icon} **${lv.text}**${lv.early && lv.text !== 'Collecting data' ? ' · early' : ''}`;
  if (plan !== 'economy' && plan !== 'prime') {
    return head + '\n🔒 Sold-per-day numbers need **Economy**; the daily table needs **Prime**.';
  }
  const lines = [
    `Sold per day  ${perDay == null ? 'n/a' : '≈ ' + rate(perDay) + ' units'}`,
    `Stock lasts   ${lv.dos == null ? 'n/a' : daysText(lv.dos)}`,
    `Sold (7 days) ${units} units`,
    `Observed      ${Math.round(obsH * 10) / 10} h`,
  ];
  if (plan === 'prime') {
    const rates = days.map((x) => (x.obsH >= 1 ? x.units / x.obsH * 24 : null));
    const top = Math.max(1, ...rates.map((v) => v || 0));
    lines.push('');
    days.forEach((x, i) => {
      const dt = new Date(x.d + 'T00:00:00Z'), label = `${WEEKDAYS[dt.getUTCDay()]} ${String(dt.getUTCDate()).padStart(2, '0')}`;
      lines.push(rates[i] == null ? `${label} ${'▱'.repeat(8)} no data`
        : `${label} ${bar(rates[i] / top * 100, 8)} ${x.units}u ≈${rate(rates[i])}/d`);
    });
  }
  return head + '\n```\n' + lines.join('\n') + '\n```\n' +
    '-# Estimate: units that left the Item Market between checks (cheapest 15 listings). Cancelled listings count; bazaar sales are not tracked. Days are UTC.';
}

/** Junta o campo ao embed de detalhe (se couber no limite de 6000 caracteres). Nunca impede o detalhe de aparecer. */
async function addSales(embed, it, plan) {
  try {
    const rows = await itemSales(it.id, 7);
    const st = itemStats(it);
    const value = salesText(rows, st ? st.uM : 0, plan);
    if (!value || value.length > 1024) return embed;
    const e = embed.data;
    const size = [e.title, e.description, e.footer && e.footer.text, ...(e.fields || []).flatMap((f) => [f.name, f.value])]
      .reduce((n, t) => n + (t ? t.length : 0), 0);
    if (size + value.length + 14 < 5600 && (e.fields || []).length < 25) embed.addFields({ name: 'SALES ACTIVITY', value });
  } catch (err) {
    console.error(`[sales] item ${it.id}:`, err.message);
  }
  return embed;
}

module.exports = { addSales, salesText };
