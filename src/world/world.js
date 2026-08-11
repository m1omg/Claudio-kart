import * as THREE from 'three';
import { TrackPath, fbm, mulberry32 } from './path.js';
import { buildRibbon, buildWall, mergeGeos, paint } from './geometry.js';
import { scatterProps } from './scenery.js';
import { makeSky } from './sky.js';

/* ============================================================
   World — turns a track definition into a scene.
   Layout of one side of the road, from the centreline outward:

     0 ─── w        road surface (grippy)
     w ─── w+1.3    kerb (grippy, raised 6cm)
     w+1.3 ─ w+5    run-off (slow, dirt/sand/snow)
     w+5            barrier wall
     w+5 ─ w+90     terrain (decor only)
   ============================================================ */

export const KERB_W = 1.3;
export const RUNOFF_W = 3.7;          // width of the drivable run-off strip
export const WALL_OFF = KERB_W + RUNOFF_W;

export class World {
  constructor(scene, assets, tier, renderer) {
    this.scene = scene;
    this.assets = assets;
    this.tier = tier;
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.dynamic = [];
    scene.add(this.group);
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          for (const k of ['map', 'normalMap', 'roughnessMap', 'emissiveMap']) if (m[k]) m[k].dispose();
          m.dispose();
        }
      }
    });
    this.scene.remove(this.group);
    if (this.envMap) { this.envMap.dispose(); this.envMap = null; }
    this.scene.environment = null;
    if (this.sky) { this.sky.geometry.dispose(); this.sky.material.dispose(); this.scene.remove(this.sky); }
    if (this.sun) this.scene.remove(this.sun);
    if (this.hemi) this.scene.remove(this.hemi);
    if (this.flood) { this.scene.remove(this.flood); this.scene.remove(this.flood.target); this.flood = null; }
    this.scene.fog = null;
  }

  build(def) {
    const t = def.theme;
    this.def = def;
    this.theme = t;
    const rng = mulberry32(0xC0FFEE ^ hashStr(def.id));

    // ---- path ----
    const path = new TrackPath(def.points, {
      samples: 720,
      halfWidth: def.halfWidth,
      widthAt: def.widthAt,
      bankScale: def.bankScale || 1,
    });
    this.path = path;
    this.bumpAt = def.bumpAt;

    // Ramps raise the road; bake the same function the physics uses into the mesh.
    const bumpY = (ctx) => (this.bumpAt ? this.bumpAt(ctx.u) : 0);

    // ---- lighting ----
    const az = THREE.MathUtils.degToRad(t.sun.azimuth);
    const el = THREE.MathUtils.degToRad(t.sun.elevation);
    const sunDir = new THREE.Vector3(
      Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)
    ).normalize();
    this.sunDir = sunDir;

    const sun = new THREE.DirectionalLight(t.sun.color, t.sun.intensity);
    sun.position.copy(sunDir).multiplyScalar(260);
    sun.target.position.set(0, 0, 0);
    this.scene.add(sun.target);
    if (this.tier.shadows) {
      sun.castShadow = true;
      const S = this.tier.shadowSize;
      sun.shadow.mapSize.set(S, S);
      const d = this.tier.shadowRange || 120;
      sun.shadow.camera.left = -d; sun.shadow.camera.right = d;
      sun.shadow.camera.top = d; sun.shadow.camera.bottom = -d;
      sun.shadow.camera.near = 20; sun.shadow.camera.far = 620;
      sun.shadow.bias = -0.0012;
      sun.shadow.normalBias = 0.035;
    }
    this.scene.add(sun);
    this.sun = sun;

    const hemi = new THREE.HemisphereLight(t.ambient.sky, t.ambient.ground, t.ambient.intensity);
    this.scene.add(hemi);
    this.hemi = hemi;

    // Night circuits are floodlit, exactly like a real night race: the racing
    // surface is brightly lit from high up while the surroundings stay dark.
    // Without this the track reads as a black void, because a night sky
    // contributes almost no ambient energy.
    if (t.floodlit) {
      const flood = new THREE.DirectionalLight(t.floodColor || 0xf2f6ff, t.floodIntensity || 2.6);
      flood.position.set(60, 320, 40);
      flood.target.position.set(0, 0, 0);
      this.scene.add(flood.target);
      this.scene.add(flood);
      this.flood = flood;
      this.floodTracks = true;
    }

    // ---- sky + fog ----
    this.sky = makeSky(t, sunDir);
    this.scene.add(this.sky);
    this._buildEnvironment(t);
    this.scene.fog = new THREE.Fog(t.fog.color, t.fog.near, Math.min(t.fog.far, this.tier.drawDistance * 1.5));

    // ---- road ----
    const roadMat = this.assets.surface(t.road, {
      repeat: 1, roughness: 0.86, metalness: t.road === 'metal_panel' ? 0.55 : 0.03,
      color: t.roadTint, normalScale: 0.75,
    });
    const roadGeo = buildRibbon(path, [
      { lat: (c) => -c.width, dy: bumpY, u: (c) => -c.width / 5 },
      { lat: (c) => -c.width * 0.5, dy: bumpY, u: (c) => -c.width * 0.5 / 5 },
      { lat: 0, dy: bumpY, u: 0 },
      { lat: (c) => c.width * 0.5, dy: bumpY, u: (c) => c.width * 0.5 / 5 },
      { lat: (c) => c.width, dy: bumpY, u: (c) => c.width / 5 },
    ], { vScale: 5 });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.receiveShadow = this.tier.shadows;
    road.matrixAutoUpdate = false;
    this.group.add(road);
    this.roadMesh = road;

    // ---- kerbs ----
    const kerbMat = new THREE.MeshStandardMaterial({
      map: kerbTexture(), roughness: 0.6, metalness: 0.0,
    });
    kerbMat.map.repeat.set(1, 1);
    const kerbGeos = [];
    for (const s of [-1, 1]) {
      kerbGeos.push(buildRibbon(path, [
        { lat: (c) => s * c.width, dy: (c) => bumpY(c), u: 0 },
        { lat: (c) => s * (c.width + KERB_W * 0.35), dy: (c) => bumpY(c) + 0.07, u: 0.5 },
        { lat: (c) => s * (c.width + KERB_W), dy: (c) => bumpY(c) + 0.05, u: 1 },
      ], { vScale: 2.4 }));
    }
    const kerb = new THREE.Mesh(mergeGeos(kerbGeos), kerbMat);
    kerb.receiveShadow = this.tier.shadows;
    kerb.matrixAutoUpdate = false;
    this.group.add(kerb);

    // ---- run-off ----
    const offMat = this.assets.surface(t.offroad, {
      repeat: 1, roughness: 0.97, metalness: 0.0, color: t.terrainTint, normalScale: 1.1,
    });
    const offGeos = [];
    for (const s of [-1, 1]) {
      offGeos.push(buildRibbon(path, [
        { lat: (c) => s * (c.width + KERB_W), dy: (c) => bumpY(c) + 0.05, u: 0 },
        { lat: (c) => s * (c.width + KERB_W + RUNOFF_W * 0.5), dy: (c) => bumpY(c) * 0.6 - 0.12, u: 0.4 },
        { lat: (c) => s * (c.width + WALL_OFF), dy: (c) => bumpY(c) * 0.3 - 0.22, u: 0.9 },
      ], { vScale: 6 }));
    }
    const runoff = new THREE.Mesh(mergeGeos(offGeos), offMat);
    runoff.receiveShadow = this.tier.shadows;
    runoff.matrixAutoUpdate = false;
    this.group.add(runoff);

    // ---- terrain skirt ----
    // Band offsets past the barrier and the drop at each one. Props reuse the
    // exact same profile + noise so nothing floats or sinks into a hillside.
    //
    // The skirt has to be clamped to how close the circuit comes to itself.
    // A fixed 190 m skirt sheets straight across the neighbouring leg on a
    // tight layout — Silicon Valley's legs pass within 31 m — which renders as
    // a wall of terrain flying over the road. Measure the real clearance and
    // stop each side a little short of the halfway line.
    const clearance = this._selfClearance(path);
    const reach = THREE.MathUtils.clamp(clearance * 0.42, 18, 190);
    const SHAPE = [0, 0.02, 0.07, 0.18, 0.33, 0.58, 1.0];
    const BANDS = SHAPE.map((f) => f * reach);
    const BAND_DY = [-0.3, -1.4, -2.5, -3.6, -4.7, -5.8, -7.0]
      .map((d) => d * THREE.MathUtils.clamp(reach / 190, 0.35, 1));
    const terrainNoise = (x, z, laneIdx, lat) => {
      const far = Math.max(0, Math.abs(lat) - WALL_OFF - 8);
      const amp = Math.min(1, far / 34) * 16;
      return (fbm(x * 0.006, z * 0.006, 4) - 0.5) * amp
           + (fbm(x * 0.03, z * 0.03, 2) - 0.5) * Math.min(1, far / 12) * 1.6;
    };
    const bandDrop = (beyond) => {
      for (let i = 0; i < BANDS.length - 1; i++) {
        if (beyond <= BANDS[i + 1]) {
          const f = (beyond - BANDS[i]) / (BANDS[i + 1] - BANDS[i]);
          return BAND_DY[i] + (BAND_DY[i + 1] - BAND_DY[i]) * Math.max(0, f);
        }
      }
      return BAND_DY[BAND_DY.length - 1];
    };
    this.groundY = (x, z, lat, baseY) => {
      const beyond = Math.abs(lat) - WALL_OFF;
      if (beyond <= 0 || t.void) return baseY;
      return baseY + bandDrop(beyond) + terrainNoise(x, z, 0, lat);
    };

    if (!t.void) {
      const terMat = this.assets.surface(t.terrain, {
        repeat: 1, roughness: 0.98, metalness: 0, color: t.terrainTint, normalScale: 1.2,
      });
      const noise = terrainNoise;
      const bands = BANDS.map((b) => WALL_OFF + b);
      const terGeos = [];
      for (const s of [-1, 1]) {
        const side = bands.map((b, k) => ({
          lat: (c) => s * (c.width + b),
          dy: () => BAND_DY[k],
          u: (b) / 14 * s,
        }));
        terGeos.push(buildRibbon(path, s < 0 ? side.slice().reverse() : side,
          { vScale: 14, step: 2, yNoise: noise }));
      }
      const terrain = new THREE.Mesh(mergeGeos(terGeos), terMat);
      terrain.receiveShadow = this.tier.shadows;
      terrain.matrixAutoUpdate = false;
      this.group.add(terrain);
    }

    // ---- barrier walls ----
    const wallMat = this.assets.surface(t.wall, {
      repeat: 1, roughness: 0.8, metalness: t.wall === 'metal_panel' ? 0.6 : 0.05,
      color: 0xffffff, normalScale: 1.0,
      emissive: t.wallEmissive || 0x000000,
      emissiveIntensity: t.wallEmissiveIntensity || 0,
    });
    const wallH = 2.3;
    const wallGeos = [];
    for (const s of [-1, 1]) {
      wallGeos.push(buildWall(path, (c) => s * (c.width + WALL_OFF), wallH,
        { sign: s, vScale: 2.6 }));
    }
    const walls = new THREE.Mesh(mergeGeos(wallGeos), wallMat);
    walls.material.side = THREE.DoubleSide;
    walls.castShadow = !!this.tier.richShadows;
    walls.receiveShadow = this.tier.shadows;
    walls.matrixAutoUpdate = false;
    this.group.add(walls);

    // A thin emissive strip along the wall top sells the "modern circuit" look.
    const trimGeos = [];
    for (const s of [-1, 1]) {
      trimGeos.push(buildRibbon(path, [
        { lat: (c) => s * (c.width + WALL_OFF - 0.02), dy: wallH + 0.10, u: 0 },
        { lat: (c) => s * (c.width + WALL_OFF - 0.02), dy: wallH + 0.34, u: 1 },
      ], { vScale: 4 }));
    }
    const trim = new THREE.Mesh(mergeGeos(trimGeos), new THREE.MeshBasicMaterial({
      color: t.wallEmissive || 0x9fd8ff, side: THREE.DoubleSide, fog: true,
      toneMapped: false,
    }));
    trim.matrixAutoUpdate = false;
    this.group.add(trim);

    // ---- start / finish line ----
    this.group.add(this.buildStartLine(path, bumpY));

    // ---- water / lava plane ----
    if (t.water || t.lava) {
      const cfg = t.water || t.lava;
      const geo = new THREE.PlaneGeometry(5000, 5000, 1, 1);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({
        color: cfg.color,
        roughness: t.lava ? 0.62 : 0.12,
        metalness: t.lava ? 0.0 : 0.35,
        emissive: t.lava ? new THREE.Color(cfg.color) : new THREE.Color(0x000000),
        emissiveIntensity: t.lava ? 1.35 : 0,
      });
      const plane = new THREE.Mesh(geo, mat);
      plane.position.y = cfg.level;
      this.group.add(plane);
      this.liquid = plane;
    }

    // ---- scenery ----
    for (const m of scatterProps(path, t, this.tier, rng, this.groundY)) this.group.add(m);

    return path;
  }

  /**
   * Smallest gap between two different parts of the lap, in metres, measured
   * between the outer edges of the barriers. Used to size the terrain skirt so
   * it cannot overlap the neighbouring leg.
   */
  _selfClearance(path) {
    const N = path.N;
    const skip = 60;
    let best = Infinity;
    for (let i = 0; i < N; i += 3) {
      for (let j = i + skip; j < N - (i < skip ? skip - i : 0); j += 3) {
        const a = path.pos[i], b = path.pos[j];
        // A big height difference is a flyover, not a clash.
        if (Math.abs(a.y - b.y) > 9) continue;
        const d = Math.hypot(a.x - b.x, a.z - b.z)
          - (path.width[i] + path.width[j] + 2 * WALL_OFF);
        if (d < best) best = d;
      }
    }
    return isFinite(best) ? Math.max(best, 0) : 190;
  }

  /**
   * Pre-filter the sky into an environment map.
   *
   * Without one, a surface facing away from the single directional light is lit
   * only by the hemisphere term, which on a low-sun or night circuit means it
   * renders as a black void. An env map gives every material real ambient
   * reflection, which both fixes the blackness and is what makes the metal
   * surfaces read as metal. Generated once per track during the loading
   * screen, so it never costs a frame in-race.
   */
  _buildEnvironment(theme) {
    if (!this.renderer) return;
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileEquirectangularShader();
      const skyScene = new THREE.Scene();
      // A copy of the sky dome, scaled to sit inside the capture camera.
      const dome = this.sky.clone();
      dome.material = this.sky.material.clone();
      dome.scale.setScalar(80);
      dome.position.set(0, 0, 0);
      dome.matrixAutoUpdate = true;
      skyScene.add(dome);
      const rt = pmrem.fromScene(skyScene, 0.04, 1, 400);
      this.envMap = rt.texture;
      this.scene.environment = this.envMap;
      // Night themes have almost no sky energy, so lean on the env map less
      // there and let the emissive trackside lighting carry the scene.
      this.scene.environmentIntensity = theme.night ? 0.55 : 0.85;
      dome.material.dispose();
      pmrem.dispose();
    } catch (e) {
      console.warn('[world] env map unavailable:', e && e.message);
    }
  }

  buildStartLine(path, bumpY) {
    const set = this.assets.tex.checker;
    const map = set.map.clone(); map.needsUpdate = true;
    map.repeat.set(6, 1);
    const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.7, metalness: 0 });
    const i = 0;
    const w = path.width[i];
    const g = buildRibbon(path, [
      { lat: -w, dy: (c) => bumpY(c) + 0.012, u: 0 },
      { lat: w, dy: (c) => bumpY(c) + 0.012, u: 1 },
    ], { vScale: 1 });
    // Keep only the two rows around the start line.
    const mesh = new THREE.Mesh(sliceRibbon(g, 2, path.N, 0, 3), mat);
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 1;
    return mesh;
  }

  /**
   * Surface height at a track coordinate.
   * The road vertices are laid down at `p + right * lateral`, and `right` is
   * tilted by the banking — so off the centreline the surface is
   * `p.y + lateral * right.y`. Ignoring that term is what made karts hover
   * over banked sections.
   */
  surfaceY(frame, u, lateral = 0) {
    return frame.p.y + lateral * frame.right.y + (this.bumpAt ? this.bumpAt(u) : 0);
  }

  update(dt, focus, elapsed, camera) {
    if (this.sky) {
      this.sky.material.uniforms.uTime.value = elapsed;
      // The dome is small and rides with the camera: depth testing is off, so
      // it always paints the background without ever hitting the far plane.
      if (camera) { this.sky.position.copy(camera.position); this.sky.updateMatrix(); }
    }
    if (this.liquid) this.liquid.position.x = focus.x, this.liquid.position.z = focus.z;
    // Keep the shadow frustum tight around the action instead of the whole map.
    if (this.flood) {
      this.flood.position.set(focus.x + 60, focus.y + 320, focus.z + 40);
      this.flood.target.position.copy(focus);
      this.flood.target.updateMatrixWorld();
    }
    if (this.sun && this.sun.castShadow) {
      this.sun.position.copy(focus).addScaledVector(this.sunDir, 200);
      this.sun.target.position.copy(focus);
      this.sun.target.updateMatrixWorld();
    }
  }
}

/* ---------------- helpers ---------------- */

function sliceRibbon(geo, cols, rows, startRow, rowCount) {
  const idx = [];
  for (let r = startRow; r < startRow + rowCount; r++) {
    const r0 = r % rows, r1 = (r + 1) % rows;
    for (let c = 0; c < cols - 1; c++) {
      const a = r0 * cols + c, b = r0 * cols + c + 1;
      const d = r1 * cols + c, e = r1 * cols + c + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  const out = geo.clone();
  out.setIndex(idx);
  out.computeBoundingSphere();
  return out;
}

let _kerbTex = null;
function kerbTexture() {
  if (_kerbTex) return _kerbTex.clone();
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f2f2f2'; ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#d8281c'; ctx.fillRect(0, 0, 64, 32);
  // Subtle grime so it doesn't look like plastic.
  const img = ctx.getImageData(0, 0, 64, 64);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = 0.88 + Math.random() * 0.24;
    img.data[i] *= n; img.data[i + 1] *= n; img.data[i + 2] *= n;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  _kerbTex = t;
  return t.clone();
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
