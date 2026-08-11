import * as THREE from 'three';
import { roundedBox, paint, mergeGeos } from '../world/geometry.js';

/* ============================================================
   Pickups, weapons and projectiles.
   Item odds are position-weighted: the leader mostly gets
   defensive kit, the tail gets the big guns.
   ============================================================ */

export const ITEMS = {
  boost:   { name: 'Turbo',    color: '#ffd23c', glyph: '⏩' },
  missile: { name: 'Seeker',   color: '#ff5a3c', glyph: '➤'  },
  bomb:    { name: 'Mine',     color: '#9aa2b1', glyph: '◉'  },
  shield:  { name: 'Shield',   color: '#8fe8ff', glyph: '◇'  },
  bolt:    { name: 'Bolts',    color: '#b160ff', glyph: '❖'  },
  quake:   { name: 'Shockwave',color: '#ff2e88', glyph: '≈'  },
};

/** [item, weight] tables from 1st place (index 0) to last. */
const TABLES = [
  [['shield', 4], ['bomb', 4], ['boost', 2]],
  [['shield', 3], ['bomb', 3], ['boost', 3], ['missile', 2]],
  [['boost', 3], ['missile', 4], ['bomb', 2], ['shield', 2], ['bolt', 1]],
  [['missile', 4], ['boost', 3], ['bolt', 3], ['quake', 1], ['shield', 1]],
  [['missile', 3], ['bolt', 4], ['quake', 3], ['boost', 3]],
];

export function rollItem(place, fieldSize, rng = Math.random) {
  const t = fieldSize <= 1 ? 0 : Math.min(TABLES.length - 1,
    Math.floor(((place - 1) / (fieldSize - 1)) * TABLES.length));
  const table = TABLES[t];
  let total = 0;
  for (const [, w] of table) total += w;
  let r = rng() * total;
  for (const [id, w] of table) { r -= w; if (r <= 0) return id; }
  return table[0][0];
}

export class ItemSystem {
  constructor(scene, path, world, tier) {
    this.scene = scene;
    this.path = path;
    this.world = world;
    this.tier = tier;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.boxes = [];
    this.pads = [];
    this.cans = [];
    this.projectiles = [];
    this.mines = [];
    this.effects = [];
    this.events = [];        // consumed by the HUD / audio each frame

    this._buildMaterials();
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
    });
    this.scene.remove(this.group);
  }

  _buildMaterials() {
    this.matBox = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.15, metalness: 0.1,
      transparent: true, opacity: 0.72,
      emissive: 0x39d0ff, emissiveIntensity: 0.55,
    });
    this.matBoxCore = new THREE.MeshBasicMaterial({
      color: 0xffe27a, toneMapped: false,
    });
    this.matPad = new THREE.MeshBasicMaterial({
      map: padTexture(), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
    });
    this.matCan = new THREE.MeshStandardMaterial({
      color: 0x39d0ff, emissive: 0x39d0ff, emissiveIntensity: 1.2,
      roughness: 0.3, metalness: 0.4,
    });
    this.matMissile = new THREE.MeshStandardMaterial({
      color: 0xff5a3c, emissive: 0xff5a3c, emissiveIntensity: 1.0, roughness: 0.4, metalness: 0.3,
    });
    this.matMine = new THREE.MeshStandardMaterial({
      color: 0x2a2f3a, emissive: 0xff2e88, emissiveIntensity: 0.5, roughness: 0.6, metalness: 0.4,
    });
    this.matBolt = new THREE.MeshStandardMaterial({
      color: 0xb160ff, emissive: 0xb160ff, emissiveIntensity: 1.1, roughness: 0.3, metalness: 0.2,
    });
  }

  /** Place item boxes, boost pads and nitro cans from the track definition. */
  populate(def) {
    const path = this.path;
    const boxGeo = roundedBox(1.5, 1.5, 1.5, 0.28, 1);
    const coreGeo = new THREE.IcosahedronGeometry(0.42, 0);

    for (const u of def.items || []) {
      const s = u * path.N;
      const fr = path.frameAt(s);
      const n = 5;
      for (let k = 0; k < n; k++) {
        const lat = ((k - (n - 1) / 2) / ((n - 1) / 2)) * (fr.width * 0.62);
        const p = fr.p.clone().addScaledVector(fr.right, lat);
        p.y = this.world.surfaceY(fr, u, lat) + 1.5;
        const m = new THREE.Mesh(boxGeo, this.matBox);
        const core = new THREE.Mesh(coreGeo, this.matBoxCore);
        m.add(core);
        m.position.copy(p);
        this.group.add(m);
        this.boxes.push({ mesh: m, pos: p.clone(), cooldown: 0, phase: Math.random() * 6.28 });
      }
    }

    const padGeo = new THREE.PlaneGeometry(5.4, 9);
    padGeo.rotateX(-Math.PI / 2);
    for (const b of def.boosts || []) {
      const s = b.u * path.N;
      const fr = path.frameAt(s);
      const p = fr.p.clone().addScaledVector(fr.right, b.lat || 0);
      p.y = this.world.surfaceY(fr, b.u, b.lat || 0) + 0.03;
      const m = new THREE.Mesh(padGeo, this.matPad);
      m.position.copy(p);
      // +PI so the chevrons point the way the kart travels.
      m.rotation.y = Math.atan2(fr.fwd.x, fr.fwd.z) + Math.PI;
      m.renderOrder = 3;
      this.group.add(m);
      this.pads.push({ mesh: m, pos: p.clone(), fwd: fr.fwd.clone(), half: 4.5, halfW: 2.7 });
    }

    const canGeo = new THREE.CapsuleGeometry(0.42, 0.7, 4, 10);
    for (const c of def.nitro || []) {
      const s = c.u * path.N;
      const fr = path.frameAt(s);
      const p = fr.p.clone().addScaledVector(fr.right, c.lat || 0);
      p.y = this.world.surfaceY(fr, c.u, c.lat || 0) + 1.2;
      const m = new THREE.Mesh(canGeo, this.matCan);
      m.position.copy(p);
      this.group.add(m);
      this.cans.push({ mesh: m, pos: p.clone(), cooldown: 0, phase: Math.random() * 6.28 });
    }
  }

  /* ---------------- firing ---------------- */

  use(kart, karts) {
    if (!kart.item) return;
    const id = kart.item;
    if (--kart.itemCount <= 0) kart.item = null;

    switch (id) {
      case 'boost':
        kart.boost(1.12, 1.5);
        this.events.push({ type: 'boost', kart });
        break;
      case 'shield':
        kart.shieldTime = 7.0;
        this.events.push({ type: 'shield', kart });
        break;
      case 'missile':
        this.spawnMissile(kart, karts);
        break;
      case 'bomb':
        this.spawnMine(kart);
        break;
      case 'bolt':
        this.spawnBolts(kart);
        break;
      case 'quake':
        this.shockwave(kart, karts);
        break;
    }
  }

  spawnMissile(owner, karts) {
    // Target the nearest kart ahead on track order.
    let target = null, bestGap = Infinity;
    for (const k of karts) {
      if (k === owner || k.finished) continue;
      const gap = k.progress - owner.progress;
      if (gap > 2 && gap < bestGap) { bestGap = gap; target = k; }
    }
    const geo = new THREE.ConeGeometry(0.32, 1.35, 10);
    geo.rotateX(Math.PI / 2);
    const m = new THREE.Mesh(geo, this.matMissile);
    const f = owner.forward();
    m.position.copy(owner.pos).addScaledVector(f, 2.4);
    m.position.y += 0.7;
    this.group.add(m);
    this.projectiles.push({
      kind: 'missile', mesh: m, owner, target,
      pos: m.position.clone(), vel: f.clone().multiplyScalar(Math.max(owner.speed, 12) + 16),
      life: 8, s: owner.s, homing: 4.2,
    });
    this.events.push({ type: 'fire', kart: owner });
  }

  spawnBolts(owner) {
    const f = owner.forward();
    for (let i = -1; i <= 1; i++) {
      const geo = new THREE.IcosahedronGeometry(0.42, 0);
      const m = new THREE.Mesh(geo, this.matBolt);
      const dir = f.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), i * 0.17);
      m.position.copy(owner.pos).addScaledVector(dir, 2.2);
      m.position.y += 0.6;
      this.group.add(m);
      this.projectiles.push({
        kind: 'bolt', mesh: m, owner, target: null,
        pos: m.position.clone(), vel: dir.multiplyScalar(Math.max(owner.speed, 10) + 26),
        life: 3.2, homing: 0,
      });
    }
    this.events.push({ type: 'fire', kart: owner });
  }

  spawnMine(owner) {
    const f = owner.forward();
    const geo = new THREE.IcosahedronGeometry(0.55, 0);
    const m = new THREE.Mesh(geo, this.matMine);
    m.position.copy(owner.pos).addScaledVector(f, -3.2);
    m.position.y += 0.45;
    this.group.add(m);
    this.mines.push({ mesh: m, owner, pos: m.position.clone(), arm: 0.7, life: 26 });
    this.events.push({ type: 'drop', kart: owner });
  }

  shockwave(owner, karts) {
    for (const k of karts) {
      if (k === owner) continue;
      if (k.progress > owner.progress) k.spinOut(1.1);
    }
    this.spawnRing(owner.pos, 0xff2e88, 34);
    this.events.push({ type: 'quake', kart: owner });
  }

  /* ---------------- update ---------------- */

  update(dt, karts, elapsed) {
    const path = this.path, world = this.world;

    // Pickups.
    for (const b of this.boxes) {
      if (b.cooldown > 0) {
        b.cooldown -= dt;
        b.mesh.visible = b.cooldown <= 0;
        if (b.cooldown > 0) continue;
      }
      b.mesh.rotation.y += dt * 1.6;
      b.mesh.rotation.x += dt * 0.9;
      b.mesh.position.y = b.pos.y + Math.sin(elapsed * 2.2 + b.phase) * 0.22;
      for (const k of karts) {
        if (k.finished) continue;
        if (k.pos.distanceToSquared(b.mesh.position) < 6.0) {
          if (!k.item) {
            k.item = rollItem(k.place, karts.length);
            k.itemCount = k.item === 'bolt' ? 3 : 1;
            k.itemRolling = 0.6;
            this.events.push({ type: 'pickup', kart: k });
          }
          b.cooldown = 4.0;
          b.mesh.visible = false;
          break;
        }
      }
    }

    for (const c of this.cans) {
      if (c.cooldown > 0) {
        c.cooldown -= dt;
        c.mesh.visible = c.cooldown <= 0;
        if (c.cooldown > 0) continue;
      }
      c.mesh.rotation.y += dt * 2.4;
      c.mesh.position.y = c.pos.y + Math.sin(elapsed * 3 + c.phase) * 0.18;
      for (const k of karts) {
        if (k.pos.distanceToSquared(c.mesh.position) < 5.0) {
          k.addNitro(0.34);
          c.cooldown = 6;
          c.mesh.visible = false;
          this.events.push({ type: 'nitro', kart: k });
          break;
        }
      }
    }

    for (const p of this.pads) {
      p.mesh.material.opacity = 0.55 + 0.25 * Math.sin(elapsed * 5);
      for (const k of karts) {
        const d = k.pos.clone().sub(p.pos);
        if (Math.abs(d.dot(p.fwd)) < p.half && d.length() < 6.5) {
          k.boost(1.05, 1.05);
          k.addNitro(0.06);
        }
      }
    }

    // Projectiles.
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;

      if (pr.kind === 'missile') {
        // Steer toward the target, but stay glued to the track ribbon so it
        // follows corners instead of flying off into the scenery.
        const loc = path.locate(pr.pos, Math.floor(pr.s ?? 0), 40);
        pr.s = loc.s;
        const ahead = path.frameAt(loc.s + 7);
        let want = ahead.p.clone().sub(pr.pos).setY(0).normalize();
        if (pr.target && !pr.target.finished) {
          const toT = pr.target.pos.clone().sub(pr.pos).setY(0);
          if (toT.length() < 45) want.lerp(toT.normalize(), 0.6);
        }
        const cur = pr.vel.clone().setY(0).normalize();
        const blend = cur.lerp(want, Math.min(1, pr.homing * dt)).normalize();
        const spd = Math.min(58, pr.vel.length() + 22 * dt);
        pr.vel.copy(blend.multiplyScalar(spd));
        const fr2 = path.frameAt(loc.s);
        pr.pos.y += ((world.surfaceY(fr2, (loc.s / path.N), loc.lateral) + 0.85) - pr.pos.y) * Math.min(1, 8 * dt);
      }

      pr.pos.addScaledVector(pr.vel, dt);
      pr.mesh.position.copy(pr.pos);
      if (pr.kind === 'missile') pr.mesh.lookAt(pr.pos.clone().add(pr.vel));
      else pr.mesh.rotation.y += dt * 12;

      let hit = false;
      for (const k of karts) {
        if (k === pr.owner || k.finished) continue;
        if (k.pos.distanceToSquared(pr.pos) < 5.4) {
          if (k.spinOut(pr.kind === 'missile' ? 1.6 : 1.1)) {
            this.events.push({ type: 'hit', kart: k, by: pr.owner });
          } else {
            this.events.push({ type: 'blocked', kart: k });
          }
          hit = true;
          break;
        }
      }
      if (hit || pr.life <= 0) {
        this.spawnRing(pr.pos, pr.kind === 'missile' ? 0xff7a3c : 0xb160ff, 9);
        this.group.remove(pr.mesh);
        pr.mesh.geometry.dispose();
        this.projectiles.splice(i, 1);
      }
    }

    // Mines.
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const mn = this.mines[i];
      mn.arm -= dt; mn.life -= dt;
      mn.mesh.rotation.y += dt * 1.4;
      mn.mesh.position.y = mn.pos.y + Math.sin(elapsed * 4) * 0.08;
      let boom = mn.life <= 0;
      if (mn.arm <= 0) {
        for (const k of karts) {
          if (k.pos.distanceToSquared(mn.pos) < 6.5) {
            if (k.spinOut(1.4)) this.events.push({ type: 'hit', kart: k, by: mn.owner });
            boom = true;
            break;
          }
        }
      }
      if (boom) {
        this.spawnRing(mn.pos, 0xff2e88, 11);
        this.group.remove(mn.mesh);
        mn.mesh.geometry.dispose();
        this.mines.splice(i, 1);
      }
    }

    // Expanding rings (cheap, additive, no particle system needed).
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.t += dt;
      const k = e.t / e.dur;
      if (k >= 1) {
        this.group.remove(e.mesh);
        e.mesh.geometry.dispose(); e.mesh.material.dispose();
        this.effects.splice(i, 1);
        continue;
      }
      const s = 1 + k * e.size;
      e.mesh.scale.set(s, s, s);
      e.mesh.material.opacity = (1 - k) * 0.8;
    }
  }

  spawnRing(pos, color, size) {
    if (this.effects.length > 24) return;
    const geo = new THREE.RingGeometry(0.8, 1.15, 20);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.8, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(pos); m.position.y += 0.4;
    this.group.add(m);
    this.effects.push({ mesh: m, t: 0, dur: 0.55, size });
  }

  drainEvents() { const e = this.events; this.events = []; return e; }
}

let _padTex = null;
function padTexture() {
  if (_padTex) return _padTex;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 256);
  for (let i = 0; i < 3; i++) {
    const y = 40 + i * 74;
    const g = ctx.createLinearGradient(0, y - 34, 0, y + 34);
    g.addColorStop(0, 'rgba(120,240,255,0)');
    g.addColorStop(0.5, 'rgba(160,250,255,0.95)');
    g.addColorStop(1, 'rgba(120,240,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(64, y - 40); ctx.lineTo(118, y + 22); ctx.lineTo(90, y + 22);
    ctx.lineTo(64, y - 4); ctx.lineTo(38, y + 22); ctx.lineTo(10, y + 22);
    ctx.closePath(); ctx.fill();
  }
  _padTex = new THREE.CanvasTexture(c);
  _padTex.colorSpace = THREE.SRGBColorSpace;
  return _padTex;
}
