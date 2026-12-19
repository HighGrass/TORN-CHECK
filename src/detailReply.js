// Resposta do detalhe de um item (/item e botão "See more"), com as mesmas regras de plano da API do userscript:
//   Free    2 listagens, sem vendedores, sem links, sem gráfico de preços, só ofertas abaixo do teto
//   Economy 5 listagens, links, gráfico, números de vendas, mesmo teto do Free
//   Prime   tudo
const { buildDetail } = require('./detail');
const { bestProposal } = require('./topBoard');
const { load } = require('./configStore');
const { addChart } = require('./chartService');
const { addSales } = require('./salesView');
const { planOf } = require('./primeAccess');
const { ceilings } = require('./userscriptFeed');

async function detailReply(i, it) {
  const cfg = load();
  const r = bestProposal(it, cfg, true);
  if (!r) return i.editReply(`ℹ️ **${it.name}** has no listings right now.`);

  const plan = (await planOf(i)) || 'free'; // se não der para verificar, trata como Free (nunca dá mais do que o mínimo)
  const cap = ceilings()[plan];
  if (cap != null && r.score >= cap) {
    return i.editReply({ content: `🔒 **${it.name}** has a **Prime** offer right now (score ${r.score.toFixed(0)}/100). Available to **Prime** members.`, embeds: [] });
  }

  let embed = buildDetail(r, cfg, plan);
  embed = await addSales(embed, r.it, plan);
  if (plan !== 'free') embed = await addChart(embed, r.it.id); // histórico de preços: Economy e Prime
  return i.editReply({ embeds: [embed] });
}

module.exports = { detailReply };
