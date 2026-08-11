import * as THREE from 'three';

/* ============================================================
   AI driver. Reads the same control struct the player produces,
   so it goes through the identical physics path — no cheating
   forces, only different inputs (plus a mild, capped rubber band).
   ============================================================ */

/* Four tiers now. The old "Furious" is roughly the new "Standard": the
   user asked for a harder game, so the whole ladder moved up and a genuinely
   difficult top tier was added. `pace` is a direct top-speed multiplier —
   the only place the AI is allowed to differ from the player's physics. */
/* Four tiers. `brake` scales the lateral acceleration the driver will carry
   through a corner (m/s^2), `pace` is a direct top-speed multiplier, and the
   rest govern how far ahead it looks, how precisely it holds the line, and how
   willing it is to drift. Measured best lap on Cupertino Ring, 3047 m:
   Casual ~113 s, Standard ~100 s, Expert ~95 s, Championship ~91 s. */
const SKILL = [
  { look: 0.90, brake: 0.72, line: 0.60, drift: 0.40, err: 0.16, band: 0.06, pace: 0.88,
    nitro: 0.45, itemDelay: [1.2, 3.0] },
  { look: 1.02, brake: 1.02, line: 0.90, drift: 0.85, err: 0.06, band: 0.07, pace: 1.02,
    nitro: 0.8, itemDelay: [0.5, 1.5] },
  { look: 1.10, brake: 1.18, line: 0.97, drift: 0.95, err: 0.03, band: 0.06, pace: 1.07,
    nitro: 1.0, itemDelay: [0.25, 0.9] },
  { look: 1.16, brake: 1.32, line: 1.00, drift: 1.00, err: 0.012, band: 0.05, pace: 1.12,
    nitro: 1.0, itemDelay: [0.12, 0.5] },
];

export class AIDriver {
  constructor(kart, path, difficulty = 1, rng = Math.random) {
    this.kart = kart;
    this.path = path;
    this.cfg = SKILL[Math.max(0, Math.min(SKILL.length - 1, difficulty))];
    this.rng = rng;
    this.noisePhase = rng() * 100;
    this.itemTimer = 1 + rng() * 2;
    // Each driver prefers a slightly different line so the pack isn't a train.
    this.lineBias = (rng() - 0.5) * 0.5;
    this.aggression = 0.6 + rng() * 0.5;
    this.ctl = { throttle: 1, steer: 0, drift: false, nitro: false };
  }

  /** @returns control struct for Kart.step */
  update(dt, karts, playerProgress, elapsed) {
    const k = this.kart;
    const path = this.path;
    const cfg = this.cfg;
    const ctl = this.ctl;

    if (k.finished) { ctl.throttle = 0.35; ctl.steer = 0; ctl.drift = false; ctl.nitro = false; return ctl; }

    const speed = Math.max(0, k.speed);
    // Look further ahead the faster we go — this is what makes lines smooth.
    const lookM = (9 + speed * 0.72) * cfg.look;
    const lookS = lookM / path.segLen;
    const aim = path.frameAt(k.s + lookS);
    const aimFar = path.frameAt(k.s + lookS * 1.9);

    // --- racing line: sit wide on entry, tight at the apex ---
    const curvNow = path.curv[path.idx(Math.round(k.s))];
    const curvAhead = aim.curv;
    // Aim at the inside of the corner. Curvature is negative for a left
    // turn, and lateral is measured along the true-right vector.
    const apex = Math.sign(curvAhead) * Math.min(1, Math.abs(curvAhead) * 26);
    const wobble = Math.sin(elapsed * 0.7 + this.noisePhase) * cfg.err;
    const targetLat = (apex * cfg.line + this.lineBias + wobble) * aim.width * 0.72;

    const targetPos = aim.p.clone().addScaledVector(aim.right, targetLat);

    // --- avoid the kart directly in front ---
    let dodge = 0;
    for (const o of karts) {
      if (o === k || o.finished) continue;
      const rel = o.pos.clone().sub(k.pos);
      const d = rel.length();
      if (d > 14) continue;
      const f = k.forward();
      const ahead = rel.dot(f);
      if (ahead > 0.5 && ahead < 13) {
        const side = rel.dot(k.right());
        dodge += (side >= 0 ? -1 : 1) * (1 - ahead / 13) * 0.55 * this.aggression;
      }
    }

    // --- steering ---
    const to = targetPos.sub(k.pos);
    const desiredYaw = Math.atan2(to.x, to.z);
    let dy = desiredYaw - k.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    // +yaw is a left turn but +steer is a right turn, hence the negation.
    ctl.steer = THREE.MathUtils.clamp(-dy * 2.1 + dodge, -1, 1);

    // --- speed control: brake for what's coming, not for what's here ---
    // v = sqrt(a_lat / curvature). a_lat is the lateral acceleration the
    // driver is willing to carry, in m/s^2 — a stray Math.min(1.0, ...) used
    // to clamp it to 1 m/s^2, which limited the whole field to about 30 km/h
    // and is why the AI was no contest.
    const kCurve = Math.max(Math.abs(curvAhead), Math.abs(aimFar.curv) * 0.85);
    const aLat = 15.5 * cfg.brake;
    const cornerSpeed = kCurve > 1e-4 ? Math.sqrt(aLat / kCurve) : 999;
    if (speed > cornerSpeed * 1.06) ctl.throttle = -1;
    else if (speed > cornerSpeed * 0.92) ctl.throttle = 0.15;
    else ctl.throttle = 1;

    // Off-track or stuck recovery.
    if (Math.abs(k.lateral) > aim.width + 1.0) ctl.throttle = Math.max(ctl.throttle, 0.6);
    if (speed < 1.2 && k.spinTime <= 0) {
      this.stuck = (this.stuck || 0) + dt;
      if (this.stuck > 1.6) { ctl.throttle = 1; ctl.steer = THREE.MathUtils.clamp(-k.lateral * 0.25, -1, 1); }
      if (this.stuck > 4.5) { k.respawnRequest = true; this.stuck = 0; }
    } else this.stuck = 0;

    // --- drifting through the tighter stuff ---
    const wantDrift = Math.abs(curvAhead) > 0.011 && speed > 17 && Math.abs(ctl.steer) > 0.34;
    ctl.drift = wantDrift && this.rng() < 0.5 + cfg.drift * 0.5;
    if (k.drifting && (Math.abs(curvNow) < 0.005 || k.driftLevel >= 2 + (1 - cfg.drift))) ctl.drift = false;

    // --- nitro on the straights when there's meter to spare ---
    const nitroGate = 0.004 + 0.006 * (cfg.nitro || 0.5);
    ctl.nitro = k.nitro > 0.18 * (1.2 - cfg.nitro) && Math.abs(curvAhead) < nitroGate && speed > 16;

    // --- items ---
    this.itemTimer -= dt;
    if (k.item && this.itemTimer <= 0) {
      const [a, b] = cfg.itemDelay;
      this.itemTimer = a + this.rng() * (b - a);
      k.wantsItem = true;
    }

    // --- rubber band: tiny, capped, and symmetric so it never feels rigged ---
    const gap = playerProgress - k.progress;
    const band = THREE.MathUtils.clamp(gap / 320, -1, 1) * cfg.band;
    k.character.stats.speedBand = cfg.pace * (1 + band);

    return ctl;
  }
}
