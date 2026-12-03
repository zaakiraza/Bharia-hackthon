---
name: atlas-reader
description: Decode the Last Mile sprite atlas (assets/lastmile.atlas) into named frames and check the result with a labelled contact sheet. Use when loading sprites for the Last Mile game.
---

# Atlas reader

The sprite sheet `assets/lastmile.png` has no labels. `assets/lastmile.atlas` maps frame names to rectangles in a custom format.

1. Read the format first: on the SuperComp docs server, `docs_read("m3-atlas-format")`. Do not guess it: the numbers are not decimal, the tables are not in order, and some frames are stored rotated.
2. Write a decoder that returns `{ name: { x, y, w, h, rotated } }` for every frame.
3. Cut each frame out of the sheet into its own canvas, rotating rotated frames back.
4. Check it: draw every frame on a page with its name under it (a contact sheet) and compare with the frame list on the docs page. Couriers face the direction in their name; doors, hearts and banners are easy to recognise.
5. Only then draw the game with it.
