#!/usr/bin/env node
/* Validate every candidate layout in one pass. */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CANDIDATES } from './candidates.mjs';

const dir = mkdtempSync(join(tmpdir(), 'trk-'));
let bad = 0;
for (const [id, c] of Object.entries(CANDIDATES)) {
  const f = join(dir, id + '.json');
  writeFileSync(f, JSON.stringify(c.points));
  let out;
  try {
    out = execFileSync('node', ['tools/validate_track.mjs', f, String(c.halfWidth)], { encoding: 'utf8' });
  } catch (e) {
    out = e.stdout || String(e);
    bad++;
  }
  let d;
  try { d = JSON.parse(out); } catch { console.log(id, 'PARSE ERROR', out.slice(0, 200)); continue; }
  const m = d.cornerMix || {};
  console.log(
    `${d.ok ? 'ok  ' : 'FAIL'} ${id.padEnd(17)} len=${String(d.length).padStart(4)} ` +
    `clr=${String(d.clearance).padStart(6)} minR=${String(d.minRadius).padStart(5)} ` +
    `str=${String(d.longestStraight).padStart(4)} frac=${d.straightFraction} ` +
    `crn=${String(d.corners).padStart(2)} [h${m.hairpin || 0} s${m.slow || 0} m${m.medium || 0} f${m.fast || 0}] ` +
    `elev=${d.elevation} grd=${d.maxGradePct}%`);
  if (d.fails && d.fails.length) console.log('       ' + d.fails.join('; '));
}
process.exit(bad ? 1 : 0);
