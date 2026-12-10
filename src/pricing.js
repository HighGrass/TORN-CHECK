// Preços de referência calculados a partir das ofertas ATUAIS (sem dependências do Discord,
// para o score.js e o detail.js poderem usar a mesma conta).
const AVG_TOP = 5; // nº de melhores (mais baratas) propostas de cada fonte usadas na média
const AVG_MIN = 5; // com menos ofertas que isto a média não é fiável e não é usada

/**
 * Por fonte (Market / Bazaar): a oferta mais barata (para os links) e o preço MÉDIO das AVG_TOP
 * melhores (mais baratas) propostas. A própria oferta analisada (`offer`) fica de fora da média,
 * para não se comparar consigo mesma. Com menos de AVG_MIN ofertas a média fica null
 * (marketHave/bazaarHave dizem quantas ofertas havia).
 */
function prices(it, offer) {
  const sameAs = (l) => offer && l.source === offer.source && l.price === offer.price
    && l.amount === offer.amount && (l.who || '') === (offer.who || '');
  const all = (source) => (it.listings || [])
    .filter((l) => l.source === source && l.price > 0 && l.amount > 0)
    .sort((a, b) => a.price - b.price);
  const others = (source) => {
    const list = all(source), i = list.findIndex(sameAs);
    return i < 0 ? list : list.filter((_, k) => k !== i);
  };
  const avgOf = (list) => {
    if (list.length < AVG_MIN) return null;
    const top = list.slice(0, AVG_TOP);
    return top.reduce((s, l) => s + l.price, 0) / top.length;
  };
  const m = others('Market'), b = others('Bazaar');
  return {
    market: all('Market')[0] || null, bazaar: all('Bazaar')[0] || null,
    marketAvg: avgOf(m), bazaarAvg: avgOf(b),
    marketHave: m.length, bazaarHave: b.length,
  };
}

/**
 * Preço de referência ÚNICO usado em todas as contas de lucro (Profit/unit, Net profit, ROI, score):
 * o avg mais baixo entre Market e Bazaar (só avgs com ofertas suficientes). Se nenhuma fonte tiver
 * ofertas suficientes, usa o Torn average (source = 'Torn', live = false).
 */
function reference(it, offer) {
  const p = prices(it, offer);
  const live = [['Market', p.marketAvg], ['Bazaar', p.bazaarAvg]]
    .filter(([, v]) => v != null).sort((a, b) => a[1] - b[1])[0];
  if (live) return { avg: live[1], source: live[0], live: true, prices: p };
  const torn = Number(it.avg) || 0;
  return { avg: torn > 0 ? torn : null, source: torn > 0 ? 'Torn' : null, live: false, prices: p };
}

module.exports = { prices, reference, AVG_TOP, AVG_MIN };
