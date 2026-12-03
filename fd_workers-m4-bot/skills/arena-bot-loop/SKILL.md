---
name: arena-bot-loop
description: Improve the Drone Yard bot by measuring it, one change at a time, with the local simulator. Use when working on the Mission 4 bot.
---

# Arena bot loop

1. Read the rules before changing strategy: `docs_read("m4-rules")`, `docs_read("m4-tick-schema")` and `docs_read("m4-fine-rules")` on the SuperComp docs server.
2. Baseline: `npm run sim -- --bot . --vs easy,medium,hard --matches 50` and keep the table.
3. Change **one** thing (zone handling, target choice, pickups, cover, dash). Keep the old version in a folder, e.g. `cp -r . ../bot-v1`.
4. Measure again with the same command, and against the old version: `--vs ../bot-v1,medium,hard`.
5. Keep the change only if the average place improves over 50 matches. Single matches are noisy.
6. Watch missed ticks: any above 0 means the bot is too slow or returns bad JSON. Fix that before strategy.
7. Use `--replay out/r.json` and `viewer/index.html` to see why a bot died.
