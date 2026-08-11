import * as THREE from 'three';
import { roundedBox, paint, mergeGeos } from '../world/geometry.js';
import { KERB_W, RUNOFF_W, WALL_OFF } from '../world/world.js';

/* ============================================================
   Kart — arcade handling with a proper drift/mini-turbo loop.

   The whole simulation runs on a fixed 120 Hz step driven by an
   accumulator in main.js, so behaviour is byte-identical at 30,
   60, 120 or 144 Hz. Nothing here reads the wall clock.
   ============================================================ */

/* Drivers named for the silicon and the finishes. Colours are the
   familiar anodised/enclosure palette; stats are balanced so no pick
   is strictly better than another. */
export const CHARACTERS = [
  { id: 'ultra',     name: 'Ultra',     color: 0x2b2f36, accent: 0xf5f6f7, stats: { speed: 1.05, accel: 0.94, grip: 0.98 } },
  { id: 'max',       name: 'Max',       color: 0x6d4b8f, accent: 0xe8dcff, stats: { speed: 1.03, accel: 0.98, grip: 0.99 } },
  { id: 'pro',       name: 'Pro',       color: 0x3a4450, accent: 0xc9d1d9, stats: { speed: 1.01, accel: 1.01, grip: 1.01 } },
  { id: 'air',       name: 'Air',       color: 0x9fc4e8, accent: 0x1d2b3a, stats: { speed: 0.97, accel: 1.07, grip: 1.05 } },
  { id: 'studio',    name: 'Studio',    color: 0xb8bdc2, accent: 0x2a2e33, stats: { speed: 1.00, accel: 1.02, grip: 1.02 } },
  { id: 'mini',      name: 'Mini',      color: 0xe3e5e7, accent: 0x4a5058, stats: { speed: 0.98, accel: 1.05, grip: 1.06 } },
  { id: 'midnight',  name: 'Midnight',  color: 0x1b2430, accent: 0x7fd4ff, stats: { speed: 1.04, accel: 0.96, grip: 0.97 } },
  { id: 'starlight', name: 'Starlight', color: 0xf0e4d0, accent: 0x8a7a5e, stats: { speed: 1.00, accel: 1.00, grip: 1.03 } },
];

const P = {
  topSpeed: 41,            // m/s on tarmac
  reverseSpeed: 11,
  accelForce: 15.5,
  brakeForce: 26,
  rollDrag: 0.42,
  airDrag: 0.0092,
  maxYaw: 2.55,            // rad/s
  driftYawBoost: 1.62,
  gripLat: 9.5,
  gripLatDrift: 2.05,
  // Maximum lateral acceleration, m/s^2. Steering used to be limited only by
  // a fixed yaw rate, which at 40 m/s allowed ~70 m/s^2 — so every corner on
  // every circuit could be taken flat out and nothing in the game required
  // braking. Capping yaw by aLat/v is what gives corners a speed.
  aLatGrip: 17.0,
  aLatDrift: 21.5,
  gravity: 24,
  hopVel: 5.2,
  boostTop: 1.42,
  boostAccel: 2.3,
  nitroTop: 1.26,
  nitroAccel: 1.7,
  nitroDrain: 0.36,        // per second of use
  nitroMax: 1.0,
  kartRadius: 1.5,
};

export const SURFACES = {
  road:   { grip: 1.00, top: 1.00, drag: 0.0, shake: 0.0 },
  kerb:   { grip: 0.94, top: 0.98, drag: 0.6, shake: 1.0 },
  runoff: { grip: 0.62, top: 0.70, drag: 5.2, shake: 0.55 },
};

const WHEEL_R = 0.42;
/** [x, z] of each wheel hub: FL, FR, RL, RR. */
const WHEEL_POS = [[-0.92, 1.16], [0.92, 1.16], [-1.0, -1.06], [1.0, -1.06]];

export class Kart {
  constructor(opts) {
    this.character = opts.character;
    this.isPlayer = !!opts.isPlayer;
    this.name = opts.name || this.character.name;
    this.index = opts.index || 0;

    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.yawRate = 0;
    this.vy = 0;
    this.grounded = true;

    // Track-relative bookkeeping.
    this.trackIndex = 0;
    this.s = 0;
    this.lateral = 0;
    this.lap = 0;
    this.progress = 0;         // total metres travelled, used for ranking
    this.place = opts.index + 1 || 1;
    this.finished = false;
    this.finishTime = 0;
    this.lapTimes = [];
    this.lastLapStart = 0;
    this.checkpoint = 0;

    // Drift + boost state.
    this.drifting = false;
    this.driftDir = 0;
    this.driftCharge = 0;
    this.driftLevel = 0;
    this.boostTime = 0;
    this.boostPower = 1;
    this.nitro = 0.35;
    this.usingNitro = false;
    this.spinTime = 0;
    this.squashTime = 0;
    this.shieldTime = 0;
    this.item = null;
    this.itemCount = 0;
    this.itemRolling = 0;
    this.respawnTimer = 0;
    this.surface = 'road';
    this.speedKmh = 0;
    this.wheelSpin = 0;
    this.steerVisual = 0;
    this.bodyRoll = 0;
    this.bodyPitch = 0;

    // Render interpolation state.
    this.prevPos = new THREE.Vector3();
    this.prevYaw = 0;

    this.mesh = buildKartMesh(this.character, opts.tier);
    this.mesh.userData.kart = this;
  }

  get speed() {
    const f = this.forward();
    return this.vel.x * f.x + this.vel.z * f.z;
  }

  forward(out = new THREE.Vector3()) {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }
  /** True right = forward × up. Note this makes +yaw a LEFT turn. */
  right(out = new THREE.Vector3()) {
    return out.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
  }

  placeOnTrack(path, s, lateral, world) {
    const fr = path.frameAt(s);
    this.pos.copy(fr.p).addScaledVector(fr.right, lateral);
    this.pos.y = world.surfaceY(fr, (s / path.N), lateral);
    this.yaw = Math.atan2(fr.fwd.x, fr.fwd.z);
    this.s = s;
    this.trackIndex = Math.floor(s);
    this.lateral = lateral;
    this.prevPos.copy(this.pos);
    this.prevYaw = this.yaw;
    this.startS = s;
    this.progress = 0;
    this.vel.set(0, 0, 0);
  }

  /**
   * One fixed physics step.
   * @param {number} dt fixed timestep in seconds
   * @param {object} ctl { throttle, steer, drift, nitro }
   */
  step(dt, ctl, path, world, raceTime, running) {
    this.prevPos.copy(this.pos);
    this.prevYaw = this.yaw;

    const st = this.character.stats;

    // ---- spin-out / squash disable control ----
    if (this.spinTime > 0) {
      this.spinTime -= dt;
      this.yaw += 13 * dt;
      ctl = { throttle: 0, steer: 0, drift: false, nitro: false };
    }
    if (this.squashTime > 0) {
      this.squashTime -= dt;
      ctl = { throttle: 0, steer: 0, drift: false, nitro: false };
    }
    if (!running) ctl = { throttle: 0, steer: 0, drift: false, nitro: false };

    // ---- locate on track ----
    const loc = path.locate(this.pos, this.trackIndex, 26);
    this.trackIndex = loc.index;
    this.s = loc.s;
    this.lateral = loc.lateral;
    const fr = loc.frame;
    const u = (((loc.s / path.N) % 1) + 1) % 1;
    const groundY = world.surfaceY(fr, u, this.lateral);

    // ---- surface under the wheels ----
    const absLat = Math.abs(this.lateral);
    const w = fr.width;
    let surf = 'road';
    if (absLat > w + KERB_W) surf = 'runoff';
    else if (absLat > w) surf = 'kerb';
    this.surface = surf;
    const S = SURFACES[surf];

    // ---- longitudinal forces ----
    const f = this.forward();
    let speed = this.vel.x * f.x + this.vel.z * f.z;

    let topMul = S.top * st.speed * (st.speedBand || 1);
    let accelMul = st.accel;
    if (this.boostTime > 0) {
      this.boostTime -= dt;
      topMul *= P.boostTop * this.boostPower;
      accelMul *= P.boostAccel;
    }
    this.usingNitro = false;
    if (ctl.nitro && this.nitro > 0.001 && this.grounded && this.spinTime <= 0) {
      this.nitro = Math.max(0, this.nitro - P.nitroDrain * dt);
      this.usingNitro = true;
      topMul *= P.nitroTop;
      accelMul *= P.nitroAccel;
    }
    const topSpeed = P.topSpeed * topMul;

    let accel = 0;
    if (ctl.throttle > 0.01) {
      const head = Math.max(0, 1 - Math.max(0, speed) / topSpeed);
      accel = P.accelForce * accelMul * ctl.throttle * (0.35 + 0.65 * head);
    } else if (ctl.throttle < -0.01) {
      accel = speed > 0.6 ? -P.brakeForce * -ctl.throttle
        : -P.accelForce * 0.55 * -ctl.throttle * Math.max(0, 1 + speed / P.reverseSpeed);
    }
    if (!this.grounded) accel *= 0.18;

    // Drag: rolling + quadratic air + surface penalty.
    const dragA = (P.rollDrag + S.drag) * Math.sign(speed) + P.airDrag * speed * Math.abs(speed);
    speed += (accel - dragA) * dt;
    if (Math.abs(speed) < 0.05 && Math.abs(ctl.throttle) < 0.01) speed = 0;
    speed = THREE.MathUtils.clamp(speed, -P.reverseSpeed, topSpeed * 1.06);

    // ---- steering + drift ----
    const speedFrac = THREE.MathUtils.clamp(Math.abs(speed) / 9, 0, 1);
    const highSpeedTighten = 1 - 0.30 * THREE.MathUtils.clamp(Math.abs(speed) / P.topSpeed, 0, 1);
    let steer = ctl.steer;

    if (ctl.drift && this.grounded && Math.abs(speed) > 11) {
      if (!this.drifting && Math.abs(steer) > 0.25) {
        this.drifting = true;
        this.driftDir = Math.sign(steer);
        this.driftCharge = 0;
        this.hop = 0.28;
      }
    } else if (this.drifting) {
      this.releaseDrift();
    }

    let yawTarget;
    if (this.drifting) {
      // Inside the drift the kart always turns toward driftDir; the stick
      // modulates the angle rather than the direction (Mario-Kart style).
      const bias = 0.55 + 0.45 * THREE.MathUtils.clamp(steer * this.driftDir, -1, 1);
      yawTarget = this.driftDir * P.maxYaw * P.driftYawBoost * bias * speedFrac * highSpeedTighten;
      this.driftCharge += dt * (0.55 + 0.45 * Math.abs(bias));
      this.driftLevel = this.driftCharge > 2.6 ? 3 : this.driftCharge > 1.5 ? 2 : this.driftCharge > 0.75 ? 1 : 0;
    } else {
      yawTarget = steer * P.maxYaw * speedFrac * highSpeedTighten * st.grip;
      this.driftLevel = 0;
    }
    // Steering input is +1 for right, but +yaw rotates the nose to the left.
    yawTarget = -yawTarget;
    if (speed < -0.2) yawTarget = -yawTarget;

    // Grip limit: lateral acceleration is v * yawRate, so the achievable yaw
    // rate falls as speed rises. Drifting raises the ceiling, which is what
    // makes it worth doing through a tight corner.
    const aLatMax = (this.drifting ? P.aLatDrift : P.aLatGrip) * S.grip * st.grip;
    const absV = Math.abs(speed);
    if (absV > 4) {
      const wLimit = aLatMax / absV;
      yawTarget = THREE.MathUtils.clamp(yawTarget, -wLimit, wLimit);
    }

    // Smooth yaw rate so keyboard input still feels analog.
    const yawLerp = 1 - Math.exp(-11 * dt);
    this.yawRate += (yawTarget - this.yawRate) * yawLerp;
    this.yaw += this.yawRate * dt;

    // ---- lateral grip ----
    const r = this.right();
    let lat = this.vel.x * r.x + this.vel.z * r.z;
    const gripK = (this.drifting ? P.gripLatDrift : P.gripLat) * S.grip * st.grip;
    lat *= Math.exp(-gripK * dt);

    this.vel.set(f.x * speed + r.x * lat, 0, f.z * speed + r.z * lat);

    // ---- integrate ----
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;

    // ---- vertical ----
    if (this.hop > 0) { this.vy = P.hopVel * 0.62; this.hop = 0; this.grounded = false; }
    this.vy -= P.gravity * dt;
    this.pos.y += this.vy * dt;
    if (this.pos.y <= groundY) {
      if (!this.grounded && this.vy < -9) this.landImpact = Math.min(1, -this.vy / 22);
      this.pos.y = groundY;
      this.vy = 0;
      this.grounded = true;
    } else if (this.pos.y > groundY + 0.06) {
      this.grounded = false;
    }

    // ---- barriers ----
    const limit = w + WALL_OFF - P.kartRadius * 0.55;
    if (absLat > limit) {
      const push = (absLat - limit) * Math.sign(this.lateral);
      this.pos.addScaledVector(fr.right, -push);
      const into = this.vel.dot(fr.right) * Math.sign(this.lateral);
      if (into > 0) {
        this.vel.addScaledVector(fr.right, -Math.sign(this.lateral) * into * 1.35);
        // Scrubbing a wall should hurt, but not stop you dead.
        const loss = THREE.MathUtils.clamp(into / 22, 0.04, 0.4);
        this.vel.multiplyScalar(1 - loss);
        this.wallHit = loss;
      }
      this.lateral = Math.sign(this.lateral) * limit;
    }

    // ---- progress / laps ----
    this.updateProgress(path, raceTime);

    // ---- visual state ----
    this.speedKmh = Math.abs(speed) * 3.6;
    this.wheelSpin += speed * dt * 1.9;
    const targetSteer = this.drifting ? this.driftDir * 0.55 + steer * 0.2 : steer * 0.5;
    this.steerVisual += (targetSteer - this.steerVisual) * (1 - Math.exp(-14 * dt));
    // Body leans out of the corner: +rotation.z tilts the roof toward the
    // right, which is what a car does in a left-hander (+yawRate).
    const targetRoll = lat * 0.022 + this.yawRate * 0.10 * Math.sign(Math.max(speed, 0.001));
    this.bodyRoll += (THREE.MathUtils.clamp(targetRoll, -0.30, 0.30) - this.bodyRoll) * (1 - Math.exp(-9 * dt));
    // Sit parallel to a banked surface instead of level with the horizon.
    const targetBank = this.grounded ? (fr.bank || 0) : 0;
    this.roadBank = (this.roadBank || 0) + (targetBank - (this.roadBank || 0)) * (1 - Math.exp(-10 * dt));
    // Gradient of the road under the kart, from the frame's forward vector.
    const targetGrade = this.grounded ? Math.asin(THREE.MathUtils.clamp(fr.fwd.y, -1, 1)) : 0;
    this.roadPitch = (this.roadPitch || 0) + (targetGrade - (this.roadPitch || 0)) * (1 - Math.exp(-10 * dt));

    // Suspension travel per wheel: how far below the chassis plane the road
    // actually is at each contact patch. Computed from the track frame rather
    // than a raycast, so it is essentially free.
    if (!this.wheelDrop) this.wheelDrop = [0, 0, 0, 0];
    for (let wi = 0; wi < 4; wi++) {
      let drop = 0;
      if (this.grounded) {
        const [wx, wz] = WHEEL_POS[wi];
        // The kart's local +X points along -right, so a hub at local x=wx
        // sits at lateral (this.lateral - wx).
        const wlat = this.lateral - wx;
        const ws = this.s + wz / path.segLen;
        const gy = world.surfaceY(path.frameAt(ws), (ws / path.N), wlat);
        // Where a perfectly rigid, bank-aligned chassis would put that patch.
        const rigid = groundY + (wlat - this.lateral) * fr.right.y;
        drop = THREE.MathUtils.clamp(gy - rigid, -0.16, 0.16);
      }
      // Fast enough to track crests and camber without visible float,
      // slow enough that it still reads as suspension rather than a rigid link.
      this.wheelDrop[wi] += (drop - this.wheelDrop[wi]) * (1 - Math.exp(-34 * dt));
    }
    const targetPitch = THREE.MathUtils.clamp(-accel * 0.006, -0.08, 0.08);
    this.bodyPitch += (targetPitch - this.bodyPitch) * (1 - Math.exp(-7 * dt));

    if (this.shieldTime > 0) this.shieldTime -= dt;
    if (this.itemRolling > 0) this.itemRolling -= dt;
  }

  releaseDrift() {
    if (!this.drifting) return;
    this.drifting = false;
    const lvl = this.driftLevel;
    if (lvl > 0) {
      this.boostTime = Math.max(this.boostTime, [0, 0.55, 0.95, 1.5][lvl]);
      this.boostPower = [1, 1, 1.06, 1.14][lvl];
      this.miniTurbo = lvl;
    }
    this.driftCharge = 0;
    this.driftLevel = 0;
  }

  updateProgress(path, raceTime) {
    const N = path.N;
    const seg = path.segLen;
    const prevIdxRaw = this._lastS ?? this.s;
    let ds = this.s - prevIdxRaw;
    if (ds > N * 0.5) ds -= N;
    if (ds < -N * 0.5) ds += N;
    this._lastS = this.s;
    this.progress += ds * seg;

    // Checkpoints stop players from reversing over the line to farm laps.
    //
    // Order matters here. Crossing the line puts u below 0.25, so cp becomes 0
    // — and 0 is exactly (3 + 1) % 4, the next checkpoint after the last one.
    // Advancing the checkpoint first therefore reset it to 0 an instant before
    // the lap test read it, so `checkpoint === 3` could never be true and NO
    // LAP WAS EVER COUNTED: races never ended and no lap time was ever
    // recorded. Test the crossing against the checkpoint state as it was on
    // the way in, then advance.
    const u = ((this.s / N) % 1 + 1) % 1;
    const cp = Math.floor(u * 4) % 4;
    const crossed = ds > 0 && this._prevU != null && this._prevU > 0.75 && u < 0.25;

    if (crossed && this.checkpoint === 3) {
      this.lap++;
      this.checkpoint = 0;
      this.lapTimes.push(raceTime - this.lastLapStart);
      this.lastLapStart = raceTime;
      this.justCrossedLine = true;
    } else if (cp === (this.checkpoint + 1) % 4) {
      this.checkpoint = cp;
    }
    this._prevU = u;
  }

  boost(power = 1, time = 1.1) {
    this.boostTime = Math.max(this.boostTime, time);
    this.boostPower = Math.max(this.boostPower, power);
  }
  addNitro(v) { this.nitro = Math.min(P.nitroMax, this.nitro + v); }
  spinOut(t = 1.5) {
    if (this.shieldTime > 0) { this.shieldTime = 0; return false; }
    this.spinTime = Math.max(this.spinTime, t);
    this.vel.multiplyScalar(0.35);
    this.drifting = false;
    this.boostTime = 0;
    return true;
  }
  squash(t = 1.4) {
    if (this.shieldTime > 0) { this.shieldTime = 0; return false; }
    this.squashTime = Math.max(this.squashTime, t);
    this.vel.multiplyScalar(0.2);
    return true;
  }

  respawn(path, world) {
    const fr = path.frameAt(this.s);
    this.pos.copy(fr.p);
    this.pos.y = world.surfaceY(fr, (this.s / path.N), 0) + 0.4;
    this.yaw = Math.atan2(fr.fwd.x, fr.fwd.z);
    this.vel.set(0, 0, 0);
    this.vy = 0;
    this.spinTime = 0; this.squashTime = 0; this.drifting = false;
  }

  /** Push render transforms, interpolating between the last two physics states. */
  render(alpha, dt) {
    const m = this.mesh;
    m.position.lerpVectors(this.prevPos, this.pos, alpha);
    let dy = this.yaw - this.prevYaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    const yaw = this.prevYaw + dy * alpha;

    // Visual drift angle: the body points into the slide.
    const slide = this.drifting ? -this.driftDir * 0.42 : 0;
    // Only yaw and the ROAD's banking go on the outer group. Because the kart
    // origin sits on the road plane, banking the whole kart keeps all four
    // wheels exactly on that plane.
    m.rotation.set(0, yaw + slide, 0, 'YXZ');
    m.rotation.z = this.roadBank || 0;
    // Follow the road's gradient too, or the axles sit at different heights
    // on a climb and the wheels have to make up the difference.
    m.rotation.x = -(this.roadPitch || 0);

    const parts = m.userData.parts;
    if (parts) {
      // Cosmetic lean and squat belong to the CHASSIS, not the whole kart —
      // rotating the kart lifted the wheels off the road (a 0.08 rad squat
      // raised the front axle ~9 cm). Real bodies lean on their suspension.
      parts.chassis.rotation.z = this.bodyRoll;
      parts.chassis.rotation.x = this.bodyPitch;

      // Per-wheel ground following: drop each hub to the surface height under
      // it, so the kart stays planted over crests, camber and ramp edges.
      if (this.wheelDrop) {
        parts.steerL.position.y = WHEEL_R + this.wheelDrop[0];
        parts.steerR.position.y = WHEEL_R + this.wheelDrop[1];
        parts.hubRL.position.y = WHEEL_R + this.wheelDrop[2];
        parts.hubRR.position.y = WHEEL_R + this.wheelDrop[3];
      }

      parts.wheelFL.rotation.x = parts.wheelFR.rotation.x = this.wheelSpin;
      parts.wheelRL.rotation.x = parts.wheelRR.rotation.x = this.wheelSpin;
      // Negated: +rotation.y swings a wheel's nose left.
      parts.steerL.rotation.y = parts.steerR.rotation.y = -this.steerVisual * 0.75;
      const squash = this.squashTime > 0 ? 0.32 : 1;
      parts.body.scale.set(squash > 0.5 ? 1 : 1.35, squash, squash > 0.5 ? 1 : 1.35);
      if (parts.shield) {
        const on = this.shieldTime > 0;
        parts.shield.visible = on;
        if (on) {
          parts.shield.rotation.y += dt * 2.2;
          parts.shield.material.opacity = 0.13 + 0.07 * Math.sin(this.shieldTime * 14);
        }
      }
      if (parts.flame) {
        const on = this.boostTime > 0 || this.usingNitro;
        parts.flame.visible = on;
        if (on) {
          const s = 0.8 + Math.random() * 0.5;
          parts.flame.scale.set(s * 0.9, s * 0.9, s * (this.usingNitro ? 1.7 : 1.25));
        }
      }
    }
  }
}

/* ============================================================
   Kart mesh — assembled from primitives, merged where possible.
   ~1.4k triangles, one material for the shell, one for trim.
   ============================================================ */
function buildKartMesh(character, tier) {
  const g = new THREE.Group();
  // The chassis leans and squats; the wheels below do not follow it.
  const chassis = new THREE.Group();
  g.add(chassis);
  const paintMat = new THREE.MeshStandardMaterial({
    color: character.color, roughness: 0.28, metalness: 0.45,
    envMapIntensity: 1.1,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: character.accent, roughness: 0.4, metalness: 0.3,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1b1e26, roughness: 0.72, metalness: 0.25 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x14151a, roughness: 0.95, metalness: 0.0 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x8fd4ff, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.55,
  });

  // ---- shell ----
  // A real kart's floor pan sits ~4 cm off the tarmac on 13 cm wheels. The
  // body used to ride at 0.20 on a 0.42 wheel — proportionally about twice as
  // high — which is most of why the kart looked like it hovered even when the
  // tyres were provably touching. Everything here now sits low and wide.
  const shellParts = [];
  const floor = roundedBox(1.55, 0.10, 2.95, 0.05, 1);
  floor.translate(0, 0.11, 0.05);
  shellParts.push(floor);
  const tub = roundedBox(1.42, 0.40, 2.5, 0.20, 2);
  tub.translate(0, 0.34, 0);
  shellParts.push(tub);
  const nose = roundedBox(0.98, 0.26, 1.05, 0.12, 1);
  nose.translate(0, 0.26, 1.62);
  shellParts.push(nose);
  // Sidepods hang down beside the floor and visually close the gap to the road.
  const podL = roundedBox(0.40, 0.34, 1.7, 0.14, 1); podL.translate(-0.86, 0.27, -0.06);
  const podR = roundedBox(0.40, 0.34, 1.7, 0.14, 1); podR.translate(0.86, 0.27, -0.06);
  shellParts.push(podL, podR);
  const cowl = roundedBox(0.96, 0.44, 0.9, 0.20, 1); cowl.translate(0, 0.58, -0.96);
  shellParts.push(cowl);
  const shell = new THREE.Mesh(mergeGeos(shellParts), paintMat);
  shell.castShadow = tier.shadows;
  chassis.add(shell);

  // ---- trim: wing, splitter, bumper ----
  const trimParts = [];
  const wing = roundedBox(1.75, 0.09, 0.42, 0.05, 1); wing.translate(0, 0.90, -1.42);
  trimParts.push(wing);
  for (const x of [-0.62, 0.62]) {
    const stay = roundedBox(0.1, 0.5, 0.14, 0.04, 1); stay.translate(x, 0.62, -1.42);
    trimParts.push(stay);
  }
  const splitter = roundedBox(1.6, 0.06, 0.55, 0.03, 1); splitter.translate(0, 0.10, 1.95);
  trimParts.push(splitter);
  const bar = roundedBox(0.9, 0.5, 0.1, 0.05, 1); bar.translate(0, 0.86, -0.82);
  trimParts.push(bar);
  const trim = new THREE.Mesh(mergeGeos(trimParts), trimMat);
  trim.castShadow = tier.shadows;
  chassis.add(trim);

  // ---- driver ----
  const driver = new THREE.Group();
  const torso = roundedBox(0.62, 0.6, 0.44, 0.16, 1); torso.translate(0, 0.70, -0.36);
  driver.add(new THREE.Mesh(torso, trimMat));
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.29, 14, 10), paintMat);
  helmet.position.set(0, 1.18, -0.36);
  helmet.castShadow = tier.shadows;
  driver.add(helmet);
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.295, 12, 8, Math.PI * 0.15, Math.PI * 0.7, Math.PI * 0.34, Math.PI * 0.34), glassMat);
  visor.position.set(0, 1.18, -0.36);
  visor.rotation.y = Math.PI / 2;
  driver.add(visor);
  for (const x of [-0.34, 0.34]) {
    const arm = roundedBox(0.16, 0.16, 0.66, 0.07, 1);
    arm.translate(x, 0.76, 0.05);
    driver.add(new THREE.Mesh(arm, darkMat));
  }
  const wheelSt = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.045, 6, 14), darkMat);
  wheelSt.position.set(0, 0.78, 0.34);
  wheelSt.rotation.x = -0.7;
  driver.add(wheelSt);
  chassis.add(driver);

  // ---- wheels ----
  const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.36, 10);
  rimGeo.rotateZ(Math.PI / 2);

  const mkWheel = (x, z, front) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, WHEEL_R, z);
    const spin = new THREE.Group();
    spin.rotation.order = 'YXZ';
    const tyre = new THREE.Mesh(wheelGeo, rubberMat);
    tyre.castShadow = tier.shadows;
    const rim = new THREE.Mesh(rimGeo, trimMat);
    rim.position.x = x > 0 ? 0.02 : -0.02;
    spin.add(tyre, rim);
    // Rotate the wheel around X: geometry is already aligned to the X axis,
    // so we spin the wrapper group instead.
    const spinner = new THREE.Group();
    spinner.add(spin);
    pivot.add(spinner);
    g.add(pivot);
    return { pivot, spinner };
  };
  const fl = mkWheel(-0.92, 1.16, true);
  const fr = mkWheel(0.92, 1.16, true);
  const rl = mkWheel(-1.0, -1.06, false);
  const rr = mkWheel(1.0, -1.06, false);

  // ---- exhaust flame ----
  const flameGeo = new THREE.ConeGeometry(0.22, 1.1, 8, 1, true);
  flameGeo.rotateX(Math.PI / 2);
  flameGeo.translate(0, 0, -0.55);
  const flame = new THREE.Mesh(flameGeo, new THREE.MeshBasicMaterial({
    color: 0x7fdcff, transparent: true, opacity: 0.82,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  flame.position.set(0, 0.38, -1.6);
  flame.visible = false;
  chassis.add(flame);

  // ---- shield bubble ----
  const shield = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.55, 1),
    new THREE.MeshBasicMaterial({
      color: 0x8fe8ff, transparent: true, opacity: 0.15, wireframe: false,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    })
  );
  shield.position.y = 0.6;
  shield.visible = false;
  g.add(shield);

  // ---- contact shadow ----
  // This is the single strongest cue that a vehicle is ON the ground rather
  // than above it, and it has to work on the low tier where the sun shadow map
  // is switched off entirely. Multiply blending darkens whatever is underneath
  // instead of painting flat black over it, so it survives any road colour.
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 5.2),
    new THREE.MeshBasicMaterial({
      map: blobTexture(), transparent: true, opacity: 0.92,
      depthWrite: false, blending: THREE.MultiplyBlending,
      toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4,
    })
  );
  blob.rotation.x = -Math.PI / 2;
  // The plane is flat but the road curves under it. Over a 30 m radius crest a
  // 3.8 m plane sags ~5 cm at the corners, which the depth test then clips —
  // that is why the old blob was invisible. Sit above that sagitta.
  blob.position.y = 0.085;
  blob.renderOrder = 3;
  blob.matrixAutoUpdate = true;
  g.add(blob);

  g.userData.parts = {
    chassis, body: shell, trim, driver, flame, shield, blob,
    wheelFL: fl.spinner, wheelFR: fr.spinner, wheelRL: rl.spinner, wheelRR: rr.spinner,
    steerL: fl.pivot, steerR: fr.pivot, hubRL: rl.pivot, hubRR: rr.pivot,
  };
  return g;
}

let _blob = null;
/**
 * Contact-shadow texture for MultiplyBlending: white = unchanged, dark =
 * shadow. A soft body-wide pool plus four darker patches under the tyres,
 * which is what actually sells the wheels as touching.
 */
function blobTexture() {
  if (_blob) return _blob;
  const N = 128;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, N, N);

  const pool = (cx, cy, r, strength) => {
    const g = ctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r);
    g.addColorStop(0, `rgba(0,0,0,${strength})`);
    g.addColorStop(0.5, `rgba(0,0,0,${strength * 0.45})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, N, N);
  };

  // Body-wide soft pool. It has to spill BEYOND the bodywork: viewed from the
  // chase camera the kart occludes whatever sits directly beneath it, so a
  // shadow confined to the footprint is invisible in the only view that
  // matters. The visible halo around the silhouette is what grounds the kart.
  ctx.save();
  ctx.translate(N / 2, N / 2);
  ctx.scale(0.86, 1.0);
  ctx.translate(-N / 2, -N / 2);
  pool(N / 2, N / 2, N * 0.48, 0.72);
  ctx.restore();

  // Four tyre contact patches (plane is 3.5 x 4.2 m, wheels at x +/-0.95,
  // z +1.16 / -1.06 -> normalised texture coordinates).
  for (const [wx, wz] of [[-0.95, 1.16], [0.95, 1.16], [-1.0, -1.06], [1.0, -1.06]]) {
    const px = N * (0.5 + wx / 4.6);
    const py = N * (0.5 - wz / 5.2);
    pool(px, py, N * 0.13, 0.88);
  }

  _blob = new THREE.CanvasTexture(c);
  _blob.colorSpace = THREE.SRGBColorSpace;
  return _blob;
}

export { P as KART_PARAMS };
