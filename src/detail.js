const { EmbedBuilder, escapeMarkdown } = require('discord.js');
const { explain } = require('./score');
const { itemStats } = require('./analysis');

const money = (n) => (n == null ? '—' : '$' + Math.round(n).toLocaleString('en-US'));
const signed = (n) => (n == null ? '—' : (n < 0 ? '-' : '+') + money(Math.abs(n)));
const sg = (n, d = 1) => (n == null ? '—' : (n > 0 ? '+' : '') + n.toFixed(d) + '%');
const bar = (v, size = 10) => {
  const n = Math.round(Math.max(0, Math.min(100, v)) / 100 * size);
  return '▰'.repeat(n) + '▱'.repeat(size - n);
};
const color = (score) => (score >= 70 ? 0x2ecc71 : score >= 45 ? 0xf1c40f : 0xe74c3c);
const gapText = (o) => (o.gapPct == null ? '—' : (o.gapMin ? '≥' : '') + o.gapPct.toFixed(1) + '%');
const wallText = (o) => (o.wallPct == null ? '—' : o.wallPct.toFixed(0) + '%');
const num = (n) => n.toLocaleString('en-US');

const WIDTH = 40; // distância entre o nome e o valor; baixar se partir linhas no telemóvel
const row = (label, value, width = WIDTH) => label + ' '.repeat(Math.max(1, width - label.length - String(value).length)) + value;
const block = (lines) => '```\n' + lines.join('\n') + '\n```';

const { prices, AVG_TOP, AVG_MIN } = require('./pricing');

// "$1,050" ou, quando há poucas ofertas, "— (3 offers)"
const avgText = (avg, have) => (avg != null ? money(avg) : have > 0 ? `— (${have} offer${have === 1 ? '' : 's'})` : '—');

/**
 * Lucro por unidade (já descontada a fee) face à referência única usada em todas as contas
 * (ver enrich() em score.js). Por isso Profit/unit × quantidade = Net profit.
 */
function unitProfit(o) {
  if (o.refAvg == null || o.unitNet == null) return null;
  return { source: o.refSource, avg: o.refAvg, diff: o.unitNet, pct: o.roiPct, mode: o.refMode, capped: o.refCapped };
}
const refLabel = (u, short) => {
  if (!u) return 'Resale price';
  if (u.source === 'Torn') return 'Torn average (ref)';
  if (u.mode === 'lowest') return short ? `Lowest (${u.source})` : `Lowest avg (${u.source})`;
  return `Resale ref (${u.source}${u.capped ? ', capped' : ''})`;
};

/** Mostra de onde vêm os avgs (quantas ofertas, intervalo, erros de preço ignorados), para se poder verificar. */
function basisLines(p, u) {
  const part = (name, info) => {
    if (info.used.length) {
      return [`${name}: ${info.used.length} of ${info.have} listings`, `  ${money(info.lo)} – ${money(info.hi)}`]
        .concat(info.dropped ? [`  ${info.dropped} price outlier${info.dropped > 1 ? 's' : ''} ignored`] : []);
    }
    return [`${name}: ${info.have ? `only ${info.have} listing${info.have > 1 ? 's' : ''}, not enough` : 'no listings'}`];
  };
  const lines = [...part('Market', p.marketInfo), ...part('Bazaar', p.bazaarInfo)];
  if (u && u.source === 'Mixed') lines.push(...part('Market + Bazaar', p.mixedInfo));
  if (u && u.capped) lines.push(`Few listings: capped at Torn average x${(u.avg / (u.tornAvg || u.avg)).toFixed(2)}`);
  return lines;
}
const unitText = (u) => (u ? `${signed(u.diff)} (${sg(u.pct)})` : '—');
const arrow = (u) => (!u ? '' : u.diff > 0 ? '▲ ' : u.diff < 0 ? '▼ ' : '= ');

/** r = { it, o, score } (proposta); cfg = configuração do /score */
function buildDetail(r, cfg, plan = 'free') {
  const { it, o } = r;
  const ex = explain(o, cfg.buy, cfg.settings);
  const st = itemStats(it);
  const p = prices(it, o);
  const u = unitProfit(o);

  const paid = plan === 'economy' || plan === 'prime';
  const links = paid ? [
    o.link && `[Open listing](${o.link})`,
    p.market && `[Item Market](${p.market.link})`,
    p.bazaar && `[Cheapest Bazaar](${p.bazaar.link})`,
  ].filter(Boolean).join('  ·  ') : '🔒 Direct links, 5 listings and price history need **Economy** or **Prime**.';

  const section = (name, lines) => ({ name, value: block(lines) });

  const fields = [
    section('PRICES', [
      row('Offer price / unit', money(o.price)),
      row('Total price', money(o.investment)),
      '',
      row('Market avg', avgText(p.marketAvg, p.marketHave)),
      row('Bazaar avg', avgText(p.bazaarAvg, p.bazaarHave)),
      row('Torn average', money(it.avg)),
      row(refLabel(u, true), money(u?.avg)),
    ]),
    section('AVG BASIS', basisLines(p, u && { ...u, tornAvg: it.avg })),
    section('PROFIT', [
      row('Profit', sg(o.roiPct)),
      row('Unit', signed(o.unitNet)),
      row('Total', signed(o.net)),
      '',
      row('Gross profit', signed(o.profit)),
      row('Fee', `${cfg.settings.fee}%`),
    ]),
  ];

  if (st) {
    fields.push(
      section('MARKET DATA', [
        row('Gap', gapText(o)),
        row('Walls', wallText(o)),
        row('Market stock', num(st.uM)),
        row('Bazaar stock', num(st.uB)),
        row('Units below average', num(st.below)),
        row('Listings / sellers', st.sellers),
        row('Distance to 2nd listing', sg(st.gap2)),
        row('Distance to median', sg(st.med)),
      ]),
      section('WALLS', st.walls.length
        ? st.walls.flatMap((w) => [`${money(w.lo)} – ${money(w.hi)}`, `${bar(w.pct)} ${w.pct.toFixed(0)}% · ${num(w.units)} un`])
          .concat(o.aboveWall ? ['Warning: listing above a wall'] : [])
        : ['None detected']),
      section('CHEAPEST LISTINGS', st.top.slice(0, paid ? 5 : 2).map((l) =>
        l.source.padEnd(8) + money(l.price).padStart(14) + ('x' + num(l.amount)).padStart(8))),
    );
  }

  fields.push(
    section('HISTORY', it.trend7 != null
      ? [
        row('7-day trend', sg(it.trend7)),
        row('Stability', it.stability != null ? it.stability.toFixed(0) + '%' : '—'),
        row('Days of data', it.histDays.toFixed(1)),
      ]
      : [`Collecting (${(it.histDays || 0).toFixed(1)} of 1 day)`]),
  );

  const criteria = ex.rows.filter((x) => x.state !== 'off').map((x) =>
    x.name.padEnd(13) + (x.state === 'ok' ? bar(x.sub, 8) : '▱'.repeat(8)) + String(x.state === 'ok' ? x.val : '—').padStart(9));
  if (criteria.length) fields.push(section('SCORE BREAKDOWN', criteria));

  return new EmbedBuilder()
    .setTitle(it.name)
    .setColor(color(ex.score))
    .setDescription(
      `**Score ${ex.score.toFixed(0)}**/100  ${bar(ex.score)}\n` +
      `Buy **${num(o.qty)}x** at **${money(o.price)}** · ${o.source}${o.who && plan === 'prime' ? ' · ' + escapeMarkdown(o.who) : ''}\n` +
      links)
    .addFields(fields)
    .setFooter({ text: `Item #${it.id} · data from ${Math.round((Date.now() - it.at) / 60000)} min ago` })
    .setTimestamp();
}

module.exports = { buildDetail, prices, avgText, refLabel, unitProfit, unitText, arrow, money, signed, sg, bar, row, block, gapText, wallText };
