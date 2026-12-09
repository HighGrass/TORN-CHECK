async function getItemPrice(items, snapshots, itemId) {
  const latest = await snapshots.find({ itemId }).sort({ collectedAt: -1 }).limit(1).next();
  if (latest) return latest;
  return items.findOne({ itemId });
}

async function getItemHistory(snapshots, itemId, limit = 10) {
  return snapshots.find({ itemId })
    .sort({ collectedAt: -1 })
    .limit(Math.min(20, Math.max(1, limit)))
    .toArray();
}

module.exports = { getItemPrice, getItemHistory };
