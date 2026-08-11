import * as THREE from 'three';

/* ============================================================
   TrackPath — a closed Catmull-Rom centreline resampled at a
   uniform arc-length so that "progress" is metres, not spline t.
   Everything gameplay-side (position, lap %, AI racing line,
   minimap, off-track tests) reads from these flat arrays.
   ============================================================ */

const UP = new THREE.Vector3(0, 1, 0);

export class TrackPath {
  /**
   * @param {number[][]} points  control points [x,y,z]
   * @param {object} opts  { samples, halfWidth, widthAt(u), bankScale }
   */
  constructor(points, opts = {}) {
    const pts = points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.5);

    this.N = opts.samples || 720;
    this.halfWidth = opts.halfWidth ?? 9;
    this.bankScale = opts.bankScale ?? 1;
    this._widthAt = opts.widthAt || null;

    this.pos = new Array(this.N);
    this.fwd = new Array(this.N);
    this.right = new Array(this.N);
    this.up = new Array(this.N);
    this.width = new Float32Array(this.N);
    this.bank = new Float32Array(this.N);
    this.curv = new Float32Array(this.N);
    this.dist = new Float32Array(this.N + 1);

    this._build();
  }

  _build() {
    const N = this.N;
    // 1) Resample the curve uniformly by arc length.
    const raw = 4000;
    const rawPts = [];
    let len = 0;
    let prev = this.curve.getPoint(0);
    rawPts.push({ p: prev.clone(), d: 0 });
    for (let i = 1; i <= raw; i++) {
      const p = this.curve.getPoint(i / raw);
      len += p.distanceTo(prev);
      rawPts.push({ p: p.clone(), d: len });
      prev = p;
    }
    this.length = len;

    let ri = 0;
    for (let i = 0; i < N; i++) {
      const target = (i / N) * len;
      while (ri < rawPts.length - 2 && rawPts[ri + 1].d < target) ri++;
      const a = rawPts[ri], b = rawPts[ri + 1];
      const t = b.d - a.d > 1e-6 ? (target - a.d) / (b.d - a.d) : 0;
      this.pos[i] = a.p.clone().lerp(b.p, t);
      this.dist[i] = target;
    }
    this.dist[N] = len;
    this.segLen = len / N;

    // 2) Frames.
    for (let i = 0; i < N; i++) {
      const p0 = this.pos[(i - 1 + N) % N];
      const p1 = this.pos[(i + 1) % N];
      const f = p1.clone().sub(p0).normalize();
      this.fwd[i] = f;
      this.right[i] = new THREE.Vector3().crossVectors(f, UP).normalize();
    }

    // 3) Curvature (signed, 1/m) from heading change per metre.
    for (let i = 0; i < N; i++) {
      const a = this.fwd[(i - 1 + N) % N], b = this.fwd[(i + 1) % N];
      const cross = a.x * b.z - a.z * b.x;
      const dot = Math.max(-1, Math.min(1, a.x * b.x + a.z * b.z));
      const dTheta = Math.atan2(cross, dot);
      this.curv[i] = dTheta / (2 * this.segLen);
    }
    smoothWrap(this.curv, 5);

    // 4) Banking follows curvature; a 0.05 1/m corner banks ~14 degrees.
    //    The surface normal must tilt TOWARD the centre of the corner, which
    //    is the +curv direction (curv is negative for a left-hander).
    for (let i = 0; i < N; i++) {
      const k = this.curv[i];
      this.bank[i] = THREE.MathUtils.clamp(k * 5.0, -0.30, 0.30) * this.bankScale;
    }
    smoothWrap(this.bank, 9);

    // 5) Width profile + banked up vectors.
    for (let i = 0; i < N; i++) {
      const u = i / N;
      this.width[i] = this._widthAt ? this._widthAt(u, this.halfWidth) : this.halfWidth;
      const q = new THREE.Quaternion().setFromAxisAngle(this.fwd[i], this.bank[i]);
      this.up[i] = UP.clone().applyQuaternion(q);
      this.right[i] = this.right[i].clone().applyQuaternion(q);
    }
    smoothWrapArr(this.width, 4);

    this.startIndex = 0;
  }

  idx(i) { return ((i % this.N) + this.N) % this.N; }

  /** Interpolated frame at continuous sample coordinate s (may be fractional / wrapped). */
  frameAt(s) {
    const N = this.N;
    const f = ((s % N) + N) % N;
    const i0 = Math.floor(f), i1 = this.idx(i0 + 1);
    const t = f - i0;
    const p = this.pos[i0].clone().lerp(this.pos[i1], t);
    const fw = this.fwd[i0].clone().lerp(this.fwd[i1], t).normalize();
    const rt = this.right[i0].clone().lerp(this.right[i1], t).normalize();
    const up = this.up[i0].clone().lerp(this.up[i1], t).normalize();
    const w = this.width[i0] * (1 - t) + this.width[i1] * t;
    const k = this.curv[i0] * (1 - t) + this.curv[i1] * t;
    const bank = this.bank[i0] * (1 - t) + this.bank[i1] * t;
    return { p, fwd: fw, right: rt, up, width: w, curv: k, bank, index: i0 };
  }

  /** World position offset laterally from the centreline. */
  pointAt(s, lateral = 0) {
    const fr = this.frameAt(s);
    return fr.p.clone().addScaledVector(fr.right, lateral);
  }

  /**
   * Nearest sample to a world point. `hint` restricts the search to a local
   * window, which is what every kart uses each physics step (O(1) instead of O(N)).
   */
  locate(worldPos, hint = null, window = 28) {
    const N = this.N;
    let bestI = 0, bestD = Infinity;
    if (hint == null) {
      for (let i = 0; i < N; i++) {
        const d = this.pos[i].distanceToSquared(worldPos);
        if (d < bestD) { bestD = d; bestI = i; }
      }
    } else {
      for (let o = -window; o <= window; o++) {
        const i = this.idx(hint + o);
        const d = this.pos[i].distanceToSquared(worldPos);
        if (d < bestD) { bestD = d; bestI = i; }
      }
    }
    // Refine to a fractional coordinate by projecting onto the local segment.
    const i0 = bestI;
    const fwd = this.fwd[i0];
    const rel = worldPos.clone().sub(this.pos[i0]);
    const along = rel.dot(fwd) / this.segLen;
    const s = i0 + THREE.MathUtils.clamp(along, -1, 1);
    const fr = this.frameAt(s);
    const rel2 = worldPos.clone().sub(fr.p);
    const lateral = rel2.dot(fr.right);
    return { s, index: i0, lateral, frame: fr, height: fr.p.y };
  }

  /** Distance travelled in metres for a fractional sample coordinate. */
  distanceAt(s) { return (((s % this.N) + this.N) % this.N) * this.segLen; }

  /** Points for the minimap / preview, in XZ. */
  outline(step = 6) {
    const out = [];
    for (let i = 0; i < this.N; i += step) out.push([this.pos[i].x, this.pos[i].z, this.width[i]]);
    return out;
  }
}

function smoothWrap(arr, radius) {
  const N = arr.length;
  const src = Float32Array.from(arr);
  for (let i = 0; i < N; i++) {
    let sum = 0, n = 0;
    for (let o = -radius; o <= radius; o++) { sum += src[((i + o) % N + N) % N]; n++; }
    arr[i] = sum / n;
  }
}
const smoothWrapArr = smoothWrap;

/* ---------- deterministic noise used by terrain + scenery ---------- */
export function hash2(x, y) {
  let h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
export function valueNoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
export function fbm(x, y, octaves = 4) {
  let f = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    f += amp * valueNoise(x * freq, y * freq);
    norm += amp; amp *= 0.5; freq *= 2.03;
  }
  return f / norm;
}

/** Small seeded PRNG so tracks look identical on every load. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
