// Tiny synthesised sound: every effect and the music loop are made with Web Audio, no files to load.
(function () {
  let ac = null;
  let master = null;
  let musicGain = null;
  let muted = localStorage.getItem('lastmile.muted') === '1';
  let musicTimer = null;
  let musicStep = 0;
  let tempo = 1;

  function ctx() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ac = new AC();
      master = ac.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ac.destination);
      musicGain = ac.createGain();
      musicGain.gain.value = 0.18;
      musicGain.connect(master);
    }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  }

  function tone(freq, dur, { type = 'square', vol = 0.25, slide = 0, delay = 0, dest } = {}) {
    const a = ctx();
    if (!a) return;
    const t = a.currentTime + delay;
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest ?? master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  const sfx = {
    step: () => tone(90 + Math.random() * 20, 0.04, { type: 'triangle', vol: 0.06 }),
    pickup: () => { tone(440, 0.08); tone(660, 0.1, { delay: 0.07 }); },
    deliver: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.12, { delay: i * 0.06, vol: 0.2 })),
    express: () => [784, 988, 1319].forEach((f, i) => tone(f, 0.1, { delay: 0.25 + i * 0.05, type: 'triangle', vol: 0.2 })),
    seen: () => tone(1200, 0.05, { type: 'square', vol: 0.08 }),
    caught: () => { tone(400, 0.5, { type: 'sawtooth', slide: -320, vol: 0.3 }); tone(80, 0.3, { type: 'square', vol: 0.2 }); },
    clear: () => [392, 523, 659, 784, 1047].forEach((f, i) => tone(f, 0.16, { delay: i * 0.09, type: 'triangle', vol: 0.25 })),
    lose: () => [392, 330, 262, 196].forEach((f, i) => tone(f, 0.25, { delay: i * 0.18, type: 'sawtooth', vol: 0.18 })),
    win: () => [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, 0.18, { delay: i * 0.1, type: 'square', vol: 0.2 })),
    select: () => tone(880, 0.06, { type: 'square', vol: 0.15 }),
    pause: () => tone(300, 0.1, { type: 'triangle', vol: 0.2 }),
  };

  // A small minor-key loop; the tempo rises with the level.
  const BASS = [110, 110, 131, 98, 110, 110, 147, 131];
  const LEAD = [440, 0, 523, 0, 494, 0, 392, 0, 440, 0, 659, 587, 523, 0, 494, 0];
  function startMusic() {
    stopMusic();
    if (!ctx()) return;
    const tick = () => {
      const b = BASS[Math.floor(musicStep / 2) % BASS.length];
      if (musicStep % 2 === 0) tone(b, 0.22, { type: 'triangle', vol: 0.5, dest: musicGain });
      const l = LEAD[musicStep % LEAD.length];
      if (l) tone(l, 0.12, { type: 'square', vol: 0.12, dest: musicGain });
      musicStep++;
      musicTimer = setTimeout(tick, 190 / tempo);
    };
    tick();
  }
  function stopMusic() {
    if (musicTimer) clearTimeout(musicTimer);
    musicTimer = null;
  }

  window.LMAudio = {
    sfx,
    startMusic,
    stopMusic,
    setTempo: (t) => (tempo = t),
    unlock: () => ctx(),
    get muted() { return muted; },
    toggleMute() {
      muted = !muted;
      localStorage.setItem('lastmile.muted', muted ? '1' : '0');
      if (master) master.gain.value = muted ? 0 : 0.5;
      return muted;
    },
  };
})();
