const fs = require('fs');
const path = require('path');
const { DEFAULT_BUY, DEFAULT_SETTINGS } = require('./scoreConfig');

const FILE = path.join(process.cwd(), 'score-config.json');
const clone = (o) => JSON.parse(JSON.stringify(o));
const defaults = () => ({ buy: clone(DEFAULT_BUY), settings: clone(DEFAULT_SETTINGS) });

function load() {
  const d = defaults();
  try {
    const c = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const k of Object.keys(d.buy)) Object.assign(d.buy[k], (c.buy || {})[k] || {});
    for (const k of Object.keys(d.settings)) if (c.settings && c.settings[k] != null) d.settings[k] = c.settings[k];
  } catch {}
  return d;
}
const save = (c) => fs.writeFileSync(FILE, JSON.stringify(c, null, 2));

module.exports = { load, save, defaults };
