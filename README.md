# torn-score

Score configurável (parâmetros do userscript Torn Market Checker) + canal Top N no Discord.

## Instalação
1. Copia a pasta `src/` para o teu bot e faz `npm i discord.js`.
2. Define `TOP_CHANNEL_ID` no `.env`.
3. Regista o comando: `client.commands.set('score', require('./src/commands/score'))` e inclui `data.toJSON()` no deploy dos slash commands.
4. No fim de cada ciclo de recolha: `await refreshTop(client, items)` (ou `setInterval`).

## Comandos
- `/score show` · `/score set modo criterio ideal peso` · `/score setting nome valor` · `/score mode buy|sell` · `/score reset`
- Requer permissão Manage Server.

## Notas
- Fórmula: média ponderada de sub-scores 0-100. É a abordagem esperada; o ficheiro do userscript foi truncado antes da função exata, confirma contra `scoreOf` se quiseres paridade total.
- Critérios sem dados (stability, gapPct, wallPct, trend7) contam como 0: põe o peso a 0 até os calculares.
- Config guardada em `score-config.json`; id da mensagem em `topboard-state.json`.
