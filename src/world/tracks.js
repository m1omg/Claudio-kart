import { CANDIDATES } from '../../tools/candidates.mjs';

/* ============================================================
   Circuit definitions — six circuits modelled on real Formula 1
   layouts, dressed in an Apple-hardware-inspired art direction.

   The geometry lives in tools/candidates.mjs so that
   `node tools/checkall.mjs` can validate every layout outside the
   browser: lap length, self-overlap clearance, minimum corner
   radius, longest straight, corner count and mix, and gradient.
   Every layout below passes that check.

   Layouts are plain XZ waypoints, not polar — a run of collinear
   points stays dead straight through the Catmull-Rom, and a tight
   cluster becomes a real hairpin. That is what makes these read as
   circuits rather than rounded blobs.
   ============================================================ */

/** [x, z, y] -> [x, y, z]. Authoring order is map-like; three wants Y up. */
function xz(list) {
  return list.map(([x, z, y = 0]) => [x, y, z]);
}

/** Build a bump/ramp height function from a list of {u, len, height}. */
function bumps(list) {
  if (!list || !list.length) return null;
  return (u) => {
    let h = 0;
    for (const b of list) {
      let d = Math.abs(u - b.u);
      d = Math.min(d, 1 - d);
      const s = b.len * 0.5;
      if (d < s) h += b.height * Math.pow(Math.cos((d / s) * Math.PI * 0.5), 2);
    }
    return h;
  };
}

const pts = (id) => xz(CANDIDATES[id].points);
const hw = (id) => CANDIDATES[id].halfWidth;

export const TRACKS = [
  /* ---------------------------------------------------------- */
  {
    id: 'cupertino-ring',
    name: 'Cupertino Ring',
    subtitle: 'Campus · Fast sweepers',
    inspiration: 'Silverstone',
    difficulty: 1,
    laps: 3,
    theme: {
      sky: { top: 0x2a63c8, horizon: 0xdfe9f5, ground: 0x8fa08c, sunColor: 0xfff6e4 },
      sun: { azimuth: 235, elevation: 42, intensity: 3.2, color: 0xfff4e0 },
      ambient: { sky: 0xcfe2ff, ground: 0x9aa48c, intensity: 0.72 },
      fog: { color: 0xe6eef6, near: 260, far: 1100, density: 0.0012 },
      exposure: 1.14,
      road: 'asphalt', offroad: 'concrete', terrain: 'grass', wall: 'alu_white',
      roadTint: 0xc4c8cc, terrainTint: 0xbdd89a,
      props: [
        { type: 'oaktree', density: 0.9, min: 18, max: 90 },
        { type: 'solarcanopy', density: 0.34, min: 22, max: 62 },
        { type: 'crowd', density: 0.5, min: 13, max: 20 },
      ],
    },
    halfWidth: hw('cupertino-ring'),
    widthAt: (u, w) => w,
    points: pts('cupertino-ring'),
    ramps: [{ u: 0.34, len: 0.03, height: 2.4 }, { u: 0.78, len: 0.03, height: 2.0 }],
    items: [0.08, 0.28, 0.48, 0.68, 0.88],
    boosts: [{ u: 0.17, lat: 0 }, { u: 0.42, lat: -5 }, { u: 0.63, lat: 5 }, { u: 0.9, lat: 0 }],
    nitro: [{ u: 0.04, lat: 6 }, { u: 0.36, lat: -6 }, { u: 0.57, lat: 0 }, { u: 0.82, lat: 5 }],
  },

  /* ---------------------------------------------------------- */
  {
    id: 'silicon-valley',
    name: 'Silicon Valley',
    subtitle: 'Fab · Crossover',
    inspiration: 'Suzuka',
    difficulty: 3,
    laps: 3,
    theme: {
      sky: { top: 0x101a3a, horizon: 0x4a3f8c, ground: 0x0d1024, sunColor: 0x9fb4ff },
      sun: { azimuth: 60, elevation: 30, intensity: 1.6, color: 0xc0d0ff },
      ambient: { sky: 0x6a74c8, ground: 0x36365e, intensity: 2.1 },
      floodlit: true, floodColor: 0xeaf0ff, floodIntensity: 2.9,
      fog: { color: 0x1c1c44, near: 200, far: 950, density: 0.0026 },
      exposure: 1.2, night: true, stars: true,
      road: 'wafer', offroad: 'alu_brushed', terrain: 'glass_dark', wall: 'alu_brushed',
      roadTint: 0x9aa2b8, terrainTint: 0x59607a,
      wallEmissive: 0x4f7dff, wallEmissiveIntensity: 0.22,
      props: [
        { type: 'server', density: 1.0, min: 20, max: 96 },
        { type: 'pylon', density: 0.5, min: 16, max: 44 },
        { type: 'crowd', density: 0.3, min: 13, max: 19 },
      ],
    },
    halfWidth: hw('silicon-valley'),
    widthAt: (u, w) => w,
    points: pts('silicon-valley'),
    ramps: [{ u: 0.22, len: 0.03, height: 2.6 }, { u: 0.66, len: 0.03, height: 3.0 }],
    items: [0.1, 0.3, 0.5, 0.7, 0.9],
    boosts: [{ u: 0.14, lat: -4 }, { u: 0.4, lat: 4 }, { u: 0.61, lat: 0 }, { u: 0.85, lat: -4 }],
    nitro: [{ u: 0.06, lat: 0 }, { u: 0.33, lat: -6 }, { u: 0.55, lat: 6 }, { u: 0.94, lat: 0 }],
  },

  /* ---------------------------------------------------------- */
  {
    id: 'retina-bay',
    name: 'Retina Bay',
    subtitle: 'Street · Technical',
    inspiration: 'Monaco',
    difficulty: 4,
    laps: 3,
    theme: {
      sky: { top: 0x123a6e, horizon: 0xffb37a, ground: 0x241d2c, sunColor: 0xffd6ab },
      sun: { azimuth: 210, elevation: 20, intensity: 2.9, color: 0xffdcb8 },
      ambient: { sky: 0xa8c8ff, ground: 0x7d6a56, intensity: 0.75 },
      fog: { color: 0xf0c8a4, near: 180, far: 820, density: 0.002 },
      exposure: 1.16,
      road: 'asphalt', offroad: 'concrete', terrain: 'concrete', wall: 'alu_white',
      roadTint: 0xb8bcc2, terrainTint: 0xd8d4cc,
      props: [
        { type: 'storefront', density: 1.2, min: 15, max: 70 },
        { type: 'palm', density: 0.5, min: 15, max: 46 },
        { type: 'crowd', density: 0.7, min: 13, max: 19 },
      ],
      water: { level: -12, color: 0x1f74b0 },
    },
    halfWidth: hw('retina-bay'),
    widthAt: (u, w) => w * (u > 0.55 && u < 0.63 ? 0.84 : 1),
    points: pts('retina-bay'),
    ramps: [{ u: 0.47, len: 0.025, height: 1.8 }],
    items: [0.06, 0.26, 0.46, 0.66, 0.86],
    boosts: [{ u: 0.13, lat: 0 }, { u: 0.38, lat: -3 }, { u: 0.72, lat: 3 }],
    nitro: [{ u: 0.2, lat: 4 }, { u: 0.44, lat: -4 }, { u: 0.63, lat: 0 }, { u: 0.92, lat: 4 }],
  },

  /* ---------------------------------------------------------- */
  {
    id: 'mission-control',
    name: 'Mission Control',
    subtitle: 'Highlands · Elevation',
    inspiration: 'Spa-Francorchamps',
    difficulty: 3,
    laps: 3,
    theme: {
      sky: { top: 0x3f6fa8, horizon: 0xb9c8d2, ground: 0x4a5344, sunColor: 0xf2f0e6 },
      sun: { azimuth: 120, elevation: 34, intensity: 2.6, color: 0xf4f2e8 },
      ambient: { sky: 0xb8cee0, ground: 0x6e7458, intensity: 0.95 },
      fog: { color: 0xc2ceD6, near: 200, far: 1050, density: 0.0022 },
      exposure: 1.08,
      road: 'asphalt', offroad: 'concrete', terrain: 'grass', wall: 'alu_white',
      roadTint: 0xa8aeb4, terrainTint: 0x9dbd7e,
      props: [
        { type: 'pine', density: 1.3, min: 16, max: 100 },
        { type: 'oaktree', density: 0.5, min: 18, max: 80 },
        { type: 'crowd', density: 0.4, min: 13, max: 20 },
      ],
    },
    halfWidth: hw('mission-control'),
    widthAt: (u, w) => w,
    points: pts('mission-control'),
    ramps: [{ u: 0.2, len: 0.03, height: 2.2 }, { u: 0.55, len: 0.03, height: 2.6 }],
    items: [0.1, 0.3, 0.52, 0.74, 0.92],
    boosts: [{ u: 0.24, lat: 0 }, { u: 0.46, lat: 5 }, { u: 0.7, lat: -5 }],
    nitro: [{ u: 0.05, lat: -6 }, { u: 0.35, lat: 6 }, { u: 0.6, lat: 0 }, { u: 0.85, lat: -5 }],
  },

  /* ---------------------------------------------------------- */
  {
    id: 'cooling-lattice',
    name: 'Cooling Lattice',
    subtitle: 'Thermal · Relentless',
    inspiration: 'Hungaroring',
    difficulty: 4,
    laps: 3,
    theme: {
      sky: { top: 0x0a0d14, horizon: 0x2a2f3c, ground: 0x07080c, sunColor: 0xcfd8e6 },
      sun: { azimuth: 300, elevation: 26, intensity: 1.5, color: 0xd8e2f0 },
      ambient: { sky: 0x6a7690, ground: 0x3a4048, intensity: 2.3 },
      floodlit: true, floodColor: 0xf4f8ff, floodIntensity: 3.1,
      fog: { color: 0x14181f, near: 170, far: 780, density: 0.003 },
      exposure: 1.22, night: true,
      road: 'alu_brushed', offroad: 'fabric_mesh', terrain: 'lattice', wall: 'lattice',
      roadTint: 0x8e949c, terrainTint: 0x7e858e,
      wallEmissive: 0xff8a3c, wallEmissiveIntensity: 0.2,
      props: [
        { type: 'heatsink', density: 1.1, min: 16, max: 80 },
        { type: 'server', density: 0.6, min: 20, max: 70 },
        { type: 'pylon', density: 0.4, min: 15, max: 40 },
      ],
    },
    halfWidth: hw('cooling-lattice'),
    bankScale: 1.35,
    widthAt: (u, w) => w * (u > 0.3 && u < 0.4 ? 0.85 : 1),
    points: pts('cooling-lattice'),
    ramps: [{ u: 0.26, len: 0.03, height: 2.4 }, { u: 0.72, len: 0.03, height: 2.0 }],
    items: [0.08, 0.28, 0.5, 0.72, 0.9],
    boosts: [{ u: 0.1, lat: 0 }, { u: 0.36, lat: -4 }, { u: 0.58, lat: 4 }, { u: 0.82, lat: 0 }],
    nitro: [{ u: 0.16, lat: 5 }, { u: 0.42, lat: -5 }, { u: 0.66, lat: 0 }, { u: 0.95, lat: 4 }],
  },

  /* ---------------------------------------------------------- */
  {
    id: 'titan-ridge',
    name: 'Titan Ridge',
    subtitle: 'Mountain · Big drops',
    inspiration: 'Interlagos',
    difficulty: 2,
    laps: 3,
    theme: {
      sky: { top: 0x1c4f8c, horizon: 0xffd0a0, ground: 0x5a4a3c, sunColor: 0xffe6c0 },
      sun: { azimuth: 285, elevation: 24, intensity: 3.0, color: 0xffe4bc },
      ambient: { sky: 0xbcd8ff, ground: 0x8a7a60, intensity: 0.8 },
      fog: { color: 0xf2d9ba, near: 230, far: 1150, density: 0.0016 },
      exposure: 1.12,
      road: 'asphalt', offroad: 'concrete', terrain: 'cliff', wall: 'concrete',
      roadTint: 0xbcc0c4, terrainTint: 0xd0b898,
      props: [
        { type: 'pine', density: 0.9, min: 16, max: 96 },
        { type: 'rock', density: 1.1, min: 14, max: 86 },
        { type: 'crowd', density: 0.35, min: 13, max: 20 },
      ],
    },
    halfWidth: hw('titan-ridge'),
    widthAt: (u, w) => w,
    points: pts('titan-ridge'),
    ramps: [{ u: 0.3, len: 0.035, height: 3.2 }, { u: 0.62, len: 0.035, height: 3.6 }],
    items: [0.1, 0.32, 0.54, 0.76, 0.94],
    boosts: [{ u: 0.2, lat: 0 }, { u: 0.44, lat: -5 }, { u: 0.68, lat: 5 }, { u: 0.9, lat: 0 }],
    nitro: [{ u: 0.06, lat: 5 }, { u: 0.38, lat: 0 }, { u: 0.6, lat: -6 }, { u: 0.86, lat: 5 }],
  },
];

for (const t of TRACKS) t.bumpAt = bumps(t.ramps);

export function trackById(id) { return TRACKS.find((t) => t.id === id) || TRACKS[0]; }
