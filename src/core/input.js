/* ============================================================
   Input — fully remappable keyboard + gamepad.
   Actions are polled as analog values so the physics step can be
   completely frame-rate independent.
   ============================================================ */

export const ACTIONS = [
  { id: 'accel',  name: 'Accelerate', def: ['ArrowUp', 'KeyW'] },
  { id: 'brake',  name: 'Brake / Reverse', def: ['ArrowDown', 'KeyS'] },
  { id: 'left',   name: 'Steer left', def: ['ArrowLeft', 'KeyA'] },
  { id: 'right',  name: 'Steer right', def: ['ArrowRight', 'KeyD'] },
  { id: 'drift',  name: 'Drift / Hop', def: ['ShiftLeft', 'ShiftRight'] },
  { id: 'item',   name: 'Use item', def: ['ControlLeft', 'KeyE'] },
  { id: 'nitro',  name: 'Nitro', def: ['Space'] },
  { id: 'look',   name: 'Look behind', def: ['KeyB'] },
  { id: 'reset',  name: 'Respawn', def: ['KeyR'] },
  { id: 'camera', name: 'Change camera', def: ['KeyC'] },
];

// Gamepad mapping (standard layout). axes are [index, sign].
const PAD = {
  accel: { buttons: [7, 0] },
  brake: { buttons: [6, 1] },
  left:  { axis: [0, -1], buttons: [14] },
  right: { axis: [0, 1], buttons: [15] },
  drift: { buttons: [5, 4, 2] },
  item:  { buttons: [3, 1] },
  nitro: { buttons: [0, 2] },
  look:  { buttons: [11] },
  reset: { buttons: [8] },
  camera:{ buttons: [9] },
};

const KEY_LABELS = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  ShiftLeft: 'L Shift', ShiftRight: 'R Shift', ControlLeft: 'L Ctrl', ControlRight: 'R Ctrl',
  AltLeft: 'L Alt', AltRight: 'R Alt', Space: 'Space', Enter: 'Enter', Escape: 'Esc',
  Tab: 'Tab', Backspace: 'Bksp', CapsLock: 'Caps',
};

export function keyLabel(code) {
  if (!code) return '—';
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}

const STORE_KEY = 'nitrorally.binds.v1';

export class Input {
  constructor() {
    this.binds = {};
    this.down = new Set();
    this.pressedThisFrame = new Set();
    this.capture = null;           // callback while rebinding
    this.padIndex = null;
    this._prevAction = {};
    this.load();

    addEventListener('keydown', (e) => {
      if (this.capture) {
        e.preventDefault();
        const cb = this.capture; this.capture = null; cb(e.code);
        return;
      }
      // Don't swallow browser shortcuts with modifiers held.
      if (!e.metaKey && !e.ctrlKey && this._isBound(e.code)) e.preventDefault();
      if (!this.down.has(e.code)) this.pressedThisFrame.add(e.code);
      this.down.add(e.code);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
    addEventListener('gamepadconnected', (e) => { this.padIndex = e.gamepad.index; });
    addEventListener('gamepaddisconnected', () => { this.padIndex = null; });
  }

  _isBound(code) {
    for (const a of ACTIONS) if (this.binds[a.id] && this.binds[a.id].includes(code)) return true;
    return false;
  }

  load() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch { /* ignore */ }
    for (const a of ACTIONS) {
      const s = saved && saved[a.id];
      this.binds[a.id] = Array.isArray(s) && s.length ? s.slice(0, 2) : a.def.slice();
    }
  }
  save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(this.binds)); } catch { /* ignore */ } }
  resetBinds() { for (const a of ACTIONS) this.binds[a.id] = a.def.slice(); this.save(); }

  /** Rebind slot 0 or 1 of an action; resolves with the chosen key code. */
  rebind(actionId, slot, onDone) {
    this.capture = (code) => {
      if (code !== 'Escape') {
        // Remove this key from any other action so bindings stay unique.
        for (const a of ACTIONS) {
          if (a.id === actionId) continue;
          this.binds[a.id] = this.binds[a.id].filter((c) => c !== code);
        }
        const arr = this.binds[actionId].slice();
        arr[slot] = code;
        this.binds[actionId] = arr.filter(Boolean);
        this.save();
      }
      onDone && onDone();
    };
  }

  pad() {
    if (!navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    if (this.padIndex != null && pads[this.padIndex]) return pads[this.padIndex];
    for (const p of pads) if (p && p.connected) { this.padIndex = p.index; return p; }
    return null;
  }

  /** Analog 0..1 value for an action (keyboard is 0 or 1, triggers are analog). */
  value(id) {
    const keys = this.binds[id] || [];
    for (const k of keys) if (this.down.has(k)) return 1;
    const p = this.pad();
    if (p) {
      const m = PAD[id];
      if (m) {
        if (m.buttons) {
          for (const b of m.buttons) {
            const btn = p.buttons[b];
            if (btn && (btn.pressed || btn.value > 0.12)) return Math.max(0.0, btn.value || 1);
          }
        }
        if (m.axis) {
          const v = p.axes[m.axis[0]] * m.axis[1];
          if (v > 0.16) return Math.min(1, (v - 0.16) / 0.84);
        }
      }
    }
    return 0;
  }

  held(id) { return this.value(id) > 0.35; }

  /** True only on the frame the action went from released to held. */
  justPressed(id) {
    const now = this.held(id);
    const was = this._prevAction[id] || false;
    return now && !was;
  }

  /** Must be called once per rendered frame, after all justPressed queries. */
  endFrame() {
    for (const a of ACTIONS) this._prevAction[a.id] = this.held(a.id);
    this.pressedThisFrame.clear();
  }

  /** Convenience: steering axis in [-1, 1] with analog stick support. */
  steerAxis() {
    const p = this.pad();
    if (p) {
      const ax = p.axes[0] || 0;
      if (Math.abs(ax) > 0.16) {
        const s = Math.sign(ax) * (Math.abs(ax) - 0.16) / 0.84;
        return Math.max(-1, Math.min(1, s));
      }
    }
    return this.value('right') - this.value('left');
  }

  throttleAxis() { return this.value('accel') - this.value('brake'); }
}
