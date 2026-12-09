# TORN Market History Discord Bot

Discord bot that periodically reads TORN API v2 item market listings and stores aggregate snapshots in MongoDB.

## Important API requirements

- Create a TORN custom API key with `market -> itemmarket` permission. This selection requires the appropriate access level; check the current TORN API key builder.
- `torn/items` is used to retrieve the item catalogue.
- `market/{id}/itemmarket` is requested once per item.
- TORN documents a maximum of 100 requests per rolling minute per user. This project uses sequential requests and a configurable delay (default 750ms).
- The `market -> itemmarket` selection is globally cached by TORN. Polling more frequently does not guarantee newer listings.
- Historical records begin when this bot is first deployed. The API does not provide a complete retroactive history of all item-market listings.
- Only aggregate prices/counts are saved; seller identities are not stored.

## 1. Requirements

- Node.js 20+
- Discord application and bot token
- MongoDB Atlas database
- TORN API key with the required market selection

## 2. Configure

Copy `.env.example` to `.env` and fill in:

- `DISCORD_TOKEN`
- `DISCORD_CLIENT_ID`
- `DISCORD_GUILD_ID` (optional; recommended during testing)
- `TORN_API_KEY`
- `MONGODB_URI`
- `MONGODB_DB`

Never upload `.env` to a public repository or share your tokens.

## 3. Run locally

```bash
npm install
npm run start
```

The bot registers its slash commands on startup. For a test server, set `DISCORD_GUILD_ID`; without it, commands are registered globally and may take time to appear.

## 4. Discord Developer Portal

1. Create an application at https://discord.com/developers/applications
2. Open Bot and create/reset the bot token.
3. Enable no privileged intents; this bot only needs the Guilds intent.
4. Under OAuth2 > URL Generator, select `bot` and `applications.commands`.
5. Invite the bot to your server with permission to send messages and embed links.
6. Copy the application ID as `DISCORD_CLIENT_ID`.

## 5. MongoDB Atlas

1. Create a free cluster at https://www.mongodb.com/atlas
2. Create a database user and strong password.
3. Configure Network Access to allow the Discloud host to connect. If your plan/network setup requires IP allowlisting and Discloud does not provide a fixed outbound IP, follow MongoDB's guidance for the appropriate network option; avoid broad access if a safer option is available.
4. Copy the Node.js connection string into `MONGODB_URI`.
5. Replace the password placeholder and URL-encode special characters in the password.

Collections created automatically:
- `items`: item catalogue and metadata
- `market_snapshots`: one aggregate snapshot per item per successful scan
- `collector_state`: current collector status

## 6. Discloud deployment

The root of the ZIP must contain `discloud.config`, `package.json`, and `index.js`.

1. Set environment variables in the Discloud panel using the environment-variable feature available to your account, or upload a private `.env` file if that is the method supported by your current Discloud workflow.
2. Upload the project ZIP (do not include `node_modules`).
3. Confirm `MAIN=index.js`, `TYPE=bot`, and a suitable RAM allocation.
4. Start the application and inspect logs.
5. Check `/coletor` in Discord.

## Commands

- `/preco item_id:206`
- `/historico item_id:206 limite:10`
- `/coletor`

## Configuration

- `REQUEST_DELAY_MS=750`: minimum delay between market requests. Keep at least 600ms to stay below the documented 100/minute limit with some safety margin.
- `SCAN_INTERVAL_MINUTES=360`: wait after the start of the scheduled interval. A full scan can take a long time; do not assume every scan finishes within six hours.
- `MAX_RETRIES=3`: retry transient failures.

## Operational notes

The collector is sequential to avoid bursts. If the item catalogue is large, a full pass may take hours. The interval is measured from the beginning of each scheduled run; do not set it lower than the expected scan duration, otherwise overlapping scans may occur. For production, use a MongoDB lock/lease or a scheduler that guarantees only one active scan. The included simple scheduler is intended as a starter deployment.

Market listing fields can evolve. Validate the response shape against the current official API v2 playground/docs if logs report an empty catalogue or zero listings. The collector stores an empty-listing snapshot if the API successfully returns no listings; API/network failures do not create a snapshot.
