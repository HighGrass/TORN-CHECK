// Configuração dos gráficos nas propostas (/chart) e leitura do histórico na BD.
const fs = require('fs');
const path = require('path');
const data = require('./dataSource');
const { render } = require('./chart');

const FILE = path.join(process.cwd(), 'chart-config.json');
const TARGETS = {
  'deals-top': 'Best deals channel',
  'deals-all': 'All deals channel',
  top: 'Top 10 list',
  trends: 'Trending list',
  details: 'Item details (menu and /item)',
};
const DEFAULT = { style: 'compact', days: 7, price: 'lowestPrice' };

function getAll() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { }
  return Object.fromEntries(Object.keys(TARGETS).map((k) => [k, { ...DEFAULT, ...saved[k] }]));
}

function update(targets, patch) {
  const all = getAll();
  for (const t of targets) Object.assign(all[t], patch);
  fs.writeFileSync(FILE, JSON.stringify(all, null, 2));
  return all;
}

/** Gráfico de um item para um destino, ou null (desligado, sem dados ou erro). */
async function chartFor(target, itemId) {
  const cfg = getAll()[target];
  if (cfg.style === 'off') return null;
  try {
    const rows = await data.history(itemId, new Date(Date.now() - cfg.days * 86400000));
    return render(rows, { ...cfg, shape: cfg.style });
  } catch (e) {
    console.error(`[chart] item ${itemId}:`, e.message);
    return null; // um gráfico nunca impede a proposta de ser publicada
  }
}

/** Junta o gráfico ao embed de detalhe, se couber no limite do Discord (6000 caracteres). */
async function addChart(embed, itemId) {
  const chart = await chartFor('details', itemId);
  const size = () => {
    const e = embed.data;
    return [e.title, e.description, e.footer?.text, ...(e.fields || []).flatMap((f) => [f.name, f.value])]
      .reduce((n, t) => n + (t ? t.length : 0), 0);
  };
  if (chart && chart.length <= 1024 && size() + chart.length < 5900) embed.addFields({ name: 'CHART', value: chart });
  return embed;
}

module.exports = { TARGETS, getAll, update, chartFor, addChart };
