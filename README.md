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

## Sistema de saldo (balance)
- `/welcome channel role [emoji] [text]` (mod): publica a mensagem de entrada. Quem reagir recebe a role e fica com perfil.
- `/link torn_id`: liga o Discord ao Torn (verificado via Discord↔Torn). Pagamentos recebidos antes do link ficam em "unclaimed" e são creditados ao ligar.
- `/profile [user]`: saldo, conta Torn, plano, convites e atividade (ver o de outros: só mods).
- Convites: cada 5 convidados verificados = 1 mês de Prime. Requer "Server Members Intent" e a permissão Manage Server.
- `/balanceadmin add|remove|set|unlink|unclaimed` (mod).
- Deteção: a cada `PAYMENT_POLL_SECONDS` (30) lê `user?selections=events` da conta dona da `TORN_API_KEY` e credita eventos "X sent you $N". Idempotente (id do evento).
- `.env` opcional: `BALANCE_LOG_CHANNEL_ID`, `PAYMENT_POLL_SECONDS`.
- Coleções Mongo: `balance_profiles`, `balance_payments`, `balance_ledger`, `balance_config`, `balance_state`.


## Canal Trends
- `/trends channel|refresh|status|clear` (mod): Top 10 dos itens com o preço a subir (`trend7 > 0`), ordenados pela subida, cada um com a sua melhor proposta lucrativa.
- Precisa de pelo menos 1 dia de histórico por item (`history.json`). `trend7` é o ritmo semanal: com menos de 7 dias de dados é extrapolado.
- Usa `topN` e `minShowScore` do `/score`. Estado em `trends-state.json`.


## Velocidade
Uma só variável no `.env` controla o ritmo (reiniciar depois de mudar):

- `SPEED=100` (normal). `50` = metade, `25` = um quarto. Aceita 5 a 200.

Afeta os pedidos ao Torn e aos bazaars, o Top, o Trends, os deals e a verificação de pagamentos.
O limite do Torn nunca passa de 90 pedidos/min.

Ajustes finos opcionais (valores base, antes do `SPEED`): `TORN_RPM` (70), `CYCLE_SECONDS` (60),
`PAYMENT_POLL_SECONDS` (30), `BAZ_SAFETY` (50) e o `interval` de `/deals settings`.
