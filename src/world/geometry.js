import * as THREE from 'three';

/* ============================================================
   Ribbon builder — every road, curb, verge, wall and terrain
   band in the game is a strip swept along the track frames.
   One call produces one BufferGeometry, so a whole circuit is
   a handful of draw calls.
   ============================================================ */

/**
 * @param {TrackPath} path
 * @param {Array} lanes  lateral cross-section, ordered left→right:
 *        { lat, dy, u, pin }  each value may be a number or fn(ctx)
 *        ctx = { i, u, width, path }
 * @param {object} opts
 *        vScale  – metres per texture repeat along the track
 *        step    – sample stride (2 = half resolution, cheaper)
 *        yNoise  – fn(worldX, worldZ, laneIndex, lat) → extra world-Y
 *        flat    – true to force normals straight up (terrain reads better)
 */
export function buildRibbon(path, lanes, opts = {}) {
  const step = opts.step || 1;
  const vScale = opts.vScale || 8;
  const N = path.N;
  const rows = Math.floor(N / step);
  const cols = lanes.length;

  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const normals = new Float32Array(rows * cols * 3);
  const tmp = new THREE.Vector3();

  for (let r = 0; r < rows; r++) {
    const i = (r * step) % N;
    const p = path.pos[i], right = path.right[i], up = path.up[i];
    const width = path.width[i];
    const u = i / N;
    const vCoord = path.dist[i] / vScale;
    const ctx = { i, u, width, path };

    for (let c = 0; c < cols; c++) {
      const lane = lanes[c];
      const lat = typeof lane.lat === 'function' ? lane.lat(ctx) : lane.lat;
      const dy = typeof lane.dy === 'function' ? lane.dy(ctx) : (lane.dy || 0);
      tmp.copy(p).addScaledVector(right, lat).addScaledVector(up, dy);
      if (opts.yNoise) tmp.y += opts.yNoise(tmp.x, tmp.z, c, lat, ctx);

      const o = (r * cols + c) * 3;
      positions[o] = tmp.x; positions[o + 1] = tmp.y; positions[o + 2] = tmp.z;
      const uo = (r * cols + c) * 2;
      const uVal = typeof lane.u === 'function' ? lane.u(ctx) : lane.u;
      uvs[uo] = uVal != null ? uVal : lat / vScale;
      uvs[uo + 1] = vCoord;
    }
  }

  // Indices — the strip is closed, so the last row wraps to the first.
  const quadRows = rows;
  const indices = new Uint32Array(quadRows * (cols - 1) * 6);
  let k = 0;
  for (let r = 0; r < quadRows; r++) {
    const r1 = (r + 1) % rows;
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = r * cols + c + 1;
      const d = r1 * cols + c, e = r1 * cols + c + 1;
      // Wound so the face normal comes out along +up: `right` is fwd × UP,
      // which points the *other* way from the naive winding.
      indices[k++] = a; indices[k++] = b; indices[k++] = d;
      indices[k++] = b; indices[k++] = e; indices[k++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));

  if (opts.flat) {
    for (let n = 0; n < normals.length; n += 3) { normals[n] = 0; normals[n + 1] = 1; normals[n + 2] = 0; }
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  } else {
    geo.computeVertexNormals();
    // A cross-section authored right-to-left (the mirrored side of the track)
    // reverses the winding and buries the surface in shadow. Detect and fix
    // rather than making every caller remember to flip its lane order.
    if (opts.upright !== false) {
      const nrm = geo.attributes.normal.array;
      let sumY = 0;
      for (let n = 1; n < nrm.length; n += 3) sumY += nrm[n];
      if (sumY < 0) {
        for (let i = 0; i < indices.length; i += 3) {
          const t = indices[i + 1]; indices[i + 1] = indices[i + 2]; indices[i + 2] = t;
        }
        geo.index.needsUpdate = true;
        geo.computeVertexNormals();
      }
    }
  }
  geo.computeBoundingSphere();
  return geo;
}

/** A vertical ribbon (wall) with an inner face and a top cap. */
export function buildWall(path, latFn, height, opts = {}) {
  const cap = opts.cap ?? 0.45;
  const sign = opts.sign || 1;
  return buildRibbon(path, [
    { lat: latFn, dy: 0, u: 0 },
    { lat: latFn, dy: height * 0.55, u: 0.55 },
    { lat: latFn, dy: height, u: 1.0 },
    { lat: (c) => latFn(c) + cap * sign, dy: height + 0.08, u: 1.25 },
  ], { vScale: opts.vScale || 4, step: opts.step || 1, upright: false });
}

/** Merge geometries that share a material (kept local to avoid an extra import). */
/** Index array of a geometry, synthesising a trivial one when non-indexed
 *  (IcosahedronGeometry and friends ship without an index buffer). */
function indexOf(g) {
  if (g.index) return g.index.array;
  const n = g.attributes.position.count;
  const a = new Uint32Array(n);
  for (let i = 0; i < n; i++) a[i] = i;
  return a;
}

export function mergeGeos(geos) {
  let vCount = 0, iCount = 0, anyColor = false;
  for (const g of geos) {
    vCount += g.attributes.position.count;
    iCount += indexOf(g).length;
    if (g.attributes.color) anyColor = true;
  }
  const pos = new Float32Array(vCount * 3);
  const nrm = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  // Vertex colours must survive the merge: every scenery material sets
  // vertexColors:true, and a missing attribute renders the whole prop black.
  const col = anyColor ? new Float32Array(vCount * 3).fill(1) : null;
  const idx = vCount > 65535 ? new Uint32Array(iCount) : new Uint16Array(iCount);
  let vo = 0, io = 0;
  for (const g of geos) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, vo * 3);
    if (g.attributes.normal) nrm.set(g.attributes.normal.array, vo * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, vo * 2);
    if (col && g.attributes.color) col.set(g.attributes.color.array, vo * 3);
    const gi = indexOf(g);
    for (let i = 0; i < gi.length; i++) idx[io + i] = gi[i] + vo;
    vo += n; io += gi.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

/** Bake a colour into a geometry as a vertex-colour attribute. */
export function paint(geo, color, jitter = 0) {
  const c = new THREE.Color(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const j = jitter ? 1 + (Math.random() - 0.5) * jitter : 1;
    arr[i * 3] = c.r * j; arr[i * 3 + 1] = c.g * j; arr[i * 3 + 2] = c.b * j;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/** Rounded box used for kart bodies, crates and buildings. */
export function roundedBox(w, h, d, r = 0.12, seg = 2) {
  const geo = new THREE.BoxGeometry(w, h, d, seg + 1, seg + 1, seg + 1);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  const hw = w / 2 - r, hh = h / 2 - r, hd = d / 2 - r;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const cx = THREE.MathUtils.clamp(v.x, -hw, hw);
    const cy = THREE.MathUtils.clamp(v.y, -hh, hh);
    const cz = THREE.MathUtils.clamp(v.z, -hd, hd);
    const dir = new THREE.Vector3(v.x - cx, v.y - cy, v.z - cz);
    if (dir.lengthSq() > 1e-9) dir.normalize().multiplyScalar(r);
    pos.setXYZ(i, cx + dir.x, cy + dir.y, cz + dir.z);
  }
  geo.computeVertexNormals();
  return geo;
}
