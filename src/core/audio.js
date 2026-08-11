import { Settings } from './settings.js';
import { Music } from './music.js';

/* ============================================================
   Fully synthesised audio — no asset downloads.
   Engine note tracks speed with a gear-shift ripple, plus
   one-shot blips for pickups, hits, drifts and boosts.
   ============================================================ */

export class Audio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.music = null;
    this._pendingTrack = null;
    const unlock = () => {
      this.init();
      removeEventListener('pointerdown', unlock);
      removeEventListener('keydown', unlock);
    };
    addEventListener('pointerdown', unlock);
    addEventListener('keydown', unlock);
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const c = this.ctx;

    this.master = c.createGain();
    this.master.gain.value = Settings.get('masterVolume');
    this.master.connect(c.destination);

    this.sfxBus = c.createGain();
    this.sfxBus.gain.value = Settings.get('sfxVolume');
    this.sfxBus.connect(this.master);

    // Shared noise buffer for tyres, wind and impacts.
    const len = c.sampleRate * 2;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    // Music gets its own bus so the music slider is independent of SFX.
    this.musicBus = c.createGain();
    this.musicBus.gain.value = 1;
    this.musicBus.connect(this.master);
    this.music = new Music(c, this.musicBus);
    this.music.setVolume(Settings.get('musicVolume'));

    this.ready = true;
    if (this._pendingTrack) {
      const t = this._pendingTrack; this._pendingTrack = null;
      this.playMusic(t);
    }
  }

  /* ---------------- music ---------------- */

  /** Start a named track ('menu' | 'race' | 'results'). Safe before unlock. */
  playMusic(track) {
    if (!this.ready) { this._pendingTrack = track; this.init(); return; }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    if (Settings.get('musicVolume') <= 0) { this.music.stop(); return; }
    this.music.setVolume(Settings.get('musicVolume'));
    this.music.start(track);
  }

  stopMusic() { if (this.music) this.music.stop(); }

  startEngine() {
    this.init();
    if (!this.ready || this.engine) return;
    const c = this.ctx;

    const bus = c.createGain();
    bus.gain.value = 0.0;
    bus.connect(this.master);

    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    filter.Q.value = 3.2;
    filter.connect(bus);

    const oscs = [];
    for (const [type, detune, gain] of [['sawtooth', 0, 0.5], ['square', -7, 0.24], ['sawtooth', 1200, 0.12]]) {
      const o = c.createOscillator();
      o.type = type;
      o.detune.value = detune;
      const g = c.createGain();
      g.gain.value = gain;
      o.connect(g); g.connect(filter);
      o.start();
      oscs.push(o);
    }

    // Tyre/wind noise layer.
    const noise = c.createBufferSource();
    noise.buffer = this.noiseBuf;
    noise.loop = true;
    const nf = c.createBiquadFilter();
    nf.type = 'bandpass'; nf.frequency.value = 1400; nf.Q.value = 0.8;
    const ng = c.createGain(); ng.gain.value = 0;
    noise.connect(nf); nf.connect(ng); ng.connect(this.master);
    noise.start();

    this.engine = { bus, filter, oscs, noise, ng };
  }

  stopEngine() {
    if (!this.engine) return;
    const e = this.engine;
    try {
      e.bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      e.ng.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      setTimeout(() => {
        e.oscs.forEach((o) => { try { o.stop(); } catch { /* already stopped */ } });
        try { e.noise.stop(); } catch { /* already stopped */ }
      }, 200);
    } catch { /* context gone */ }
    this.engine = null;
  }

  setEnginePaused(p) {
    if (!this.engine) return;
    this.engine.bus.gain.setTargetAtTime(p ? 0 : 0.16, this.ctx.currentTime, 0.06);
  }

  update(dt, race) {
    if (!this.ready) return;
    if (this.music) {
      this.music.setVolume(Settings.get('musicVolume'));
      // Tension rises with speed, position battle and item pressure.
      const k = race.player;
      const spd = Math.min(1, Math.abs(k.speed) / 42);
      const lastLap = race.opts.laps > 0 && k.lap >= race.opts.laps - 1 ? 0.25 : 0;
      this.music.setIntensity(Math.min(1, spd * 0.7 + lastLap +
        (k.boostTime > 0 || k.usingNitro ? 0.2 : 0)));
    }
    if (!this.engine) return;
    this.master.gain.value = Settings.get('masterVolume');
    this.sfxBus.gain.value = Settings.get('sfxVolume');

    const k = race.player;
    const t = this.ctx.currentTime;
    const spd = Math.abs(k.speed);

    // Fake a 5-speed gearbox so the note rises and drops instead of
    // sliding monotonically — this is most of what sells "engine".
    const norm = Math.min(1, spd / 42);
    const gear = Math.min(4, Math.floor(norm * 5));
    const inGear = (norm * 5) - gear;
    const rpm = 0.28 + inGear * 0.72;
    const base = 58 + rpm * 175 + (k.boostTime > 0 || k.usingNitro ? 40 : 0);

    for (const o of this.engine.oscs) o.frequency.setTargetAtTime(base, t, 0.035);
    this.engine.filter.frequency.setTargetAtTime(500 + rpm * 2600 + norm * 1400, t, 0.05);
    const vol = (race.state === 'racing' ? 0.10 + norm * 0.10 : 0.05) * Settings.get('sfxVolume');
    this.engine.bus.gain.setTargetAtTime(vol, t, 0.08);

    const slip = k.drifting ? 0.09 : (k.surface === 'runoff' ? 0.06 : 0);
    this.engine.ng.gain.setTargetAtTime(
      (slip + norm * 0.02) * Settings.get('sfxVolume'), t, 0.06);
  }

  event(e) {
    if (!this.ready) return;
    switch (e.type) {
      case 'pickup': this.blip(660, 0.09, 'square', 0.16); setTimeout(() => this.blip(990, 0.09, 'square', 0.14), 70); break;
      case 'nitro': this.blip(520, 0.12, 'triangle', 0.16); break;
      case 'boost': this.whoosh(0.45, 0.22); break;
      case 'fire': this.whoosh(0.3, 0.18, 900); break;
      case 'drop': this.blip(180, 0.14, 'sine', 0.16); break;
      case 'hit': this.thump(0.3); break;
      case 'blocked': this.blip(880, 0.16, 'sine', 0.18); break;
      case 'shield': this.blip(420, 0.3, 'sine', 0.14); break;
      case 'quake': this.thump(0.55, 60); break;
    }
  }

  blip(freq, dur, type = 'sine', gain = 0.2) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.sfxBus);
    o.start(t); o.stop(t + dur + 0.02);
  }

  whoosh(dur = 0.4, gain = 0.2, cutoff = 1800) {
    const c = this.ctx, t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.1;
    f.frequency.setValueAtTime(240, t);
    f.frequency.exponentialRampToValueAtTime(cutoff, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.sfxBus);
    s.start(t); s.stop(t + dur + 0.05);
  }

  thump(gain = 0.3, freq = 110) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(freq * 2.4, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.5, t + 0.25);
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g); g.connect(this.sfxBus);
    o.start(t); o.stop(t + 0.34);

    const s = c.createBufferSource(); s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    const ng = c.createGain();
    ng.gain.setValueAtTime(gain * 0.7, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    s.connect(f); f.connect(ng); ng.connect(this.sfxBus);
    s.start(t); s.stop(t + 0.22);
  }
}
