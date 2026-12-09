const BASE = "https://api.torn.com/v2";

async function tornGet(path) {
  const url = new URL(`${BASE}/${path}`);
  url.searchParams.set("key", process.env.TORN_API_KEY);

  let lastError;
  const retries = Math.max(0, Number(process.env.MAX_RETRIES || 3));

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, { headers: { "accept": "application/json" } });
      const body = await response.json();

      if (!response.ok || body.error) {
        const code = body.error?.code;
        const message = body.error?.error || response.statusText;
        const error = new Error(`TORN API error ${code ?? response.status}: ${message}`);
        error.code = code;
        // Invalid/insufficient key and access errors should not be retried.
        if ([1, 2, 4, 7, 16, 18].includes(code)) throw error;
        lastError = error;
      } else {
        return body;
      }
    } catch (err) {
      if ([1, 2, 4, 7, 16, 18].includes(err.code)) throw err;
      lastError = err;
    }
    if (attempt < retries) await sleep(1500 * (attempt + 1));
  }
  throw lastError || new Error("TORN API request failed");
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { tornGet, sleep };
