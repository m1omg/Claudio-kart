/* Persistent user settings with sane defaults + auto quality detection. */
const KEY = 'nitrorally.settings.v1';

export const DEFAULTS = {
  quality: 'auto',      // auto | low | medium | high
  shadows: true,
  bloom: true,
  motionBlurSpeed: true,
  ssao: false,
  adaptiveRes: true,
  targetFps: 60,
  fov: 72,
  camera: 0,            // 0 chase, 1 close, 2 hood
  masterVolume: 0.8,
  sfxVolume: 0.9,
  musicVolume: 0.35,
  showFps: false,
  cameraShake: 1,
};

export const Settings = {
  data: { ...DEFAULTS },
  load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (s && typeof s === 'object') this.data = { ...DEFAULTS, ...s };
    } catch { /* ignore */ }
    return this.data;
  },
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* ignore */ } },
  get(k) { return this.data[k]; },
  set(k, v) { this.data[k] = v; this.save(); },
  reset() { this.data = { ...DEFAULTS }; this.save(); },
};

/**
 * Heuristic tier detection. A 2017 MacBook Air (Intel HD 6000, 1440x900 @2x)
 * lands on 'low'; anything with a discrete GPU string lands on 'high'.
 */
export function detectTier() {
  let renderer = '';
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      else renderer = String(gl.getParameter(gl.RENDERER) || '');
    }
  } catch { /* ignore */ }

  const r = renderer.toLowerCase();
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  const mobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);

  // Known-weak integrated parts.
  const weak = /(hd graphics (4|5|6)\d{3}|hd graphics (3000|4000)|uhd graphics 6|iris.*(5|6)\d{2}|mali-[tg]?[0-7]|adreno [345]|powervr|swiftshader|llvmpipe|software)/.test(r);
  const strong = /(rtx|geforce (gtx|rtx)|radeon (rx|pro)|apple m[1-9]|arc a\d|quadro)/.test(r);

  if (weak || mobile || cores <= 2 || mem <= 2) return 'low';
  if (strong && cores >= 8) return 'high';
  if (cores >= 8 && mem >= 8) return 'high';
  return 'medium';
}

export const TIERS = {
  low: {
    // Shadows stay ON even here, but only the karts cast them. A vehicle with
    // no shadow reads as hovering no matter how exactly its wheels touch, and
    // six low-poly karts into a 512 map is far cheaper than the alternative
    // of the whole scene casting.
    pixelRatioCap: 1.0, resScale: 0.72, shadows: true, shadowSize: 512,
    richShadows: false, shadowRange: 55,
    bloom: false, anisotropy: 2, texSize: 512, sceneryDensity: 0.45,
    particleBudget: 120, drawDistance: 420, grassBlades: false, reflections: false,
  },
  medium: {
    richShadows: true, shadowRange: 90,
    pixelRatioCap: 1.25, resScale: 0.9, shadows: true, shadowSize: 1024,
    bloom: true, anisotropy: 4, texSize: 1024, sceneryDensity: 0.8,
    particleBudget: 320, drawDistance: 700, grassBlades: true, reflections: false,
  },
  high: {
    richShadows: true, shadowRange: 120,
    pixelRatioCap: 2.0, resScale: 1.0, shadows: true, shadowSize: 2048,
    bloom: true, anisotropy: 8, texSize: 1024, sceneryDensity: 1.0,
    particleBudget: 700, drawDistance: 1100, grassBlades: true, reflections: true,
  },
};

export function activeTier() {
  const q = Settings.get('quality');
  const name = q === 'auto' ? detectTier() : q;
  return { name, ...TIERS[name] };
}
