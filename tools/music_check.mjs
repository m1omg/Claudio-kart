#!/usr/bin/env node
/**
 * Verifies the soundtrack without a browser.
 *
 * Rendering audio headlessly is unreliable, but what actually matters is the
 * musical CONTENT the scheduler emits: are notes being played, do they span a
 * sensible pitch range, and — the thing the user asked for — does the material
 * keep changing for at least a minute instead of looping every few bars?
 *
 * So we stub the Web Audio API, capture every scheduled note, and analyse the
 * event stream. Run: node tools/music_check.mjs
 */
import { Music, trackLength } from '../src/core/music.js';

/* ---------------- minimal Web Audio stub ---------------- */
const events = [];
const param = (v = 0) => ({
  value: v,
  setValueAtTime() { return this; },
  linearRampToValueAtTime() { return this; },
  exponentialRampToValueAtTime() { return this; },
  setTargetAtTime() { return this; },
  cancelScheduledValues() { return this; },
});
const node = (type) => ({
  type, gain: param(1), frequency: param(440), detune: param(0), Q: param(1),
  delayTime: param(0), playbackRate: param(1), buffer: null,
  connect() {}, disconnect() {},
  start(t) { this._t = t; }, stop() {},
});

class FakeCtx {
  constructor() { this.currentTime = 0; this.sampleRate = 44100; this.state = 'running'; }
  createGain() { return node('gain'); }
  createBiquadFilter() { return node('filter'); }
  createDelay() { return node('delay'); }
  createConvolver() { return node('convolver'); }
  createBufferSource() {
    const n = node('noise');
    const start = n.start.bind(n);
    n.start = (t) => { events.push({ kind: 'noise', t, f: 0 }); start(t); };
    return n;
  }
  createOscillator() {
    const n = node('osc');
    n.start = (t) => { events.push({ kind: 'osc', t, f: n.frequency.value, wave: n.type }); };
    n.stop = () => {};
    return n;
  }
  createBuffer(ch, len) {
    return { getChannelData: () => new Float32Array(len), length: len };
  }
}

const results = [];
for (const track of ['race', 'menu', 'results']) {
  events.length = 0;
  const ctx = new FakeCtx();
  const m = new Music(ctx, node('gain'));
  m.start(track);
  if (m.timer) { clearInterval(m.timer); m.timer = null; }

  // Drive the scheduler by hand through one full pass of the form.
  const loop = trackLength(track);
  const steps = Math.ceil(loop / m.step16);
  m.step = 0; m.nextTime = 0;
  for (let i = 0; i < steps; i++) {
    m.setIntensity(0.3 + 0.5 * Math.sin(i / 400));
    m._playStep(m.step, m.nextTime);
    m.step++; m.nextTime += m.step16;
  }
  m.stop();

  // Exclude sub-audio oscillators: the lead's vibrato LFO runs at ~5 Hz and
  // is a modulator, not a note.
  const notes = events.filter((e) => e.kind === 'osc' && e.f >= 20);
  const modulators = events.filter((e) => e.kind === 'osc' && e.f > 0 && e.f < 20).length;
  const pitches = notes.map((e) => e.f);
  const lo = Math.min(...pitches), hi = Math.max(...pitches);
  const distinct = new Set(pitches.map((f) => Math.round(12 * Math.log2(f / 440)))).size;

  // Anti-repetition: fingerprint each 10-second window by its multiset of
  // pitch classes + event count, then count how many windows are unique.
  const W = 10;
  const nW = Math.floor(loop / W);
  const sigs = [];
  for (let w = 0; w < nW; w++) {
    const a = w * W, b = a + W;
    const inWin = events.filter((e) => e.t >= a && e.t < b);
    const hist = new Array(12).fill(0);
    for (const e of inWin) {
      if (e.f > 0) hist[((Math.round(12 * Math.log2(e.f / 440)) % 12) + 12) % 12]++;
    }
    sigs.push(hist.join(',') + '|' + inWin.length);
  }
  const uniqueWindows = new Set(sigs).size;

  // Longest run of consecutive identical windows — the "it loops too soon" test.
  let worstRun = 1, run = 1;
  for (let i = 1; i < sigs.length; i++) {
    if (sigs[i] === sigs[i - 1]) { run++; worstRun = Math.max(worstRun, run); } else run = 1;
  }

  results.push({
    track,
    loopSeconds: +loop.toFixed(1),
    notes: notes.length,
    modulators,
    percussion: events.filter((e) => e.kind === 'noise').length,
    pitchRangeHz: [+lo.toFixed(1), +hi.toFixed(1)],
    distinctSemitones: distinct,
    windows: nW,
    uniqueWindows,
    longestIdenticalRun: worstRun,
  });
}

console.log(JSON.stringify(results, null, 2));

const fails = [];
for (const r of results) {
  if (r.loopSeconds < 60) fails.push(`${r.track}: loop ${r.loopSeconds}s < 60s`);
  if (r.notes < 200) fails.push(`${r.track}: only ${r.notes} notes`);
  if (r.distinctSemitones < 12) fails.push(`${r.track}: only ${r.distinctSemitones} distinct pitches`);
  if (r.uniqueWindows < r.windows * 0.7) {
    fails.push(`${r.track}: ${r.uniqueWindows}/${r.windows} unique 10s windows — too repetitive`);
  }
  if (r.longestIdenticalRun > 2) fails.push(`${r.track}: ${r.longestIdenticalRun} identical windows in a row`);
}
if (fails.length) { console.error('FAIL\n' + fails.join('\n')); process.exit(1); }
console.log('OK — every track exceeds 60 s and keeps varying.');
