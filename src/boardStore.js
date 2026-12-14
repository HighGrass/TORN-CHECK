const fs = require('fs');
const path = require('path');

// introTitle/introText vazios = usa o texto por defeito do canal (ver BOARDS em topBoard.js)
const EMPTY = { guildId: '', channelId: '', messageId: '', lastUpdate: 0, lastCount: 0, introTitle: '', introText: '', introImage: '', introThumb: '' };

// Um ficheiro de estado por canal (Top, Trends), todos com a mesma estrutura.
function createStore(name) {
  const FILE = path.join(process.cwd(), name);

  function getBoard() {
    try { return Object.assign({}, EMPTY, JSON.parse(fs.readFileSync(FILE, 'utf8'))); }
    catch { return Object.assign({}, EMPTY); }
  }
  function saveBoard(patch) {
    const b = Object.assign(getBoard(), patch);
    fs.writeFileSync(FILE, JSON.stringify(b, null, 2));
    return b;
  }

  return { getBoard, saveBoard };
}

module.exports = { ...createStore('board-state.json'), trends: createStore('trends-state.json'), prime: createStore('prime-board-state.json'), primeTrends: createStore('prime-trends-state.json') };
