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

/** Oferta mais barata no Market, no Bazaar e a referência (a mais baixa das duas). */
function prices(it) {
  const cheapest = (source) => (it.listings || [])
    .filter((l) => l.source === source && l.price > 0 && l.amount > 0)
    .sort((a, b) => a.price - b.price)[0] || null;
  const market = cheapest('Market');
  const bazaar = cheapest('Bazaar');
  const found = [market, bazaar].filter(Boolean).map((l) => l.price);
  return { market, bazaar, ref: found.length ? Math.min(...found) : null };
}

/** r = { it, o, score } (proposta); cfg = configuração do /score */
function buildDetail(r, cfg) {
  const { it, o } = r;
  const ex = explain(o, cfg.buy, cfg.settings);
  const st = itemStats(it);
  const p = prices(it);
  const price = (l) => (l ? money(l.price) : '—');

  const links = [
    o.link && `[Open listing](${o.link})`,
    p.market && `[Item Market](${p.market.link})`,
    p.bazaar && `[Cheapest Bazaar](${p.bazaar.link})`,
  ].filter(Boolean).join('  ·  ');

  const section = (name, lines) => ({ name, value: block(lines) });

  const fields = [
    section('PRICES', [
      row('Market', price(p.market)),
      row('Bazaar', price(p.bazaar)),
      row('Reference (lowest)', money(p.ref)),
      row('Torn average', money(it.avg)),
    ]),
    section('RESULT', [
      row('Investment', money(o.investment)),
      row('Gross profit', signed(o.profit)),
      row(`Net (fee ${cfg.settings.fee}%)`, signed(o.net)),
      row('ROI', sg(o.roiPct)),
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
      section('CHEAPEST LISTINGS', st.top.map((l) =>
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
      `Buy **${num(o.qty)}x** at **${money(o.price)}** · ${o.source}${o.who ? ' · ' + escapeMarkdown(o.who) : ''}\n` +
      links)
    .addFields(fields)
    .setFooter({ text: `Item #${it.id} · data from ${Math.round((Date.now() - it.at) / 60000)} min ago` })
    .setTimestamp();
}

module.exports = { buildDetail, prices, money, signed, sg, bar, row, block, gapText, wallText };
