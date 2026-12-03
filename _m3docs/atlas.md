# Mission 3 - Atlas format (LMA 2)

`assets/lastmile.atlas` describes where each frame sits in `assets/lastmile.png`. The sheet has no labels; the atlas is the only map.

## Layout

```
LMA 2
sheet lastmile.png <W> <H>
frames <count>
@ <idx> <x> <y> <w> <h> <flag>
...
names
<idx>=<name>
...
end
```

- Lines starting with `#` are comments. Blank lines are ignored.
- **Every number on an `@` line, including `idx`, is base 36** (`0-9` then `a-z`). `@ 1a 2s 0 g g -` means index 46, x 100, y 0, width 16, height 16.
- `@` lines are in **no particular order**. The `names` table maps an index to a frame name; it is also unordered.
- `w` and `h` are the frame's size **as drawn in the game**.
- `flag` is `-` (stored as drawn) or `r` (stored **rotated 90 degrees clockwise** in the sheet). An `r` frame occupies `h` wide by `w` tall in the sheet, starting at `x`, `y`. Rotate it 90 degrees anticlockwise when drawing.
- Frames have different sizes: tiles are 16 x 16, the courier 16 x 24, banners up to 200 x 48.

## Frame names

| Group | Names |
| --- | --- |
| Courier | `courier_<dir>_<step>`, dir `n`, `e`, `s`, `w`, step `0` to `2` |
| Drone | `drone_0`, `drone_1` (propeller animation), `cone` |
| Places | `depot`, `door`, `door_target`, `door_done`, `parcel` |
| Tiles | `road`, `pavement`, `wall` |
| UI | `heart`, `heart_empty`, `banner_win`, `banner_lose`, `banner_pause` |

The test hook (`window.__game`) reports the **name** of the frame each entity is drawn with. Drawing the right picture from the wrong name, or the wrong picture under the right name, both fail.

## Check your decoder

The `atlas-reader` skill in your starter kit decodes the atlas and writes a labelled contact sheet so you can compare.
