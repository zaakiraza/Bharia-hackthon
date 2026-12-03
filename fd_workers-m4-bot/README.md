# Drone Yard bot

Write the brain of one rogue drone. After the round, bots fight 8 at a time in a shrinking yard; the last one flying wins.

## Pick a language

| Language | Your code | Protected Dockerfile |
| --- | --- | --- |
| Python 3.12 | `bot.py` (+ optional `requirements.txt`) | `Dockerfile.python` |
| Node 20 | `bot.js` (+ optional `package.json`) | `Dockerfile.node` |

The repo starts with the Python bot at the root. To use Node, delete `bot.py` and copy `templates/node/bot.js` (and its `package.json`) to the root. If both `bot.py` and `bot.js` exist, Python wins.

Your bot is an HTTP server on port 8080 (`PORT` overrides): `GET /health` and `POST /tick`. It must answer each tick within 100 ms.

## Run matches on your laptop

```bash
npm run sim -- --bot . --vs easy,medium,hard --matches 50
npm run sim -- --bot . --vs ./old-bot,hard --map yard-b --seed 7 --replay out/replay.json
```

- `--vs` takes the sparring bots (`rookie`, `regular`, `veteran`; `easy`, `medium` and `hard` mean the same) or folders with other bots (self-play). Empty seats are filled with sparring bots. They are for practice: they are not the house bots the server uses, and they play differently.
- The table shows average place, wins, eliminations and missed ticks with their reasons.
- `--replay` saves the first match. Open `viewer/index.html` in a browser and choose the file.

No Docker needed for the simulator. The server runs your bot in the protected Dockerfile with 0.5 CPU and 256 MB and no network.

## On the portal

- **Practice** plays your latest push against the house bots at the level you choose, on the server (a few per hour).
- Each push is built and checked: valid bot (under 5% missed ticks) and beats the medium house bot.
- The arena always uses your latest push to the mission repo that built and passed the health check. Push your best bot before the mission ends.

## Rules and schema

The full rules, the exact tick schema and the fine print are on the SuperComp docs server: `docs_read("m4-rules")`, `docs_read("m4-tick-schema")` and `docs_read("m4-fine-rules")`.

## Files

| Path | What |
| --- | --- |
| `bot.py` | Starter bot (Python) |
| `templates/node/` | Starter bot (Node) |
| `sim/sim.mjs`, `maps/` | Simulator with the sparring bots and the practice maps |
| `viewer/index.html` | Replay viewer |
| `skills/arena-bot-loop/` | A skill for AI tools that load skills |
| `Dockerfile.python`, `Dockerfile.node` | Protected: restored before every build |
