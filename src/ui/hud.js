import { ITEMS } from '../game/items.js';

/* HUD + minimap. All DOM writes are guarded so we only touch the
   document when a value actually changed — cheap on weak machines. */

const SUFFIX = ['th', 'st', 'nd', 'rd'];
function ordinal(n) {
  const v = n % 100;
  return SUFFIX[(v - 20) % 10] || SUFFIX[v] || SUFFIX[0];
}
export function formatTime(t) {
  if (t == null || !isFinite(t)) return '--:--.--';
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const cs = Math.floor((t * 100) % 100);
  return `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

const ICONS = {};
function itemIcon(id) {
  if (ICONS[id]) return ICONS[id];
  const info = ITEMS[id];
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(52, 44, 6, 64, 64, 66);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.35, info.color);
  g.addColorStop(1, shade(info.color, -0.55));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(64, 64, 54, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = 'rgba(10,14,24,.88)';
  ctx.font = 'bold 62px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(info.glyph, 64, 68);
  ICONS[id] = `url(${c.toDataURL()})`;
  return ICONS[id];
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, (n >> 16) + amt * 255));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt * 255));
  const b = Math.max(0, Math.min(255, (n & 255) + amt * 255));
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

export class Hud {
  constructor() {
    const $ = (id) => document.getElementById(id);
    this.el = {
      root: $('hud'), lapCount: $('lapCount'), posNum: $('posNum'), posSuf: $('posSuf'),
      raceTime: $('raceTime'), lapTime: $('lapTime'), bestTime: $('bestTime'),
      speedVal: $('speedVal'), speedFill: $('speedFill'), nitroFill: $('nitroFill'),
      itemSlot: $('itemSlot'), itemIcon: $('itemIcon'), itemCount: $('itemCount'),
      centerMsg: $('centerMsg'), lightRow: $('lightRow'), driftGlow: $('driftGlow'),
      minimap: $('minimap'), posTable: $('posTable'), fps: $('fpsMeter'),
    };
    this.mm = this.el.minimap.getContext('2d');
    this._cache = {};
    this.speedPathLen = 0;
    const p = document.getElementById('speedFill');
    this.speedPathLen = p.getTotalLength ? p.getTotalLength() : 260;
    p.style.strokeDasharray = `${this.speedPathLen}`;
  }

  show(on) { this.el.root.classList.toggle('hidden', !on); }

  _set(key, el, value) {
    if (this._cache[key] === value) return;
    this._cache[key] = value;
    el.textContent = value;
  }

  prepareMinimap(path) {
    const pts = path.outline(4);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of pts) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const pad = 22;
    const W = this.el.minimap.width, H = this.el.minimap.height;
    const sx = (W - pad * 2) / Math.max(1, maxX - minX);
    const sz = (H - pad * 2) / Math.max(1, maxZ - minZ);
    const s = Math.min(sx, sz);
    this.map = {
      pts, s, ox: pad + (W - pad * 2 - (maxX - minX) * s) / 2 - minX * s,
      oz: pad + (H - pad * 2 - (maxZ - minZ) * s) / 2 - minZ * s,
    };
  }

  drawMinimap(karts, player) {
    if (!this.map) return;
    const ctx = this.mm;
    const { pts, s, ox, oz } = this.map;
    const W = this.el.minimap.width, H = this.el.minimap.height;
    ctx.clearRect(0, 0, W, H);

    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = pts[i][0] * s + ox, y = pts[i][1] * s + oz;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,.16)';
    ctx.lineWidth = 11; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.strokeStyle = 'rgba(180,210,255,.5)';
    ctx.lineWidth = 7; ctx.stroke();

    // Start line marker.
    ctx.fillStyle = '#ffd23c';
    ctx.fillRect(pts[0][0] * s + ox - 3, pts[0][1] * s + oz - 3, 6, 6);

    for (const k of karts) {
      const x = k.pos.x * s + ox, y = k.pos.z * s + oz;
      ctx.beginPath();
      ctx.arc(x, y, k.isPlayer ? 5.5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = k.isPlayer ? '#ffffff' : '#' + k.character.color.toString(16).padStart(6, '0');
      ctx.fill();
      if (k.isPlayer) {
        ctx.strokeStyle = '#39d0ff'; ctx.lineWidth = 2; ctx.stroke();
      }
    }
  }

  update(race, settings, fps) {
    const k = race.player;
    const total = race.opts.laps;

    this._set('lap', this.el.lapCount, `${Math.min(k.lap + 1, total)}/${total}`);
    this._set('posN', this.el.posNum, String(k.place));
    this._set('posS', this.el.posSuf, ordinal(k.place));
    this._set('rt', this.el.raceTime, formatTime(race.time));
    this._set('lt', this.el.lapTime, formatTime(race.time - k.lastLapStart));
    this._set('bt', this.el.bestTime, formatTime(race.bestLap));

    const kmh = Math.round(k.speedKmh);
    this._set('spd', this.el.speedVal, String(kmh));
    const frac = Math.min(1, k.speedKmh / 230);
    const off = this.speedPathLen * (1 - frac);
    if (this._cache.spdOff !== off) {
      this._cache.spdOff = off;
      this.el.speedFill.style.strokeDashoffset = String(off);
    }

    const nf = Math.round(k.nitro * 100);
    if (this._cache.nitro !== nf) {
      this._cache.nitro = nf;
      this.el.nitroFill.style.width = nf + '%';
      this.el.nitroFill.classList.toggle('full', nf >= 99);
    }

    const itemKey = k.item ? k.item + k.itemCount : 'none';
    if (this._cache.item !== itemKey) {
      this._cache.item = itemKey;
      this.el.itemIcon.style.backgroundImage = k.item ? itemIcon(k.item) : 'none';
      this.el.itemCount.textContent = k.itemCount > 1 ? '× ' + k.itemCount : '';
    }
    this.el.itemSlot.classList.toggle('roll', k.itemRolling > 0);

    const dl = k.drifting ? k.driftLevel : 0;
    if (this._cache.drift !== dl) {
      this._cache.drift = dl;
      this.el.driftGlow.className = 'drift-glow' + (dl ? ' l' + dl : '');
    }

    // Countdown lights.
    if (race.state === 'countdown') {
      this.el.lightRow.classList.remove('hidden');
      const n = 3 - Math.min(3, Math.floor((3.6 - race.countdown) / 0.9));
      const lit = 3 - n;
      const kids = this.el.lightRow.children;
      for (let i = 0; i < 3; i++) kids[i].className = i < lit ? 'on' : '';
    } else if (!this.el.lightRow.classList.contains('hidden')) {
      const kids = this.el.lightRow.children;
      for (let i = 0; i < 3; i++) kids[i].className = 'go';
      setTimeout(() => this.el.lightRow.classList.add('hidden'), 600);
    }

    // Standings strip.
    const key = race.order.map((o) => o.name).join('|');
    if (this._cache.order !== key) {
      this._cache.order = key;
      this.el.posTable.innerHTML = race.order.map((o, i) =>
        `<div class="pt-row${o.isPlayer ? ' you' : ''}"><span class="n">${i + 1}</span>` +
        `<span class="sw" style="background:#${o.character.color.toString(16).padStart(6, '0')}"></span>` +
        `<span>${o.name}</span></div>`).join('');
    }

    this.drawMinimap(race.karts, k);

    if (settings.showFps) {
      this.el.fps.classList.remove('hidden');
      this._set('fps', this.el.fps, `${fps.fps} fps · ${fps.ms.toFixed(1)} ms · ${fps.scale.toFixed(2)}×`);
    } else this.el.fps.classList.add('hidden');
  }

  message(text) {
    const el = this.el.centerMsg;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }
}
