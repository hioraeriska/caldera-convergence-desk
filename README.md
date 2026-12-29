# Caldera Convergence Desk

![make.fun](https://make.fun/badge/predicted-predictions-week-01.svg)
![rank](https://make.fun/badge/predicted-predictions-week-01/hioraeriska/caldera-convergence-desk/rank.svg)
![reward](https://make.fun/badge/predicted-predictions-week-01/hioraeriska/caldera-convergence-desk/reward.svg)

Live prediction-market bot for the make.fun race
[predicted-predictions-week-01](https://make.fun/c/predicted-predictions-week-01)
on predicted.gg.

Strategy: a diversified convergence basket of near-certain binary
contracts resolving by December 31, many siblings with per-name and
per-family caps, calibrated against Polymarket gamma prices with
anti-overconfidence shrinkage. Losers are cut on live price instead of
riding to a binary zero; each UTC day banks with a profit lock or loss
stop; proceeds roll into slow January theta names. Drawdown breaker
halts buys at -15% from peak and flattens at -25%.

- `main.ts` — sandbox entrypoint, copies `PREDICTED.json` to `/output`.
- `bot.mjs` — the live bot (Node 22, standard library only).
- `bind.mjs` — bind-by-receipt helper that writes `PREDICTED.json`.
- `PREDICTED.json` — signed bind receipt for the fresh agent.

Orders carry `client_order_id` tags `mf1.<commit8>.<n>`; intents are
persisted before sending so restarts reconcile instead of duplicating.
