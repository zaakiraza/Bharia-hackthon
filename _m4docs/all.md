  "page_id" : "m4-rules",
  "title" : "Mission 4 - Drone Yard rules",
  "page_id" : "m4-tick-schema",
  "title" : "Mission 4 - Bot contract and tick schema",
  "page_id" : "m4-fine-rules",
  "title" : "Mission 4 - Fine rules and edge cases",
  "page_id" : "m4-replays",
  "title" : "Mission 4 - Practice matches and replays",
  "page_id" : "m4-simulator",
  "title" : "Mission 4 - Local simulator",

STATUS [ {
  "number" : 1,
  "title" : "Platform Rescue",
  "state" : "finished",
  "deadline" : "2026-11-30T16:29:40.75+05:00",
  "passed" : 124,
  "total" : 136
}, {
  "number" : 2,
  "title" : "Partner MCP",
  "state" : "finished",
  "deadline" : "2026-11-30T16:29:40.75+05:00",
  "passed" : 14,
  "total" : 14
}, {
  "number" : 3,
  "title" : "Last Mile, the Game",
  "state" : "skipped",
  "deadline" : "2026-11-30T16:29:40.75+05:00",
  "passed" : null,
  "total" : null
}, {
  "number" : 4,
  "title" : "Drone Yard",
  "state" : "active",
  "deadline" : "2026-11-30T16:29:40.75+05:00",
  "passed" : 0,
  "total" : 2
}, {
  "number" : 5,
  "title" : "From Idea to Product",
  "state" : "locked",
  "deadline" : "2026-11-30T16:29:40.75+05:00",
  "passed" : null,
  "total" : null
} ]

===== PAGE m4-rules =====
# Mission 4 - Drone Yard rules

Eight drones fight in a 40 x 40 yard. The last drone flying wins. Your code is the drone's brain; the engine owns its body.

## Match

| Rule | Value |
| --- | --- |
| Players | 8, free-for-all. Bot ids are random each match |
| Length | At most 900 ticks |
| Start | 100 HP, 10 ammo, shield 0, seeded spawn on an edge or corner |
| Sight | 8 tiles (Chebyshev distance), blocked by walls and crates |
| Maps | 3 practice maps you can download, 2 more league maps you never see, 1 unseen map for the final |

## Each tick

Reply with one **move** and one **action**.

| Move | Effect |
| --- | --- |
| `N`, `S`, `E`, `W` | One tile. Blocked by walls, crates and other drones |
| `stay` | No move |

| Action | Effect |
| --- | --- |
| `shoot` | Hit the `target` tile if it is within 6 tiles (Chebyshev) of where you **start** the tick, with clear line of sight. 20 damage, costs 1 ammo. An invalid shot (out of range, no sight, your own tile) is ignored and costs nothing |
| `dash` | Move 3 tiles in the move direction instead of 1. Cooldown 15 ticks |
| `use` | Use the pickup on your tile |
| `none` | Nothing |

## Zone

The safe zone is a circle. It starts shrinking at tick 200 and reaches radius 0 by tick 800. Outside it a drone loses 5 HP per tick. The state tells you the current and next radius.

## Pickups

| Pickup | Effect |
| --- | --- |
| `ammo` | +5 ammo |
| `repair` | +30 HP, up to 100 |
| `shield` | Blocks the next 2 hits |

## Order inside one tick

1. **Shots, all at once**, against the positions in the state you were just sent. You can shoot and move in the same tick: the shot leaves from where you stood.
2. Damage applied (shields absorb and knock back).
3. Moves and dashes, in a random order drawn from the match seed.
4. Pickups used.
5. Zone damage.
6. Drones at 0 HP are eliminated.

Pickups: 8 at the start, one more every 40 ticks (at most 10 on the map), on fixed spots of each map.

## Finishing place

Last drone alive is 1st. Drones eliminated on the same tick share the order of their HP at the start of that tick (higher HP places better). At tick 900 the survivors are ranked by HP, then eliminations.

See also `m4-tick-schema`, `m4-fine-rules`, `m4-replays` and `m4-simulator`.

===== PAGE m4-tick-schema =====
# Mission 4 - Bot contract and tick schema

Your bot is a small HTTP server on port **8080** inside its container.

## GET /health

Answer `200` within 10 seconds of the container starting. If it does not, your seat is given to a house bot for that match.

## POST /tick

Sent every tick. You have **100 ms** to reply.

```json
{
  "tick": 412,
  "self":    { "id": "b3", "x": 17, "y": 9, "hp": 62, "ammo": 4, "dash_ready_in": 0, "shield": 0 },
  "visible": {
    "bots":    [ { "id": "b6", "x": 20, "y": 9, "hp": 35, "shield": 1 } ],
    "pickups": [ { "type": "repair", "x": 15, "y": 9 } ],
    "walls":   [ [18, 9], [18, 10] ],
    "crates":  [ [16, 11] ]
  },
  "zone": { "cx": 20, "cy": 20, "radius": 14, "next_radius": 11, "shrinks_at": 450 },
  "map":  { "width": 40, "height": 40 },
  "alive": 5
}
```

Reply:

```json
{ "move": "E", "action": "shoot", "target": [20, 9] }
```

- `move`: `N`, `S`, `E`, `W` or `stay`.
- `action`: `shoot`, `dash`, `use` or `none`. `target` is required only for `shoot`.
- `x` grows to the east, `y` grows to the **south**. `(0, 0)` is the north-west corner.

## Missed ticks

| Problem | Result |
| --- | --- |
| Reply after 100 ms, bad JSON, unknown move or action | That tick is "stay, none" |
| 30 missed ticks in a row, or the container exits | Frozen for the rest of the match; still visible and can be shot |

## Sandbox

0.5 CPU, 256 MB memory, no network except the engine, read-only file system with `/tmp` writable, ARM64. Build from the provided Dockerfile only.

===== PAGE m4-fine-rules =====
# Mission 4 - Fine rules and edge cases

These rules are not in the starter README. Bots that know them win more.

- **Crates** block movement, sight and shots. A crate takes 2 hits to break. Breaking one has a 50% chance (seeded) to leave a pickup.
- **Dashing into a crate** breaks it at once but costs the dashing drone **10 HP**, and the dash stops on the crate's tile.
- **Shields** absorb a hit fully, but the hit still **knocks the drone 1 tile** away from the shooter if that tile is free.
- **Line of sight** is traced from tile centre to tile centre. A wall touching the line only at a corner does not block it.
- **Two drones moving into the same tile** on the same tick: the one processed first moves, the other stays. The processing order is random from the seed.
- **Shots at an empty tile** still cost ammo.
- **Using a pickup** takes the action slot: you cannot shoot on the same tick.
- **Zone damage** ignores shields.

===== PAGE m4-replays =====
# Mission 4 - Practice matches and replays

## Practice

Start a practice match from the Mission 4 page: your latest push against seven house bots at the level you pick, on a practice map. One match at a time, a few per hour.

## Push check replays

Every Mission 4 push runs the push check (valid bot, beats the medium house bot). Your bot testing tab shows the checks, the missed ticks and the four matches as replays, in 3D (or the 2D board when WebGL is off).

## Reading a replay

Download a replay from the bot testing tab and open it in the starter's viewer (`viewer/index.html`, **Open file**) to watch the match. The replay file's `logs` record every missed tick with its reason, for example `timeout 140 ms`, `invalid move "UP"` or `bad JSON`. The local simulator writes the same format: `npm run sim -- --replay out/r.json`.

Start with the ticks around a missed tick or your elimination.

===== PAGE m4-simulator =====
# Mission 4 - Local simulator

The starter repo runs full matches on your laptop. No Docker needed.

```
npm run sim -- --bot ./bot --vs easy,medium,hard --matches 50
npm run sim -- --bot ./bot --vs ./bot-v1,./bot-v2,hard --matches 50 --map yard-b
npm run sim -- --bot ./bot --seed 1234 --replay out.json
```

- `--vs` takes house bot names or paths to other bot folders (self-play). Empty seats are filled with house bots.
- The results table shows average place, wins, eliminations and missed ticks with their reasons.
- `--replay` writes a replay you can open in the replay viewer (`npm run viewer`).

Change one thing at a time and compare 50-match averages; single matches are noisy.
