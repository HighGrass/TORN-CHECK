// Preços de referência calculados a partir das ofertas ATUAIS (sem dependências do Discord,
// para o score.js e o detail.js poderem usar a mesma conta).
//
// Como o preço de referência é calculado:
//  1. Para cada fonte (Market, Bazaar) olha-se para as ofertas mais baratas, SEM a oferta analisada.
//  2. Ofertas com preço claramente fora do normal (mais de 30% abaixo do preço central) são tratadas
//     como erros de preço: continuam a poder ser propostas, mas não definem o preço do mercado.
//  3. O avg é a média das (até) 8 ofertas mais baratas que sobram.
//  4. O preço de revenda usado em todas as contas de lucro é o MAIS BAIXO entre o avg do Market, o avg do
//     Bazaar e o Torn average. Conservador de propósito: uma proposta só pontua alto se der lucro mesmo assim.
//     Sem avg em nenhuma fonte, juntam-se Market+Bazaar.
const DEPTH = 8;      // nº máximo de ofertas (as mais baratas que sobram) usadas na média
const AVG_MIN = 3;    // com menos ofertas que isto o avg não é fiável e não é usado
const HEAD = 12;      // quantas das mais baratas entram na análise
const LOW_CUT = 0.7;  // abaixo de 70% do preço central = erro de preço, fica fora da média
const HIGH_CUT = 1.5; // acima de 150% do preço central também fica fora

const byPrice = (a, b) => a.price - b.price;
const median = (nums) => {
  const s = nums.slice().sort((a, b) => a - b), n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};

/** Preço central de um livro de ofertas (mediana das mais baratas) ou null se houver poucas. */
function centerOf(list) {
  const head = (list || []).filter((l) => l.price > 0 && l.amount > 0).sort(byPrice).slice(0, HEAD);
  return head.length >= AVG_MIN ? median(head.map((l) => l.price)) : null;
}

/**
 * Média robusta de um livro de ofertas JÁ ordenado por preço (sem a oferta analisada).
 * Devolve { avg, used, dropped, have, lo, hi }; avg = null se não houver ofertas suficientes.
 */
function robust(list) {
  const out = { avg: null, used: [], dropped: 0, have: list.length, lo: null, hi: null };
  const head = list.slice(0, HEAD);
  if (head.length < AVG_MIN) return out;
  const mid = median(head.map((l) => l.price));
  const kept = head.filter((l) => l.price >= mid * LOW_CUT && l.price <= mid * HIGH_CUT);
  out.dropped = head.length - kept.length;
  const used = kept.slice(0, DEPTH);
  if (used.length < AVG_MIN) return out;
  out.used = used;
  out.avg = used.reduce((s, l) => s + l.price, 0) / used.length;
  out.lo = used[0].price;
  out.hi = used[used.length - 1].price;
  return out;
}

/**
 * Por fonte (Market / Bazaar): a oferta mais barata (para os links) e o avg robusto das restantes.
 * A própria oferta analisada (`offer`) fica de fora, para não se comparar consigo mesma.
 * `mixed` junta as duas fontes (usado quando o Market sozinho tem poucas ofertas).
 */
function prices(it, offer) {
  const sameAs = (l) => offer && l.source === offer.source && l.price === offer.price
    && l.amount === offer.amount && (l.who || '') === (offer.who || '');
  const all = (source) => (it.listings || [])
    .filter((l) => (!source || l.source === source) && l.price > 0 && l.amount > 0)
    .sort(byPrice);
  const others = (source) => {
    const list = all(source), i = list.findIndex(sameAs);
    return i < 0 ? list : list.filter((_, k) => k !== i);
  };
  const m = robust(others('Market')), b = robust(others('Bazaar')), x = robust(others());
  return {
    market: all('Market')[0] || null, bazaar: all('Bazaar')[0] || null,
    marketAvg: m.avg, bazaarAvg: b.avg, mixedAvg: x.avg,
    marketHave: m.have, bazaarHave: b.have,
    marketInfo: m, bazaarInfo: b, mixedInfo: x,
  };
}

/**
 * Preço de revenda ÚNICO usado em todas as contas de lucro (Profit/unit, Net profit, ROI, score).
 * Devolve { avg, source, live, capped, mode, prices }. source: 'Market' | 'Bazaar' | 'Mixed' | 'Torn'
 */
function reference(it, offer) {
  const p = prices(it, offer);
  const torn = Number(it.avg) || 0;
  const options = [['Market', p.marketAvg], ['Bazaar', p.bazaarAvg]];
  if (p.marketAvg == null && p.bazaarAvg == null) options.push(['Mixed', p.mixedAvg]);
  options.push(['Torn', torn > 0 ? torn : null]);
  const [source, avg] = options.filter(([, v]) => v != null).sort((a, b) => a[1] - b[1])[0] || [null, null];
  return { avg, source, live: source != null && source !== 'Torn', capped: false, mode: 'lowest', prices: p };
}

module.exports = { prices, reference, centerOf, robust, DEPTH, AVG_MIN, AVG_TOP: DEPTH };
