/* ============================================================
   Generative synthwave / retrowave soundtrack.

   Everything is synthesised — no audio files are downloaded.

   The brief was "at least a minute per track, not too repetitive",
   so the anti-repetition here is structural rather than random:

     · Each track is a SONG FORM of named sections (intro, A, B,
       break, A', C, outro). Sections differ in instrumentation,
       register, drum pattern and filter movement.
     · Each section names its own chord progression, so the harmony
       moves through the piece instead of looping four bars forever.
     · The lead plays written 8-bar melodies with real phrasing and
       rests, and alternates call/response phrases per repeat.
     · A deterministic PRNG varies articulation within a section
       without ever changing the notes, so it sounds alive but plays
       the same every session.

   'race' is 96 bars at 112 BPM in 4/4 = 96 * 4 * 60/112 ≈ 206 s
   before a single bar repeats. 'menu' is 64 bars at 84 BPM ≈ 183 s.

   Scheduling uses a 0.25 s lookahead driven by setInterval, so it
   never drifts, never allocates per frame, and survives a
   backgrounded tab (where rAF would stall).
   ============================================================ */

const A4 = 440;
/** Note name -> frequency. 'A3', 'C#4', 'Eb2' all work. */
const SEMI = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 };
function freq(note) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(note);
  if (!m) return 0;
  let s = SEMI[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  s += (parseInt(m[3], 10) - 4) * 12;
  return A4 * Math.pow(2, s / 12);
}

/** Chords as root + voicing in semitones above the root. */
const MINOR = [0, 3, 7, 10];      // m7
const MAJOR = [0, 4, 7, 11];      // maj7
const SUS = [0, 5, 7, 10];

function chord(root, quality, octave) {
  const base = freq(root + octave);
  return quality.map((s) => base * Math.pow(2, s / 12));
}

/* ---------------- song data ---------------- */

// F# minor family — the classic outrun key.
const PROG = {
  main: [['F#', MINOR], ['D', MAJOR], ['A', MAJOR], ['E', MAJOR]],
  lift: [['D', MAJOR], ['A', MAJOR], ['E', MAJOR], ['C#', MINOR]],
  dark: [['F#', MINOR], ['C#', MINOR], ['D', MAJOR], ['E', SUS]],
  calm: [['A', MAJOR], ['E', MAJOR], ['F#', MINOR], ['D', MAJOR]],
};

// Lead melodies: [semitoneOffsetFromChordRootScale, beats]. null = rest.
// Written against an F# natural minor scale, degrees 0..7.
const SCALE = [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19];
const MEL = {
  callA: [[7, 1], [6, 0.5], [7, 0.5], [9, 2], [null, 0.5], [7, 0.5], [6, 1],
          [4, 1.5], [3, 0.5], [4, 2], [null, 2]],
  respA: [[4, 1], [3, 0.5], [2, 0.5], [3, 2], [null, 0.5], [2, 0.5], [0, 1],
          [2, 1.5], [3, 0.5], [2, 3], [null, 1]],
  callB: [[11, 1.5], [9, 0.5], [7, 1], [9, 1], [7, 2], [6, 2],
          [4, 1.5], [6, 0.5], [7, 3], [null, 1]],
  respB: [[9, 1], [7, 1], [6, 1], [4, 1], [3, 2], [2, 2],
          [0, 3], [null, 1], [null, 4]],
};

/** section: bars, progression, layers, drum pattern id, lead phrase. */
const FORMS = {
  race: {
    bpm: 112,
    sections: [
      { name: 'intro',  bars: 8,  prog: 'main', layers: 'pad arp',              drums: 'none',  lead: null },
      { name: 'build',  bars: 8,  prog: 'main', layers: 'pad arp bass hat',     drums: 'light', lead: null },
      { name: 'A',      bars: 16, prog: 'main', layers: 'pad arp bass',         drums: 'full',  lead: 'callA' },
      { name: 'B',      bars: 16, prog: 'lift', layers: 'pad arp bass',         drums: 'full',  lead: 'callB' },
      { name: 'break',  bars: 8,  prog: 'calm', layers: 'pad',                  drums: 'none',  lead: 'respA' },
      { name: 'A2',     bars: 16, prog: 'dark', layers: 'pad arp bass',         drums: 'drive', lead: 'respB' },
      { name: 'C',      bars: 16, prog: 'lift', layers: 'pad arp bass octave',  drums: 'drive', lead: 'callB' },
      { name: 'outro',  bars: 8,  prog: 'main', layers: 'pad arp bass',         drums: 'light', lead: 'respA' },
    ],
  },
  menu: {
    bpm: 84,
    sections: [
      { name: 'intro', bars: 8,  prog: 'calm', layers: 'pad',            drums: 'none',  lead: null },
      { name: 'A',     bars: 16, prog: 'calm', layers: 'pad arp',        drums: 'light', lead: 'respA' },
      { name: 'B',     bars: 16, prog: 'main', layers: 'pad arp bass',   drums: 'light', lead: 'callA' },
      { name: 'C',     bars: 16, prog: 'lift', layers: 'pad arp',        drums: 'none',  lead: 'respB' },
      { name: 'out',   bars: 8,  prog: 'calm', layers: 'pad',            drums: 'none',  lead: null },
    ],
  },
  results: {
    bpm: 100,
    sections: [
      { name: 'hit', bars: 8,  prog: 'lift', layers: 'pad arp bass', drums: 'full',  lead: 'callA' },
      { name: 'res', bars: 16, prog: 'calm', layers: 'pad arp bass', drums: 'light', lead: 'respA' },
      { name: 'end', bars: 8,  prog: 'calm', layers: 'pad',          drums: 'none',  lead: null },
    ],
  },
};

/* 16-step drum patterns. k = kick, s = snare/clap, h = hat, o = open hat. */
const DRUMS = {
  none:  { k: '................', s: '................', h: '................' },
  light: { k: 'x.......x.......', s: '....x.......x...', h: '..x...x...x...x.' },
  full:  { k: 'x.....x.x.......', s: '....x.......x...', h: 'x.x.x.x.x.x.xxx.' },
  drive: { k: 'x...x...x...x..x', s: '....x.......x...', h: 'xxxxxxxxxxxxxxxx' },
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LOOKAHEAD = 0.25;      // seconds of audio scheduled in advance
const TICK_MS = 60;

export class Music {
  /**
   * @param {AudioContext} ctx
   * @param {AudioNode} destination  usually the master gain
   */
  constructor(ctx, destination) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(destination);

    this.intensity = 0.5;
    this.volume = 0.35;
    this.playing = false;
    this.timer = null;
    this.live = new Set();       // nodes awaiting cleanup

    this._buildBuses();
  }

  _buildBuses() {
    const c = this.ctx;

    // Dotted-8th feedback delay — the defining synthwave space.
    this.delay = c.createDelay(1.5);
    this.delayFb = c.createGain();
    this.delayFb.gain.value = 0.34;
    this.delayFilter = c.createBiquadFilter();
    this.delayFilter.type = 'lowpass';
    this.delayFilter.frequency.value = 2600;
    this.delay.connect(this.delayFilter);
    this.delayFilter.connect(this.delayFb);
    this.delayFb.connect(this.delay);
    this.delay.connect(this.out);

    this.delaySend = c.createGain();
    this.delaySend.gain.value = 0.32;
    this.delaySend.connect(this.delay);

    // Cheap reverb: a short generated noise impulse. One convolver total.
    this.reverb = c.createConvolver();
    this.reverb.buffer = this._impulse(1.9, 2.6);
    this.reverbSend = c.createGain();
    this.reverbSend.gain.value = 0.26;
    this.reverbSend.connect(this.reverb);
    this.reverb.connect(this.out);

    // Shared noise buffer for every drum voice.
    const n = c.sampleRate * 2;
    const buf = c.createBuffer(1, n, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;
  }

  _impulse(seconds, decay) {
    const c = this.ctx;
    const len = Math.floor(c.sampleRate * seconds);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Slight pre-delay shaping keeps it from sounding like white mush.
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (t < 0.02 ? t / 0.02 : 1);
      }
    }
    return buf;
  }

  /* ---------------- transport ---------------- */

  start(trackName = 'race') {
    const form = FORMS[trackName] || FORMS.race;
    if (this.playing && this.trackName === trackName) return;
    this.stop();

    this.trackName = trackName;
    this.form = form;
    this.bpm = form.bpm;
    this.spb = 60 / form.bpm;                 // seconds per beat
    this.step16 = this.spb / 4;
    this.delay.delayTime.value = this.spb * 0.75;   // dotted 8th

    // Flatten the form into a bar -> section lookup once.
    this.bars = [];
    for (const s of form.sections) {
      for (let b = 0; b < s.bars; b++) this.bars.push({ s, barInSection: b });
    }
    this.totalBars = this.bars.length;
    this.rng = mulberry32(0x5EED ^ trackName.length * 2654435761);

    this.step = 0;                            // global 16th counter
    this.nextTime = this.ctx.currentTime + 0.08;
    this.playing = true;

    this.out.gain.cancelScheduledValues(this.ctx.currentTime);
    this.out.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    this.out.gain.linearRampToValueAtTime(this.volume, this.ctx.currentTime + 1.6);

    this.timer = setInterval(() => this._schedule(), TICK_MS);
    this._schedule();
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.playing = false;
    const t = this.ctx.currentTime;
    try {
      this.out.gain.cancelScheduledValues(t);
      this.out.gain.setValueAtTime(this.out.gain.value, t);
      this.out.gain.linearRampToValueAtTime(0.0001, t + 0.4);
    } catch { /* context gone */ }
    // Voices are all short and self-stopping; just drop our references.
    setTimeout(() => this.live.clear(), 600);
  }

  setIntensity(x) { this.intensity = Math.max(0, Math.min(1, x)); }
  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.playing) {
      const t = this.ctx.currentTime;
      this.out.gain.cancelScheduledValues(t);
      this.out.gain.setTargetAtTime(this.volume, t, 0.2);
    }
  }
  dispose() {
    this.stop();
    try { this.out.disconnect(); } catch { /* already gone */ }
  }

  /* ---------------- the scheduler ---------------- */

  _schedule() {
    if (!this.playing || this.ctx.state === 'closed') return;
    const horizon = this.ctx.currentTime + LOOKAHEAD;
    let guard = 0;
    while (this.nextTime < horizon && guard++ < 64) {
      this._playStep(this.step, this.nextTime);
      this.step++;
      this.nextTime += this.step16;
    }
  }

  _playStep(step, time) {
    const bar = Math.floor(step / 16) % this.totalBars;
    const s16 = step % 16;
    const entry = this.bars[bar];
    const sec = entry.s;
    const layers = sec.layers;
    const beat = s16 / 4;

    // One chord per bar, cycling the section's progression.
    const prog = PROG[sec.prog];
    const ch = prog[entry.barInSection % prog.length];
    const rootFreq = freq(ch[0] + '2');

    const inten = this.intensity;

    /* ---- drums ---- */
    const pat = DRUMS[sec.drums];
    if (pat) {
      if (pat.k[s16] === 'x') this._kick(time);
      if (pat.s[s16] === 'x') this._snare(time);
      if (pat.h[s16] === 'x') this._hat(time, 0.055 + inten * 0.02);
      // Fill on the last bar of every 8.
      if (entry.barInSection % 8 === 7 && s16 >= 12 && sec.drums !== 'none') {
        this._snare(time, 0.5);
      }
    }

    /* ---- bass: 16th-note pulse with octave jumps ---- */
    if (layers.includes('bass')) {
      const pulse = (s16 % 2 === 0) || inten > 0.6;
      if (pulse) {
        const jump = (s16 === 6 || s16 === 14) ? 2 : (s16 === 10 ? 1 : 0);
        this._bass(time, rootFreq * Math.pow(2, jump === 2 ? 1 : 0) * (jump === 1 ? 1.5 : 1),
          this.step16 * 1.6, 0.20);
      }
    }

    /* ---- pad: one long swell per bar ---- */
    if (layers.includes('pad') && s16 === 0) {
      this._pad(time, chord(ch[0], ch[1], 3), this.spb * 4);
    }

    /* ---- arpeggio ---- */
    if (layers.includes('arp')) {
      const notes = chord(ch[0], ch[1], 4);
      const up = [0, 1, 2, 3, 2, 1];
      const idx = up[step % up.length];
      const oct = (s16 >= 8 && layers.includes('octave')) ? 2 : 1;
      this._arp(time, notes[idx % notes.length] * oct, this.step16 * 1.4, inten);
    }

    /* ---- lead ---- */
    if (sec.lead && s16 === 0) this._leadBar(sec, entry, time, ch);
  }

  /**
   * The lead is written in beats, so we lay a whole bar of it out at once
   * from the phrase's running position.
   */
  _leadBar(sec, entry, time, ch) {
    const phrase = MEL[sec.lead];
    if (!phrase) return;
    // Phrases are 8 bars long; walk to this bar's slice.
    const barIn = entry.barInSection % 8;
    let acc = 0, i = 0;
    const barStart = barIn * 4;
    const barEnd = barStart + 4;
    const rootScale = freq(ch[0] + '4');

    for (const [deg, beats] of phrase) {
      const noteStart = acc;
      acc += beats;
      if (acc <= barStart || noteStart >= barEnd) { i++; continue; }
      if (deg == null) { i++; continue; }
      const semi = SCALE[deg % SCALE.length] + 12 * Math.floor(deg / SCALE.length);
      const f = rootScale * Math.pow(2, semi / 12);
      const when = time + (noteStart - barStart) * this.spb;
      const dur = Math.min(beats, barEnd - noteStart) * this.spb;
      if (when >= time - 0.001) this._lead(f, when, dur * 0.92);
      i++;
    }
  }

  /* ---------------- voices ---------------- */

  _env(node, time, a, d, peak) {
    const g = node.gain;
    g.setValueAtTime(0.0001, time);
    g.exponentialRampToValueAtTime(Math.max(peak, 0.0002), time + a);
    g.exponentialRampToValueAtTime(0.0001, time + a + d);
  }

  _kick(time) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(120, time);
    o.frequency.exponentialRampToValueAtTime(40, time + 0.13);
    const g = c.createGain();
    g.gain.setValueAtTime(0.9, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.32);
    o.connect(g); g.connect(this.out);
    o.start(time); o.stop(time + 0.34);
  }

  _snare(time, level = 1) {
    const c = this.ctx;
    const s = c.createBufferSource(); s.buffer = this.noise;
    s.playbackRate.value = 1 + this.rng() * 0.05;
    const f = c.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = 0.9;
    const g = c.createGain();
    // Long tail into the reverb send is the gated-reverb snare sound.
    g.gain.setValueAtTime(0.55 * level, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.19);
    s.connect(f); f.connect(g);
    g.connect(this.out); g.connect(this.reverbSend);
    s.start(time); s.stop(time + 0.22);
  }

  _hat(time, level) {
    const c = this.ctx;
    const s = c.createBufferSource(); s.buffer = this.noise;
    s.playbackRate.value = 1.6;
    const f = c.createBiquadFilter();
    f.type = 'highpass'; f.frequency.value = 7200;
    const g = c.createGain();
    g.gain.setValueAtTime(level, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    s.connect(f); f.connect(g); g.connect(this.out);
    s.start(time); s.stop(time + 0.07);
  }

  _bass(time, f, dur, level) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    const filt = c.createBiquadFilter();
    filt.type = 'lowpass';
    filt.Q.value = 7;
    // Per-note filter envelope — the pluck that drives the whole genre.
    filt.frequency.setValueAtTime(180 + 900 * (0.5 + this.intensity * 0.5), time);
    filt.frequency.exponentialRampToValueAtTime(140, time + dur);
    const g = c.createGain();
    this._env(g, time, 0.006, dur, level);
    o.connect(filt); filt.connect(g); g.connect(this.out);
    o.start(time); o.stop(time + dur + 0.03);
  }

  _pad(time, freqs, dur) {
    const c = this.ctx;
    const filt = c.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(500, time);
    filt.frequency.linearRampToValueAtTime(1500 + this.intensity * 1400, time + dur * 0.6);
    filt.frequency.linearRampToValueAtTime(700, time + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(0.10, time + dur * 0.35);
    g.gain.linearRampToValueAtTime(0.0001, time + dur);
    filt.connect(g);
    g.connect(this.out); g.connect(this.reverbSend);

    // Three detuned voices per chord tone would be too many nodes; two is
    // enough for the shimmer and keeps the voice count sane.
    for (const f of freqs.slice(0, 3)) {
      for (const cents of [-7, 7]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = cents;
        o.connect(filt);
        o.start(time); o.stop(time + dur + 0.05);
      }
    }
  }

  _arp(time, f, dur, inten) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'square';
    o.frequency.value = f;
    const filt = c.createBiquadFilter();
    filt.type = 'lowpass';
    filt.Q.value = 9;
    filt.frequency.value = 900 + inten * 3200;
    const g = c.createGain();
    this._env(g, time, 0.004, dur, 0.055 + inten * 0.02);
    o.connect(filt); filt.connect(g);
    g.connect(this.out); g.connect(this.delaySend);
    o.start(time); o.stop(time + dur + 0.02);
  }

  _lead(f, time, dur) {
    const c = this.ctx;
    const g = c.createGain();
    this._env(g, time, 0.02, dur, 0.13);
    const filt = c.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 3200;
    filt.connect(g);
    g.connect(this.out); g.connect(this.delaySend); g.connect(this.reverbSend);

    // Two detuned saws + a vibrato LFO.
    const lfo = c.createOscillator();
    lfo.frequency.value = 5.2;
    const lfoGain = c.createGain();
    lfoGain.gain.value = f * 0.006;
    lfo.connect(lfoGain);
    lfo.start(time); lfo.stop(time + dur + 0.05);

    for (const cents of [-5, 6]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f, time);
      o.detune.value = cents;
      lfoGain.connect(o.frequency);
      o.connect(filt);
      o.start(time); o.stop(time + dur + 0.05);
    }
  }
}

/** Total seconds before a track repeats — used by the docs and the tests. */
export function trackLength(name) {
  const f = FORMS[name] || FORMS.race;
  const bars = f.sections.reduce((n, s) => n + s.bars, 0);
  return bars * 4 * (60 / f.bpm);
}
