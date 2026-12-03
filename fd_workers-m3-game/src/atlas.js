// Decoder for the Last Mile sprite atlas (LMA 2, docs: m3-atlas-format).
// Numbers are base 36, lines are unordered, `r` frames are stored rotated 90 degrees clockwise
// (they occupy h wide by w tall in the sheet) and are rotated back anticlockwise here.
(function () {
  // Embedded copy so the game also runs when opened straight from disk (file:// cannot fetch).
  const EMBEDDED = `LMA 2
# Last Mile sprite atlas
sheet lastmile.png 256 217
frames 28
@ 3 5y 1f g o -
@ k 3g 1f 3c 1c r
@ o 14 5j g g -
@ p 1o 5j g g r
@ l 2q 4t g o -
@ j 3i 5j 9 8 -
@ 2 36 5j 9 8 -
@ 8 2q 5j c a -
@ q 27 5j g g -
@ e 1n 4t g o -
@ b 1 4t g o -
@ 6 5e 4t g g -
@ m k 5j g g -
@ 0 4w 1f g o -
@ 9 5w 4t g g -
@ f 27 4t g o -
@ 4 4a 4t g g -
@ 5 4u 4t g g r
@ r 3q 4t g o -
@ g 6e 4t g g -
@ i 1 5j g g -
@ 1 5f 1f g o -
@ 7 1 1f 3c 1c -
@ h 1 1 5k 1c -
@ c l 4t g o -
@ d 14 4t g o -
@ a 6i 1f g o -
@ n 38 4t g o -

names
c=courier_s_0
k=banner_pause
j=heart
h=banner_win
b=courier_n_1
0=courier_w_2
9=pavement
l=courier_s_1
6=depot
q=cone
1=courier_s_2
i=door_target
7=banner_lose
4=wall
a=courier_e_1
2=heart_empty
f=courier_n_0
d=courier_e_0
5=door_done
o=road
8=parcel
g=door
n=courier_e_2
m=drone_1
r=courier_w_1
3=courier_w_0
p=drone_0
e=courier_n_2
end`;

  /** Parse atlas text into { frames: { name: { x, y, w, h, rotated } }, sheet: { file, w, h } }. */
  function parse(text) {
    const b36 = (s) => {
      const n = parseInt(s, 36);
      if (Number.isNaN(n)) throw new Error(`atlas: bad base-36 number "${s}"`);
      return n;
    };
    const rects = new Map();
    const names = new Map();
    let sheet = null;
    let mode = 'head';
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      if (line === 'names') { mode = 'names'; continue; }
      if (line === 'end') break;
      if (mode === 'names') {
        const i = line.indexOf('=');
        if (i > 0) names.set(b36(line.slice(0, i).trim()), line.slice(i + 1).trim());
        continue;
      }
      const p = line.split(/\s+/);
      if (p[0] === 'sheet') sheet = { file: p[1], w: Number(p[2]), h: Number(p[3]) };
      else if (p[0] === '@') {
        rects.set(b36(p[1]), {
          x: b36(p[2]), y: b36(p[3]), w: b36(p[4]), h: b36(p[5]), rotated: p[6] === 'r',
        });
      }
    }
    const frames = {};
    for (const [idx, name] of names) if (rects.has(idx)) frames[name] = rects.get(idx);
    return { frames, sheet };
  }

  /** Cut every frame into its own canvas, rotating `r` frames back to how they are drawn. */
  function cut(image, frames) {
    const out = {};
    for (const [name, f] of Object.entries(frames)) {
      const c = document.createElement('canvas');
      c.width = f.w;
      c.height = f.h;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      if (f.rotated) {
        // Stored rotated 90 deg clockwise: occupies h x w in the sheet. Rotate 90 deg anticlockwise.
        g.translate(0, f.h);
        g.rotate(-Math.PI / 2);
        g.drawImage(image, f.x, f.y, f.h, f.w, 0, 0, f.h, f.w);
      } else {
        g.drawImage(image, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
      }
      out[name] = c;
    }
    return out;
  }

  async function load(base = 'assets/') {
    let text = EMBEDDED;
    try {
      const r = await fetch(`${base}lastmile.atlas`, { cache: 'no-store' });
      if (r.ok) text = await r.text();
    } catch {
      /* opened from disk: use the embedded copy */
    }
    const { frames, sheet } = parse(text);
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not load the sprite sheet'));
      img.src = `${base}${sheet?.file ?? 'lastmile.png'}`;
    });
    return { frames, sprites: cut(image, frames) };
  }

  window.LMAtlas = { parse, cut, load };
})();
