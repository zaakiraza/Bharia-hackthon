# Strategy note

Short and honest. Judges read it next to your bot's replays.

## What my bot does

- **Never misses a tick.** Plain Node HTTP server, no dependencies, every decision wrapped in a try/catch with a "walk to the zone centre" fallback. 0 missed ticks in every local run.
- **Remembers the yard.** Walls and crates it has seen are kept across ticks; crates in sight that are gone are forgotten (they break). Pickups are remembered until seen taken.
- **Shoots only valid shots.** Range is checked with Chebyshev distance 6 from where it starts the tick, and line of sight is traced centre to centre with the fine-print rule that a wall touching the line only at a corner does not block. Invalid shots cost nothing, but shots at empty tiles cost ammo, so it never fires blind. Target: lowest effective HP (HP + 20 per shield charge), then nearest.
- **Uses pickups on purpose.** Repair when hurt, ammo when low, shields whenever not full; using takes the action slot, so it only uses when not in a shot it needs.
- **Respects the zone.** Zone damage is 5 HP a tick and ignores shields, so leaving the ring outweighs everything else in the move score.
- **Scores every move.** Each of stay/N/S/E/W is scored: zone safety, being able to hit its target next tick, staying near range 5, and how many enemies could shoot that tile. BFS over the remembered map gives the first step towards goals (zone centre, pickups).
- **Dashes only to escape** (zone or a losing fight), and only when the 3 tiles ahead are free: dashing into a crate costs 10 HP.

## Why (what you tried, what you dropped)

I tuned with `npm run sim` against easy/medium/hard over 20-40 matches per variant and fixed seeds. A heavier "stay out of sight" penalty, never fleeing, preferring range 6, and planning for the next zone ring earlier all moved the average place by less than the noise between seeds, and one tuned set did clearly worse on a fresh seed, so I kept the simpler balanced version.

## One limitation I know about

It does not predict enemy movement or track enemies that leave its sight, so in three-way fights near the end it can step into a second drone's line of fire. Average place against the sparring "regular" bot is close but not reliably better.
