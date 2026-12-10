// Valores por omissão, iguais aos do userscript (SCORE_DEFS).
// i = valor ideal, w = peso (0 = critério ignorado)
const DEFAULT_BUY = {
  stab:  { i: 100,     w: 8 }, // estabilidade % que dá pontos máximos
  roi:   { i: 20,      w: 8 }, // % lucro sobre o preço
  prof:  { i: 500000,  w: 6 }, // $ lucro total sobre a média
  qty:   { i: 20,      w: 4 }, // unidades no lote
  inv:   { i: 5000000, w: 0 }, // $ investimento ideal (mais perto = melhor)
  net:   { i: 400000,  w: 0 }, // $ lucro líquido após taxa
  gap:   { i: 20,      w: 3 }, // % de subida até à próxima oferta (maior = melhor)
  wall:  { i: 30,      w: 4 }, // % máx. de stock empilhado perto do preço
  trend: { i: 0,       w: 3 }, // usa trendUp / trendDown em settings
  fresh: { i: 30,      w: 3 }, // idade máx. em minutos
  src:   { i: 60,      w: 2 }, // pontuação de uma oferta Bazaar (Market = 100)
};

const DEFAULT_SETTINGS = {
  fee: 5,            // % taxa de revenda
  trendUp: 5,        // % semanal que dá 100
  trendDown: 5,      // % semanal negativo que dá 0
  topN: 10,          // nº de propostas no canal
  minShowScore: 0,   // score mínimo para aparecer
};

module.exports = { DEFAULT_BUY, DEFAULT_SETTINGS };
