'use strict';
// Physical ANSI grid. id is the Windows-protocol index, slot is the AA-protocol index.
const keys = [];
function row(y, labels, ids, slots, usages, widths = {}, gaps = {}) {
  let x = 0;
  labels.split(' ').forEach((name, i) => {
    const w = widths[i] || 1;
    x += gaps[i] || 0;
    keys.push({
      name,
      id: ids[i],
      slot: slots[i],
      usage: usages[i],
      x,
      y,
      w,
      u: (x + w * 0.5 - 0.5) / 15.45,
      v: y / 5.44,
    });
    x += w;
  });
}
const seq = (n, len) => Array.from({ length: len }, (_, i) => i + n);
const letters = (str) => Array.from(str, (c) => c.charCodeAt(0) - 61);
row(
  0,
  'Esc F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12 Del',
  [...seq(1, 13), 119],
  [...seq(0, 13), 106],
  [41, ...seq(58, 12), 76],
  {},
  { 1: 0.5, 5: 0.25, 9: 0.25, 13: 0.25 },
);
row(
  1.23,
  '` 1 2 3 4 5 6 7 8 9 0 - = Backspace Home',
  [...seq(19, 13), 103, 117],
  [...seq(16, 13), 92, 107],
  [53, ...seq(30, 10), 45, 46, 42, 74],
  { 13: 2 },
  { 14: 0.45 },
);
row(
  2.23,
  'Tab Q W E R T Y U I O P [ ] \\ PgUp',
  [...seq(37, 13), 67, 118],
  [...seq(32, 13), 97, 105],
  [43, ...letters('QWERTYUIOP'), 47, 48, 49, 75],
  { 0: 1.5, 13: 1.5 },
  { 14: 0.45 },
);
row(
  3.23,
  "Caps A S D F G H J K L ; ' Enter PgDn",
  [...seq(55, 12), 85, 121],
  [...seq(48, 12), 76, 108],
  [57, ...letters('ASDFGHJKL'), 51, 52, 40, 78],
  { 0: 1.75, 12: 2.25 },
  { 13: 0.45 },
);
row(
  4.23,
  'Shift Z X C V B N M , . / Shift ↑',
  [...seq(73, 12), 101],
  [...seq(64, 12), 90],
  [225, ...letters('ZXCVBNM'), 54, 55, 56, 229, 82],
  { 0: 2.25, 11: 1.75 },
  { 12: 0.38 },
);
row(
  5.23,
  'Ctrl Win Alt Space Alt Fn Ctrl ← ↓ →',
  [91, 92, 93, 94, 95, 96, 98, 99, 100, 102],
  [80, 81, 82, 83, 84, 85, 87, 88, 89, 91],
  [224, 227, 226, 44, 230, 175, 228, 80, 81, 79],
  { 0: 1.25, 1: 1.25, 2: 1.25, 3: 6.25 },
  { 7: 0.38 },
);
for (const k of keys) if (k.id >= 99 && k.id <= 102) k.y += 0.21;
const byId = (id) => keys.find((k) => k.id === Number(id));
const locked = (id, layer) => id === 96 || (layer === 'fn' && [1, 67, 92, 103, 117, 119].includes(id));
const palettes = {
  Afterglow: ['#44E6FF', '#5973FF', '#AB52FF', '#FF58BD'],
  Sundown: ['#FF295B', '#FF8A42', '#FFDA86', '#FF5877'],
  'Ice mint': ['#00BFFA', '#5FFFDD', '#B5FFF0'],
  Ultraviolet: ['#775AFF', '#E161FF', '#FFB6FF'],
  'Red shift': ['#FF1435', '#420018'],
  Ocean: ['#0067FF', '#50FFF3'],
  'Northern lights': ['#55F2AD', '#1DA5EF', '#BD58FF'],
  Spectrum: ['#FF2841', '#FFA62A', '#9FF539', '#26F4D6', '#216AFF', '#CD33FF'],
};
const builtins = [
  'Off',
  'Static',
  'Single on',
  'Single off',
  'Glittering',
  'Falling',
  'Colourful',
  'Breathing',
  'Spectrum',
  'Outward',
  'Scrolling',
  'Rolling',
  'Rotating',
  'Explode',
  'Launch',
  'Ripples',
  'Flowing',
  'Pulsating',
  'Tilt',
  'Shuttle',
];
const effects = ['Flow', 'Pulse', 'Orbit', 'Ripple', 'Sparkle', 'Audio'];
const media = {
  Mute: 226,
  'Volume up': 233,
  'Volume down': 234,
  'Play / pause': 205,
  Next: 181,
  Previous: 182,
  Stop: 183,
  Calculator: 402,
};
const keyChoices = Object.fromEntries(
  keys
    .filter((k) => k.id !== 96)
    .map((k) => [k.usage, ([84, 95, 98].includes(k.id) ? 'Right ' : '') + k.name]),
);
Object.assign(keyChoices, {
  70: 'Print screen',
  71: 'Scroll lock',
  72: 'Pause',
  73: 'Insert',
  77: 'End',
  101: 'Menu',
  231: 'Right Win',
});
const fresh = () => ({
  mode: 'live',
  effect: 'Flow',
  palette: palettes.Afterglow.slice(),
  speed: 35,
  light: 88,
  spread: 100,
  paintLevel: 100,
  vibrance: 100,
  dir: 0,
  paint: {},
  brush: '#FF61BD',
  builtin: 16,
  colour: '#8965FF',
  rainbow: true,
  bLevel: 4,
  bSpeed: 3,
  bDir: 0,
  base: {},
  fn: {},
  macros: [],
  sleep: 2,
  delay: 2,
  win: false,
  tab: false,
  f4: false,
});
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const colourHex = (a) =>
  '#' +
  a
    .map((x) => Math.round(x).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
const validColour = (s) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
const phase = (t) => t - Math.floor(t);
const tau = Math.PI * 2;
function mix(p, t) {
  const v = phase(t) * p.length,
    i = Math.floor(v),
    a = p[i],
    b = p[(i + 1) % p.length];
  return a.map((x, j) => x + (b[j] - x) * (v - i));
}
// Only the firmware's own effects can keep moving without a host. Map Live
// controls to its one-colour/rainbow choice and five hardware levels.
function onboardEffect(s) {
  const modes = {
    Flow: [16, 10, 18][s.dir >> 1],
    Pulse: 17, Orbit: 12, Ripple: 15, Sparkle: 4, Audio: 7,
  };
  return {
    builtin: s.light ? modes[s.effect] : 0,
    colour: s.palette[0],
    rainbow: s.palette.some((colour) => colour !== s.palette[0]),
    bLevel: Math.max(1, Math.round(s.light / 20)),
    bSpeed: 1 + Math.round(4 * (s.speed - 1) / 99),
    bDir: s.dir % 2,
  };
}
const liveRate = (speed) => 0.025 + speed * 0.003;
function colours(s, seconds, bands) {
  const builtin = s.mode === 'builtin',
    b = s.builtin;
  const p = (builtin ? (s.rainbow || [6, 8].includes(b) ? palettes.Spectrum : [s.colour]) : s.palette).map(
    rgb,
  );
  const t = seconds * (builtin ? 0.045 * s.bSpeed : liveRate(s.speed)),
    w = 100 / s.spread;
  const out = {};
  for (const k of keys) {
    const x = k.u,
      y = k.v,
      d = Math.hypot(x - 0.5, (y - 0.5) * 0.46),
      theta = Math.atan2((y - 0.5) * 0.46, x - 0.5) / tau;
    const hash = phase(Math.sin(k.id * 771) * 8301.3);
    const u = [x, 1 - x, y, 1 - y, (x + y) * 0.5, 1 - (x + y) * 0.5][s.dir];
    let z = u * w - t,
      g = s.light / 100;
    if (s.mode === 'paint') {
      out[k.id] = rgb(s.paint[k.id] || '#000000').map((v) => Math.round((v * s.paintLevel) / 100));
      continue;
    }
    if (builtin) {
      const q = t * (s.bDir ? -1 : 1);
      g = s.bLevel / 5;
      z = x - q;
      switch (b) {
        case 0:
          g = 0;
          break;
        case 1:
          z = x * 0.85;
          break;
        case 2:
        case 3:
        case 4:
        case 6:
          z = hash + t;
          {
            const a = phase(hash + t * (1 + hash)) * 3;
            g *= b === 6 ? 1 : b === 3 ? clamp(a) : 0.05 + 0.95 * clamp(1 - a);
          }
          break;
        case 5:
          z = y - t * 3 + Math.floor(x * 16) * 0.27;
          g *= 1 - phase(z);
          break;
        case 7:
          z = x;
          g *= 0.52 + 0.48 * Math.cos(t * tau);
          break;
        case 8:
          z = t;
          break;
        case 9:
        case 13:
        case 15:
          z = d * 2 - t;
          g *= 0.15 + 0.85 * Math.pow((1 + Math.cos(z * tau * (b === 15 ? 2 : 1))) / 2, b === 13 ? 5 : 1);
          break;
        case 10:
          z = y * 0.8 - q;
          break;
        case 11:
          z = x - q;
          g *= 0.15 + 0.85 * phase(z * 2);
          break;
        case 12:
          z = theta - q;
          break;
        case 14:
          z = x - t * 2;
          g *= 0.1 + 0.9 * phase(z);
          break;
        case 16:
          z = x - q + 0.12 * Math.sin(y * 3 + t);
          break;
        case 17:
          z = t;
          g *= 0.2 + 0.8 * Math.abs(Math.sin(t * tau * 2));
          break;
        case 18:
          z = x + y * 0.4 - q;
          break;
        case 19:
          z = x;
          g *= 0.06 + 0.94 * Math.exp(-32 * (x - 0.5 - 0.5 * Math.sin(t * tau)) ** 2);
          break;
      }
    } else {
      const sign = s.dir % 2 ? -1 : 1;
      if (s.effect === 'Orbit') z = theta * w - sign * t + (s.dir >> 1) / 4;
      if (s.effect === 'Ripple') z = d * 2 * w - sign * t;
      if (s.effect === 'Pulse') {
        z = u * w * 0.28 - t;
        g *= 0.12 + 0.88 * (0.5 + 0.5 * Math.cos(t * tau));
      }
      if (s.effect === 'Sparkle') {
        z = hash + u * w - t;
        g *= 0.06 + 0.94 * Math.pow(0.5 + 0.5 * Math.cos((hash + t * (1 + hash)) * tau), 5);
      }
      if (s.effect === 'Audio') {
        const a = bands
          ? bands[Math.min(bands.length - 1, Math.floor(x * bands.length))] / 255
          : 0.52 + 0.24 * Math.cos((x * 3 + t) * tau) + 0.15 * Math.sin((x * 9 - t) * tau);
        g *= clamp((a + y - 1) * 6 + 0.28, 0.08);
        z = u * w - t;
      }
    }
    out[k.id] = mix(p, z).map((val) => Math.round(val * g));
  }
  return out;
}

// The preview is display RGB. LED duty cycles are much closer to linear.
// Apply a relative power curve only on output. Preserving the brightest
// channel keeps the brightness slider independent and neutral colours neutral.
function ledFrame(frame, vibrance) {
  if (vibrance === 0) return frame;
  const corrected = {};
  const power = 1 + clamp(vibrance, 0, 150) * 0.012;
  for (const { id } of keys) {
    const c = frame[id],
      peak = Math.max(...c);
    corrected[id] = peak ? c.map((v) => Math.round(peak * (v / peak) ** power)) : [0, 0, 0];
  }
  return corrected;
}

// The Windows tray companion takes its key geometry from this same layout.
if (typeof module !== 'undefined')
  module.exports = { keys, effects, liveRate, validColour, rgb, fresh, colours, ledFrame };
