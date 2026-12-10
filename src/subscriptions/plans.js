// Definição dos planos. rank mais alto = plano superior.
const DAY_MS = 24 * 60 * 60 * 1000;
const PERIOD_MS = 30 * DAY_MS; // "1 mês" = 30 dias fixos

const PLANS = {
  economy: { key: "economy", name: "Economy", price: 500_000, rank: 1, roleId: "1580412757428142110" },
  prime: { key: "prime", name: "Prime", price: 2_000_000, rank: 2, roleId: "1580413081560027317" }
};

module.exports = { PLANS, PERIOD_MS };
