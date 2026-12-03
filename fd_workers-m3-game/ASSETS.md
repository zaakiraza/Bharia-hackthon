# Assets

List every image, sound, font, library or level that did not come with this repo or that you copied. One line each: what it is, where it comes from, its licence. Say if an AI tool made it.

The sprite sheet in `assets/` came with the repo and does not need a line.

| Asset | Source | Licence |
| --- | --- | --- |
| Sound effects and music | Synthesised at runtime with the Web Audio API in `src/audio.js` (written for this game, AI-assisted) | Original, no external files |
| Skyline, rain, searchlights, neon signs, particles, HUD | Drawn in code with Canvas 2D in `src/game.js` (written for this game, AI-assisted) | Original |
| Fonts | System monospace font, nothing downloaded | n/a |
| Code libraries | None. Plain JavaScript, no dependencies | n/a |

All sprites come from the provided sheet (`assets/lastmile.png`), decoded with `src/atlas.js` (LMA 2 format).
