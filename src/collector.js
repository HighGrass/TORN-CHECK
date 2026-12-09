const { tornGet, sleep } = require("./torn-api");

function unwrapItems(payload) {
  // TORN v2 responses normally wrap selection data in `items`.
  const data = payload?.items ?? payload?.item ?? [];
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") return Object.values(data);
  return [];
}

function getListings(payload) {
  const data = payload?.itemmarket ?? payload?.listings ?? payload?.item_market ?? [];
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.listings)) return data.listings;
  return [];
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function summarize(listings) {
  const valid = listings.filter(x => Number.isFinite(Number(x.price)) && Number(x.price) >= 0);
  const prices = valid.map(x => Number(x.price));
  const quantities = valid.map(x => Number(x.amount ?? x.quantity ?? 0)).filter(Number.isFinite);
  return {
    lowestPrice: prices.length ? Math.min(...prices) : null,
    medianPrice: median(prices),
    averagePrice: prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null,
    listingCount: valid.length,
    totalQuantity: quantities.reduce((a, b) => a + b, 0)
  };
}

async function collectAllItems({ items, snapshots, state }) {
  const startedAt = new Date();
  const delay = Math.max(600, Number(process.env.REQUEST_DELAY_MS || 750));
  let processed = 0;
  let errors = 0;
  let lastItemName = null;

  await state.updateOne(
    { _id: "collector" },
    { $set: { status: "running", startedAt, processed: 0, errors: 0 } },
    { upsert: true }
  );

  console.log("Fetching official TORN item catalogue...");
  const cataloguePayload = await tornGet("torn/items");
  const catalogue = unwrapItems(cataloguePayload)
    .filter(x => Number.isInteger(Number(x.id)))
    .map(x => ({ itemId: Number(x.id), itemName: x.name || `Item ${x.id}`, category: x.type || null }));

  if (!catalogue.length) {
    throw new Error("TORN returned an empty/unrecognised item catalogue. Check the current API v2 response schema.");
  }

  for (const item of catalogue) {
    try {
      await items.updateOne(
        { itemId: item.itemId },
        { $set: { ...item, updatedAt: new Date() } },
        { upsert: true }
      );

      const payload = await tornGet(`market/${item.itemId}/itemmarket`);
      const listings = getListings(payload);
      const stats = summarize(listings);
      const collectedAt = new Date();

      await snapshots.insertOne({
        ...item,
        ...stats,
        collectedAt,
        // Keep only aggregate market data; no seller identity is stored.
        source: "TORN_API_V2"
      });

      processed++;
      lastItemName = item.itemName;
    } catch (err) {
      errors++;
      console.error(`Item ${item.itemId} (${item.itemName}) failed:`, err.message);
      if ([1, 2, 16, 18].includes(err.code)) {
        await state.updateOne({ _id: "collector" }, {
          $set: { status: "stopped_api_key_error", lastError: err.message, errors, processed }
        }, { upsert: true });
        throw err;
      }
    }

    await state.updateOne({ _id: "collector" }, {
      $set: { processed, errors, lastItemName, lastProgressAt: new Date() }
    }, { upsert: true });

    await sleep(delay);
  }

  await state.updateOne({ _id: "collector" }, {
    $set: {
      status: "idle",
      startedAt,
      lastCompletedAt: new Date(),
      processed,
      errors,
      totalItems: catalogue.length,
      lastItemName
    }
  }, { upsert: true });

  console.log(`Scan completed: ${processed}/${catalogue.length} items, ${errors} errors.`);
}

async function getCollectionStatus(state) {
  return state.findOne({ _id: "collector" });
}

module.exports = { collectAllItems, getCollectionStatus };
