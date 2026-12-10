const fs = require('fs');
const path = require('path');

const FILE = path.join(process.cwd(), 'board-state.json');
const EMPTY = { guildId: '', channelId: '', messageId: '', lastUpdate: 0, lastCount: 0 };

function getBoard() {
  try { return Object.assign({}, EMPTY, JSON.parse(fs.readFileSync(FILE, 'utf8'))); }
  catch { return Object.assign({}, EMPTY); }
}
function saveBoard(patch) {
  const b = Object.assign(getBoard(), patch);
  fs.writeFileSync(FILE, JSON.stringify(b, null, 2));
  return b;
}

module.exports = { getBoard, saveBoard };
