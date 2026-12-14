// Lista de palavras ofensivas (coleção admin_words, _id = palavra normalizada).
const DEFAULTS = [
  // inglês
  "fuck", "fucking", "fucker", "motherfucker", "shithead", "bitch", "asshole", "bastard", "cunt", "dickhead", "retard", "whore", "slut", "nigger", "faggot", "kys",
  // português
  "puta", "putas", "filho da puta", "fdp", "caralho", "foda-se", "fodase", "cabrao", "paneleiro", "corno", "otario", "merdoso", "vai-te foder"
];

let col = null, patterns = [];

const normalize = (s) => String(s).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/[​-‍﻿]/g, "")
  .replace(/(?<=\p{L})[013457@$](?=\p{L})/gu, (c) => ({ 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s" })[c]);

// Palavra inteira; letras repetidas ("fuuuck") também contam.
const toPattern = (word) => new RegExp("(?<![\\p{L}\\p{N}])" +
  [...word].map((c) => c === " " || c === "-" ? "[\\s\\-_.]+" : c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "+").join("") +
  "(?![\\p{L}\\p{N}])", "u");

async function reload() { patterns = (await col.find({}).toArray()).map((w) => ({ word: w._id, re: toPattern(w._id) })); }

async function init(db) {
  col = db.collection("admin_words");
  if (!(await col.findOne({}))) await col.insertMany(DEFAULTS.map((w) => ({ _id: w })));
  await reload();
}

const find = (text) => { const t = normalize(text); return patterns.find((p) => p.re.test(t))?.word || null; };
const list = () => patterns.map((p) => p.word).sort();
async function add(word) {
  const w = normalize(word).trim();
  if (w.length < 2) return false;
  await col.updateOne({ _id: w }, { $setOnInsert: { addedAt: new Date() } }, { upsert: true });
  await reload();
  return true;
}
async function remove(word) {
  const r = await col.deleteOne({ _id: normalize(word).trim() });
  await reload();
  return r.deletedCount > 0;
}

module.exports = { init, find, list, add, remove };
