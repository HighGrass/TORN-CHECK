// Opções de aspeto partilhadas pelos comandos que publicam embeds (título, cor, imagem, miniatura, rodapé).
const isUrl = (s) => /^https?:\/\/\S+$/i.test(s);

/** "#2ecc71" / "2ecc71" -> número; undefined se vazio; null se inválido. */
function parseColor(s) {
  if (!s) return undefined;
  const m = s.trim().match(/^#?([0-9a-f]{6})$/i);
  return m ? parseInt(m[1], 16) : null;
}

/** Acrescenta as opções (todas opcionais) a um comando/subcomando. Chamar depois das opções obrigatórias. */
function addEmbedOptions(builder, { title = true } = {}) {
  if (title) builder.addStringOption((o) => o.setName('title').setDescription('Embed title').setMaxLength(256));
  return builder
    .addStringOption((o) => o.setName('image').setDescription('Large image at the bottom of the embed (link)'))
    .addStringOption((o) => o.setName('thumbnail').setDescription('Small image in the corner of the embed (link)'))
    .addStringOption((o) => o.setName('color').setDescription('Embed color, hex like #2ecc71'))
    .addStringOption((o) => o.setName('footer').setDescription('Footer text').setMaxLength(2048));
}

/** Lê e valida as opções. Devolve { opts } ou { error }. */
function readEmbedOptions(i) {
  const color = parseColor(i.options.getString('color'));
  if (color === null) return { error: '❌ Invalid color. Use a hex code like `#2ecc71`.' };
  const opts = { color };
  for (const k of ['image', 'thumbnail']) {
    const v = i.options.getString(k)?.trim();
    if (v && !isUrl(v)) return { error: `❌ \`${k}\` must be a link starting with http(s)://` };
    if (v) opts[k] = v;
  }
  const title = i.options.getString('title')?.trim();
  if (title) opts.title = title;
  const footer = i.options.getString('footer')?.trim();
  if (footer) opts.footer = footer;
  return { opts };
}

function applyEmbedOptions(embed, o) {
  if (o.title) embed.setTitle(o.title);
  if (o.color != null) embed.setColor(o.color);
  if (o.image) embed.setImage(o.image);
  if (o.thumbnail) embed.setThumbnail(o.thumbnail);
  if (o.footer) embed.setFooter({ text: o.footer });
  return embed;
}

module.exports = { isUrl, parseColor, addEmbedOptions, readEmbedOptions, applyEmbedOptions };
