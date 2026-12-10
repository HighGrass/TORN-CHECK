const { EmbedBuilder } = require('discord.js');
const { explain } = require('./score');
const { itemStats } = require('./analysis');

const money = (n) => (n == null ? 'n/d' : '$' + Math.round(n).toLocaleString('en-US'));
const sg = (n, d = 1) => (n == null ? 'n/d' : (n > 0 ? '+' : '') + n.toFixed(d) + '%');
const pad = (s, n) => String(s).padEnd(n), lp = (s, n) => String(s).padStart(n);

function table(rows) {
  const head = pad('Critério', 13) + lp('Valor', 9) + lp('Ideal', 9) + lp('Peso', 5) + lp('Sub', 5) + lp('Pts', 6);
  const lines = rows.map((r) => pad(r.name, 13) + lp(r.val, 9) + lp(r.ideal, 9) + lp(r.w, 5) +
    lp(r.state === 'ok' ? r.sub.toFixed(0) : r.state === 'off' ? '–' : 's/d', 5) +
    lp(r.state === 'ok' ? r.pts.toFixed(1) : '–', 6));
  return '```\n' + [head, ...lines].join('\n') + '\n```';
}

/** r = { it, o, score } (proposta); cfg = configuração do /score */
function buildDetail(r, cfg) {
  const { it, o } = r;
  const ex = explain(o, cfg.buy, cfg.settings);
  const st = itemStats(it);

  const desc =
    `**Score final: ${ex.score.toFixed(1)}** / 100\n` +
    `Sub = pontuação do critério (0-100) · Pts = contribuição para o score · s/d = sem dados (ignorado) · – = peso 0\n` +
    table(ex.rows);

  const e = new EmbedBuilder()
    .setTitle(`🔎 ${it.name} (ID ${it.id})`)
    .setColor(0x3498db)
    .setDescription(desc)
    .addFields({
      name: '💰 Proposta',
      value:
        `${o.source}${o.who ? ' · ' + o.who : ''}\n${o.qty}x @ ${money(o.price)} = **${money(o.investment)}**\n` +
        `Ref. ${money(it.avg)} · ROI ${o.roiPct.toFixed(1)}% · lucro ${money(o.profit)} · líquido **${money(o.net)}** (taxa ${cfg.settings.fee}%)` +
        (o.link ? `\n[Abrir](${o.link})` : ''),
    });

  if (st) {
    e.addFields({
      name: '📊 Mercado',
      value:
        `Mais barato ${money(st.low)} (${sg(st.lowPct, 0)} vs ref.)\n` +
        `Stock: Market ${st.uM} · Bazaar ${st.uB} · Total ${st.uM + st.uB}\n` +
        `Abaixo da ref.: ${st.below} un · Vendedores: ${st.sellers}\n` +
        `Até à 2ª oferta: ${sg(st.gap2)} · até à mediana: ${sg(st.med)}`,
    });
    const w = st.walls.length
      ? st.walls.map((x) => `${money(x.lo)}–${money(x.hi)} · ${x.units} un · ${x.pct.toFixed(0)}% do stock`).join('\n')
      : 'Sem walls detetadas';
    e.addFields({
      name: '🧱 Walls & Gap',
      value:
        `${w}\n` +
        `Esta oferta: ${o.wallPct == null ? 'n/d' : o.wallPct.toFixed(0) + '% do stock a ±3%'}${o.aboveWall ? ' · **acima de uma wall**' : ''}\n` +
        `Gap até outro lote igual: ${o.gapPct == null ? 'n/d (sem ofertas acima)' : (o.gapMin ? '≥' : '') + o.gapPct.toFixed(1) + '%'}`,
    });
    e.addFields({
      name: '🏷️ Top 5 ofertas',
      value: '```\n' + st.top.map((l) => `${l.source === 'Market' ? 'Mkt' : 'Baz'} ${lp(money(l.price), 12)} x${l.amount}  ${sg((l.price / st.ref - 1) * 100, 0)}`).join('\n') + '\n```',
    });
  }

  e.addFields({
    name: '📈 Histórico',
    value: it.trend7 != null || it.stability != null
      ? `Tendência 7d: ${sg(it.trend7)}\nEstabilidade: ${it.stability != null ? it.stability.toFixed(0) + '% (volatilidade ±' + it.volatility.toFixed(1) + '%)' : 'n/d'}\nDados: ${it.histDays.toFixed(1)} dias`
      : `A recolher histórico (${(it.histDays || 0).toFixed(1)} dias; precisa de ≥ 1 dia)`,
  }).setTimestamp();
  return e;
}

module.exports = { buildDetail };
