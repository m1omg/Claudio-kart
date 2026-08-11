import * as THREE from 'three';
import { Kart, CHARACTERS, SURFACES } from './kart.js';
import { AIDriver } from './ai.js';
import { ItemSystem } from './items.js';
import { Particles } from './particles.js';
import { mulberry32 } from '../world/path.js';
import { WALL_OFF } from '../world/world.js';

/* ============================================================
   Race — owns the karts, the camera and the race state machine.
   update(dt) is only ever called with the fixed timestep.
   ============================================================ */

const CAM_MODES = [
  { dist: 8.4, height: 3.5, look: 8, fov: 72, name: 'Chase' },
  { dist: 6.0, height: 2.6, look: 7, fov: 78, name: 'Close' },
  { dist: 0.4, height: 1.65, look: 12, fov: 82, name: 'Hood' },
];

export class Race {
  constructor(ctx, def, opts) {
    this.ctx = ctx;               // { scene, camera, assets, tier, world, path }
    this.def = def;
    this.opts = opts;             // { laps, fieldSize, difficulty, mode }
    this.rng = mulberry32(0xBADA55);

    const { scene, path, world, tier } = ctx;
    this.path = path;
    this.world = world;

    this.karts = [];
    this.ai = [];
    this.time = 0;
    this.state = 'countdown';     // countdown | racing | finished
    this.countdown = 3.6;
    this.finishOrder = [];
    this.messages = [];
    this.camShake = 0;
    this.camMode = 0;
    this.lookBehind = 0;

    this.items = new ItemSystem(scene, path, world, tier);
    this.items.populate(def);
    this.particles = new Particles(scene, tier.particleBudget);

    this._buildField();
    this._standings();          // so the HUD has an order before the first step

    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this._camInit = false;
    this.bestLap = loadBest(def.id);
  }

  dispose() {
    for (const k of this.karts) this.ctx.scene.remove(k.mesh);
    this.items.dispose();
    this.particles.dispose();
  }

  _buildField() {
    const n = this.opts.fieldSize;
    const chars = shuffle(CHARACTERS.slice(), this.rng).slice(0, n);
    // The player always drives the first character in the list.
    const playerChar = { ...CHARACTERS[this.opts.characterIndex ?? 0] };
    playerChar.stats = { ...playerChar.stats };
    const used = new Set([playerChar.id]);

    for (let i = 0; i < n; i++) {
      let ch;
      if (i === 0) ch = playerChar;
      else {
        const pick = chars.find((c) => !used.has(c.id)) || CHARACTERS[i % CHARACTERS.length];
        used.add(pick.id);
        ch = { ...pick, stats: { ...pick.stats } };
      }
      const kart = new Kart({
        character: ch, isPlayer: i === 0, index: i, tier: this.ctx.tier,
        name: i === 0 ? 'You' : ch.name,
      });

      // Staggered 2-wide grid behind the line.
      const row = Math.floor(i / 2), col = i % 2;
      const s = this.path.N - 2 - row * 2.6;
      const lat = (col === 0 ? -1 : 1) * this.path.width[0] * 0.42;
      kart.placeOnTrack(this.path, s, lat, this.world);
      kart.place = i + 1;
      kart.gridIndex = i;

      this.ctx.scene.add(kart.mesh);
      this.karts.push(kart);
      if (i === 0) this.player = kart;
      if (i > 0 || this.opts.autoPlayer) {
        const drv = new AIDriver(kart, this.path, this.opts.difficulty, this.rng);
        if (i === 0) this.playerAI = drv; else this.ai.push(drv);
      }
    }
  }

  /* ---------------- fixed-step simulation ---------------- */

  update(dt, playerCtl) {
    const running = this.state === 'racing';

    if (this.state === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) { this.state = 'racing'; this.messages.push('GO!'); }
    }
    if (running) this.time += dt;

    // --- controls ---
    let ctlPlayer = running ? playerCtl : { throttle: 0, steer: 0, drift: false, nitro: false };
    if (this.playerAI) {
      ctlPlayer = this.playerAI.update(dt, this.karts, this.player.progress, this.time);
      if (this.player.wantsItem) { this.player.wantsItem = false; this.items.use(this.player, this.karts); }
      if (!running) ctlPlayer = { throttle: 0, steer: 0, drift: false, nitro: false };
    }

    for (let i = 0; i < this.karts.length; i++) {
      const k = this.karts[i];
      let ctl;
      if (k.isPlayer) ctl = ctlPlayer;
      else {
        const drv = this.ai[i - 1];
        ctl = drv.update(dt, this.karts, this.player.progress, this.time);
        if (!running) ctl = { throttle: 0, steer: 0, drift: false, nitro: false };
        if (k.wantsItem) { k.wantsItem = false; this.items.use(k, this.karts); }
      }
      if (k.respawnRequest) { k.respawnRequest = false; k.respawn(this.path, this.world); }
      k.step(dt, ctl, this.path, this.world, this.time, running || this.state === 'finished');
    }

    this._collide(dt);
    this.items.update(dt, this.karts, this.time);
    this._standings();
    this._lapEvents();

    if (this.state !== 'finished' && this.player.finished) {
      // Let the AI finish, but hand control back to the UI immediately.
      this.state = 'finished';
    }
  }

  _collide(dt) {
    const n = this.karts.length;
    const d = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = this.karts[i], b = this.karts[j];
        d.subVectors(b.pos, a.pos); d.y = 0;
        const dist = d.length();
        const minD = 2.7;
        if (dist > minD || dist < 1e-4) continue;
        d.multiplyScalar(1 / dist);
        const overlap = (minD - dist) * 0.5;
        a.pos.addScaledVector(d, -overlap);
        b.pos.addScaledVector(d, overlap);

        // Exchange a little momentum along the contact normal.
        const va = a.vel.dot(d), vb = b.vel.dot(d);
        if (va - vb > 0) {
          const imp = (va - vb) * 0.55;
          a.vel.addScaledVector(d, -imp);
          b.vel.addScaledVector(d, imp);
          if (Math.abs(imp) > 3) {
            this.bump = 1;
            if (a.isPlayer || b.isPlayer) this.camShake = Math.min(1, Math.abs(imp) / 12);
          }
        }
      }
    }
  }

  _standings() {
    const sorted = this.karts.slice().sort((x, y) => {
      if (x.finished !== y.finished) return x.finished ? -1 : 1;
      if (x.finished && y.finished) return x.finishTime - y.finishTime;
      return y.progress - x.progress;
    });
    for (let i = 0; i < sorted.length; i++) sorted[i].place = i + 1;
    this.order = sorted;
  }

  _lapEvents() {
    const total = this.opts.laps;
    for (const k of this.karts) {
      if (!k.justCrossedLine) continue;
      k.justCrossedLine = false;
      const last = k.lapTimes[k.lapTimes.length - 1];
      if (k.isPlayer) {
        if (last && (!this.bestLap || last < this.bestLap)) {
          this.bestLap = last;
          saveBest(this.def.id, last);
          this.messages.push('NEW BEST LAP');
        } else if (k.lap < total) {
          this.messages.push(k.lap === total - 1 ? 'FINAL LAP' : `LAP ${k.lap + 1}`);
        }
      }
      if (k.lap >= total && !k.finished) {
        k.finished = true;
        k.finishTime = this.time;
        this.finishOrder.push(k);
        if (k.isPlayer) this.messages.push('FINISH');
      }
    }
  }

  /* ---------------- per-frame presentation ---------------- */

  render(alpha, dt, camera, settings) {
    this.particles.setViewport(window.innerHeight, camera.fov * Math.PI / 180);
    for (const k of this.karts) k.render(alpha, dt);
    this._spawnFx(dt);
    this.particles.update(dt);
    this._camera(alpha, dt, camera, settings);
  }

  _spawnFx(dt) {
    const budget = this.ctx.tier.particleBudget;
    if (budget < 60) return;
    const tmpP = new THREE.Vector3(), tmpV = new THREE.Vector3();
    const col = new THREE.Color();

    for (const k of this.karts) {
      const isNear = k.isPlayer || k.pos.distanceToSquared(this.player.pos) < 90 * 90;
      if (!isNear) continue;
      const rate = k.isPlayer ? 1 : 0.5;
      const f = k.forward(), r = k.right();

      // Drift smoke from the rear tyres, tinted by charge level.
      if (k.drifting && k.grounded && Math.random() < rate * 0.9) {
        const lvlCol = [0xdcdcdc, 0x7fd8ff, 0xffa640, 0xd28bff][k.driftLevel];
        for (const side of [-1, 1]) {
          tmpP.copy(k.pos).addScaledVector(f, -1.1).addScaledVector(r, side * 1.0);
          tmpP.y += 0.25;
          tmpV.set((Math.random() - 0.5) * 2.4, 0.8 + Math.random(), (Math.random() - 0.5) * 2.4)
            .addScaledVector(f, -3);
          col.setHex(lvlCol);
          this.particles.emit(tmpP, tmpV, col, k.driftLevel ? 1.0 : 0.8, 0.7, { drag: 2.2, grav: 0.8 });
        }
      }

      // Boost / nitro flame trail.
      if ((k.boostTime > 0 || k.usingNitro) && Math.random() < rate) {
        tmpP.copy(k.pos).addScaledVector(f, -1.7); tmpP.y += 0.5;
        tmpV.copy(f).multiplyScalar(-9).add(new THREE.Vector3(
          (Math.random() - 0.5) * 2, Math.random() * 1.4, (Math.random() - 0.5) * 2));
        col.setHex(k.usingNitro ? 0x7fdcff : 0xffb43c);
        this.particles.emit(tmpP, tmpV, col, 0.7, 0.35, { drag: 3.2, grav: 1.4 });
      }

      // Dust when running wide onto the run-off.
      if (k.surface === 'runoff' && Math.abs(k.speed) > 6 && Math.random() < rate * 0.7) {
        tmpP.copy(k.pos).addScaledVector(f, -0.9); tmpP.y += 0.15;
        tmpV.set((Math.random() - 0.5) * 3, 1.2 + Math.random() * 1.4, (Math.random() - 0.5) * 3);
        col.set(this.world.theme.terrainTint || 0xbba97a);
        this.particles.emit(tmpP, tmpV, col, 0.9, 0.85, { drag: 1.6, grav: 1.0 });
      }

      // Landing puff.
      if (k.landImpact) {
        for (let i = 0; i < 6; i++) {
          tmpP.copy(k.pos); tmpP.y += 0.15;
          tmpV.set((Math.random() - 0.5) * 6, Math.random() * 2, (Math.random() - 0.5) * 6);
          col.setHex(0xd8d8d8);
          this.particles.emit(tmpP, tmpV, col, 0.85, 0.5, { drag: 2.4, grav: 1.2 });
        }
        if (k.isPlayer) this.camShake = Math.max(this.camShake, k.landImpact * 0.7);
        k.landImpact = 0;
      }
      if (k.wallHit) {
        if (k.isPlayer) this.camShake = Math.max(this.camShake, k.wallHit * 1.4);
        k.wallHit = 0;
      }
      if (k.miniTurbo) {
        if (k.isPlayer) this.camShake = Math.max(this.camShake, 0.25 + k.miniTurbo * 0.1);
        k.miniTurbo = 0;
      }
    }
  }

  _camera(alpha, dt, camera, settings) {
    const k = this.player;
    const mode = CAM_MODES[this.camMode];
    const kp = k.mesh.position;
    const yaw = k.mesh.rotation.y - (k.drifting ? -k.driftDir * 0.42 : 0);

    // Look-behind flips the rig 180 degrees smoothly.
    const behind = this.lookBehind;
    const camYaw = yaw + Math.PI * behind;

    const dir = new THREE.Vector3(Math.sin(camYaw), 0, Math.cos(camYaw));
    const speedT = THREE.MathUtils.clamp(Math.abs(k.speed) / 42, 0, 1.2);

    const want = new THREE.Vector3()
      .copy(kp)
      .addScaledVector(dir, -mode.dist * (1 + speedT * 0.14))
      .add(new THREE.Vector3(0, mode.height + speedT * 0.35, 0));

    // Never let the camera clip through the barriers or the ground.
    const loc = this.path.locate(want, k.trackIndex, 30);
    const limit = loc.frame.width + WALL_OFF + 3;
    if (Math.abs(loc.lateral) > limit) {
      want.addScaledVector(loc.frame.right, -(Math.abs(loc.lateral) - limit) * Math.sign(loc.lateral));
    }
    const minY = this.world.surfaceY(loc.frame, loc.s / this.path.N, loc.lateral) + 1.1;
    if (want.y < minY) want.y = minY;

    if (!this._camInit) { this.camPos.copy(want); this._camInit = true; }
    // Exponential smoothing — identical response at any frame rate.
    const lag = this.state === 'countdown' ? 6 : (mode.dist < 1 ? 22 : 7.5);
    const t = 1 - Math.exp(-lag * dt);
    this.camPos.lerp(want, t);

    const lookTarget = new THREE.Vector3()
      .copy(kp)
      .addScaledVector(dir, mode.look * (behind > 0.5 ? -0.4 : 1))
      .add(new THREE.Vector3(0, 1.25, 0));
    this.camLook.lerp(lookTarget, 1 - Math.exp(-11 * dt));

    camera.position.copy(this.camPos);

    // Shake decays exponentially; scaled by the user's preference.
    if (this.camShake > 0.001) {
      const amp = this.camShake * 0.42 * (settings.cameraShake ?? 1);
      camera.position.x += (Math.random() - 0.5) * amp;
      camera.position.y += (Math.random() - 0.5) * amp;
      camera.position.z += (Math.random() - 0.5) * amp;
      this.camShake *= Math.exp(-6 * dt);
    }
    camera.lookAt(this.camLook);

    // Roll must be applied in the camera's *local* frame after lookAt —
    // poking euler.z directly mixes with the pitch and tips the horizon over.
    const targetRoll = k.yawRate * 0.030 + k.bodyRoll * 0.22;
    this.camRoll = (this.camRoll || 0) + (targetRoll - (this.camRoll || 0)) * (1 - Math.exp(-6 * dt));
    camera.rotateZ(this.camRoll);

    // Speed FOV kick makes 40 m/s actually feel like 40 m/s.
    const boosting = k.boostTime > 0 || k.usingNitro;
    const targetFov = (settings.fov || mode.fov) + speedT * 9 + (boosting ? 7 : 0);
    camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-5 * dt));
    camera.updateProjectionMatrix();
  }

  cycleCamera() { this.camMode = (this.camMode + 1) % CAM_MODES.length; return CAM_MODES[this.camMode].name; }
  setLookBehind(on, dt) {
    this.lookBehind += ((on ? 1 : 0) - this.lookBehind) * (1 - Math.exp(-14 * dt));
  }

  useItem() { this.items.use(this.player, this.karts); }

  results() {
    const rows = this.order.map((k) => ({
      place: k.place, name: k.name, isPlayer: k.isPlayer,
      color: k.character.color,
      time: k.finished ? k.finishTime : null,
      best: k.lapTimes.length ? Math.min(...k.lapTimes) : null,
    }));
    return rows;
  }
}

function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function loadBest(id) {
  try { const v = localStorage.getItem('nitrorally.best.' + id); return v ? parseFloat(v) : null; }
  catch { return null; }
}
function saveBest(id, t) {
  try { localStorage.setItem('nitrorally.best.' + id, String(t)); } catch { /* ignore */ }
}
