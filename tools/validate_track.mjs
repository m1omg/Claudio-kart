#!/usr/bin/env node
/**
 * Circuit fitness check.
 *
 * Usage:  node tools/validate_track.mjs path/to/points.json [halfWidth]
 *         echo '[[x,z],[x,z],...]' | node tools/validate_track.mjs - [halfWidth]
 *
 * Input is an array of [x, z] or [x, z, y] waypoints (map-space, Y up is the
 * third component). Prints a report and exits non-zero if the layout fails.
 *
 * This exists so a circuit can be iterated on against an objective target
 * instead of "looks about right in a screenshot".
 */
import { readFileSync } from 'node:fs';
import { TrackPath } from '../src/world/path.js';

const WALL_OFF = 5.0;              // must match src/world/world.js
const TARGET = {
  minLength: 2600,                 // m — an F1-ish lap, not a go-kart loop
  maxLength: 5200,
  minClearance: 6,                 // m of gap between two different legs
  minCornerRadius: 14,             // m — tighter than this is undrivable
  minStraightM: 260,               // m — the longest straight must be real
  minCorners: 9,                   // distinct corners
};

function read() {
  const arg = process.argv[2];
  const raw = arg === '-' || !arg
    ? readFileSync(0, 'utf8')
    : readFileSync(arg, 'utf8');
  const pts = JSON.parse(raw);
  if (!Array.isArray(pts) || pts.length < 6) throw new Error('need >= 6 waypoints');
  return pts.map((p) => [p[0], p[2] || 0, p[1]]);   // [x,z,y] -> [x,y,z]
}

const points = read();
const halfWidth = parseFloat(process.argv[3] || '9');
const path = new TrackPath(points, { samples: 720, halfWidth });
const N = path.N;

/* ---- self-overlap: any two legs of the lap must not share tarmac ---- */
const skip = 70;
let clearance = Infinity, clearAt = -1;
for (let i = 0; i < N; i += 2) {
  for (let j = i + skip; j < N - (i < skip ? skip - i : 0); j += 2) {
    const a = path.pos[i], b = path.pos[j];
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    const need = path.width[i] + path.width[j] + 2 * WALL_OFF;
    // A big vertical separation means it's a legitimate flyover, not a clash.
    const dy = Math.abs(a.y - b.y);
    const slack = dy > 9 ? Infinity : d - need;
    if (slack < clearance) { clearance = slack; clearAt = i; }
  }
}

/* ---- corner / straight analysis ---- */
const seg = path.segLen;
const STRAIGHT = 0.0016;           // 1/m — below this it reads as a straight
let longestStraight = 0, cur = 0;
const corners = [];
let inCorner = false, cStart = 0, cPeak = 0;
for (let i = 0; i < N; i++) {
  const k = Math.abs(path.curv[i]);
  if (k < STRAIGHT) {
    cur += seg;
    if (cur > longestStraight) longestStraight = cur;
    if (inCorner) {
      inCorner = false;
      const len = (i - cStart) * seg;
      if (len > 12) corners.push({ radius: 1 / cPeak, len, at: cStart, dir: Math.sign(path.curv[cStart + 1] || 1) });
    }
  } else {
    cur = 0;
    if (!inCorner) { inCorner = true; cStart = i; cPeak = k; }
    cPeak = Math.max(cPeak, k);
  }
}
const straightFrac = (() => {
  let n = 0;
  for (let i = 0; i < N; i++) if (Math.abs(path.curv[i]) < STRAIGHT) n++;
  return n / N;
})();

const maxCurv = Math.max(...Array.from(path.curv, Math.abs));
const minRadius = 1 / maxCurv;
const elevation = (() => {
  let lo = Infinity, hi = -Infinity;
  for (const p of path.pos) { lo = Math.min(lo, p.y); hi = Math.max(hi, p.y); }
  return hi - lo;
})();

/* ---- gradient: a kart cannot climb a cliff ---- */
let maxGrade = 0;
for (let i = 0; i < N; i++) {
  const a = path.pos[i], b = path.pos[(i + 1) % N];
  maxGrade = Math.max(maxGrade, Math.abs(b.y - a.y) / seg);
}

const fails = [];
if (path.length < TARGET.minLength) fails.push(`length ${path.length.toFixed(0)} < ${TARGET.minLength}`);
if (path.length > TARGET.maxLength) fails.push(`length ${path.length.toFixed(0)} > ${TARGET.maxLength}`);
if (clearance < TARGET.minClearance) fails.push(`clearance ${clearance.toFixed(1)} < ${TARGET.minClearance} (at sample ${clearAt})`);
if (minRadius < TARGET.minCornerRadius) fails.push(`minRadius ${minRadius.toFixed(1)} < ${TARGET.minCornerRadius}`);
if (longestStraight < TARGET.minStraightM) fails.push(`longestStraight ${longestStraight.toFixed(0)} < ${TARGET.minStraightM}`);
if (corners.length < TARGET.minCorners) fails.push(`corners ${corners.length} < ${TARGET.minCorners}`);
if (maxGrade > 0.16) fails.push(`maxGrade ${(maxGrade * 100).toFixed(0)}% > 16%`);

const byType = { hairpin: 0, slow: 0, medium: 0, fast: 0 };
for (const c of corners) {
  if (c.radius < 30) byType.hairpin++;
  else if (c.radius < 70) byType.slow++;
  else if (c.radius < 160) byType.medium++;
  else byType.fast++;
}

console.log(JSON.stringify({
  ok: fails.length === 0,
  length: +path.length.toFixed(0),
  clearance: +clearance.toFixed(1),
  minRadius: +minRadius.toFixed(1),
  longestStraight: +longestStraight.toFixed(0),
  straightFraction: +straightFrac.toFixed(2),
  corners: corners.length,
  cornerMix: byType,
  elevation: +elevation.toFixed(1),
  maxGradePct: +(maxGrade * 100).toFixed(1),
  fails,
}, null, 2));

process.exit(fails.length === 0 ? 0 : 1);
