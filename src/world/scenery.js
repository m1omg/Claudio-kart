import * as THREE from 'three';
import { mergeGeos, paint, roundedBox } from './geometry.js';

/* ============================================================
   Scenery props. Each prop is a single merged, vertex-coloured
   geometry so an entire forest is one InstancedMesh / one draw call.
   ============================================================ */

const cache = new Map();

export function propGeometry(type) {
  if (cache.has(type)) return cache.get(type);
  const g = BUILDERS[type] ? BUILDERS[type]() : BUILDERS.rock();
  cache.set(type, g);
  return g;
}

function cyl(rt, rb, h, seg, color, jitter = 0.08) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, false);
  g.translate(0, h / 2, 0);
  return paint(g, color, jitter);
}
function cone(r, h, seg, color, jitter = 0.1) {
  const g = new THREE.ConeGeometry(r, h, seg, 1);
  g.translate(0, h / 2, 0);
  return paint(g, color, jitter);
}
function sphere(r, seg, color, jitter = 0.1) {
  const g = new THREE.IcosahedronGeometry(r, seg);
  return paint(g, color, jitter);
}
function box(w, h, d, color, jitter = 0.06) {
  const g = roundedBox(w, h, d, Math.min(w, h, d) * 0.08, 1);
  g.translate(0, h / 2, 0);
  return paint(g, color, jitter);
}

const BUILDERS = {
  /* Conifer — three stacked skirts, slight lean for variety. */
  pine() {
    const parts = [cyl(0.24, 0.4, 2.4, 6, 0x5a4331, 0.14)];
    const tiers = [[2.0, 2.0, 3.4], [3.4, 1.55, 3.1], [4.7, 1.1, 2.6]];
    for (const [y, r, h] of tiers) {
      const c = cone(r, h, 8, 0x2f6b3a, 0.22);
      c.translate(0, y, 0); parts.push(c);
    }
    const g = mergeGeos(parts);
    g.userData = { scale: [0.85, 1.7], color: [0x2f6b3a] };
    return g;
  },

  palm() {
    const parts = [];
    const trunkH = 6.4;
    for (let i = 0; i < 5; i++) {
      const s = cyl(0.2 - i * 0.02, 0.26 - i * 0.02, trunkH / 5, 6, 0x8a6b45, 0.12);
      s.translate(Math.sin(i * 0.55) * 0.42, (trunkH / 5) * i, 0);
      parts.push(s);
    }
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const frond = new THREE.SphereGeometry(1.0, 6, 3);
      frond.scale(2.5, 0.16, 0.6);
      frond.translate(2.2, 0, 0);
      frond.rotateZ(-0.42);
      frond.rotateY(a);
      frond.translate(Math.sin(5 * 0.55) * 0.42, trunkH + 0.1, 0);
      parts.push(paint(frond, 0x3f8f43, 0.24));
    }
    const co = sphere(0.42, 0, 0x6b4a2a, 0.1);
    co.translate(0.2, trunkH - 0.25, 0.2); parts.push(co);
    const g = mergeGeos(parts);
    g.userData = { scale: [0.85, 1.45] };
    return g;
  },

  cactus() {
    const parts = [cyl(0.52, 0.6, 4.2, 8, 0x3f7a46, 0.14)];
    const arm = (side, y, h) => {
      const a = cyl(0.3, 0.34, h, 7, 0x3f7a46, 0.14);
      a.rotateZ(side * Math.PI / 2); a.translate(side * 0.5, y, 0);
      const up = cyl(0.3, 0.32, h * 0.9, 7, 0x3f7a46, 0.14);
      up.translate(side * (0.5 + h), y, 0);
      return [a, up];
    };
    parts.push(...arm(1, 2.3, 0.95), ...arm(-1, 3.0, 0.8));
    const g = mergeGeos(parts);
    g.userData = { scale: [0.8, 1.35] };
    return g;
  },

  rock() {
    const parts = [];
    const n = 3;
    for (let i = 0; i < n; i++) {
      const s = new THREE.IcosahedronGeometry(1, 1);
      const pos = s.attributes.position;
      for (let v = 0; v < pos.count; v++) {
        const f = 0.7 + Math.random() * 0.6;
        pos.setXYZ(v, pos.getX(v) * f * 1.2, pos.getY(v) * f * 0.8, pos.getZ(v) * f);
      }
      s.computeVertexNormals();
      s.scale(1, 0.8, 1);
      s.translate((Math.random() - 0.5) * 1.5, 0.45 + Math.random() * 0.25, (Math.random() - 0.5) * 1.5);
      parts.push(paint(s, 0x8b8378, 0.28));
    }
    const g = mergeGeos(parts);
    g.userData = { scale: [0.6, 2.6] };
    return g;
  },

  spire() {
    const parts = [];
    const base = cone(2.2, 7.5, 7, 0x2b2422, 0.22);
    parts.push(base);
    const glow = cyl(0.28, 0.5, 2.6, 6, 0xff5a18, 0.2);
    glow.translate(0, 0.2, 0);
    parts.push(glow);
    const g = mergeGeos(parts);
    g.userData = { scale: [0.7, 2.2] };
    return g;
  },

  arch() {
    const parts = [];
    const legL = box(1.8, 8, 2.4, 0xa8794c, 0.16); legL.translate(-3.2, 0, 0);
    const legR = box(1.8, 7, 2.4, 0xa8794c, 0.16); legR.translate(3.2, 0, 0);
    const top = box(9, 2.0, 2.6, 0xa8794c, 0.16); top.translate(0, 7, 0);
    parts.push(legL, legR, top);
    const g = mergeGeos(parts);
    g.userData = { scale: [0.9, 1.8] };
    return g;
  },

  building() {
    const parts = [];
    const h = 26, w = 11, d = 11;
    parts.push(box(w, h, d, 0x2c3a58, 0.1));
    // Window bands read as lit floors from a distance and cost nothing extra.
    // They need real thickness or they vanish once the tower is 100 m away.
    for (let f = 1; f < 12; f++) {
      const band = new THREE.BoxGeometry(w * 1.008, 1.7, d * 1.008);
      band.translate(0, f * 2.15, 0);
      parts.push(paint(band, 0x6fd8ff, 0.55));
    }
    const cap = box(w * 0.6, 3.2, d * 0.6, 0x33405c, 0.1); cap.translate(0, h, 0);
    parts.push(cap);
    const g = mergeGeos(parts);
    g.userData = { scale: [0.7, 2.4], emissive: true };
    return g;
  },

  neonsign() {
    const parts = [];
    parts.push(cyl(0.14, 0.18, 6.5, 6, 0x2a2f3c, 0.1));
    const panel = new THREE.BoxGeometry(3.4, 2.0, 0.22);
    panel.translate(0, 7.4, 0);
    parts.push(paint(panel, 0xff3d9a, 0.28));
    const panel2 = new THREE.BoxGeometry(2.4, 1.2, 0.2);
    panel2.translate(0, 5.4, 0);
    parts.push(paint(panel2, 0x3df0ff, 0.28));
    const g = mergeGeos(parts);
    g.userData = { scale: [0.8, 1.5], emissive: true };
    return g;
  },

  pylon() {
    const parts = [];
    parts.push(cyl(0.5, 0.9, 9, 6, 0x59637a, 0.12));
    const ring = new THREE.TorusGeometry(1.6, 0.16, 6, 14);
    ring.rotateX(Math.PI / 2); ring.translate(0, 9.2, 0);
    parts.push(paint(ring, 0x39d0ff, 0.2));
    const g = mergeGeos(parts);
    g.userData = { scale: [0.8, 1.8], emissive: true };
    return g;
  },


  /* Broadleaf tree — the campus planting. */
  oaktree() {
    const parts = [cyl(0.3, 0.5, 3.0, 6, 0x6b5340, 0.14)];
    const blobs = [[3.4, 2.3], [4.4, 1.9], [3.9, 1.6]];
    const offs = [[0, 0], [1.1, 0.5], [-1.0, -0.6]];
    blobs.forEach(([y, r], i) => {
      const b = sphere(r, 1, 0x4c8a3f, 0.22);
      b.translate(offs[i][0], y, offs[i][1]);
      parts.push(b);
    });
    const g = mergeGeos(parts);
    g.userData = { scale: [0.8, 1.6] };
    return g;
  },

  /* Solar canopy over a parking bay — Apple Park's roofline. */
  solarcanopy() {
    const parts = [];
    for (const x of [-5.4, 5.4]) {
      const p = cyl(0.22, 0.28, 5.2, 6, 0xb9bec4, 0.08);
      p.translate(x, 0, 0);
      parts.push(p);
    }
    const deck = new THREE.BoxGeometry(13, 0.35, 7.2);
    deck.translate(0, 5.4, 0);
    parts.push(paint(deck, 0xd2d6da, 0.06));
    // The panel face is the emissive-tagged part so it catches the sun.
    const panel = new THREE.BoxGeometry(12.4, 0.14, 6.8);
    panel.translate(0, 5.66, 0);
    parts.push(paint(panel, 0x1b2c4a, 0.12));
    const g = mergeGeos(parts);
    g.userData = { scale: [0.9, 1.25], faceTrack: true };
    return g;
  },

  /* Server rack — the fab and the thermal circuit. */
  server() {
    const parts = [];
    const h = 9;
    parts.push(box(4.2, h, 2.6, 0x2e3138, 0.08));
    for (let i = 1; i < 8; i++) {
      const led = new THREE.BoxGeometry(4.3, 0.34, 2.65);
      led.translate(0, i * 1.05, 0);
      parts.push(paint(led, i % 3 === 0 ? 0x36e08a : 0x3aa8ff, 0.5));
    }
    const g = mergeGeos(parts);
    g.userData = { scale: [0.8, 2.2], emissive: true };
    return g;
  },

  /* Heatsink tower — milled fins, the Mac Pro lattice motif. */
  heatsink() {
    const parts = [box(3.4, 1.0, 3.4, 0x9aa0a8, 0.06)];
    for (let i = 0; i < 9; i++) {
      const fin = new THREE.BoxGeometry(3.2, 0.9, 0.24);
      fin.translate(0, 1.0 + 0.95, -1.5 + i * 0.38);
      parts.push(paint(fin, 0xb4bac2, 0.1));
    }
    const cap = box(3.6, 0.4, 3.6, 0x8a9098, 0.06); cap.translate(0, 2.9, 0);
    parts.push(cap);
    const glow = new THREE.BoxGeometry(2.0, 0.3, 2.0);
    glow.translate(0, 0.75, 0);
    parts.push(paint(glow, 0xff8a3c, 0.4));
    const g = mergeGeos(parts);
    g.userData = { scale: [0.9, 2.4], emissive: true };
    return g;
  },

  /* Low glass-fronted retail unit for the street circuit. */
  storefront() {
    const parts = [];
    const w = 13, h = 9, d = 9;
    parts.push(box(w, h, d, 0xd8dade, 0.05));
    const glass = new THREE.BoxGeometry(w * 0.9, 4.0, d * 1.01);
    glass.translate(0, 2.6, 0);
    parts.push(paint(glass, 0x9fd8ee, 0.2));
    const roof = box(w * 1.04, 0.5, d * 1.04, 0xbfc3c8, 0.05);
    roof.translate(0, h, 0);
    parts.push(roof);
    const g = mergeGeos(parts);
    g.userData = { scale: [0.75, 1.9], faceTrack: true };
    return g;
  },

  /* Grandstand — a wedge of seating with a coloured crowd band. */
  crowd() {
    const parts = [];
    for (let r = 0; r < 5; r++) {
      const seat = new THREE.BoxGeometry(14, 0.8, 1.5);
      seat.translate(0, 0.9 + r * 0.85, -r * 1.5);
      parts.push(paint(seat, 0x3a4256, 0.1));
      const people = new THREE.BoxGeometry(13.4, 1.0, 0.7);
      people.translate(0, 1.75 + r * 0.85, -r * 1.5 - 0.1);
      parts.push(paint(people, 0xc8503f, 0.55));
    }
    const roof = new THREE.BoxGeometry(15, 0.4, 8.5);
    roof.translate(0, 6.4, -3);
    parts.push(paint(roof, 0x263049, 0.08));
    for (const x of [-6.8, 6.8]) {
      const p = cyl(0.22, 0.26, 6.4, 5, 0x263049, 0.1); p.translate(x, 0, -6.6);
      parts.push(p);
    }
    const g = mergeGeos(parts);
    g.userData = { scale: [0.9, 1.25], faceTrack: true };
    return g;
  },
};

/* ------------------------------------------------------------ */

/**
 * Scatter props along the track sides using deterministic noise so a
 * circuit looks the same every session.
 * @returns {THREE.InstancedMesh[]}
 */
export function scatterProps(path, theme, tier, rng, groundY) {
  const meshes = [];
  for (const spec of theme.props || []) {
    const geo = propGeometry(spec.type);
    const ud = geo.userData || {};
    const count = Math.max(1, Math.round(
      (path.length / 26) * spec.density * tier.sceneryDensity
    ));

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: ud.emissive ? 0.42 : 0.92,
      metalness: ud.emissive ? 0.25 : 0.02,
      emissive: ud.emissive ? 0xffffff : 0x000000,
      emissiveIntensity: ud.emissive ? 0.0 : 0,
    });
    if (ud.emissive) {
      // Drive emissive from vertex colour so the lit bands glow, not the whole block.
      mat.emissive = new THREE.Color(0xffffff);
      mat.emissiveIntensity = 1.15;
      mat.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= vColor.rgb * step(0.34, max(vColor.r, max(vColor.g, vColor.b)));'
        );
      };
    }

    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.castShadow = !!tier.richShadows && !ud.emissive;
    mesh.receiveShadow = false;
    mesh.frustumCulled = true;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const scl = new THREE.Vector3();
    const pos = new THREE.Vector3();

    let placed = 0;
    let guard = 0;
    while (placed < count && guard++ < count * 8) {
      const i = Math.floor(rng() * path.N);
      const side = rng() < 0.5 ? -1 : 1;
      const dist = spec.min + rng() * (spec.max - spec.min);
      const lat = side * (path.width[i] + dist);
      const fr = { p: path.pos[i], right: path.right[i] };
      pos.copy(fr.p).addScaledVector(fr.right, lat);
      if (groundY) pos.y = groundY(pos.x, pos.z, lat, fr.p.y);

      const sRange = ud.scale || [0.8, 1.4];
      const s = sRange[0] + rng() * (sRange[1] - sRange[0]);
      scl.set(s, s * (0.9 + rng() * 0.25), s);

      let yaw = rng() * Math.PI * 2;
      if (ud.faceTrack) {
        const f = path.fwd[i];
        yaw = Math.atan2(f.x, f.z) + (side > 0 ? Math.PI / 2 : -Math.PI / 2) + Math.PI;
      }
      q.setFromAxisAngle(up, yaw);
      m.compose(pos, q, scl);
      mesh.setMatrixAt(placed, m);
      placed++;
    }
    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    meshes.push(mesh);
  }
  return meshes;
}
