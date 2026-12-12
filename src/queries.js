async function getItemPrice(items, snapshots, itemId) {
  const latest = await snapshots.find({ itemId }).sort({ collectedAt: -1 }).limit(1).next();
  if (latest) return latest;
  return items.findOne({ itemId });
}

/** Registos desde `since`, por ordem cronológica e só com os campos usados no gráfico. */
async function getItemHistory(snapshots, itemId, since) {
  return snapshots.find(
    { itemId, collectedAt: { $gte: since } },
    { projection: { _id: 0, itemName: 1, collectedAt: 1, lowestPrice: 1, medianPrice: 1, averagePrice: 1, totalQuantity: 1 } }
  ).sort({ collectedAt: 1 }).toArray();
}

module.exports = { getItemPrice, getItemHistory };
