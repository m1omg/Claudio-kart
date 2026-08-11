import { TRACKS } from '../world/tracks.js';
import { TrackPath } from '../world/path.js';
import { Settings, DEFAULTS, detectTier } from '../core/settings.js';
import { ACTIONS, keyLabel } from '../core/input.js';
import { formatTime } from './hud.js';

/* Menu system: screen stack, track select with generated map previews,
   settings, and the rebinding UI. */

const $ = (id) => document.getElementById(id);

export class Menus {
  constructor(input, onAction) {
    this.input = input;
    this.onAction = onAction;
    this.screens = {
      load: $('loadScreen'), main: $('mainMenu'), track: $('trackSelect'),
      settings: $('settings'), controls: $('controls'), pause: $('pause'), results: $('results'),
    };
    this.stack = [];
    this.selected = 0;
    this.previewCache = new Map();

    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      this.handle(btn.dataset.act);
    });
  }

  show(name) {
    for (const k in this.screens) this.screens[k].classList.toggle('hidden', k !== name);
    this.current = name;
    if (name === 'track') this.buildTrackGrid();
    if (name === 'settings') this.buildSettings();
    if (name === 'controls') this.buildBinds();
    document.getElementById('ui').style.pointerEvents = name ? 'auto' : 'none';
  }
  hideAll() {
    for (const k in this.screens) this.screens[k].classList.add('hidden');
    this.current = null;
  }

  handle(act) {
    switch (act) {
      case 'play': case 'single': this.mode = act === 'play' ? 'gp' : 'single'; this.show('track'); break;
      case 'timetrial': this.mode = 'tt'; this.show('track'); break;
      case 'settings': this.returnTo = this.current; this.show('settings'); break;
      case 'controls': this.returnTo = this.current; this.show('controls'); break;
      case 'resetBinds': this.input.resetBinds(); this.buildBinds(); break;
      case 'back':
        if (this.returnTo && (this.returnTo === 'pause')) { this.show('pause'); this.returnTo = null; }
        else if (this.current === 'settings' || this.current === 'controls') {
          this.show(this.returnTo === 'track' ? 'track' : 'main'); this.returnTo = null;
        } else this.show('main');
        break;
      default: this.onAction(act); break;
    }
  }

  get raceOptions() {
    return {
      trackIndex: this.selected,
      fieldSize: parseInt($('fieldSize').value, 10),
      laps: parseInt($('lapCountSel').value, 10),
      difficulty: parseInt($('difficulty').value, 10),
      mode: this.mode || 'single',
    };
  }

  /* ---------------- track select ---------------- */

  buildTrackGrid() {
    const grid = $('trackGrid');
    if (grid.childElementCount === TRACKS.length) {
      [...grid.children].forEach((c, i) => c.classList.toggle('sel', i === this.selected));
      return;
    }
    grid.innerHTML = '';
    TRACKS.forEach((t, i) => {
      const card = document.createElement('div');
      card.className = 'track-card' + (i === this.selected ? ' sel' : '');
      const cv = document.createElement('canvas');
      cv.width = 320; cv.height = 200;
      card.appendChild(cv);
      const best = bestFor(t.id);
      card.insertAdjacentHTML('beforeend',
        `<div class="tc-diff">${'★'.repeat(t.difficulty)}${'☆'.repeat(4 - t.difficulty)}</div>` +
        `<div class="tc-meta"><div class="tc-name">${t.name}</div>` +
        `<div class="tc-sub">${t.subtitle}${best ? ' · ' + formatTime(best) : ''}</div></div>`);
      card.addEventListener('click', () => {
        this.selected = i;
        [...grid.children].forEach((c, j) => c.classList.toggle('sel', j === i));
      });
      grid.appendChild(card);
      this.drawPreview(cv, t);
    });
  }

  drawPreview(cv, def) {
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    const th = def.theme;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#' + th.sky.top.toString(16).padStart(6, '0'));
    g.addColorStop(0.62, '#' + th.sky.horizon.toString(16).padStart(6, '0'));
    g.addColorStop(1, '#' + th.sky.ground.toString(16).padStart(6, '0'));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    let pts = this.previewCache.get(def.id);
    if (!pts) {
      const path = new TrackPath(def.points, { samples: 240, halfWidth: def.halfWidth, widthAt: def.widthAt });
      pts = path.outline(2);
      this.previewCache.set(def.id, pts);
    }
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of pts) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const pad = 30;
    const s = Math.min((W - pad * 2) / (maxX - minX), (H - pad * 2 - 26) / (maxZ - minZ));
    const ox = pad + (W - pad * 2 - (maxX - minX) * s) / 2 - minX * s;
    const oz = pad + (H - pad * 2 - 26 - (maxZ - minZ) * s) / 2 - minZ * s;

    ctx.beginPath();
    pts.forEach(([x, z], i) => {
      const px = x * s + ox, pz = z * s + oz;
      i ? ctx.lineTo(px, pz) : ctx.moveTo(px, pz);
    });
    ctx.closePath();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 13; ctx.stroke();
    ctx.strokeStyle = 'rgba(240,248,255,.92)'; ctx.lineWidth = 8; ctx.stroke();
    ctx.strokeStyle = 'rgba(60,70,90,.9)'; ctx.lineWidth = 5; ctx.stroke();
    ctx.setLineDash([3, 5]);
    ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.setLineDash([]);
  }

  /* ---------------- settings ---------------- */

  buildSettings() {
    const list = $('settingsList');
    const auto = detectTier();
    const rows = [
      { key: 'quality', name: 'Graphics quality', desc: `Auto detects: ${auto}`,
        type: 'select', options: [['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] },
      { key: 'adaptiveRes', name: 'Adaptive resolution', desc: 'Drops internal resolution to protect the frame rate', type: 'bool' },
      { key: 'targetFps', name: 'Target frame rate', desc: 'What adaptive resolution aims for', type: 'select',
        options: [[30, '30'], [60, '60'], [120, '120']] },
      { key: 'shadows', name: 'Shadows', desc: 'Sun shadow map', type: 'bool' },
      { key: 'bloom', name: 'Bloom', desc: 'Glow on lights, boosts and neon', type: 'bool' },
      { key: 'fov', name: 'Field of view', desc: '', type: 'range', min: 60, max: 100, step: 1 },
      { key: 'cameraShake', name: 'Camera shake', desc: '', type: 'range', min: 0, max: 1.5, step: 0.1 },
      { key: 'masterVolume', name: 'Master volume', desc: '', type: 'range', min: 0, max: 1, step: 0.05 },
      { key: 'sfxVolume', name: 'Effects volume', desc: '', type: 'range', min: 0, max: 1, step: 0.05 },
      { key: 'musicVolume', name: 'Music volume', desc: 'Generative synthwave soundtrack', type: 'range', min: 0, max: 1, step: 0.05 },
      { key: 'showFps', name: 'Show performance meter', desc: 'fps · frame time · render scale', type: 'bool' },
    ];
    list.innerHTML = '';
    for (const r of rows) {
      const row = document.createElement('div');
      row.className = 'set-row';
      const left = document.createElement('div');
      left.innerHTML = `<div class="name">${r.name}</div>${r.desc ? `<div class="desc">${r.desc}</div>` : ''}`;
      row.appendChild(left);

      const wrap = document.createElement('div');
      wrap.style.display = 'flex'; wrap.style.alignItems = 'center'; wrap.style.gap = '10px';

      if (r.type === 'bool') {
        const b = document.createElement('button');
        b.className = 'btn';
        b.style.padding = '8px 18px'; b.style.fontSize = '13px';
        const sync = () => { b.textContent = Settings.get(r.key) ? 'On' : 'Off'; b.classList.toggle('primary', !!Settings.get(r.key)); };
        sync();
        b.onclick = () => { Settings.set(r.key, !Settings.get(r.key)); sync(); this.onAction('settingsChanged'); };
        wrap.appendChild(b);
      } else if (r.type === 'select') {
        const sel = document.createElement('select');
        for (const [v, label] of r.options) {
          const o = document.createElement('option');
          o.value = String(v); o.textContent = label;
          if (String(Settings.get(r.key)) === String(v)) o.selected = true;
          sel.appendChild(o);
        }
        sel.onchange = () => {
          const v = sel.value;
          Settings.set(r.key, isNaN(Number(v)) ? v : Number(v));
          this.onAction('settingsChanged');
        };
        wrap.appendChild(sel);
      } else {
        const inp = document.createElement('input');
        inp.type = 'range'; inp.min = r.min; inp.max = r.max; inp.step = r.step;
        inp.value = Settings.get(r.key);
        const val = document.createElement('span');
        val.className = 'val'; val.textContent = Settings.get(r.key);
        inp.oninput = () => {
          Settings.set(r.key, parseFloat(inp.value));
          val.textContent = inp.value;
          this.onAction('settingsChanged');
        };
        wrap.appendChild(inp); wrap.appendChild(val);
      }
      row.appendChild(wrap);
      list.appendChild(row);
    }
  }

  /* ---------------- key bindings ---------------- */

  buildBinds() {
    const list = $('bindList');
    list.innerHTML = '';
    for (const a of ACTIONS) {
      const row = document.createElement('div');
      row.className = 'bind-row';
      row.innerHTML = `<span class="name">${a.name}</span>`;
      const keys = document.createElement('div');
      keys.style.display = 'flex'; keys.style.gap = '6px';
      for (let slot = 0; slot < 2; slot++) {
        const b = document.createElement('button');
        b.className = 'bind-key';
        b.textContent = keyLabel((this.input.binds[a.id] || [])[slot]);
        b.onclick = () => {
          if (b.classList.contains('listening')) return;
          b.classList.add('listening');
          b.textContent = 'press…';
          this.input.rebind(a.id, slot, () => this.buildBinds());
        };
        keys.appendChild(b);
      }
      row.appendChild(keys);
      list.appendChild(row);
    }
  }

  /* ---------------- results ---------------- */

  showResults(rows, title) {
    $('resultsTitle').textContent = title;
    $('resultsTable').innerHTML = rows.map((r) =>
      `<div class="res-row${r.isPlayer ? ' you' : ''}">` +
      `<span class="p">${r.place}</span>` +
      `<span><span class="sw" style="display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:8px;background:#${r.color.toString(16).padStart(6, '0')}"></span>${r.name}</span>` +
      `<span class="t">${r.time != null ? formatTime(r.time) : 'DNF'}</span>` +
      `<span class="t">best ${formatTime(r.best)}</span></div>`).join('');
    this.show('results');
  }

  setLoading(frac, text) {
    $('loadFill').style.width = Math.round(frac * 100) + '%';
    if (text) $('loadText').textContent = text;
  }
}

function bestFor(id) {
  try { const v = localStorage.getItem('nitrorally.best.' + id); return v ? parseFloat(v) : null; }
  catch { return null; }
}
