import * as THREE from 'three';
import { EffectComposer } from '../vendor/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/jsm/postprocessing/OutputPass.js';

import { Input } from './core/input.js';
import { Settings, activeTier } from './core/settings.js';
import { Assets } from './core/assets.js';
import { World } from './world/world.js';
import { TRACKS } from './world/tracks.js';
import { TrackPath } from './world/path.js';
import { WALL_OFF } from './world/world.js';
import { Race } from './game/race.js';
import { Hud } from './ui/hud.js';
import { Menus } from './ui/menu.js';
import { Audio } from './core/audio.js';

/* ============================================================
   Bootstrap + main loop.

   Simulation runs at a FIXED 120 Hz with an accumulator; rendering
   interpolates between the last two physics states. The result is
   identical handling on a 30 Hz laptop panel and a 144 Hz monitor.
   ============================================================ */

const FIXED_DT = 1 / 120;
const MAX_STEPS = 6;              // spiral-of-death guard

class Game {
  constructor() {
    Settings.load();
    this.tier = activeTier();
    this.input = new Input();
    this.hud = new Hud();
    this.audio = new Audio();
    this.menus = new Menus(this.input, (a) => this.onMenu(a));

    this.canvas = document.getElementById('gl');
    this._initRenderer();

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      Settings.get('fov'), innerWidth / innerHeight, 0.4, this.tier.drawDistance * 2.2);

    this.assets = new Assets(this.tier);
    this.assets.setRenderer(this.renderer);

    this.accum = 0;
    this.lastT = 0;
    this.elapsed = 0;
    this.paused = false;
    this.race = null;
    this.world = null;

    // Adaptive resolution state.
    this.renderScale = this.tier.resScale;
    this.frameTimes = [];
    this.fpsInfo = { fps: 0, ms: 0, scale: this.renderScale };
    this._scaleCooldown = 0;

    addEventListener('resize', () => this.resize());
    addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.race) { e.preventDefault(); this.togglePause(); }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.race && !this.paused) this.togglePause(true);
    });

    this.boot();
  }

  _initRenderer() {
    const r = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,               // FXAA-free; we scale resolution instead
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      alpha: false,
    });
    r.setPixelRatio(Math.min(devicePixelRatio || 1, this.tier.pixelRatioCap));
    r.setSize(innerWidth, innerHeight, false);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = this.tier.shadows && Settings.get('shadows');
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.info.autoReset = true;
    this.renderer = r;
  }

  _initComposer() {
    const useBloom = this.tier.bloom && Settings.get('bloom');
    if (this.composer) { this.composer.dispose(); this.composer = null; }
    if (!useBloom) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    const composer = new EffectComposer(this.renderer);
    composer.setPixelRatio(this.renderer.getPixelRatio());
    composer.setSize(size.x, size.y);
    composer.addPass(new RenderPass(this.scene, this.camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.42, 0.75, 0.86);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    this.composer = composer;
    this.bloomPass = bloom;
  }

  async boot() {
    this.menus.show('load');
    this.menus.setLoading(0.05, 'Loading textures…');
    await this.assets.loadAll((f, name) => {
      this.menus.setLoading(0.05 + f * 0.9, `Loading ${name.replace('_', ' ')}…`);
    });
    this.menus.setLoading(1, 'Ready');
    await new Promise((r) => setTimeout(r, 220));
    this.menus.show('main');
    this.resize();
    // Autoplay policy blocks audio until a gesture; playMusic queues it.
    this.audio.playMusic('menu');
    requestAnimationFrame((t) => this.frame(t));

    const q = new URLSearchParams(location.search);
    if (q.has('check')) { this.checkTracks(); return; }

    // ?demo=<trackIndex> drives the whole field with AI — used as an attract
    // mode and as the headless smoke test.
    if (q.has('demo')) {
      this.startRace({
        trackIndex: parseInt(q.get('demo') || '0', 10) || 0,
        fieldSize: parseInt(q.get('field') || '6', 10),
        laps: parseInt(q.get('lapcount') || (q.has('laps') ? '9' : '3'), 10),
        difficulty: parseInt(q.get('diff') || '2', 10),
        mode: 'single', autoPlayer: true,
      });
      if (q.has('skip')) this.race.countdown = 0.05;
      // &warp=<seconds> fast-forwards the simulation deterministically so a
      // headless screenshot can show mid-race action instead of the grid.
      const warp = parseFloat(q.get('warp') || '0');
      if (q.has('ride')) {
        // Ride-height harness. Raycasts straight down from each wheel's
        // contact patch onto the real road mesh and reports the gap, so
        // "is it levitating" is a measurement rather than an opinion.
        const k = this.race.player;
        const ctl = { throttle: 1, steer: 0, drift: false, nitro: false };
        this.race.playerAI = this.race.playerAI || null;
        this.race.countdown = 0; this.race.state = 'racing';
        const ray = new THREE.Raycaster();
        ray.far = 60;
        const down = new THREE.Vector3(0, -1, 0);
        const targets = [];
        this.world.group.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) targets.push(o); });
        const rows = [];
        for (let sample = 0; sample < 14; sample++) {
          for (let i = 0; i < 90; i++) this.race.update(FIXED_DT, ctl);
          this.race.render(0, FIXED_DT, this.camera, Settings.data);
          k.mesh.updateMatrixWorld(true);
          // Measure the RENDERED wheels: take each hub's world position and
          // drop by the tyre radius. Measuring a body-local point instead
          // hides exactly the bug this harness exists to catch, because that
          // point moves with the body transform.
          const gaps = [];
          const P = k.mesh.userData.parts;
          for (const hub of [P.steerL, P.steerR, P.hubRL, P.hubRR]) {
            const world = new THREE.Vector3().setFromMatrixPosition(hub.matrixWorld);
            const contactY = world.y - 0.42;                  // tyre radius
            ray.set(new THREE.Vector3(world.x, contactY + 25, world.z), down);
            const hit = ray.intersectObjects(targets, false)[0];
            gaps.push(hit ? (contactY - hit.point.y) : NaN);
          }
          rows.push({ s: k.s.toFixed(0), lat: k.lateral.toFixed(1),
            gaps: gaps.map((g) => g.toFixed(3)).join(',') });
        }
        const all = rows.flatMap((r) => r.gaps.split(',').map(Number)).filter((n) => !isNaN(n));
        const mean = all.reduce((a, b) => a + b, 0) / all.length;
        document.title = `RIDE mean=${mean.toFixed(3)}m min=${Math.min(...all).toFixed(3)} ` +
          `max=${Math.max(...all).toFixed(3)} n=${all.length} :: ` +
          rows.map((r) => `s${r.s}|${r.gaps}`).join(' ');
        return;
      }
      if (q.has('at')) {
        // Park the player at a given lap fraction and settle the camera, so a
        // sweep of `at` values photographs the whole circuit systematically.
        const k = this.race.player;
        const u = parseFloat(q.get('at')) || 0;
        const path = this.race.path;
        k.placeOnTrack(path, u * path.N, 0, this.world);
        // Move the AI out of shot so they can't hide what we're looking for.
        for (const o of this.race.karts) {
          if (o !== k) o.placeOnTrack(path, (u + 0.35) * path.N, 0, this.world);
        }
        this.race.countdown = 0; this.race.state = 'racing';
        this.race._camInit = false;
        for (let i = 0; i < 12; i++) {
          this.race.render(0, FIXED_DT, this.camera, Settings.data);
        }
        this.world.update(FIXED_DT, k.pos, this.elapsed, this.camera);
        this._freeze = true;
        return;
      }
      if (q.has('side')) {
        // Fixed side-on camera at wheel height — the visual counterpart to
        // ?ride, for eyeballing whether the kart actually touches the road.
        const k = this.race.player;
        const ctl = { throttle: 1, steer: 0, drift: false, nitro: false };
        this.race.countdown = 0; this.race.state = 'racing';
        const n = Math.round((parseFloat(q.get('side')) || 6) / FIXED_DT);
        for (let i = 0; i < n; i++) this.race.update(FIXED_DT, ctl);
        this.race.render(0, FIXED_DT, this.camera, Settings.data);
        // Camera sits EXACTLY on the road plane and looks horizontally, so the
        // whole plane projects onto the horizon line at the vertical centre of
        // the image. Anything resting on the ground therefore has its contact
        // point on that centre row — an unambiguous levitation test.
        this._sideLock = () => {
          const f = k.forward(), r = k.right();
          const y = k.mesh.position.y;
          this.camera.position.copy(k.mesh.position)
            .addScaledVector(r, 7).addScaledVector(f, 0.4);
          this.camera.position.y = y;
          this.camera.lookAt(k.mesh.position.x, y, k.mesh.position.z);
          this.camera.fov = 26; this.camera.updateProjectionMatrix();
        };
        this._sideLock();
        return;
      }
      if (q.has('steer')) {
        // Steering-sign harness: hold a fixed steer from the grid and report
        // which way the kart actually went, in track-relative terms.
        this.race.playerAI = null;
        this.race.countdown = 0;
        this.race.state = 'racing';
        const k = this.race.player;
        const lat0 = k.lateral;
        const ctl = { throttle: 1, steer: parseFloat(q.get('steer')), drift: false, nitro: false };
        for (let i = 0; i < 240; i++) this.race.update(FIXED_DT, ctl);
        const d = k.lateral - lat0;
        document.title = `STEER input=${ctl.steer} lateralDelta=${d.toFixed(2)} ` +
          `(${d > 0 ? 'RIGHT' : 'LEFT'}) yaw=${k.yaw.toFixed(2)}`;
        return;
      }
      if (warp > 0) {
        const ctl = { throttle: 0, steer: 0, drift: false, nitro: false };
        const n = Math.min(60000, Math.round(warp / FIXED_DT));
        for (let i = 0; i < n; i++) this.race.update(FIXED_DT, ctl);
        for (let i = 0; i < 90; i++) {
          this.race.render(0, FIXED_DT, this.camera, Settings.data);
          // world.update moves the sun/shadow frustum onto the player. Skipping
          // it leaves the shadow camera parked at the origin, so a screenshot
          // taken a kilometre down the track shows no shadows at all.
          this.world.update(FIXED_DT, this.race.player.pos, this.elapsed, this.camera);
        }
      }
      if (q.has('diag')) {
        // Surfaced through the title so a headless --dump-dom run can read it.
        setTimeout(() => {
          const i = this.renderer.info;
          const sun = this.world && this.world.sun;
          const kart = this.race.player.mesh;
          let casters = 0, receivers = 0;
          this.scene.traverse((o) => { if (o.castShadow) casters++; if (o.receiveShadow) receivers++; });
          document.title = `DIAG calls=${i.render.calls} tris=${i.render.triangles} ` +
            `geo=${i.memory.geometries} tex=${i.memory.textures} tier=${this.tier.name} ` +
            `progs=${i.programs ? i.programs.length : -1} ` +
            `shadowMap=${this.renderer.shadowMap.enabled} sunCast=${sun && sun.castShadow} ` +
            `casters=${casters} receivers=${receivers} ` +
            `kartCast=${kart.userData.parts.body.castShadow}`;
        }, 900);
      }
    }
  }

  /**
   * Validate every circuit: the ribbons on two different parts of the lap
   * must not overlap, and the lap must be a sensible length. Authoring a
   * layout by hand is easy to get subtly wrong, and an overlap only shows up
   * as karts driving through scenery three corners later.
   */
  checkTracks() {
    const lines = [];
    for (const def of TRACKS) {
      const path = new TrackPath(def.points, {
        samples: 720, halfWidth: def.halfWidth, widthAt: def.widthAt,
        bankScale: def.bankScale || 1,
      });
      const N = path.N;
      // Ignore neighbours within 90 samples — that's the corner you're on.
      const skip = 90;
      let worst = Infinity, worstAt = -1;
      for (let i = 0; i < N; i += 2) {
        for (let j = i + skip; j < N - (i < skip ? skip - i : 0); j += 2) {
          const need = path.width[i] + path.width[j] + 2 * WALL_OFF;
          const a = path.pos[i], b = path.pos[j];
          const d = Math.hypot(a.x - b.x, a.z - b.z);
          const slack = d - need;
          if (slack < worst) { worst = slack; worstAt = i; }
        }
      }
      const maxCurv = Math.max(...Array.from(path.curv, Math.abs));
      lines.push(`${def.id}: len=${path.length.toFixed(0)}m clearance=${worst.toFixed(1)}m ` +
        `minRadius=${(1 / maxCurv).toFixed(0)}m at=${worstAt} ${worst < 4 ? 'FAIL' : 'ok'}`);
    }
    document.title = 'CHECK ' + lines.join(' | ');
    console.log(document.title);
  }

  /* ---------------- race lifecycle ---------------- */

  startRace(opts) {
    this.endRace();
    const def = TRACKS[opts.trackIndex] || TRACKS[0];
    this.def = def;
    this.raceOpts = opts;

    this.world = new World(this.scene, this.assets, this.tier, this.renderer);
    const path = this.world.build(def);
    this.renderer.toneMappingExposure = def.theme.exposure || 1;

    this.race = new Race({
      scene: this.scene, camera: this.camera, assets: this.assets,
      tier: this.tier, world: this.world, path,
    }, def, {
      laps: opts.mode === 'tt' ? 3 : opts.laps,
      fieldSize: opts.mode === 'tt' ? 1 : opts.fieldSize,
      difficulty: opts.difficulty,
      mode: opts.mode,
      autoPlayer: !!opts.autoPlayer,
    });

    this.hud.prepareMinimap(path);
    this.hud.show(true);
    this.menus.hideAll();
    this._initComposer();
    this.paused = false;
    this.accum = 0;
    this.audio.startEngine();
    this.audio.playMusic('race');
  }

  endRace() {
    if (this.race) { this.race.dispose(); this.race = null; }
    if (this.world) { this.world.dispose(); this.world = null; }
    this.hud.show(false);
    this.audio.stopEngine();
  }

  quitToMenu() {
    this.endRace();
    this.menus.show('main');
    this.audio.playMusic('menu');
  }

  togglePause(force) {
    if (!this.race) return;
    this.paused = force != null ? force : !this.paused;
    if (this.paused) { this.menus.show('pause'); this.audio.setEnginePaused(true); }
    else { this.menus.hideAll(); this.audio.setEnginePaused(false); }
  }

  onMenu(act) {
    switch (act) {
      case 'start': this.startRace(this.menus.raceOptions); break;
      case 'resume': this.togglePause(false); break;
      case 'restart': this.startRace(this.raceOpts); break;
      case 'retry': this.startRace(this.raceOpts); break;
      case 'quit': this.quitToMenu(); break;
      case 'next': this.quitToMenu(); break;
      case 'settingsChanged': this.applySettings(); break;
    }
  }

  applySettings() {
    const prev = this.tier.name;
    this.tier = activeTier();
    this.renderer.shadowMap.enabled = this.tier.shadows && Settings.get('shadows');
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, this.tier.pixelRatioCap));
    this.camera.fov = Settings.get('fov');
    this.camera.updateProjectionMatrix();
    this._initComposer();
    this.resize();
    if (prev !== this.tier.name && this.race) {
      // Quality tier changes the whole world build; rebuild on the next start.
      this.needsRebuild = true;
    }
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    const scale = Settings.get('adaptiveRes') ? this.renderScale : this.tier.resScale;
    const pr = Math.min(devicePixelRatio || 1, this.tier.pixelRatioCap) * scale;
    this.renderer.setPixelRatio(pr);
    if (this.composer) {
      this.composer.setPixelRatio(pr);
      this.composer.setSize(w, h);
    }
  }

  /* ---------------- the loop ---------------- */

  frame(now) {
    requestAnimationFrame((t) => this.frame(t));
    if (!this.lastT) this.lastT = now;
    let dt = (now - this.lastT) / 1000;
    this.lastT = now;
    // Clamp so an alt-tab or a GC pause can't teleport anyone through a wall.
    if (dt > 0.25) dt = 0.25;
    this.elapsed += dt;

    this._perf(dt);

    if (this._freeze && this.race) {
      // Diagnostic freeze: keep painting, but do not advance the simulation.
      this.world.update(dt, this.race.player.pos, this.elapsed, this.camera);
      this.input.endFrame();
      this.draw();
      return;
    }
    if (this.race && !this.paused) {
      const ctl = this.readControls(dt);

      this.accum += dt;
      let steps = 0;
      while (this.accum >= FIXED_DT && steps < MAX_STEPS) {
        this.race.update(FIXED_DT, ctl);
        this.accum -= FIXED_DT;
        steps++;
      }
      if (steps === MAX_STEPS) this.accum = 0;   // drop the backlog, stay real-time

      const alpha = this.accum / FIXED_DT;
      this.race.render(alpha, dt, this.camera, Settings.data);
      this.world.update(dt, this.race.player.pos, this.elapsed, this.camera);

      this.handleEvents();
      this.hud.update(this.race, Settings.data, this.fpsInfo);
      this.audio.update(dt, this.race);

      if (this.race.state === 'finished' && !this._resultsShown) {
        this._resultsShown = true;
        setTimeout(() => {
          if (!this.race) return;
          const title = this.race.player.place === 1 ? 'Victory!' :
            this.race.player.place <= 3 ? 'Podium finish' : 'Race complete';
          this.menus.showResults(this.race.results(), title);
          this.hud.show(false);
          this.audio.playMusic('results');
        }, 1400);
      }
      if (this.race.state !== 'finished') this._resultsShown = false;
    } else if (!this.race) {
      // Idle menu background: slow drift so the screen isn't dead.
      this.camera.position.set(Math.sin(this.elapsed * 0.08) * 6, 3, Math.cos(this.elapsed * 0.08) * 6);
      this.camera.lookAt(0, 1, 0);
    }

    if (this._sideLock) this._sideLock();
    this.input.endFrame();
    this.draw();
  }

  readControls(dt) {
    const i = this.input;
    if (i.justPressed('item') && this.race) this.race.useItem();
    if (i.justPressed('camera') && this.race) this.hud.message(this.race.cycleCamera());
    if (i.justPressed('reset') && this.race) this.race.player.respawn(this.race.path, this.world);
    if (this.race) this.race.setLookBehind(i.held('look'), dt);
    return {
      throttle: i.throttleAxis(),
      steer: i.steerAxis(),
      drift: i.held('drift'),
      nitro: i.held('nitro'),
    };
  }

  handleEvents() {
    for (const m of this.race.messages) this.hud.message(m);
    this.race.messages.length = 0;
    for (const e of this.race.items.drainEvents()) {
      this.audio.event(e);
      if (e.kart && e.kart.isPlayer) {
        if (e.type === 'hit') this.race.camShake = 1;
        if (e.type === 'blocked') this.hud.message('BLOCKED');
      }
    }
  }

  draw() {
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  /* ---------------- adaptive resolution ---------------- */

  _perf(dt) {
    this.frameTimes.push(dt * 1000);
    if (this.frameTimes.length > 45) this.frameTimes.shift();
    this._scaleCooldown -= dt;

    if (this.frameTimes.length < 30) return;
    const sorted = this.frameTimes.slice().sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    this.fpsInfo.ms = med;
    this.fpsInfo.fps = Math.round(1000 / med);
    this.fpsInfo.scale = this.renderScale;

    if (!Settings.get('adaptiveRes') || !this.race || this._scaleCooldown > 0) return;

    const target = Settings.get('targetFps');
    const budget = 1000 / target;
    let next = this.renderScale;
    if (med > budget * 1.22) next = Math.max(0.5, this.renderScale - 0.08);
    else if (med < budget * 0.82) next = Math.min(this.tier.resScale, this.renderScale + 0.05);

    if (Math.abs(next - this.renderScale) > 0.001) {
      this.renderScale = next;
      this._scaleCooldown = 0.7;
      this.resize();
    }
  }
}

window.addEventListener('DOMContentLoaded', () => { window.game = new Game(); });
