# Last Mile: Ghost Route

*Every package has a destination. Every street has a witness.*

A stealth delivery game for new Last Mile couriers. Pick up parcels at the depot, find the glowing door, and deliver before the clock runs out, while patrol drones sweep the night streets with their searchlights.

## Run it

**Open `index.html` in a browser** (double-click). No install, no build, no internet.
If your browser blocks local files, run `python -m http.server` (or `npx serve .`) in this folder and open the address it prints.

## Controls (also shown in the game: press H)

| Key | Action |
| --- | --- |
| WASD / Arrow keys | Move |
| Shift | Sprint (uses stamina) |
| Space | Pick up a parcel at the depot / deliver at the door |
| Esc or P | Pause (R restart, Q title) |
| H | How to play |
| M | Sound on/off |
| Enter | Start, continue, play again |

## How to play

1. Walk to the **depot** (top-left box) and press **Space** to take a parcel.
2. An arrow points to the **glowing cyan door**: stand next to it and press **Space**. The wrong door costs 20 points.
3. Drones scan with a **searchlight**. Standing in it fills the drone's meter; a full meter means it **chases** you. Break line of sight for two seconds to lose it. If it touches you, you lose a heart and 8 seconds.
4. Finish every drop of the route before the timer runs out. Three routes: **First Shift** (tutorial, 1 drop), **Market District** (3 drops, 2 drones), **Night Express** (4 drops, 4 drones), each on its own map.

**Scoring:** 100 per delivery × streak multiplier (up to ×2), **+50 Express** (delivered within 12 s of pickup), **+50 Ghost** (never seen while carrying), **+50 close call** (a drone almost saw you), **+75** for shaking off a chasing drone, plus time and hearts bonus at the end of each route. Your **personal best is saved** in the browser. The final report ranks you Rookie, Courier, Night Rider or Ghost.

## Requirements checklist

1. Runs in a browser from one start: open `index.html`.
2. About Last Mile: a courier, parcels, a city.
3. Complete game: title screen, mission briefing, play, route cleared, win and lose screens with a performance report, restart without reloading (Enter, or R from pause).
4. Controls explained in the game (tutorial line, briefing tips, H help screen); keyboard only.
5. Three levels on three different maps, with more drones, more drops and faster detection.
6. Best score kept between visits (`localStorage`).

## Code

`src/atlas.js` decodes the sprite atlas (base-36 LMA 2, rotated frames). `src/levels.js` holds the three maps. `src/game.js` has the loop, drone AI (patrol, scan, chase, return), rendering and screens. `src/audio.js` synthesises every sound. `window.__game` reports state and the frame each entity is drawn with.

---

# Last Mile, the Game

This repo is empty on purpose, except for a sprite sheet. Build a browser game here, from scratch.

## The story

Last Mile wants new couriers to learn the job before they touch a real parcel. The idea: a small browser game where you are the courier. Pick up parcels, find the right door, and stay out of sight of the patrol drones. Nobody has built it yet.

## Requirements

1. It runs in a browser from one start. Put how in this `README.md` (a command, or open a file).
2. It is about Last Mile: a courier, parcels, a city. How you play that is up to you.
3. It is a complete game: a start screen, play, a win and a lose, and a restart without reloading the page.
4. The controls are explained in the game, and it plays with the keyboard.
5. It has at least two levels, or a difficulty that clearly grows.
6. It remembers the best score between visits.

Everything else is free: the idea of the game, the look, the sound, the language, the stack, the AI tools.

## What you get

| Path | What |
| --- | --- |
| `assets/lastmile.png`, `assets/lastmile.atlas` | A sprite sheet and its atlas: courier, drones, doors, parcel, tiles, hearts, banners. Optional. The atlas format is on the SuperComp docs server |
| `skills/atlas-reader/` | A skill for AI tools that load skills; others can read its `SKILL.md` |
| `ASSETS.md` | List your own assets here |

## What judges look at

| Question | What a strong answer looks like |
| --- | --- |
| Is it fun? | It is clear what to do, and moment-to-moment play feels good |
| Does it feel like one game? | One coherent style; actions have feedback in picture and sound |
| Is it complete? | Menu, pause, help, win, lose and restart; nothing confusing |
| Does it meet the brief and add its own idea? | All six requirements, plus something memorable |

There are no hidden tests in this mission. Judges play the game. The commit on `main` at the deadline is final.
