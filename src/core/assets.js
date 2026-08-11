import * as THREE from 'three';

/* ============================================================
   Asset manager.
   - Loads generated albedo textures, derives normal + roughness
     maps on the GPU-free path (one canvas pass, done during the
     loading screen so it never costs a frame in-race).
   - Every texture has a procedural fallback so a missing file
     degrades gracefully instead of showing black.
   ============================================================ */

const BASE = './assets/textures/';

export const TEXTURE_LIST = [
  'asphalt', 'grass', 'sand', 'snow', 'cliff',
  'wood', 'lava_rock', 'metal_panel', 'citytile', 'checker',
  // Apple-hardware-inspired material set.
  'alu_brushed', 'alu_white', 'glass_dark', 'wafer',
  'lattice', 'concrete', 'solar', 'fabric_mesh',
];

export class Assets {
  constructor(tier) {
    this.tier = tier;
    this.tex = {};       // name -> { map, normalMap, roughnessMap }
    this.loader = new THREE.TextureLoader();
    this.maxAniso = 4;
  }

  setRenderer(renderer) {
    this.maxAniso = Math.min(this.tier.anisotropy, renderer.capabilities.getMaxAnisotropy());
  }

  async loadAll(onProgress) {
    const names = TEXTURE_LIST;
    let done = 0;
    for (const n of names) {
      try {
        this.tex[n] = await this._loadSet(n);
      } catch (e) {
        console.warn('[assets] falling back to procedural for', n, e && e.message);
        this.tex[n] = this._procedural(n);
      }
      done++;
      onProgress && onProgress(done / names.length, n);
      // Yield so the loading bar actually paints.
      await new Promise((r) => setTimeout(r, 0));
    }
    return this.tex;
  }

  async _loadSet(name) {
    const img = await this._loadImage(name);
    const size = this.tier.texSize;
    const albedoCanvas = drawToCanvas(img, size);
    const map = this._canvasTexture(albedoCanvas, THREE.SRGBColorSpace);

    // Derive normal + roughness from luminance in a single pass.
    const { normal, rough } = deriveMaps(albedoCanvas, name);
    const normalMap = this._canvasTexture(normal, THREE.NoColorSpace);
    const roughnessMap = this._canvasTexture(rough, THREE.NoColorSpace);
    return { map, normalMap, roughnessMap };
  }

  _loadImage(name) {
    // Prefer the compressed .jpg build if present, fall back to .png.
    const tryUrls = [`${BASE}${name}_albedo.jpg`, `${BASE}${name}_albedo.png`];
    return new Promise((resolve, reject) => {
      let i = 0;
      const next = () => {
        if (i >= tryUrls.length) { reject(new Error('no file for ' + name)); return; }
        const url = tryUrls[i++];
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = next;
        im.src = url;
      };
      next();
    });
  }

  _canvasTexture(canvas, colorSpace) {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = colorSpace;
    t.anisotropy = this.maxAniso;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }

  _procedural(name) {
    const c = proceduralCanvas(name, 256);
    const { normal, rough } = deriveMaps(c, name);
    return {
      map: this._canvasTexture(c, THREE.SRGBColorSpace),
      normalMap: this._canvasTexture(normal, THREE.NoColorSpace),
      roughnessMap: this._canvasTexture(rough, THREE.NoColorSpace),
    };
  }

  /**
   * Build a material for a surface with the given tiling. Clones the shared
   * textures so each surface can have its own repeat without cross-talk.
   */
  surface(name, { repeat = 8, roughness = 0.9, metalness = 0.0, normalScale = 1,
    color = 0xffffff, emissive = 0x000000, emissiveIntensity = 0 } = {}) {
    const set = this.tex[name] || this._procedural(name);
    const map = set.map.clone(); map.needsUpdate = true;
    const nrm = set.normalMap.clone(); nrm.needsUpdate = true;
    const rgh = set.roughnessMap.clone(); rgh.needsUpdate = true;
    const rx = Array.isArray(repeat) ? repeat[0] : repeat;
    const ry = Array.isArray(repeat) ? repeat[1] : repeat;
    for (const t of [map, nrm, rgh]) t.repeat.set(rx, ry);

    return new THREE.MeshStandardMaterial({
      map, normalMap: nrm, roughnessMap: rgh,
      normalScale: new THREE.Vector2(normalScale, normalScale),
      roughness, metalness, color, emissive, emissiveIntensity,
    });
  }
}

/* ---------------- helpers ---------------- */

function drawToCanvas(img, size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  return c;
}

/**
 * Sobel height-to-normal + inverted-contrast roughness.
 * Runs once per texture on a downscaled copy to stay cheap.
 */
function deriveMaps(srcCanvas, name) {
  const N = Math.min(srcCanvas.width, 512);
  const work = document.createElement('canvas');
  work.width = work.height = N;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  wctx.drawImage(srcCanvas, 0, 0, N, N);
  const src = wctx.getImageData(0, 0, N, N).data;

  const lum = new Float32Array(N * N);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = (src[p] * 0.299 + src[p + 1] * 0.587 + src[p + 2] * 0.114) / 255;
  }

  const nCanvas = document.createElement('canvas'); nCanvas.width = nCanvas.height = N;
  const rCanvas = document.createElement('canvas'); rCanvas.width = rCanvas.height = N;
  const nCtx = nCanvas.getContext('2d');
  const rCtx = rCanvas.getContext('2d');
  const nImg = nCtx.createImageData(N, N);
  const rImg = rCtx.createImageData(N, N);

  const strength = NORMAL_STRENGTH[name] ?? 2.2;
  const [rMin, rMax] = ROUGH_RANGE[name] ?? [0.55, 1.0];
  const at = (x, y) => lum[((y + N) % N) * N + ((x + N) % N)];

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const tl = at(x - 1, y - 1), t = at(x, y - 1), tr = at(x + 1, y - 1);
      const l = at(x - 1, y), r = at(x + 1, y);
      const bl = at(x - 1, y + 1), b = at(x, y + 1), br = at(x + 1, y + 1);
      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dx * strength, ny = -dy * strength, nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv; ny *= inv; nz *= inv;

      const i = (y * N + x) * 4;
      nImg.data[i] = (nx * 0.5 + 0.5) * 255;
      nImg.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      nImg.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      nImg.data[i + 3] = 255;

      // Darker, busier areas read as rougher; smooth bright areas glossier.
      const v = lum[y * N + x];
      const rough = rMin + (rMax - rMin) * (1 - Math.pow(v, 1.4));
      const rv = Math.max(0, Math.min(255, rough * 255));
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = rv;
      rImg.data[i + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  return { normal: nCanvas, rough: rCanvas };
}

const NORMAL_STRENGTH = {
  asphalt: 1.6, grass: 2.6, sand: 2.0, snow: 1.4, cliff: 3.4,
  wood: 2.4, lava_rock: 3.0, metal_panel: 1.8, citytile: 2.8, checker: 1.0,
  // Machined surfaces are shallow; the lattice is the one with real depth.
  alu_brushed: 0.7, alu_white: 0.6, glass_dark: 0.25, wafer: 1.5,
  lattice: 3.2, concrete: 1.2, solar: 1.0, fabric_mesh: 2.2,
};
const ROUGH_RANGE = {
  asphalt: [0.62, 0.92], grass: [0.85, 1.0], sand: [0.8, 1.0], snow: [0.55, 0.85],
  cliff: [0.8, 1.0], wood: [0.65, 0.95], lava_rock: [0.7, 1.0],
  metal_panel: [0.22, 0.55], citytile: [0.45, 0.85], checker: [0.6, 0.9],
  alu_brushed: [0.26, 0.46], alu_white: [0.34, 0.52], glass_dark: [0.04, 0.16],
  wafer: [0.18, 0.42], lattice: [0.3, 0.6], concrete: [0.55, 0.82],
  solar: [0.10, 0.30], fabric_mesh: [0.72, 0.95],
};

/** Deterministic value-noise fallbacks — never pretty, but never broken. */
function proceduralCanvas(name, N) {
  const c = document.createElement('canvas'); c.width = c.height = N;
  const ctx = c.getContext('2d');
  const base = {
    asphalt: [56, 58, 62], grass: [74, 128, 58], sand: [206, 176, 120],
    snow: [226, 234, 245], cliff: [124, 112, 100], wood: [128, 92, 58],
    lava_rock: [40, 34, 34], metal_panel: [150, 156, 164], citytile: [70, 72, 80],
    checker: [200, 200, 200],
  }[name] || [128, 128, 128];

  const img = ctx.createImageData(N, N);
  let seed = 1337;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      let k = 0.82 + rnd() * 0.36;
      if (name === 'checker') k = ((x >> 5) + (y >> 5)) % 2 ? 0.12 : 1.0;
      img.data[i] = base[0] * k; img.data[i + 1] = base[1] * k; img.data[i + 2] = base[2] * k;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
