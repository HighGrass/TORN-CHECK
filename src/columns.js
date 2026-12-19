// Embed com até 3 colunas. O Discord só alinha lado a lado campos "inline" (máx. 3 por linha), por isso cada coluna é um campo.
// Uso:
//   const { columnsEmbed } = require('./columns');
//   const embed = columnsEmbed({ title: 'Resumo', color: 0x00d8af, description: 'Texto opcional' }, [
//     { title: 'Coluna 1', lines: ['linha A', 'linha B'] },
//     { title: 'Coluna 2', lines: ['linha C'] },
//     { title: 'Coluna 3', text: 'texto livre', code: true },
//   ]);
//   await interaction.reply({ embeds: [embed] });
// Mais de 3 colunas: continuam em novas linhas de 3. Linhas incompletas são preenchidas com colunas vazias para manter o alinhamento.
const { EmbedBuilder } = require('discord.js');

const BLANK = '\u200b'; // o Discord rejeita campos vazios; este caractere é invisível
const NAME_MAX = 256, VALUE_MAX = 1024, FIELDS_MAX = 25, PER_ROW = 3;

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** col = { title, lines?: string[], text?: string, code?: boolean } -> campo do Discord */
function column(col) {
  const body = col.text != null ? String(col.text) : (col.lines || []).join('\n');
  // com `code`, o bloco ``` ocupa 8 caracteres do limite
  const value = col.code ? '```\n' + clip(body, VALUE_MAX - 8) + '\n```' : clip(body, VALUE_MAX);
  return { name: clip(String(col.title || BLANK), NAME_MAX), value: value.trim() ? value : BLANK, inline: true };
}

/** Só os campos (para juntar a um embed que já existe). */
function columnFields(cols) {
  const out = cols.map(column);
  while (out.length % PER_ROW) out.push({ name: BLANK, value: BLANK, inline: true });
  if (out.length > FIELDS_MAX) throw new Error(`Too many columns (max ${FIELDS_MAX - (FIELDS_MAX % PER_ROW)}).`);
  return out;
}

function columnsEmbed({ title, description, color, footer } = {}, cols = []) {
  const e = new EmbedBuilder().addFields(columnFields(cols));
  if (title) e.setTitle(title);
  if (description) e.setDescription(description);
  if (color != null) e.setColor(color);
  if (footer) e.setFooter({ text: footer });
  return e;
}

module.exports = { columnsEmbed, columnFields };
