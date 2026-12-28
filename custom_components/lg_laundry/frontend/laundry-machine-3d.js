// The washer and dryer in 3D: what laundry-machine-card.js shows beside the words. Loaded by the card when it is first
// drawn. Plain WebGL 2 without a library; everything here (shapes, cloth, water, light) is computed, there are no textures
// or models to download.
//
//   const view = createView(canvas, "washer")   throws when the browser has no WebGL 2
//   view.update({ state, phase, ... })          see DATA below
//   view.show(true | false)                     on screen or not: hidden views cost nothing
//   view.destroy()
//
// All cards share one WebGL context (browsers allow only a few) that draws each machine and copies it to the card's own
// canvas. A view that has nothing moving isn't drawn at all, nor is one under a dialog; the frame rate goes down on slow devices.
//
// The parts, in this order: numbers and matrices, shapes, shaders, the load (cloth), the scenes (what each state looks
// like), the light ring, the display, the small things that fly (suds, drops, steam, air), the stage, the view.

// DATA, what update() takes; all but state are optional
const DATA = {
  state: "off",       // as lg_laundry reports it, or unavailable / unknown
  phase: "off",       // the same, but the phase the cycle stopped in while paused
  held: false,        // paused
  door: false,        // the door is open
  progress: 0,        // 0..1
  fill: undefined,    // 0..1: how full of water, instead of what fits the state (the setup app shows with it how far it is)
  display: "",        // up to 5 characters
  temp: "warm",       // cold, warm, hot: the water
  soil: 0.2,          // 0..0.4: how cloudy the water gets
  spin: 0.7,          // 0..1: how fast, 0 = no spin
  heat: 0.7,          // 0..1: the dryer's temperature
  steam: false,
  turbo: false,       // TurboWash
  turning: undefined, // true or false when the machine says whether its drum is turning
  wifi: false, locked: false, remote: false,
  error: false,
  load: "mixed",      // mixed, towels, jeans, bedding, whites, delicates, sports, kids, none
  dial: 0,            // -1..1
  accent: "#4fc3f7",
  finish: "",         // white: a white cabinet instead of black steel
  dark: false,        // the dashboard's theme
  still: false,       // prefers-reduced-motion: one picture, no movement
};

// ---- numbers and matrices ------------------------------------------------------------------------------------------

const { PI, sin, cos, min, max, abs, sqrt, exp, floor, hypot, atan2 } = Math;
const TAU = 2 * PI;
const clamp = (x, a = 0, b = 1) => min(b, max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const random = (seed) => () => { // the same picture every time
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const rgb = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);

const M = { // column-major 4x4
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  },
  move: (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]),
  turnY: (a) => new Float32Array([cos(a), 0, -sin(a), 0, 0, 1, 0, 0, sin(a), 0, cos(a), 0, 0, 0, 0, 1]),
  turnZ: (a) => new Float32Array([cos(a), sin(a), 0, 0, -sin(a), cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
};

// ---- shapes --------------------------------------------------------------------------------------------------------
// One unit is half the machine's width. The floor is y = 0, the front is z = 0, the door's middle is (0, CY, 0).

// The machines are drawn after an LG WM8900HBA and the dryer that goes with it: their proportions, door, panel and drum.

const W = 1, H = 2.84, D = 1.6, CY = 1.55, FOOT = 0.06;
const DRUM = 0.69, BACK = -1.2, FRONT = -0.2;      // the drum: radius, its back and its mouth
const LIFTERS = 3, LIFT = 0.12, LIFT_WIDTH = 0.25; // the ridges that carry the load up
const WINDOW = 0.585, LINE = 0.612;               // the glass, and the thin light round it
const PAN = -0.056;                                // how deep the door sits in the front
const HINGE = { washer: -0.96, dryer: 0.96 };

const MAT = { BODY: 0, RUBBER: 2, PLASTIC: 3, CHROME: 4, COVER: 5, DRUM: 6, DRUM_BACK: 7, LIFTER: 8, DIAL: 9, SATIN: 10, CAST: 11, PAN: 12, BACK: 13, LINT: 14 };

class Shape { // position 3, normal 3, uv 2, material 1
  constructor() { this.v = []; this.i = []; }
  add(p, n, uv, mat) { this.v.push(...p, ...n, ...uv, mat); return this.v.length / 9 - 1; }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }

  // `profile` [[radius, z], ...] turned round the z axis; going up (z) it is seen from outside, going down from inside
  lathe(profile, mat, { seg = 96, from = 0, to = TAU, taper = null } = {}) {
    const n = profile.length, first = this.v.length / 9;
    const normals = profile.map((_, i) => {
      const a = profile[max(0, i - 1)], b = profile[min(n - 1, i + 1)];
      const dr = b[0] - a[0], dz = b[1] - a[1], l = hypot(dr, dz) || 1;
      return [dz / l, -dr / l];
    });
    let length = 0;
    const along = profile.map((p, i) => (length += i ? hypot(p[0] - profile[i - 1][0], p[1] - profile[i - 1][1]) : 0));
    for (let s = 0; s <= seg; s++) {
      const a = from + ((to - from) * s) / seg, c = cos(a), t = sin(a);
      const k = taper ? taper(s / seg) : 1;
      for (let i = 0; i < n; i++) {
        const r = taper ? profile[0][0] + (profile[i][0] - profile[0][0]) * k : profile[i][0];
        const z = taper ? profile[0][1] + (profile[i][1] - profile[0][1]) * k : profile[i][1];
        this.add([r * c, r * t, z], [normals[i][0] * c, normals[i][0] * t, normals[i][1]], [a, along[i]], mat);
      }
    }
    for (let s = 0; s < seg; s++) for (let i = 0; i < n - 1; i++) {
      const o = first + s * n + i;
      this.quad(o, o + n, o + n + 1, o + 1);
    }
    return this;
  }

  // rows of points of the same length, joined into a skin that is seen from the front
  loft(rows, mat, closed = true) {
    const n = rows[0].length, first = this.v.length / 9;
    rows.forEach((row, j) => row.forEach((p, i) => {
      const a = row[(i + 1) % n], b = row[(i + n - 1) % n], c = rows[min(rows.length - 1, j + 1)][i], d = rows[max(0, j - 1)][i];
      const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], v = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
      let m = [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]];
      const l = hypot(...m) || 1; m = m.map((x) => x / l);
      this.add(p, m, [i / n, j / (rows.length - 1)], mat);
    }));
    for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < (closed ? n : n - 1); i++) {
      const o = first + j * n, k = (i + 1) % n;
      this.quad(o + i, o + k, o + n + k, o + n + i);
    }
    return this;
  }

  // a piece of cast metal with a soft edge: from x0 to x1(t), t = -1..1 from its bottom to its top
  slab(x0, x1, y0, y1, z0, z1, mat = MAT.CAST) {
    const n = 16, e = min(0.012, (z1 - z0) * 0.7), first = this.v.length / 9, rows = [], side = Math.sign(x1(0) - x0);
    for (let j = 0; j <= n + 2; j++) {
      const end = j === 0 || j === n + 2, t = clamp((j - 1) / n) * 2 - 1, y = mix(y0, y1, (t + 1) / 2) + (j === 0 ? -e : end ? e : 0), a = x0, b = x1(t), z = end ? z0 : z1;
      rows.push([[a - side * e, y, z0], [a, y, z], [mix(a, b, 0.33), y, z], [mix(a, b, 0.67), y, z], [b, y, z], [b + side * e, y, z0]]);
    }
    this.loft(rows, mat, false);
    for (let i = first * 9; i < this.v.length; i += 9) if (this.v[i + 5] < 0) for (const k of [3, 4, 5]) this.v[i + k] *= -1; // it faces the front
    return this;
  }

  put(other, x = 0, y = 0, z = 0) { // another shape, moved
    const o = this.v.length / 9, v = other.v;
    for (let i = 0; i < v.length; i += 9) this.v.push(v[i] + x, v[i + 1] + y, v[i + 2] + z, ...v.slice(i + 3, i + 9));
    for (const k of other.i) this.i.push(k + o);
    return this;
  }
}

// where a ray at angle `a` from (0, 0) meets a rounded rectangle: [x, y]
function reach(a, side, top, bottom, r) {
  const dx = cos(a), dy = sin(a), hy = dy > 0 ? top : bottom;
  const t = min(side / (abs(dx) || 1e-9), hy / (abs(dy) || 1e-9)), x = dx * t, y = dy * t;
  if (abs(x) <= side - r || abs(y) <= hy - r) return [x, y];
  const cx = (side - r) * Math.sign(dx), cy = (hy - r) * Math.sign(dy), b = dx * cx + dy * cy;
  const q = b + sqrt(max(0, b * b - (cx * cx + cy * cy - r * r)));
  return [dx * q, dy * q];
}
const around = (n, f) => Array.from({ length: n }, (_, i) => f(-(i / n) * TAU)); // clockwise, so that loft() faces the front

function cabinet(kind) {
  const s = new Shape(), r = 0.06, edge = 0.035, angles = Array.from({ length: 160 }, (_, i) => (i / 160) * TAU);
  for (const x of [1, -1]) for (const y of [H - CY, FOOT - CY]) for (let i = 0; i <= 14; i++) { // more points where it bends
    const a = atan2(y, x), t = (i / 14 - 0.5) * 0.085; angles.push((a + t + TAU) % TAU);
  }
  angles.sort((a, b) => b - a);
  const outline = (inset, z) => angles.map((a) => { const [x, y] = reach(a, W - inset, H - CY - inset, CY - FOOT - inset, max(0.004, r - inset)); return [x, y + CY, z]; });
  const rows = [outline(0, -D)];
  for (let i = 0; i <= 5; i++) { const a = (i / 5) * (PI / 2); rows.push(outline(edge * (1 - cos(a)), -edge * (1 - sin(a)))); }
  s.loft(rows, MAT.BODY);
  // the front, with a pressed pan that the closed door sits in, and what is in the pan: the hinge, the latch and the opening
  const washer = kind === "washer", to = Math.sign(HINGE[kind]);
  const bay = (inset, z) => angles.map((a) => { const [x, y] = reach(a, 0.962 - inset, 0.862 - inset, 0.862 - inset, 0.462 - inset * 0.8); return [x, y + CY, z]; });
  const round = (q, z) => angles.map((a) => [q * cos(a), CY + q * sin(a), z]);
  s.loft([outline(edge, 0), bay(0, 0)], MAT.BODY);
  s.loft([bay(0, 0), bay(0.004, -0.004), bay(0.012, -0.014), bay(0.028, -0.036), bay(0.042, -0.05), bay(0.058, PAN)], MAT.PAN);
  if (washer) s.loft([bay(0.058, PAN), round(0.7, PAN), round(0.69, PAN - 0.004)], MAT.PAN);
  else { // a flat ring round the dryer's opening, turned inwards at its edge
    s.loft([bay(0.058, PAN), round(0.795, PAN), round(0.785, PAN + 0.003), round(0.77, PAN + 0.014), round(0.755, PAN + 0.017), round(0.685, PAN + 0.017),
      round(0.668, PAN + 0.012), round(0.66, PAN - 0.004), round(0.658, PAN - 0.03)], MAT.PAN);
  }
  s.put(new Shape().slab(to * 0.9, (t) => to * ((washer ? 0.785 : 0.835) - 0.1 * abs(t) ** 2.4), -0.36, 0.36, PAN, PAN + 0.02), 0, CY, 0);
  for (const y of [-0.25, 0.25]) s.put(new Shape().slab(to * 0.955, () => to * 0.84, -0.07, 0.07, PAN, -0.012), 0, CY + y, 0);
  if (!washer) s.put(new Shape().slab(-to * 0.85, () => -to * 0.8, -0.1, 0.1, PAN, PAN + 0.008), 0, CY, 0);
  for (const x of [-0.92, 0.92]) { // feet
    const wide = 0.045, f = new Shape().lathe([[wide, 0], [wide, 0.012], [wide * 0.55, 0.014], [wide * 0.55, 0.09]], 0, { seg: 20 });
    for (let i = 0; i < f.v.length; i += 9) for (const o of [1, 4]) [f.v[i + o], f.v[i + o + 1]] = [f.v[i + o + 1], f.v[i + o]];
    for (let i = 8; i < f.v.length; i += 9) f.v[i] = washer ? MAT.CHROME : MAT.PLASTIC;
    s.put(f, x, 0, -0.12);
  }
  if (!washer) { // the way into the drum, and the lint filter's grille at its bottom
    s.put(new Shape().lathe([[0.658, PAN - 0.02], [0.644, -0.09], [0.628, -0.13], [0.628, -0.165], [0.645, -0.19], [0.71, -0.2]], MAT.RUBBER), 0, CY, 0);
    s.put(new Shape().lathe([[0.652, -0.08], [0.622, -0.085], [0.606, -0.1], [0.598, -0.13], [0.6, -0.2]], MAT.LINT, { seg: 40, from: -PI / 2 - 0.5, to: -PI / 2 + 0.5 }), 0, CY, 0);
    return s;
  }
  // the washer's gasket
  s.put(new Shape().lathe([[0.694, PAN - 0.004], [0.69, -0.02], [0.682, -0.002], [0.665, 0.004], [0.645, -0.012], [0.625, -0.03], [0.615, -0.06], [0.622, -0.085], [0.64, -0.1], [0.642, -0.12],
    [0.63, -0.14], [0.628, -0.165], [0.645, -0.19], [0.71, -0.2]], MAT.RUBBER), 0, CY, 0);
  return s;
}

function drum() {
  const s = new Shape();
  s.lathe([[DRUM, FRONT], [DRUM, -0.5], [DRUM, -0.9], [DRUM, BACK + 0.09]], MAT.DRUM);
  const curve = [];
  for (let i = 0; i <= 5; i++) { const a = (i / 5) * (PI / 2); curve.push([DRUM - 0.09 * (1 - cos(a)), BACK + 0.09 - 0.09 * sin(a)]); }
  s.lathe(curve, MAT.DRUM_BACK);
  s.lathe([[DRUM - 0.09, BACK], [0.5, BACK + 0.012], [0.3, BACK + 0.03], [0.16, BACK + 0.06], [0.001, BACK + 0.07]], MAT.DRUM_BACK);
  const nu = 12, nv = 12;
  for (let k = 0; k < LIFTERS; k++) {
    const first = s.v.length / 9, a0 = (k / LIFTERS) * TAU;
    const at = (u, v) => {
      const taper = sqrt(clamp(sin(PI * clamp(v)) * 3.2)), h = LIFT * cos(u * PI / 2) ** 1.6 * min(1, taper);
      const a = a0 + u * LIFT_WIDTH * (0.75 + 0.25 * taper), r = DRUM + 0.002 - h;
      return [r * cos(a), r * sin(a), mix(FRONT - 0.07, BACK + 0.09, v)];
    };
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = (i / nu) * 2 - 1, v = j / nv, e = 0.01, p = at(u, v), q = at(u + e, v), w = at(u, v + e);
      const a = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], b = [w[0] - p[0], w[1] - p[1], w[2] - p[2]];
      const m = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const l = (hypot(...m) || 1) * (m[0] * p[0] + m[1] * p[1] > 0 ? -1 : 1);
      s.add(p, m.map((x) => x / l), [u, v], MAT.LIFTER);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const o = first + j * (nu + 1) + i;
      s.quad(o, o + 1, o + nu + 2, o + nu + 1);
    }
  }
  return s;
}

const arc = (r, z, q, from, to, k = 8) =>
  Array.from({ length: k + 1 }, (_, i) => { const a = mix(from, to, i / k); return [r + q * cos(a), z + q * sin(a)]; });

function door(kind) { // round its own middle
  const s = new Shape(), n = 200, circle = (r, z) => around(n, (a) => [r * cos(a), r * sin(a), z]);
  // a wide satin frame, broad at the sides and slim above and below, round a dished black cover
  const outer = (k, z) => around(n, (a) => [...reach(a, 0.968 - k, 0.836 - k, 0.836 - k, 0.45 - k), z]);
  const inner = (k, z) => around(n, (a) => [...reach(a, 0.815 + k, 0.788 + k, 0.788 + k, 0.33 + k), z]);
  const between = (t, z) => { const a = outer(0.012, z), b = inner(0.006, z); return a.map((p, i) => [mix(p[0], b[i][0], t), mix(p[1], b[i][1], t), z]); };
  s.loft([outer(0, 0.004), outer(0, 0.045), outer(0.004, 0.06), outer(0.012, 0.068)], MAT.SATIN);
  s.loft([between(0, 0.068), between(0.25, 0.078), between(0.5, 0.082), between(0.75, 0.08), between(1, 0.07), inner(0, 0.058)], MAT.SATIN);
  const face = (t) => { const a = inner(0, 0), b = circle(0.6, 0), z = 0.056 + 0.03 * smooth(0, 0.5, t) - 0.028 * smooth(0.55, 1, t); return a.map((p, i) => [mix(p[0], b[i][0], t), mix(p[1], b[i][1], t), z]); };
  s.loft(Array.from({ length: 15 }, (_, i) => face(i / 14)), MAT.COVER);
  // its back: painted steel, pressed round the window, where a seal lies; and the hinge's two leaves
  const back = (rows, mat) => s.loft(rows.map((row) => [...row].reverse()), mat);
  back([outer(0, 0.004), outer(0.008, -0.004), outer(0.02, -0.007), outer(0.05, -0.007), circle(0.75, -0.007), circle(0.735, -0.009), circle(0.71, -0.017), circle(0.69, -0.019), circle(0.645, -0.019)], MAT.BACK);
  back([circle(0.645, -0.015), circle(0.64, -0.028), circle(0.625, -0.034), circle(0.605, -0.032), circle(0.594, -0.02)], MAT.RUBBER);
  const to = Math.sign(HINGE[kind]);
  for (const y of [-0.25, 0.25]) {
    const leaf = new Shape().slab(to * 0.95, () => to * 0.8, -0.07, 0.07, 0, 0.026);
    for (let i = 0; i < leaf.v.length; i += 9) { leaf.v[i + 2] = -0.007 - leaf.v[i + 2]; leaf.v[i + 5] *= -1; }
    s.put(leaf, 0, y, 0);
  }
  s.lathe([[0.612, 0.05], [0.6, 0.0565], [0.592, 0.03], [0.589, -0.014]], MAT.PLASTIC);
  return s;
}

const glassOuter = () => new Shape().lathe([[0.592, 0.052], [0.52, 0.07], [0.4, 0.088], [0.24, 0.1], [0.001, 0.105]], 0, { seg: 72 });
const glassInner = () => new Shape().lathe([[0.588, 0.0], [0.57, -0.06], [0.52, -0.115], [0.42, -0.155], [0.24, -0.18], [0.001, -0.188]], 1, { seg: 72 });

function dial() { // a black collar and a metal knob
  const s = new Shape(), a = 0.102, b = 0.082;
  s.lathe([[a, 0], [a, 0.03], [a - 0.008, 0.038], [b + 0.004, 0.04]], MAT.PLASTIC, { seg: 72 });
  s.lathe([[b, 0.036], [b, 0.07], [b - 0.006, 0.078]], MAT.CHROME, { seg: 72 });
  s.lathe([[b - 0.006, 0.078], [b * 0.5, 0.08], [0.001, 0.08]], MAT.DIAL, { seg: 72 });
  return s;
}
const DIAL_Y = H - 0.172;

// ---- shaders -------------------------------------------------------------------------------------------------------

const SUN = [-0.33, 0.83, 0.45].map((x) => x / hypot(0.33, 0.83, 0.45)); // where the lamp's light comes from
const COMMON = `#version 300 es
precision highp float;
precision highp int;
uniform vec3 uEye, uLamp, uHeat, uTint;
uniform float uTime, uTheme, uGlow;
uniform vec4 uWater;                      // level, chop, tilt, murk
#define CY ${CY.toFixed(3)}
#define DRUM ${DRUM.toFixed(3)}
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return noise(p) * .55 + noise(p * 2.1 + 7.) * .3 + noise(p * 4.3 + 3.) * .15; }
// the water's surface, round the door's middle; the same in Load and Bits
float surface(vec2 p) {
  return uWater.x + uWater.z * p.x + uWater.y * (sin(3.1 * p.x + 2.3 * uTime) * .5 + sin(5.3 * p.y - 3.1 * uTime + 1.7 * p.x) * .3 + sin(9. * p.x - 4.3 * uTime + 2. * p.y) * .2);
}
// what is under water: seen through it
vec3 under(vec3 c, vec3 p) {
  float d = surface(p.xz) - p.y;
  if (d <= 0.) return c;
  float path = min(d * .5, .4) + max(-.2 - p.z, 0.) * .75;
  vec3 body = mix(uTint, vec3(.36, .31, .23), uWater.w) * (.25 + .75 * uLamp.g);
  float k = 1. - exp(-path * (.9 + uWater.w * 3.));
  return mix(c * mix(vec3(1), uTint * 1.7 + .15, .55), body * .55, k) * smoothstep(-.01, .02, d) + c * (1. - smoothstep(-.01, .02, d));
}
// a photo studio: a softbox overhead, a tall one front left, a strip on the right, a dim room; rough = blurred
vec3 soft(sampler2D ring, float a) { // the light ring, blurred along it
  vec3 c = vec3(0); for (int i = -3; i <= 3; i++) c += textureLod(ring, vec2(a + float(i) * .028, .5), 3.).rgb * (4. - abs(float(i))) / 16.; return c * c;
}
float box(vec2 p, vec2 c, vec2 s, float soft) {
  vec2 d = smoothstep(s + soft, s - soft, abs(p - c)); return d.x * d.y;
}
vec3 studio(vec3 d, float rough) {
  float s = mix(.03, 1.3, rough), e = 1. / (1. + rough * 1.6);
  vec3 c = mix(vec3(.035, .038, .045), vec3(.13, .14, .16), smoothstep(-.7, .9, d.y)) * (1. + .9 * uTheme);
  if (d.y > .04) c += vec3(1.9, 1.95, 2.05) * e * box(d.xz / d.y, vec2(-.1, .5), vec2(1.3, .8), s * 1.2) * smoothstep(.04, .3, d.y);
  if (d.z > .04) c += vec3(1.5, 1.6, 1.75) * e * box(d.xy / d.z, vec2(-.95, .95), vec2(.36, .62), s) * smoothstep(.04, .2, d.z);
  if (d.x > .04) c += vec3(1.25, 1.2, 1.15) * e * box(d.zy / d.x, vec2(.35, .35), vec2(.22, 1.5), s) * smoothstep(.04, .3, d.x);
  if (d.x < -.04) c += vec3(.7, .85, 1.) * e * box(d.zy / -d.x, vec2(-.5, .4), vec2(.3, 1.3), s) * smoothstep(.04, .3, -d.x);
  return c;
}
vec3 light(vec3 d) { // on something matt
  return vec3(.2, .21, .23) * (.75 + .25 * d.y) * (1. + .5 * uTheme) + vec3(.95, .97, 1.) * max(dot(d, normalize(vec3(-.45, .75, .6))), 0.) * .85
    + vec3(1., .95, .9) * max(dot(d, normalize(vec3(.95, .25, .3))), 0.) * .3;
}
vec3 shine(vec3 n, vec3 v, vec3 base, float metal, float rough, float open) {
  vec3 f0 = mix(vec3(.04), base, metal);
  float nv = clamp(dot(n, v), 0., 1.);
  vec3 f = f0 + (max(vec3(1. - rough), f0) - f0) * pow(1. - nv, 5.);
  return (base * (1. - metal) * light(n) + studio(reflect(-v, n), rough) * f) * open;
}
// the lamp's shadow: what the load covers, softly
uniform mat4 uSun;
uniform highp sampler2D uShadow;
uniform float uShaded;
#define SUN vec3(${SUN.map((x) => x.toFixed(4)).join()})
float sunlight(vec3 p, vec3 n) {
  if (uShaded < .01) return 1.;
  vec3 q = (uSun * vec4(p + n * .022 + SUN * .012, 1.)).xyz * .5 + .5; float c = 0.;
  for (int i = 0; i < 8; i++) { // compared here and not by the sampler: not every phone can do that
    float a = float(i) * 2.4 + .4, r = .019 * sqrt((float(i) + .5) / 8.);
    c += smoothstep(-.03, -.002, textureLod(uShadow, q.xy + vec2(cos(a), sin(a)) * r, 0.).r - q.z);
  }
  return mix(1., c / 8., uShaded);
}
vec3 film(vec3 c) { // linear light to the screen
  c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14);
  return pow(clamp(c, 0., 1.), vec3(1. / 2.2));
}
`;

const SOLID_VS = `${COMMON}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNor;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aMat;
uniform mat4 uModel, uCamera;
out vec3 vPos, vNor, vObj;
out vec2 vUv;
flat out int vMat;
void main() {
  vec4 p = uModel * vec4(aPos, 1.);
  vPos = p.xyz; vNor = mat3(uModel) * aNor; vObj = aPos; vUv = aUv; vMat = int(aMat + .5);
  gl_Position = uCamera * p;
}`;

const SOLID_FS = `${COMMON}
in vec3 vPos, vNor, vObj;
in vec2 vUv;
flat in int vMat;
uniform sampler2D uPanel, uRing;
uniform vec3 uBody, uAccent;
uniform vec4 uBlob[8];                    // the garments, for the shade under them
uniform float uBlur, uKind, uOpen, uDial, uWhite;
uniform vec3 uTurn;
out vec4 o;
float rect(vec2 p, vec2 c, vec2 s, float r) { vec2 q = abs(p - c) - s + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
float line(float x, float w) { float a = fwidth(x) + 1e-5; return 1. - smoothstep(w, w + a, abs(x)); }

// a cross-head screw at c, in a small dimple: turns the normal, gives the metal's share
float screw(vec2 q, vec2 c, float r, inout vec3 n, inout float shade) {
  q -= c; float l = length(q); if (l > r * 2.6) return 0.;
  vec2 to = q / max(l, 1e-4); float w = fwidth(l) + 1e-5;
  float head = smoothstep(r + w, r - w, l), dimple = smoothstep(r * 2.5, r * 1.8, l) * (1. - head);
  n = normalize(n + vec3(to * (head * .55 * smoothstep(.2, 1., l / r) - dimple * .5), 0.));
  shade *= 1. - .55 * smoothstep(r * 1.7, r, l) * (1. - head);
  vec2 k = abs(q); shade *= 1. - .75 * head * step(max(k.x, k.y), r * .62) * smoothstep(r * .2 + w, r * .2 - w, min(k.x, k.y));
  return head;
}

// inside the drum: its lamp at the top of the opening, the heater behind the back wall, a little daylight from the front
vec3 inside(vec3 n, vec3 v, vec3 p, vec3 base, float metal, float rough) {
  vec3 l = vec3(0., .56, -.16) - p; float d = length(l); l /= d;
  float fall = 1. / (1. + 2.6 * d * d);
  vec3 r = reflect(-v, n);
  float shade = 1.;
  for (int i = 0; i < 8; i++) {
    vec3 b = uBlob[i].xyz - p; float q = length(b);
    shade *= 1. - uBlob[i].w * .75 * smoothstep(.52, .1, q) * clamp(.5 + .7 * dot(n, b / q), 0., 1.);
  }
  float front = smoothstep(-1.2, -.1, p.z);
  vec3 c = base * (1. - metal * .8) * (uLamp * (max(dot(n, l), 0.) * .8 * (.25 + .75 * sunlight(vPos, n)) + .12) * fall * 2.1 + light(n) * (.07 + .3 * front) * vec3(.9, .95, 1.));
  c += base * uHeat * (.07 + .2 * smoothstep(-.1, -1.2, p.z)) * (.55 + .45 * max(n.y * -.2 + .8, 0.));
  float sp = pow(max(dot(r, l), 0.), mix(90., 9., rough));
  vec3 f = mix(vec3(.05), base, metal);
  c += f * (uLamp * (sp * 1.7 * fall + .3 * fall * smoothstep(-.3, 1., r.y + r.z * .6)) + uHeat * .1 * smoothstep(.2, -1., r.z));
  c += f * studio(r, .5) * .32 * front * smoothstep(0., .7, r.z);
  return c * shade;
}

void main() {
  vec3 n = normalize(vNor), v = normalize(uEye - vPos), p = vPos - vec3(0, CY, 0), c;
  if (vMat == ${MAT.BODY}) {
    bool front = n.z > .9;
    float open = 1.;
    vec3 base = uBody, lit = vec3(0);
    float grain = (noise(vec2(vPos.x * 3., vPos.y * 330.)) - .5) * (1. - uWhite);
    n = normalize(n + vec3(0., grain * .02, 0.));
    // how far from the door, for the shade round it
    float d = rect(p.xy, vec2(0), vec2(.968, .836), .45);
    float under = rect(p.xy, vec2(.0, -.05), vec2(.968, .836), .45);
    if (front) {
      open *= mix(mix(.3, .62, uWhite), 1., smoothstep(-.01, .05, d));
      open *= mix(mix(.6, .84, uWhite), 1., smoothstep(-.03, .16, under));
      if (uOpen > .02) open = mix(open, 1., min(1., uOpen * 2.));
      open *= 1. + mix(.5, .1, uWhite) * exp(-pow((d - .07) / .024, 2.)) * smoothstep(.35, .8, p.y);     // the brow over the door
      // the panel: what is printed on it, and what lights up
      float top = ${H.toFixed(3)} - vPos.y;
      if (top < .46) {
        vec2 at = vec2(vPos.x * .5 + .5, top / .5 * .5);
        vec4 ink = texture(uPanel, at);
        base = mix(base, pow(ink.rgb, vec3(2.2)), ink.a); open = mix(open, 1., ink.a * .5);
        lit = pow(texture(uPanel, at + vec2(0, .5)).rgb, vec3(2.2)) * 1.35;
      }
      if (uKind < .5) { // the drain filter's door
        float q = rect(vPos.xy, vec2(-.505, .248), vec2(.255, .152), .05);
        open *= 1. - .7 * line(q, .004); open *= 1. + .5 * line(q + .009, .003);
        open *= 1. - .8 * smoothstep(.006, .0, rect(vPos.xy, vec2(-.505, .388), vec2(.034, .014), .006));
      }
      vec3 g = soft(uRing, atan(p.x, p.y) / 6.28318) * uGlow;
      lit += g * .05 * exp(-max(d, 0.) * 7.) * (.35 + base * 2.);
    }
    open *= mix(.6, .86, uWhite) + mix(.4, .14, uWhite) * smoothstep(.02, .8, vPos.y);
    c = shine(n, v, base, .55 * (1. - uWhite), mix(.4, .3, uWhite) + grain * .1, open) + lit;
  } else if (vMat == ${MAT.PAN}) { // the pan the door sits in: the body's steel, in the shade of its own edge
    float r = length(p.xy), hx = p.x * (uKind < .5 ? 1. : -1.), shade = 1., head = 0.;                   // hx: the hinge is on the left
    float grain = (noise(vec2(vPos.x * 3., vPos.y * 330.)) - .5) * (1. - uWhite);
    float in2 = -rect(p.xy, vec2(0), vec2(.904, .804), .416);
    shade *= mix(.5, 1., smoothstep(-.03, .1, in2)) * 1.12 * mix(.8, 1., smoothstep(-.02, .3, in2 + .22 * smoothstep(.5, -.6, p.y)));
    shade *= mix(.7, 1., smoothstep(-.95, -.6, hx));                                                   // the open door keeps light away
    n = normalize(n + vec3(0., grain * .02, 0.));
    if (uKind > .5) {
      for (int i = 0; i < 4; i++) head = max(head, screw(p.xy, vec2(i % 2 == 0 ? -.565 : .565, i < 2 ? .665 : -.665), .021, n, shade));
      shade *= 1. - .6 * line(r - .795, .006);
    } else {
      // the latch: a black slot in a flat that is pressed into the pan
      float flat2 = rect(vec2(hx, p.y), vec2(.86, 0.), vec2(.13, .15), .035);
      n = normalize(n + vec3(normalize(vec2(p.x, p.y * 2.) + 1e-4) * smoothstep(.014, .0, abs(flat2)) * .45, 0.)); shade *= 1. - .3 * line(flat2, .004);
      float slot = rect(vec2(hx, p.y), vec2(.815, 0.), vec2(.032, .052), .008), tongue = rect(vec2(hx, p.y), vec2(.808, 0.), vec2(.007, .028), .003);
      for (int i = 0; i < 2; i++) head = max(head, screw(vec2(hx, p.y), vec2(.815, i == 0 ? .1 : -.1), .017, n, shade));
      shade *= mix(1., .06, smoothstep(.004, -.002, slot)); shade += .5 * smoothstep(.002, -.002, tongue);
      shade *= 1. - .75 * smoothstep(.735, .69, r);                                                      // under the gasket's edge
    }
    c = shine(n, v, mix(uBody, vec3(.6, .605, .615), head), mix(.55 * (1. - uWhite), 1., head), mix(mix(.4, .3, uWhite) + grain * .1, .3, head), shade * mix(.3, .95, min(1., uOpen * 2.)));
  } else if (vMat == ${MAT.BACK}) { // the door's back: painted steel with its screws, plugs and the latch's tongue
    vec2 q = vec2(vObj.x * (uKind < .5 ? 1. : -1.), vObj.y); float r = length(q), shade = 1., head = 0., side = uKind < .5 ? 1. : -1.;
    vec3 m = vec3(0., 0., 1.);
    const vec2 S[11] = vec2[11](vec2(-.82, .6), vec2(-.875, .43), vec2(-.76, .43), vec2(-.875, .125), vec2(-.79, 0.), vec2(-.28, .72), vec2(.28, .72), vec2(.55, .54), vec2(.8, .6), vec2(.89, .34), vec2(-.55, .54));
    vec2 up = vec2(q.x, abs(q.y));
    for (int i = 0; i < 11; i++) head = max(head, screw(up, S[i], .016, m, shade));
    float plug = min(rect(up, vec2(0., .755), vec2(.06, .026), .02), length(up - vec2(.68, .62)) - .032);
    m = normalize(m + vec3(normalize(up - vec2(up.x > .4 ? .68 : 0., up.x > .4 ? .62 : .755) + 1e-4) * smoothstep(.012, .0, abs(plug)) * .7, 0.)); shade *= 1. - .35 * line(plug, .004);
    // a raised field round the tongue, joined to the ring round the window
    float field = min(r - .775, rect(q, vec2(.6, 0.), vec2(.17, .27), .05));
    m = normalize(m + vec3(normalize(q + vec2(r < .8 && abs(q.y) > .3 ? 0. : -.55, 0.) + 1e-4) * smoothstep(.02, .0, abs(field)) * .55, 0.)); shade *= 1. - .22 * line(field, .006);
    float tab = rect(q, vec2(.84, 0.), vec2(.026, .085), .016), hook = rect(q, vec2(.84, 0.), vec2(.01, .024), .005);
    float metal = max(head, smoothstep(.002, -.002, tab)); shade *= 1. - .6 * smoothstep(.012, .0, abs(tab)); shade *= 1. - .8 * smoothstep(.002, -.002, hook);
    // from the flat drawing into the turned door
    vec3 nn = n, ax = normalize(cross(vec3(0., 1., 0.), nn));
    n = normalize(nn + ax * m.x * (dot(ax, vec3(0., 0., 1.)) > 0. ? -side : side) + vec3(0., m.y * (q.y < 0. ? -1. : 1.), 0.));
    vec3 paint = mix(vec3(.118, .108, .102), vec3(.62, .63, .64), uWhite);
    c = shine(n, v, mix(paint, vec3(.62, .625, .635), metal), metal, mix(.42, .3, metal), shade * mix(.75, 1., smoothstep(.62, .8, r)));
  } else if (vMat == ${MAT.CAST}) { // the hinge and the latch's plate: cast metal, a little coarse
    float hx = vPos.x * (uKind < .5 ? 1. : -1.), shade = 1., head = 0.; bool fixed2 = abs(vObj.x - vPos.x) < .02 && uOpen > .5 || vObj.y > 1.;
    n = normalize(n + vec3((hash(floor(vObj.xy * 260.)) - .5) * .1, (hash(floor(vObj.yx * 260.)) - .5) * .1, 0.));
    if (fixed2 && n.z > .7) {
      vec2 q = vec2(hx, abs(p.y));
      if (hx < 0.) { head = max(screw(q, vec2(-.865, .335), .017, n, shade), max(screw(q, vec2(uKind < .5 ? -.735 : -.785, .335), .017, n, shade), uKind < .5 ? screw(q, vec2(-.83, .11), .017, n, shade) : 0.)); shade *= mix(.6, 1., smoothstep(.0, .02, abs(q.y - .25) - .07 + step(-.82, hx))); }
      else { head = screw(q, vec2(.825, .072), .015, n, shade); shade *= mix(.05, 1., smoothstep(-.002, .003, rect(vec2(hx, p.y), vec2(.822, 0.), vec2(.014, .026), .004))); }
    }
    c = shine(n, v, mix(vec3(.5, .5, .505), vec3(.66), head), 1., mix(.5, .28, head), shade * mix(.4, 1., min(1., uOpen * 2.))) + light(n) * .07 * shade;
  } else if (vMat == ${MAT.LINT}) { // the lint filter's grille: light plastic with slots
    float a = atan(p.x, -p.y), k = abs(fract(a * 24.) - .5), w = fwidth(a * 24.);
    float slot = smoothstep(.34 + w, .34 - w, k) * smoothstep(.626, .62, length(p.xy)) * step(.07, abs(a)) * smoothstep(.48, .465, abs(a));
    c = (shine(n, v, vec3(.5, .52, .535), 0., .45, .55) * smoothstep(-.22, -.05, p.z) + inside(n, v, p, vec3(.4, .41, .42), 0., .5)) * (1. - .8 * slot) * mix(.3, .62, uOpen) * smoothstep(.5, .44, abs(a));
  } else if (vMat == ${MAT.RUBBER}) {
    float r = length(p.xy);
    if (vObj.y < 1. && vObj.z < .02 && abs(length(vObj.xy) - .617) < .035 && vObj.z > -.04) c = shine(n, v, vec3(.085, .088, .1), 0., .5, .8); // the seal on the door
    else {
      vec3 grey = uKind < .5 ? vec3(.095, .1, .11) : vec3(.05, .052, .056);
      float fold = 1. - (.55 * smoothstep(.014, .0, abs(p.z + .1)) + .4 * smoothstep(.006, .0, abs(r - .668)) + .3 * smoothstep(.005, .0, abs(r - .64))) * (1. - uKind);
      c = (shine(n, v, grey, 0., .5, .62 * smoothstep(-.2, .02, p.z) + .03) + inside(n, v, p, grey * 1.25, 0., .55) * smoothstep(.02, -.1, p.z)) * fold;
      if (uKind < .5) { // the drum's lamp in the gasket, and the drain holes at its lowest point
        vec2 q = vec2(atan(p.x, p.y) + .16, p.z + .075); c += uLamp * 1.6 * smoothstep(1., .4, length(q / vec2(.05, .02)));
        float a = abs(atan(p.x, -p.y)); c *= 1. - .85 * smoothstep(1., .7, length(vec2(abs(a - .07) - .035, p.z + .09) / vec2(.016, .014)));
      }
    }
    c = under(c, p);
  } else if (vMat == ${MAT.PLASTIC}) {
    c = shine(n, v, vec3(.02, .021, .024), 0., .42, .7);
  } else if (vMat == ${MAT.CHROME}) {
    c = shine(n, v, mix(vec3(.62, .64, .67), uAccent, .05), 1., .16, 1.);
  } else if (vMat == ${MAT.SATIN}) { // the washer's frame: satin metal, brighter where it turns to the light
    float out3 = -rect(vObj.xy, vec2(0), vec2(.968, .836), .45), wide = clamp(out3 / mix(.05, .153, smoothstep(.55, .95, abs(vObj.x))), 0., 1.);
    float brushed = noise(vec2(atan(vObj.x, vObj.y) * 3., out3 * 420.)) - .5;
    c = shine(n, v, vec3(.72, .72, .73), 1., .36, .8) * .7;
    c += vec3(.4, .4, .405) * (smoothstep(.0, .28, wide) * smoothstep(1.15, .3, wide)) * (.62 + .5 * smoothstep(-.7, .9, vObj.y) + .3 * smoothstep(-.6, -.85, vObj.y));
    c += vec3(.24) * smoothstep(.42, .95, abs(vObj.y) / .836) * smoothstep(.3, .9, abs(vObj.x));             // the corners catch the light
    c *= 1. + brushed * .1;
  } else if (vMat == ${MAT.COVER}) {
    float r = length(vObj.xy), a = atan(vObj.x, vObj.y) / 6.28318;
    c = shine(n, v, vec3(.006, .0065, .0075), 0., .16, .8);
    // a soft sheen round the dish, as in a bright room
    float dish = smoothstep(.64, .98, r);
    c += vec3(.03, .0305, .033) * dish * (.35 + .8 * smoothstep(.35, -.75, vObj.y) + .55 * smoothstep(.2, -.8, vObj.x));
    c += vec3(.05, .051, .055) * smoothstep(.09, .0, abs(r - .75 - .1 * vObj.x * vObj.x)) * smoothstep(.1, -.6, vObj.y - .15) * .55;
    // the thin bright lines a lamp leaves in the bend of the dish, over the window and low at its sides
    float turn = atan(vObj.x, vObj.y), w2 = fwidth(r) * .8;
    c += vec3(.3, .31, .33) * (smoothstep(.0035 + w2, .0, abs(r - .735 - .012 * turn * turn)) * smoothstep(.85, .3, abs(turn)) * .5
      + smoothstep(.0025 + w2, .0, abs(r - .668 - .01 * turn * turn)) * smoothstep(.55, .2, abs(turn)) * .32
      + smoothstep(.003 + w2, .0, abs(r - .745)) * smoothstep(.1, .02, abs(abs(turn) - 2.12)) * .4);
    float rim = -rect(vObj.xy, vec2(0), vec2(.815, .788), .33); c *= mix(.12, 1., smoothstep(.004, .016, rim));  // the gap to the frame
    { // the hand grip, across from the hinge: a pocket behind the frame, its inner wall just catching the light
      vec2 q = (vec2(vObj.x * (uKind < .5 ? 1. : -1.), vObj.y) - vec2(.845, 0.)) / vec2(.155, .29); q = abs(q) * sign(q);
      float g = pow(pow(abs(q.x), 2.4) + pow(abs(q.y), 2.4), 1. / 2.4), deep = length((q - vec2(.16, 0.)) / vec2(.82, .86));
      vec3 wall = vec3(.016, .0165, .018) * (1.3 - .7 * q.y);
      c = mix(c, mix(wall, vec3(.0012), smoothstep(1.08, .92, deep)), smoothstep(1.02, .98, g)); c += vec3(.12, .125, .13) * smoothstep(.035, .0, abs(g - 1.)) * smoothstep(.6, -.8, q.y) * .5;
    }
    vec3 led = textureLod(uRing, vec2(a, .5), 0.).rgb; led *= led;
    float w = fwidth(r), band = smoothstep(.0095 + w, .0095 - w, abs(r - ${LINE.toFixed(3)}));
    c += led * (band * 1.15 + exp(-abs(r - ${LINE.toFixed(3)}) * 26.) * .3) + dot(led, vec3(.33)) * band * .4;
  } else if (vMat == ${MAT.DRUM}) {
    // holes in the steel, between pressed ridges; a blur of rings when it spins
    vec2 q = vec2(vUv.x * DRUM, vPos.z) / .068;
    q.x += .5 * mod(floor(q.y), 2.);
    vec2 h = fract(q) - .5; float r = length(h), w = fwidth(q.y) + .02;
    float cell = mod(floor(vUv.x / 6.28318 * 12.), 2.);
    float hole = smoothstep(.2 + w, .2 - w, r) * (1. - uBlur), lip = smoothstep(.34, .2, r) * (1. - hole) * (1. - uBlur);
    float ridge = sin(vUv.x * 36.) * (1. - uBlur);
    n = normalize(n + vec3(h * lip * .8, 0.) + normalize(vec3(-vPos.y + CY, vPos.x, 0)) * ridge * .1);
    c = inside(n, v, p, vec3(.62, .635, .66), .8, .34);
    c *= 1. - .85 * hole;
    c += uHeat * hole * .25;
    c *= mix(1., .86 + .22 * noise(vec2(vPos.z * 38., 1.)), uBlur);
    c = under(c, p);
  } else if (vMat == ${MAT.DRUM_BACK}) {
    float r = length(vObj.xy), a = atan(vObj.x, vObj.y), still = 1. - uBlur;   // a: 0 at the top
    vec2 out2 = r > .001 ? normalize(p.xy + 1e-5) : vec2(0), side = vec2(-out2.y, out2.x);
    float hole = 0., rough = .3, dark = 1.;
    if (uKind < .5) {
      // the washer's: a round cap, three smooth ribs from it and an oval sieve between each two
      float from = (fract(a / 2.0944 + .5) - .5) * 2.0944;
      vec2 seg = vec2(r * sin(from), r * cos(from) - .3);                           // three segments of the round back, flat towards the middle
      float edge2 = min(seg.y, .575 - r), far = max(0., .06 - seg.y) * max(0., .06 - (.575 - r)); edge2 = min(edge2 - far * 9., (.8 - abs(from)) * r - .02);
      float sieve = smoothstep(.0, .022, edge2), rim = sieve * (1. - sieve) * 4.;
      n = normalize(n + vec3((side * sin(a * 3.) * .3 + (r * cos(from) < .4 ? -1. : 1.) * out2 * rim * .55) * still * smoothstep(.12, .2, r), 0.));
      vec2 q = vObj.xy / .037; q.x += .5 * mod(floor(q.y), 2.); vec2 h = fract(q) - .5; float w = fwidth(q.x) + .03;
      hole = smoothstep(.2 + w, .2 - w, length(h)) * sieve * still;
      dark = mix(1., .72, sieve * still);
      float cap = smoothstep(.135, .128, r); n = normalize(mix(n, vec3(out2 * smoothstep(.0, .13, r) * .6, 1.), cap));
      dark *= 1. - .7 * line(r - .137, .006); dark *= 1. + .5 * exp(-pow((r - .118) / .012, 2.)) * smoothstep(-.02, .12, p.y);
      dark *= 1. - .35 * smoothstep(.012, .0, abs(edge2 + .006)) * still * step(.14, r);
    } else {
      // the dryer's stands still: plain steel with a pressed rib, and the vent at the upper right where the hot air comes in
      vec2 q0 = p.xy, turned = vec2(q0.x * .974 + q0.y * .225, -q0.x * .225 + q0.y * .974);
      float rib = abs(turned.x + .06), k = smoothstep(.1, .075, rib) * smoothstep(.62, .56, r);
      n = normalize(n + vec3(vec2(.974, .225) * sign(turned.x + .06) * smoothstep(.03, .0, abs(rib - .085)) * .75 * smoothstep(.62, .56, r), 0.));
      n = normalize(n + vec3(out2 * .5 * smoothstep(.025, .0, abs(r - .56)), 0.));
      vec2 c0 = turned - vec2(.3, .215); float slope = c0.y * .16;
      float vent = max(rect(vec2(c0.x + slope, c0.y), vec2(0), vec2(.215, .245), .07), r - .545);
      n = normalize(n + vec3(normalize(c0 + 1e-4) * smoothstep(.022, .0, abs(vent + .004)) * .9, 0.));
      vec2 q = q0 / vec2(.036, .031); q.x += .5 * mod(floor(q.y), 2.); vec2 h = (fract(q) - .5) * vec2(1.15, 1.); float w = fwidth(q.x) + .03, plate = smoothstep(-.015, -.025, vent);
      hole = smoothstep(.31 + w, .31 - w, length(h)) * plate;
      dark = mix(1., .85, plate) * mix(1., 1.12, k);
      c += vec3(0);
    }
    c = inside(n, v, p, vec3(.58, .595, .62), .8, rough) * dark;
    if (uKind > .5) c += uHeat * .42 * exp(-length(p.xy - vec2(.22, .27)) * 4.2);
    c = mix(c, vec3(.004) + uHeat * 1.25, hole * .92);
    c += uHeat * .05 * smoothstep(.65, .2, r);
    c = under(c, p);
  } else if (vMat == ${MAT.LIFTER}) {
    c = under(inside(n, v, p, uKind < .5 ? vec3(.26, .285, .33) : vec3(.27, .275, .29), .45, .4), p);
  } else { // the knob's face: turned metal with a mark
    float r = length(vObj.xy), b = atan(vObj.y, vObj.x);
    float turned = .5 + .5 * cos(b * 2. - 2.2 - 2. * atan(uTurn.y, uTurn.x)), bow = pow(turned, 3.);        // the light stays where it is while the knob turns
    c = shine(n, v, vec3(.72, .725, .735), 1., .3, 1.) * (.6 + .9 * bow) + vec3(.2, .203, .21) * (.7 + .8 * bow);
    c *= .95 + .1 * noise(vec2(r * 900., 2.));
    c *= 1. - .85 * smoothstep(.006, .003, abs(vObj.x)) * smoothstep(.05, .053, vObj.y) * smoothstep(.077, .074, vObj.y);
  }
  o = vec4(film(c), 1.);
}`;

// A garment is a sheet with a cut, drawn twice: its front and its back, which meet at the edges and have air between them
const GARMENT = `
uniform vec4 uColor[8], uTrim[8];                 // colour + cut, second colour + pattern
uniform float uWet;
float seg(vec2 p, vec2 a, vec2 b) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0., 1.)); }
float rect(vec2 p, vec2 c, vec2 s, float r) { vec2 q = abs(p - c) - s + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
float shape(int cut, vec2 u) { // how far from the edge, less than 0 inside
  vec2 m = vec2(abs(u.x - .5), u.y);
  if (cut == 1) {        // T-shirt
    float d = min(rect(m, vec2(0., .44), vec2(.29, .43), .04), seg(m, vec2(.2, .74), vec2(.42, .6)) - .1);
    return max(d, .125 - length((u - vec2(.5, .89)) * vec2(1., 1.1)));
  }
  if (cut == 2) return min(rect(m, vec2(.2, .4), vec2(.17, .4), .02), rect(m, vec2(0., .78), vec2(.36, .2), .03)); // jeans
  if (cut == 3) return min(rect(u, vec2(.36, .62), vec2(.24, .36), .05), seg(u, vec2(.38, .22), vec2(.72, .2)) - .2); // sock
  return rect(u, vec2(.5), vec2(.49), .03);         // towel, sheet
}
float thick(int cut) { return (cut == 0 ? .028 : cut == 1 ? .019 : cut == 2 ? .023 : cut == 3 ? .028 : .017) * mix(1., .65, uWet); }
float puff(int cut, float d) { float k = clamp(-d / (cut == 0 || cut == 4 ? .06 : .13), 0., 1.); return thick(cut) * sqrt(k * (2. - k)); }
float ridge(vec2 p) { float a = 1. - abs(2. * noise(p) - 1.); return a * a; }
float creases(int cut, int id, vec2 u) { // wet cloth has more and sharper ones, a thick towel fewer
  vec2 q = u * vec2(2.3, 2.9) + float(id) * 7.3;
  q += (vec2(noise(q * 1.3), noise(q * 1.3 + 5.)) - .5) * 1.7;
  return (ridge(q) * .7 + ridge(q * 2.2 + 3.) * mix(.22, .42, uWet) - .4) * (cut == 0 ? .036 : cut == 2 ? .034 : .044);
}`;

const CLOTH_VS = `${COMMON}${GARMENT}
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNor;
layout(location = 2) in float aShade;
layout(location = 3) in vec3 aUv;                 // and which garment
uniform mat4 uCamera, uModel;
out vec3 vPos, vNor, vMid; out vec2 vUv; out float vShade; flat out int vId; flat out float vSide;
void main() {
  vId = int(aUv.z + .5); vUv = aUv.xy; vShade = aShade; vSide = gl_InstanceID == 0 ? 1. : -1.;
  int cut = int(uColor[vId].w + .5);
  vec3 n = mat3(uModel) * aNor;
  vMid = (uModel * vec4(aPos, 1.)).xyz; vNor = n;
  vPos = vMid + n * (vSide * puff(cut, shape(cut, vUv)) + creases(cut, vId, vUv));
  gl_Position = uCamera * vec4(vPos, 1.);
}`;

// the load as the lamp sees it: only how far away it is
const SHADE_FS = `${COMMON}${GARMENT}
in vec2 vUv; flat in int vId;
void main() { if (shape(int(uColor[vId].w + .5), vUv) > 0.) discard; }`;

const CLOTH_FS = `${COMMON}${GARMENT}
in vec3 vPos, vNor, vMid; in vec2 vUv; in float vShade; flat in int vId; flat in float vSide;
uniform float uFade;
out vec4 o;
float height(int cut, int id, vec2 u) {
  float d = shape(cut, u); return puff(cut, d) + vSide * creases(cut, id, u) - .004 * smoothstep(.014, .0, abs(d + .028));
}
void main() {
  vec3 p = vPos - vec3(0, CY, 0), v = normalize(uEye - vPos), n = normalize(vNor) * vSide;
  vec2 u = vUv; vec4 A = uColor[vId], B = uTrim[vId];
  int cut = int(A.w + .5), pattern = int(B.w + .5);
  vec3 base = A.rgb, sx = dFdx(vMid), sy = dFdy(vMid); float d = shape(cut, u), w = fwidth(d) + 1e-4, hem;
  float cover = clamp(.5 - d / w, 0., 1.) * uFade;
  vec2 m = vec2(abs(u.x - .5), u.y);
  // round edges, creases and threads: they turn the light
  float fine = 1. - smoothstep(.2, .55, max(fwidth(u.x), fwidth(u.y)) * (cut == 2 ? 70. : 95.)), rib;
  if (cut == 0) rib = noise(u * vec2(95., 105.));                                          // terry
  else if (cut == 2) rib = .5 + .5 * sin((u.x * .8 + u.y) * 230.);                         // twill
  else if (cut == 3) rib = .5 + .5 * sin(u.x * 150.);
  else rib = noise(u * 130.);
  float hem_line = smoothstep(.012, .0, abs(d + .028));                                    // the seam along the edge
  vec2 e = vec2(.005, 0.); float at = height(cut, vId, u), hu = (height(cut, vId, u + e.xy) - at) / e.x, hv = (height(cut, vId, u + e.yx) - at) / e.x;
  vec2 ux = dFdx(u), uy = dFdy(u);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx); float det = dot(sx, r1);
  vec3 slope = sign(det) * (clamp(hu * ux.x + hv * ux.y, -.05, .05) * r1 + clamp(hu * uy.x + hv * uy.y, -.05, .05) * r2);
  float area = abs(det) + 1e-9; slope *= min(1., 2.6 * area / (length(slope) + 1e-9));
  n = normalize(area * n - slope);
  if (cover < .02) discard;
  if (dot(n, v) < 0.) n = normalize(n - v * dot(n, v) * 1.02);
  if (cut == 1) {
    float neck = length((u - vec2(.5, .89)) * vec2(1., 1.1)) - .125;
    hem = max(smoothstep(.045, .03, abs(neck)), smoothstep(.02, .01, abs(u.y - .06)) * .5);
  } else if (cut == 2) {
    hem = max(smoothstep(.045, .035, abs(u.y - .945)), smoothstep(.014, .006, abs(m.x - .3 - (u.y - .5) * .05)));
    hem = max(hem, smoothstep(.012, .005, abs(rect(m, vec2(.17, .66), vec2(.1, .09), .03))));
    base *= .85 + .5 * smoothstep(.17, .0, abs(m.x - .19)) * smoothstep(.75, .4, u.y);   // worn at the thighs
  } else if (cut == 3) {
    hem = max(step(.84, u.y) * step(.5, fract(u.y * 22.)), smoothstep(.02, .0, .66 - u.x) * step(u.y, .42));
  } else {
    hem = cut == 4 ? smoothstep(.02, .01, abs(u.y - .93)) : max(max(smoothstep(.03, .024, abs(u.y - .13)), smoothstep(.03, .024, abs(u.y - .87))), smoothstep(.01, .006, abs(abs(u.y - .5) - .44)));
  }
  if (pattern == 1) base = mix(base, B.rgb, smoothstep(.45, .5, abs(fract(u.y * 7.) - .5) * 2.) * step(m.x, .32));
  if (pattern == 2) { vec2 g = fract(u * 7. + vec2(.5 * mod(floor(u.y * 7.), 2.), 0)) - .5; base = mix(base, B.rgb, smoothstep(.22, .16, length(g))); }
  if (pattern == 3) base = mix(base, B.rgb, .55 * step(.5, fract(u.x * 6.)) + .35 * step(.5, fract(u.y * 7.)));
  if (pattern == 4) base = mix(base, B.rgb, smoothstep(.02, .0, abs(u.y - .62) - .07) * step(m.x, .3));
  base = mix(base, pattern == 0 || pattern == 4 ? B.rgb : base * .55, hem * .8);
  base *= mix(1., (cut == 0 ? .74 : .87) + (cut == 0 ? .5 : .24) * rib, fine) * (1. - .3 * hem_line);
  float dip = clamp(.5 + vSide * creases(cut, vId, u) * 14., 0., 1.);                      // less light reaches the bottom of a crease
  base = mix(base, base * base, .22 * uWet) * mix(1., .72, uWet);
  // the lamp at the top of the opening, with its shadows; what the drum throws back; the heater
  vec3 l = vec3(0., .58, -.08) - p; float dist = length(l); l = normalize(mix(l / dist, SUN, .55));
  float fall = 1. / (1. + .8 * dist * dist), front = smoothstep(-1.2, -.1, p.z), nv = max(dot(n, v), 0.), nl = dot(n, l);
  float sun = sunlight(vPos, normalize(vNor) * vSide), wrap = max((nl + .12) / 1.12, 0.) * sun, open = vShade * mix(.6, 1.08, dip);
  vec3 c = base * uLamp * (wrap * 1.75 + (.17 + .1 * n.y) * open) * fall * 2.7;
  c += base * uLamp * vec3(1., .9, .8) * max(-nl, 0.) * .14 * fall * (cut == 2 ? 0. : 1.);                 // light through thin cloth
  c += base * light(n) * (.05 + .36 * front) * open * (.45 + .55 * sun);
  c += base * uHeat * (.22 + .34 * smoothstep(0., -1.2, p.z) + .7 * pow(1. - nv, 2.)) * open;
  c += (uLamp * .3 * fall * (.35 + .65 * sun) + .03) * mix(base, vec3(1), .3) * pow(1. - nv, 3.5) * (1. - .7 * uWet) * open; // fuzz
  c += uLamp * uWet * fall * sun * (mix(.42, .1, fine) * (.4 + .9 * rib) * pow(max(dot(reflect(-v, n), l), 0.), 26.) + .07 * pow(max(dot(reflect(-v, n), l), 0.), 6.)); // wet
  c *= mix(.62, 1., smoothstep(-.8, -.3, p.y + .25 * p.z + .1));
  o = vec4(film(under(c, p)), cover);
}`;

const WATER_VS = `${COMMON}
layout(location = 0) in vec3 aPos;                // x, z or y, 0 = the surface, 1 = the front
uniform mat4 uCamera;
uniform vec3 uShift;
out vec3 vPos; flat out float vFront;
void main() {
  vec3 p;
  if (aPos.z < .5) { p = vec3(aPos.x, 0., aPos.y); p.y = surface(p.xz); }
  else { p = vec3(aPos.x, 0., -.175); p.y = mix(-.75, surface(p.xz), aPos.y); }
  vPos = p; vFront = aPos.z;
  gl_Position = uCamera * vec4(p + vec3(0, CY, 0) + uShift, 1.);
}`;

const WATER_FS = `${COMMON}
in vec3 vPos; flat in float vFront;
uniform float uFoam;
out vec4 o;
void main() {
  vec3 p = vPos, v = normalize(uEye - vec3(0, CY, 0) - p);
  vec3 body = mix(uTint, vec3(.4, .34, .25), uWater.w);
  float bright = .3 + .8 * uLamp.g;
  if (vFront < .5) {
    if (length(p.xy) > DRUM - .005) discard;
    vec2 e = vec2(.01, 0);
    float rip = uWater.y * 2. + .15;
    vec3 n = normalize(vec3(surface(p.xz - e) - surface(p.xz + e) + (noise(p.xz * 14. + uTime * .9) - .5) * .012 * rip, .02, surface(p.xz - e.yx) - surface(p.xz + e.yx) + (noise(p.xz * 14. + 40. - uTime) - .5) * .012 * rip));
    float f = .03 + .97 * pow(1. - max(dot(n, v), 0.), 5.);
    vec3 r = reflect(-v, n), l = normalize(vec3(0., .56, -.16) - p);
    vec3 c = body * bright * .7 + (uLamp * (.5 * f + pow(max(dot(r, l), 0.), 60.) * 1.6) + studio(r, .3) * f * .4) + uHeat * .1;
    float s = smoothstep(1. - uFoam, 1.25 - uFoam, fbm(p.xz * 7. + vec2(uTime * .12, 0)) + .12);
    c = mix(c, vec3(.8, .86, .9) * bright, s * .85);
    float a = mix(.55, .95, s);
    o = vec4(film(c) * a, a);
  } else {
    float r = length(p.xy);
    if (r > .625) discard;
    float d = surface(p.xz) - p.y;
    float rays = noise(vec2(p.x * 7. + p.y * 2.5 - uTime * .35, uTime * .3)) * noise(vec2(p.x * 11. - p.y * 3. + uTime * .4, 3.));
    vec3 c = body * bright * (.95 - .75 * smoothstep(0., .6, d)) + uTint * rays * .5 * exp(-d * 3.) * bright;
    float edge = smoothstep(.022, .004, d);
    c += vec3(.75, .9, 1.) * edge * .6 * bright;
    float a = clamp(.13 + .15 * smoothstep(0., .5, d) + uWater.w * .5 + edge * .45, 0., .9);
    o = vec4(film(c) * a, a);
  }
}`;

const GLASS_FS = `${COMMON}
in vec3 vPos, vNor, vObj; in vec2 vUv; flat in int vMat;
uniform float uFog, uWetGlass, uOpen;
out vec4 o;
void main() {
  vec3 n = normalize(vNor), v = normalize(uEye - vPos);
  if (dot(n, v) < 0.) n = -n;
  float r = length(vObj.xy) / .59, a = 0.; vec3 c = vec3(0);
  float f = .04 + .96 * pow(1. - max(dot(n, v), 0.), 5.);
  if (vMat == 0) {
    vec3 s = studio(reflect(-v, n), .02);
    c = s * f * 2.3;
    a = clamp(f * .5 + .1 * smoothstep(.55, 1., r), 0., 1.);                    // darker towards the edge
    // mist, thicker at the rim, with trails where drops ran down; and the drops
    vec2 q = vObj.xy * 9.;
    float run = smoothstep(.62, .8, noise(vec2(vObj.x * 22., vObj.y * 1.3 + uTime * .05)));
    float mist = uFog * (.2 + .8 * smoothstep(.35, 1.05, r + .35 * fbm(vObj.xy * 4. + uTime * .03))) * (1. - run * .55);
    vec3 fog = vec3(.6, .66, .7) * (.1 + .4 * uLamp.g) + uHeat * .1;
    c = c * (1. - mist * .4) + fog * mist * .62; a = a + mist * .62 * (1. - a);
    float fine = fwidth(vObj.x);                                                 // small drawings: softer drops, not snow
    if (uWetGlass > .01) for (int k = 0; k < 2; k++) {
      float z = k == 0 ? 11. : 19.;
      vec2 g = vObj.xy * z; g.y += k == 0 ? uTime * .12 : 0.; vec2 id = floor(g), h = fract(g) - .5;
      float rnd = hash(id + float(k) * 17.);
      if (rnd < uWetGlass * .55) {
        vec2 off = (vec2(hash(id + 3.), hash(id + 7.)) - .5) * .5; h -= off; h.y *= .8;
        float s = .1 + .16 * hash(id + 11.), q2 = length(h) / s, seen = mix(.3, 1., smoothstep(1.5, 5., s / z / fine));
        float m = smoothstep(1., .75, q2) * smoothstep(1., .85, r);
        vec3 dn = normalize(vec3(h / s, .7));
        c += m * seen * (vec3(.9, .96, 1.) * (smoothstep(.35, .9, dot(dn, normalize(vec3(-.5, .75, .5)))) * .55 * (.3 + uLamp.g) + .1 * smoothstep(.4, 1., -dn.y + .3)));
        a += m * .12;
      }
    }
  } else { // the bowl
    vec3 s = studio(reflect(-v, n), .08);
    c = s * f * .8 + uLamp * f * .25; a = .05 + f * .35 + .1 * smoothstep(.75, .95, r) + .2 * uOpen;
  }
  c = film(c);
  o = vec4(max(c - .03, 0.), clamp(a, 0., .95));
}`;

const BIT_VS = `${COMMON}
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 aPos;
layout(location = 2) in vec3 aDir;                // long bits lie along it
layout(location = 3) in vec3 aSize;               // width, height, kind
layout(location = 4) in vec4 aColor;
uniform mat4 uView, uLens;
uniform vec3 uShift;
out vec2 vQ; out vec4 vColor; flat out int vKind; out vec3 vPos;
void main() {
  vec4 p = uView * vec4(aPos + vec3(0, CY, 0) + uShift, 1.);
  vec2 d = (mat3(uView) * aDir).xy; float l = length(d);
  d = l > 1e-4 ? d / l : vec2(1, 0);
  vec2 q = aCorner * aSize.xy;
  if (l > 1e-4) q.x *= clamp(l, .25, 1.);
  p.xy += d * q.x + vec2(-d.y, d.x) * q.y;
  vQ = aCorner; vColor = aColor; vKind = int(aSize.z + .5); vPos = aPos;
  gl_Position = uLens * p;
}`;

// what flies: 0 suds, 1 a clear bubble, 2 a drop, 3 a puff, 4 a sparkle, 5 a glow, 6 a streak of air
const BIT_FS = `${COMMON}
in vec2 vQ; in vec4 vColor; flat in int vKind; in vec3 vPos;
out vec4 o;
void main() {
  float r = length(vQ), a; vec3 c = vColor.rgb; float add = 0.;
  if (vKind == 0) {
    if (r > 1.) discard;
    vec3 n = vec3(vQ, sqrt(1. - r * r));
    float l = .55 + .45 * dot(n, normalize(vec3(-.35, .75, .55)));
    vec3 film3 = .5 + .5 * cos(6.283 * (n.z * 1.3 + n.x * .4 + vec3(0, .33, .67)) + vPos.x * 9.);
    c = c * (l * .75 + .3) + film3 * .07 * (1. - n.z) + smoothstep(.93, .99, dot(n, normalize(vec3(-.4, .6, .7)))) * .5;
    a = vColor.a * smoothstep(1., .82, r) * mix(.95, .62, n.z * n.z);
  } else if (vKind == 1) {
    a = (smoothstep(.65, .92, r) * smoothstep(1., .92, r) * .8 + smoothstep(.3, .1, length(vQ - vec2(-.4, .45))) + .08 * step(r, .95)) * vColor.a;
  } else if (vKind == 2) {
    a = smoothstep(1., .3, r) * vColor.a; c += smoothstep(.5, 0., length(vQ - vec2(-.2, .3))) * .5;
  } else if (vKind == 3) {
    float k = fbm(vQ * 1.6 + vPos.xy * 3. + vec2(0, -uTime * .25));
    a = smoothstep(1., 0., r) * smoothstep(.15, .75, k + .25 * (1. - r)) * vColor.a;
  } else if (vKind == 4) {
    vec2 q = abs(vQ); float s = max(0., 1. - pow(q.x, .5) - pow(q.y, .5));
    a = clamp(s * 6. + exp(-r * 7.) * .7, 0., 1.) * vColor.a * smoothstep(1., .7, r); add = .6;
  } else if (vKind == 5) {
    a = exp(-r * r * 4.) * smoothstep(1., .6, r) * vColor.a; add = 1.;
  } else {
    a = smoothstep(1., 0., abs(vQ.y)) * smoothstep(1., .2, abs(vQ.x)) * vColor.a; add = .55;
  }
  o = vec4(c * a, a * (1. - add));
}`;

// the floor's shadow and the light on it, and the glow in front of the ring
const FLAT_VS = `${COMMON}
layout(location = 0) in vec2 aCorner;
uniform mat4 uCamera, uModel; uniform float uWhat;
out vec2 vQ;
void main() {
  vQ = aCorner;
  vec4 p = uWhat < .5 ? vec4(aCorner.x * 2.1, 0., aCorner.y * 1.9 - .45, 1.) : uModel * vec4(aCorner * 1.1, .08, 1.);
  gl_Position = uCamera * p;
}`;
const FLAT_FS = `${COMMON}
in vec2 vQ; uniform float uWhat; uniform sampler2D uRing; uniform vec3 uSpill;
out vec4 o;
void main() {
  if (uWhat < .5) {
    vec2 p = vec2(vQ.x * 2.1, vQ.y * 1.9 - .45);
    vec2 q = abs(p - vec2(0., -.85)) - vec2(.9, .78); float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.);
    float fade = smoothstep(1., .55, max(abs(vQ.x), abs(vQ.y)));
    float a = (.68 * exp(-max(d, 0.) * 8.) * smoothstep(.42, .05, d)) * fade * smoothstep(1.12, .99, abs(p.x) * 4.6 / (4.6 - p.y)) * smoothstep(.34, .12, p.y) * mix(.85, 1., uTheme);
    float g = exp(-length((p - vec2(0., .2)) * vec2(1.6, 2.2)) * 2.1) * fade * smoothstep(1.05, .7, abs(p.x)) * smoothstep(.34, .05, p.y);
    vec3 c = uSpill * g * .55;
    o = vec4(c, clamp(a, 0., .8) * (1. - .3 * g));
  } else {
    float r = length(vQ) * 1.1, a = atan(vQ.x, vQ.y) / 6.28318;
    vec3 c = soft(uRing, a) * exp(-abs(r - ${LINE.toFixed(3)}) * 13.) * .2;
    o = vec4(c * smoothstep(1.1, .9, r), 0.);
  }
}`;

// ---- the load ------------------------------------------------------------------------------------------------------
// Real cloth: points joined by threads (position based dynamics) that fall, get carried up by the drum and its lifters,
// lie on each other, float in the water and are pressed to the wall when the drum spins.

const CUT = { towel: 0, shirt: 1, jeans: 2, sock: 3, sheet: 4 };
const SIZE = { towel: [8, 10, 0.094], shirt: [9, 9, 0.097], jeans: [8, 11, 0.094], sock: [5, 6, 0.082], sheet: [13, 14, 0.098] };
const STIFF = { towel: 0.35, shirt: 0.12, jeans: 0.4, sock: 0.25, sheet: 0.1 };
// cut, colour, second colour, pattern (0 plain, 1 stripes, 2 dots, 3 checks, 4 a band)
const LOADS = {
  mixed: [["jeans", "#3f5a80", "#c99a5e", 0], ["shirt", "#cf5847", "#f6d3c9", 0], ["towel", "#dfae48", "#fbeed2", 0],
    ["shirt", "#f2f4f6", "#2f5d8c", 1], ["sock", "#eceff1", "#e8604c", 0], ["shirt", "#4c9a75", "#e3f0e8", 4], ["towel", "#776a9e", "#e2dcee", 0]],
  towels: [["towel", "#f3f1ec", "#c9b79c", 0], ["towel", "#3f9fa8", "#dff3f4", 0], ["towel", "#f0b83e", "#fff3d6", 0],
    ["towel", "#e07a5f", "#fbe3da", 0], ["towel", "#8fa3b5", "#eef2f5", 0], ["towel", "#e9e4da", "#3f9fa8", 0]],
  jeans: [["jeans", "#3f5a80", "#d9a05b", 0], ["jeans", "#26395c", "#d9a05b", 0], ["jeans", "#7c98ba", "#dcc09a", 0], ["jeans", "#34373d", "#9a9da3", 0], ["jeans", "#4d6d95", "#d9a05b", 0]],
  bedding: [["sheet", "#dfe8f2", "#8fb0cf", 1], ["towel", "#dfe8f2", "#8fb0cf", 1], ["towel", "#8fb0cf", "#f1f6fb", 0]],
  whites: [["shirt", "#f4f6f8", "#cfd8df", 0], ["towel", "#f5f3ef", "#d9d2c5", 0], ["shirt", "#eef2f5", "#bfcad3", 0],
    ["sock", "#f4f6f8", "#9fb3c1", 0], ["towel", "#eef1f4", "#c5d0d8", 0], ["sock", "#f0f3f5", "#c98f86", 0]],
  delicates: [["shirt", "#e8b4c8", "#fff0f5", 0], ["shirt", "#c5b3e6", "#f3ecff", 2], ["towel", "#f2d5b8", "#fffaf3", 0], ["shirt", "#a9d5d8", "#effbfb", 0], ["shirt", "#f3e3a9", "#fffbe9", 0], ["sock", "#e8b4c8", "#ffffff", 0]],
  sports: [["shirt", "#ff5a3c", "#20242b", 4], ["shirt", "#20242b", "#c6f135", 4], ["shirt", "#19a7e0", "#ffffff", 1],
    ["sock", "#f4f6f8", "#20242b", 0], ["sock", "#c6f135", "#20242b", 0], ["towel", "#dfe5ea", "#19a7e0", 0]],
  kids: [["shirt", "#ffcf48", "#ef6f53", 2], ["shirt", "#58b9e8", "#ffffff", 1], ["sock", "#ef6f53", "#ffffff", 0], ["sock", "#7bc47f", "#ffffff", 0],
    ["shirt", "#ef8fb0", "#ffffff", 2], ["jeans", "#5a7ba6", "#f0c27a", 0]],
  none: [],
};
const GRAVITY = 13, FINE = 3, TOUCH = 0.108; // FINE: how many drawn cells per simulated one

class Load {
  constructor(name) {
    this.name = name;
    this.items = LOADS[name] || LOADS.mixed;
    const rnd = random(11), at = [], links = [], own = [];
    this.parts = this.items.map(([cut], g) => {
      const [nx, ny, gap] = SIZE[cut], first = at.length / 3, turn = rnd() * TAU, z0 = mix(-0.42, -0.95, (g * 0.41) % 1);
      const x0 = (rnd() - 0.5) * 0.5, y0 = -0.38 + g * 0.09;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const a = (i - (nx - 1) / 2) * gap, b = (j - (ny - 1) / 2) * gap; // lying loosely, wavy
        at.push(x0 + (a * cos(turn) - b * sin(turn)) * 0.75, y0 + 0.07 * sin(a * 16 + g) * cos(b * 13), z0 + (a * sin(turn) + b * cos(turn)) * 0.62);
        own.push(g);
      }
      const id = (i, j) => first + j * nx + i, bend = STIFF[cut];
      // crumpled: at some places the cloth would rather be bent than flat
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) for (const [di, dj, k] of [[1, 0, 1], [0, 1, 1], [1, 1, 0.5], [-1, 1, 0.5], [2, 0, bend], [0, 2, bend]]) {
        const a = i + di, b = j + dj;
        if (a >= 0 && a < nx && b < ny) links.push(id(i, j), id(a, b), hypot(di, dj) * gap * (di + dj === 2 && di * dj === 0 ? mix(0.74, 1, rnd()) : 1), k);
      }
      return { first, nx, ny, gap };
    });
    this.n = at.length / 3;
    this.p = new Float32Array(at); this.q = new Float32Array(at);
    this.own = new Uint8Array(own);
    this.links = new Float32Array(links);
    this.nor = new Float32Array(this.n * 3);  // which way the cloth faces: across it, air and water hold it back
    this.wetness = new Uint8Array(this.n);    // 1: this point is under water
    this.spray = []; this.chance = random(3); // drops: { x, y, z, vx, vy, vz, s }
    this.shade = new Float32Array(this.n).fill(1); this.near = new Float32Array(this.n);
    this.head = new Int16Array(20 * 20 * 13); this.next = new Int16Array(this.n);
    this.turned = 0;       // how far the load has turned with the drum while it is pressed to it
    this.pinned = false;
    this.speed = 1;
    this.blobs = new Float32Array(32);
    this.mesh();
    this.weights = Array.from({ length: FINE }, (_, i) => { // Catmull-Rom
      const t = i / FINE, t2 = t * t, t3 = t2 * t;
      return [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2];
    });
  }

  mesh() { // the drawn grids: uv and triangles never change
    const uv = [], tri = [];
    this.parts.forEach((g, k) => {
      g.fx = (g.nx - 1) * FINE + 1; g.fy = (g.ny - 1) * FINE + 1; g.fine = uv.length / 3;
      for (let j = 0; j < g.fy; j++) for (let i = 0; i < g.fx; i++) uv.push(i / (g.fx - 1), j / (g.fy - 1), k);
      for (let j = 0; j < g.fy - 1; j++) for (let i = 0; i < g.fx - 1; i++) {
        const o = g.fine + j * g.fx + i;
        tri.push(o, o + 1, o + g.fx + 1, o, o + g.fx + 1, o + g.fx);
      }
    });
    this.uv = new Float32Array(uv); this.tri = new Uint16Array(tri);
    this.out = new Float32Array((uv.length / 3) * 7);
  }

  // turn everything by `a`: into the drum's own frame and back
  rotate(a) {
    const c = cos(a), s = sin(a);
    for (const v of [this.p, this.q]) for (let i = 0; i < v.length; i += 3) {
      const x = v[i], y = v[i + 1]; v[i] = x * c - y * s; v[i + 1] = x * s + y * c;
    }
  }

  step(dt, w) { // w: { omega, angle, water(x, z), wet, wind }
    if (!this.n) { this.speed = 0; return; }
    // fast enough to stay on the wall: from here on the drum stands still and the load is pushed outwards
    if (!this.pinned && abs(w.omega) > 7) { this.pinned = true; this.turned = 0; this.spray.length = 0; this.slow(0); }
    if (this.pinned && abs(w.omega) < 5) {
      this.pinned = false; this.rotate(this.turned); this.turned = 0;
      const { p, q } = this;
      for (let i = 0; i < p.length; i += 3) { q[i] = p[i] + w.omega * p[i + 1] * dt / 2; q[i + 1] = p[i + 1] - w.omega * p[i] * dt / 2; }
    }
    if (this.pinned) this.turned += w.omega * dt; else this.face();
    const n = 2, h = dt / n; this.time = (this.time || 0) + dt;
    for (let k = 0; k < n; k++) this.substep(h, w, (w.angle - w.omega * dt * (1 - (k + 1) / n)) - (this.pinned ? this.turned : 0));
    this.drip(dt, w);
  }

  slow(keep) { const { p, q } = this; for (let i = 0; i < p.length; i++) q[i] = p[i] - (p[i] - q[i]) * keep; }

  face() {
    const { p, nor } = this;
    for (const { first, nx, ny } of this.parts) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const o = (first + j * nx + i) * 3, l = i ? o - 3 : o, r = i < nx - 1 ? o + 3 : o, d = j ? o - 3 * nx : o, u = j < ny - 1 ? o + 3 * nx : o;
      const ax = p[r] - p[l], ay = p[r + 1] - p[l + 1], az = p[r + 2] - p[l + 2], bx = p[u] - p[d], by = p[u + 1] - p[d + 1], bz = p[u + 2] - p[d + 2];
      const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, k = 1 / (sqrt(x * x + y * y + z * z) || 1);
      nor[o] = x * k; nor[o + 1] = y * k; nor[o + 2] = z * k;
    }
  }

  substep(h, w, angle) {
    const { p, q, n, links, pinned, nor, wetness, time } = this, g = GRAVITY * h * h, most = 0.05, wet = w.wet || 0, wind = w.wind || 0;
    const sail = mix(0.045, 0.012, wet), swirl = w.omega * h * 0.3, rough = min(1, abs(w.omega) / 3) * 0.45 * h;
    let fast = 0;
    for (let i = 0; i < n * 3; i += 3) {
      let vx = p[i] - q[i], vy = p[i + 1] - q[i + 1], vz = p[i + 2] - q[i + 2];
      const x = p[i], y = p[i + 1], z = p[i + 2];
      if (pinned) {
        const r = hypot(x, y) || 1; vx = vx * 0.9 + (x / r) * g * 2.4; vy = vy * 0.9 + (y / r) * g * 2.4; vz *= 0.9;
      } else {
        const deep = w.water(x, z) - y, under = deep > 0 ? 1 : 0;
        if (under && !wetness[i / 3] && vy < -1.5 * h) this.splash(x, y + deep, z, -vy / h);
        wetness[i / 3] = under;
        // what is around it moves too: water is dragged along by the drum and swirls, a dryer's fan blows from the back
        const k = min(1, deep * 8), a = under ? w.omega * h * 0.42 : swirl;
        let ux = -a * y, uy = a * x, uz = under ? 0 : wind * 0.55 * h;
        if (under) { ux += rough * sin(4.1 * y + 2.7 * time + 3 * z); uy += rough * sin(3.7 * x - 2.2 * time); uz += rough * 0.7 * sin(5 * x + 1.9 * time + 2 * y); }
        const rx = vx - ux, ry = vy - uy, rz = vz - uz, across = (rx * nor[i] + ry * nor[i + 1] + rz * nor[i + 2]) * (under ? 0.05 + 0.2 * k : sail * (1 + wind)), along = under ? 0.035 * k : 0.003;
        vx -= across * nor[i] + along * rx; vy -= across * nor[i + 1] + along * ry; vz -= across * nor[i + 2] + along * rz;
        vy -= under ? g * (1 - 0.9 * k) : g;
      }
      const v = hypot(vx, vy, vz);
      if (v > most) { const k = most / v; vx *= k; vy *= k; vz *= k; }
      if (v > fast) fast = v;
      q[i] = p[i]; q[i + 1] = p[i + 1]; q[i + 2] = p[i + 2];
      p[i] += vx; p[i + 1] += vy; p[i + 2] += vz;
    }
    this.speed = fast / h;
    for (let it = 0; it < 2; it++) for (let k = 0; k < links.length; k += 4) {
      const a = links[k] * 3, b = links[k + 1] * 3, want = links[k + 2];
      const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2], d = sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
      const f = ((d - want) / d) * 0.5 * links[k + 3];
      p[a] += dx * f; p[a + 1] += dy * f; p[a + 2] += dz * f; p[b] -= dx * f; p[b + 1] -= dy * f; p[b + 2] -= dz * f;
    }
    this.collide(mix(0.03, 0.11, wet)); // wet clothes hold on to each other
    this.walls(h, w, angle, mix(0.32, 0.5, wet));
  }

  // drops thrown up where cloth falls into the water, and those that run off a wet load
  splash(x, y, z, hard) {
    const { spray, chance } = this; if (spray.length > 90 || chance() > 0.5) return;
    for (let i = 0; i < 2; i++) { const a = chance() * TAU, v = (0.25 + 0.4 * chance()) * min(3.5, hard); spray.push({ x, y: y + 0.01, z: min(z, FRONT - 0.03), vx: cos(a) * v * 0.5, vy: v * 1.1, vz: sin(a) * v * 0.4, s: 0.5 + chance() }); }
  }
  drip(dt, w) {
    const { p, n, spray, chance, pinned } = this, wet = w.wet || 0;
    if (!pinned && wet > 0.55 && spray.length < 70) for (let i = 0; i < 3; i++) {
      const o = floor(chance() * n) * 3; if (this.wetness[o / 3] || chance() > 0.4 * wet || p[o + 1] < -0.25) continue;
      spray.push({ x: p[o], y: p[o + 1] - 0.04, z: p[o + 2], vx: (p[o] - this.q[o]) / dt, vy: (p[o + 1] - this.q[o + 1]) / dt, vz: 0, s: 0.4 + 0.5 * chance() });
    }
    for (let i = spray.length - 1; i >= 0; i--) {
      const b = spray[i]; b.vy -= 9 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      if (hypot(b.x, b.y) > DRUM - 0.02 || b.y < w.water(b.x, b.z)) { spray[i] = spray[spray.length - 1]; spray.pop(); }
    }
  }

  collide(cling) { // points that come too close push each other away; those with others above them are in the shade
    const { p, q, n, own, head, next, near } = this, S = 9.2;
    head.fill(-1); near.fill(0);
    const cell = (v, o, m) => max(0, min(m - 1, floor((v + o) * S)));
    for (let i = 0; i < n; i++) {
      const c = cell(p[i * 3], 0.93, 20) + 20 * cell(p[i * 3 + 1], 0.93, 20) + 400 * cell(p[i * 3 + 2], 1.32, 13);
      next[i] = head[c]; head[c] = i;
    }
    for (let i = 0; i < n; i++) {
      const a = i * 3, cx = cell(p[a], 0.93, 20), cy = cell(p[a + 1], 0.93, 20), cz = cell(p[a + 2], 1.32, 13);
      for (let z = max(0, cz - 1); z <= min(12, cz + 1); z++) for (let y = max(0, cy - 1); y <= min(19, cy + 1); y++) for (let x = max(0, cx - 1); x <= min(19, cx + 1); x++) {
        for (let j = head[x + 20 * y + 400 * z]; j >= 0; j = next[j]) {
          if (j <= i) continue;
          const b = j * 3, dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2], d2 = dx * dx + dy * dy + dz * dz;
          const same = own[i] === own[j], r = same ? TOUCH * 0.72 : TOUCH;
          if (!same && d2 < 0.018) { const up = dy * 0.6 + dz * 0.6; if (up > 0) near[i] += 1; else near[j] += 1; }
          if (d2 > r * r || d2 < 1e-9) continue;
          const d = sqrt(d2), f = ((r - d) / d) * (same ? 0.15 : 0.3);
          p[a] -= dx * f; p[a + 1] -= dy * f; p[a + 2] -= dz * f; p[b] += dx * f; p[b + 1] += dy * f; p[b + 2] += dz * f;
          if (!same) for (let e = 0; e < 3; e++) { const slip = (p[b + e] - q[b + e] - p[a + e] + q[a + e]) * cling; q[a + e] -= slip; q[b + e] += slip; }
        }
      }
    }
  }

  walls(h, w, angle, hold) {
    const { p, q, n, pinned } = this, spin = pinned ? 0 : w.omega * h, back = BACK + 0.09;
    for (let i = 0; i < n * 3; i += 3) {
      const x = p[i], y = p[i + 1], r = hypot(x, y) || 1e-6;
      if (r > DRUM - LIFT - 0.07) {
        // the wall, with the lifters
        const a = atan2(y, x) - angle, k = (((a / TAU) * LIFTERS) % 1 + 1.5) % 1 - 0.5, u = (k * TAU) / LIFTERS / LIFT_WIDTH;
        const bump = abs(u) < 1 ? LIFT * cos((u * PI) / 2) ** 1.6 : 0, limit = DRUM - 0.05 - bump;
        if (r > limit) {
          const nx = x / r, ny = y / r, push = r - limit;
          p[i] -= nx * push; p[i + 1] -= ny * push;
          if (abs(u) < 1) { // the lifter's side
            const side = (u > 0 ? 1 : -1) * min(push, 0.03) * 0.5; p[i] -= ny * side; p[i + 1] += nx * side;
          }
          const vt = (p[i] - q[i]) * -ny + (p[i + 1] - q[i + 1]) * nx, grip = pinned ? 0.6 : abs(u) < 1 ? 0.7 : hold, dv = (spin * r - vt) * grip;
          q[i] -= -ny * dv; q[i + 1] -= nx * dv;
          q[i + 2] = mix(q[i + 2], p[i + 2], grip);
        }
      }
      // the back wall, and the door's bowl in front
      const r2 = p[i] * p[i] + p[i + 1] * p[i + 1], front = FRONT - 0.05 - 0.07 * clamp(1 - r2 / 0.33);
      if (p[i + 2] < back) p[i + 2] = back;
      else if (p[i + 2] > front) { p[i + 2] -= (p[i + 2] - front) * 0.6; }
    }
  }

  // the drawn cloth: smoother than the simulated one
  drape() {
    const { p, out, weights, near, shade } = this;
    for (let i = 0; i < this.n; i++) shade[i] = mix(shade[i], 0.34 + 0.66 * exp(-near[i] * 0.12), 0.25);
    this.parts.forEach((g, id) => {
      const { nx, ny, fx, fy, first, fine } = g, W4 = [0, 0, 0, 0];
      const row = g.row || (g.row = new Float32Array(fx * ny * 4));
      let mx = 0, my = 0, mz = 0;
      for (let j = 0; j < ny; j++) for (let i = 0; i < fx; i++) {
        const c = min(nx - 2, floor(i / FINE)), k = i - c * FINE, w = k < FINE ? weights[k] : [0, 0, 1, 0], o = (j * fx + i) * 4;
        for (let m = 0; m < 4; m++) W4[m] = first + j * nx + max(0, min(nx - 1, c + m - 1));
        for (let e = 0; e < 3; e++) row[o + e] = w[0] * p[W4[0] * 3 + e] + w[1] * p[W4[1] * 3 + e] + w[2] * p[W4[2] * 3 + e] + w[3] * p[W4[3] * 3 + e];
        row[o + 3] = w[1] * shade[W4[1]] + w[2] * shade[W4[2]] + w[0] * shade[W4[0]] + w[3] * shade[W4[3]];
      }
      for (let j = 0; j < fy; j++) {
        const c = min(ny - 2, floor(j / FINE)), k = j - c * FINE, w = k < FINE ? weights[k] : [0, 0, 1, 0];
        const r0 = max(0, c - 1) * fx, r1 = c * fx, r2 = (c + 1) * fx, r3 = min(ny - 1, c + 2) * fx;
        for (let i = 0; i < fx; i++) {
          const o = (fine + j * fx + i) * 7;
          for (let e = 0; e < 4; e++) out[o + (e === 3 ? 6 : e)] = w[0] * row[(r0 + i) * 4 + e] + w[1] * row[(r1 + i) * 4 + e] + w[2] * row[(r2 + i) * 4 + e] + w[3] * row[(r3 + i) * 4 + e];
          out[o + 1] += CY;
        }
      }
      for (let j = 0; j < fy; j++) for (let i = 0; i < fx; i++) {
        const o = (fine + j * fx + i) * 7, l = o - (i ? 7 : 0), r = o + (i < fx - 1 ? 7 : 0), d = o - (j ? 7 * fx : 0), u = o + (j < fy - 1 ? 7 * fx : 0);
        const ax = out[r] - out[l], ay = out[r + 1] - out[l + 1], az = out[r + 2] - out[l + 2], bx = out[u] - out[d], by = out[u + 1] - out[d + 1], bz = out[u + 2] - out[d + 2];
        const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, k = 1 / (sqrt(x * x + y * y + z * z) || 1);
        out[o + 3] = x * k; out[o + 4] = y * k; out[o + 5] = z * k;
      }
      for (let i = first; i < first + nx * ny; i++) { mx += p[i * 3]; my += p[i * 3 + 1]; mz += p[i * 3 + 2]; }
      const n = nx * ny; this.blobs.set([mx / n, my / n, mz / n, 1], id * 4);
    });
  }
}

// ---- the scenes ----------------------------------------------------------------------------------------------------
// What each state looks like. Numbers glide from one scene to the next, so a change of phase is seen happening.

const NOTHING = {
  lamp: 0.75,        // the light in the drum
  water: -0.86,      // its level, from the door's middle
  chop: 0, foam: 0, murk: 0,
  inlet: 0,          // water running in; soap: 1 = with detergent
  soap: 0, shower: 0, jets: 0,
  heat: 0, cool: 0, fresh: 0,
  fog: 0, drops: 0,  // on the glass
  fling: 0, steam: 0, sparkle: 0, scan: 0, wet: 0, load: 1, bubbles: 0,
};
const SCENES = {
  off: { lamp: 0, load: 0 },
  unavailable: { lamp: 0, load: 0 },
  unknown: { lamp: 0.12, load: 0 },
  idle: { lamp: 0.8 },
  delayed: { lamp: 0.22 },
  confirm_start: { lamp: 0.85 },
  detecting: { lamp: 0.7, scan: 1 },
  filling: { water: -0.36, chop: 0.03, inlet: 1, drops: 0.35, fog: 0.1, wet: 0.7, bubbles: 0.4 },
  detergent: { water: -0.33, chop: 0.03, inlet: 1, soap: 1, foam: 0.35, drops: 0.35, fog: 0.12, wet: 0.8, bubbles: 0.7 },
  pre_wash: { water: -0.4, chop: 0.035, foam: 0.35, murk: 0.6, drops: 0.5, fog: 0.15, wet: 1, bubbles: 0.6 },
  washing: { water: -0.33, chop: 0.045, foam: 1, murk: 1, drops: 0.6, fog: 0.2, wet: 1, bubbles: 1 },
  rinsing: { water: -0.27, chop: 0.035, shower: 1, foam: 0.06, drops: 0.8, fog: 0.08, wet: 1, bubbles: 0.5 },
  rinse_hold: { water: -0.16, chop: 0.008, drops: 0.4, fog: 0.05, wet: 1, lamp: 0.6 },
  spinning: { fling: 1, drops: 0.45, fog: 0.08, wet: 0.6 },
  drying: { heat: 1, lamp: 0.62 },
  cooling: { cool: 1, lamp: 0.7 },
  done: { sparkle: 1, lamp: 1 },
  wrinkle_care: { sparkle: 0.5, lamp: 0.9, fresh: 0.5 },
  refreshing: { sparkle: 0.5, lamp: 0.95, fresh: 1 },
  error: { lamp: 0.3 },
  diagnosis: { lamp: 0.35, scan: 0.6 },
};
const TINT = { cold: rgb("#3f8fd6"), warm: rgb("#36a9bd"), hot: rgb("#4bb0a0"), rinse: rgb("#5fb9e6") };
const GREEN = "#43c463", RED = "#ff4a3d", VIOLET = "#a98bff", AMBER = "#ffb02e";

// how fast the drum turns (radians a second) at time t of a phase
const wave = (t, on, rest) => { // one way, rest, the other way, rest
  const all = 2 * (on + rest), k = t % all, half = k % (on + rest);
  return (k < on + rest ? 1 : -1) * smooth(0, 0.8, half) * (1 - smooth(on - 0.8, on, half));
};
const now_and_then = (t) => { const k = t % 15; return smooth(0.3, 1.2, k) * (1 - smooth(5.5, 6.6, k)); };
// one movement after the other, over and over: [seconds, speed at time t of it]; the drum rests between two
const turns = (t, list) => {
  let k = t % list.reduce((sum, [on]) => sum + on + 1, 0);
  for (const [on, speed] of list) { if (k < on) return speed(k) * (1 - smooth(on - 0.6, on, k)); k -= on + 1; if (k < 0) return 0; }
  return 0;
};
const tumble = (v) => (t) => v * smooth(0, 0.8, t);
const swing = (v) => (t) => v * sin(t * 2.5);                          // to and fro: the load stays low and rolls
const lift = (v) => (t) => (t % 2.4 < 1.5 ? v : 0);                    // carried to the top, then the drum stops and it drops
const TURN = {
  detecting: (t) => 1.9 * sin(t * 1.7) * smooth(0, 1, t),
  filling: (t) => 0.9 * wave(t, 3, 1.4),
  detergent: (t) => 1.5 * wave(t, 3.2, 1),
  pre_wash: (t) => 2.1 * wave(t, 4, 1),
  washing: (t, d) => turns(t, d.load === "delicates" ? [[7, tumble(-2.3)], [6.3, swing(2.3)], [7, tumble(2.3)], [6.3, swing(-2.3)]]
    : ["towels", "jeans", "bedding"].includes(d.load) ? [[7, tumble(-3.05)], [7.2, lift(-4.5)], [7, tumble(3.05)], [7.2, lift(4.5)]]
      : [[8, tumble(-3.05)], [6.3, swing(2.7)], [7, tumble(3.05)], [7.2, lift(-4.5)]]),
  rinsing: (t) => -2.5 * wave(t, 6, 1.3),
  // first the load is spread along the wall, then the drum speeds up; now and then it slows down, and the load comes loose
  spinning: (t, d) => { const k = t % 48; return d.spin ? -mix(4.3 * smooth(0, 1.2, k), mix(11, 24, d.spin), smooth(4.5, 11, k)) * (1 - 0.88 * smooth(41, 45.5, k)) : 0; },
  drying: (t) => -3.2 - 0.22 * sin(t * 0.37),
  cooling: (t) => -2.95 - 0.15 * sin(t * 0.4),
  wrinkle_care: (t, d) => (d.turning === undefined ? -3 * now_and_then(t) : -3),
  refreshing: (t) => -2.9 * now_and_then(t),
  diagnosis: () => 0,
};

// ---- the light ring round the door: 128 lights -----------------------------------------------------------------------

const LIGHTS = 128;
function lights(out, d, t) {
  const accent = rgb(d.accent), set = (i, c, k) => { for (let e = 0; e < 3; e++) out[i * 4 + e] = clamp(c[e] ** (1 / 2.2) * k * 255, 0, 255); out[i * 4 + 3] = 255; };
  const { state } = d, green = rgb(GREEN), breath = d.still ? 0.8 : 0.5 + 0.5 * sin(t * 2.1);
  const comet = (x, at, length) => { const k = ((at - x) % 1 + 1) % 1; return k < length ? (1 - k / length) ** 2 : 0; };
  for (let i = 0; i < LIGHTS; i++) {
    const x = i / LIGHTS;
    let c = accent, k = 0;
    if (d.error || state === "error") { c = rgb(RED); k = 0.35 + 0.75 * breath; }
    else if (state === "off" || state === "unavailable") k = 0;
    else if (state === "unknown") { c = [0.4, 0.45, 0.5]; k = 0.35 * (comet(x, t * 0.12, 0.2) + comet(x, t * 0.12 + 0.5, 0.2)); }
    else if (state === "idle") k = 0.12;
    else if (state === "delayed") { // a clock: twelve hours and a hand
      const hour = abs(((x * 12 + 0.5) % 1) - 0.5) < 0.07; k = (hour ? 0.5 : 0.03) + 1.1 * comet(x, t / 20 + 0.02, 0.09);
    } else if (state === "confirm_start") k = 0.12 + (((x * 12 - t * 0.9) % 1 + 1) % 1 > 0.55 ? 0.35 + 0.7 * breath : 0);
    else if (state === "diagnosis") { c = rgb(VIOLET); k = 0.12 + comet(x, t * 0.55, 0.22) + comet(1 - x, t * 0.55, 0.22); }
    else if (state === "detecting") k = 0.1 + comet(x, t * 0.5, 0.3) + comet(x, t * 0.5 + 0.5, 0.3);
    else if (["done", "wrinkle_care", "refreshing"].includes(state)) {
      c = green; k = 0.72 + 0.12 * breath + 0.5 * comet(x, t * 0.16, 0.25);
      if (state === "refreshing") { const f = 0.5 + 0.5 * sin(x * TAU * 2 - t * 0.9); c = [mix(c[0], 0.1, f), mix(c[1], 0.62, f), mix(c[2], 0.85, f)]; }
    } else { // under way: filled as far as the cycle is, with the light running up to its head
      const on = max(0.02, d.progress), edge = clamp((on - x) * LIGHTS + 0.5), run = (t * 0.28) % 1.35;
      k = 0.055 + edge * (0.72 + 0.55 * exp(-(((x / on - run) * 5) ** 2)));
      k += 0.7 * exp(-abs(x - on) * 60) * (0.55 + 0.45 * breath);
      // paused: broken into short dashes that glow slowly, so that it doesn't take its colour to tell it from a running one
      if (d.held) { c = state === "door_open_pause" ? accent : rgb(AMBER); k = ((x * 32) % 1 < 0.5 ? 1 : 0) * (0.07 + edge * 0.95) * (0.55 + 0.45 * breath); }
      if (state === "rinse_hold") k *= ((x * 24) % 1 > 0.35 ? 1 : 0.1) * (0.55 + 0.45 * breath);
    }
    set(i, c, k);
  }
}

// ---- the display ---------------------------------------------------------------------------------------------------
// The whole glass panel is one picture, drawn again when something on it changes.

const SEGMENTS = { // which of the seven light up: top, right top, right bottom, bottom, left bottom, left top, middle
  0: 63, 1: 6, 2: 91, 3: 79, 4: 102, 5: 109, 6: 125, 7: 7, 8: 127, 9: 111, "-": 64, " ": 0, E: 121, n: 84, d: 94, O: 63, F: 113, P: 115,
  A: 119, U: 62, C: 57, L: 56, H: 118, t: 120, S: 109, r: 80, o: 92, b: 124, c: 88, u: 28, h: 116, I: 6, i: 4, G: 61, J: 30, q: 103, y: 110, T: 7, N: 55, R: 119, B: 127, D: 94,
};
function digit(g, ch, x, y, w, h, on) {
  const bits = SEGMENTS[ch] ?? SEGMENTS[ch.toLowerCase()] ?? SEGMENTS[ch.toUpperCase()] ?? 64, t = h * 0.13, m = h / 2;
  const slant = (px, py) => [x + px + (h - py) * 0.09, y + py], bar = (a, b, vertical, lit) => {
    const [x0, y0] = a, [x1, y1] = b, k = t / 2, gap = t * 0.18;
    const pts = vertical ? [[x0, y0 + gap], [x0 + k, y0 + k + gap], [x0 + k, y1 - k - gap], [x0, y1 - gap], [x0 - k, y1 - k - gap], [x0 - k, y0 + k + gap]]
      : [[x0 + gap, y0], [x0 + k + gap, y0 - k], [x1 - k - gap, y0 - k], [x1 - gap, y0], [x1 - k - gap, y0 + k], [x0 + k + gap, y0 + k]];
    g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(...slant(...p)) : g.moveTo(...slant(...p)))); g.closePath();
    if (lit) { g.fillStyle = on; g.fill(); }
  };
  const L = t / 2, R = w - t / 2, T = t / 2, B = h - t / 2;
  [[[L, T], [R, T], 0], [[R, T], [R, m], 1], [[R, m], [R, B], 1], [[L, B], [R, B], 0], [[L, m], [L, B], 1], [[L, T], [L, m], 1], [[L, m], [R, m], 0]]
    .forEach(([a, b, v], i) => bar(a, b, v, (bits >> i) & 1));
}

// What is printed on the panel is in the picture's upper half, what lights up in its lower half.
const PANEL = [1400, 700]; // twice 2 x 0.5
const COURSES = {
  washer: [["Normal", "Heavy Duty", "Bedding", "Bright Whites", "Allergiene", "Tub Clean"], ["Delicates", "Perm. Press", "Towels", "Sportswear", "Speed Wash", "Downloaded"]],
  dryer: [["Normal", "Heavy Duty", "Bedding", "Perm. Press", "Steam Fresh", "Steam Sanitary"], ["Delicates", "Small Load", "Towels", "Air Dry", "Speed Dry", "Downloaded"]],
};
function panel(g, kind, d, blink, white) {
  const [w, all] = PANEL, h = all / 2, k = w / 2, washer = kind === "washer", X = (x) => (x + 1) * k, lit = !["off", "unavailable"].includes(d.state);
  const print = white ? "rgba(60,62,66," : "rgba(214,218,224,", light = d.error ? "#ff5a4d" : "#f2f7ff";
  const box = (x0, y0, x1, y1, r) => { g.beginPath(); g.roundRect(X(x0), y0 * k, (x1 - x0) * k, (y1 - y0) * k, r * k); };
  const mark = (x0, y0, x1, y1) => { g.beginPath(); g.moveTo(X(x0), y0 * k); g.lineTo(X(x1), y1 * k); g.stroke(); };
  g.clearRect(0, 0, w, all); g.lineCap = g.lineJoin = "round";

  // printed: the drawer, the seams, the courses, the display's glass
  g.strokeStyle = white ? "rgba(120,124,130,.75)" : "rgba(0,0,0,.85)"; g.lineWidth = 3;
  const seam = 0.438, drawer = -0.406;
  g.beginPath(); g.moveTo(0, seam * k);
  g.lineTo(X(-0.78), seam * k); g.bezierCurveTo(X(-0.7), seam * k, X(-0.72), (seam - 0.055) * k, X(-0.6), (seam - 0.058) * k); g.lineTo(X(0.6), (seam - 0.058) * k); g.bezierCurveTo(X(0.72), (seam - 0.055) * k, X(0.7), seam * k, X(0.78), seam * k);
  g.lineTo(w, seam * k); g.stroke();
  mark(drawer, 0, drawer, seam - 0.058);
  if (washer) {
    box(-0.892, 0.232, -0.462, 0.328, 0.014); g.fillStyle = "#030303"; g.fill();
    const lip = g.createLinearGradient(0, 0.27 * k, 0, 0.325 * k); lip.addColorStop(0, "#050505"); lip.addColorStop(1, "#4a4b4d");
    box(-0.876, 0.272, -0.478, 0.318, 0.008); g.fillStyle = lip; g.fill();
    g.strokeStyle = "rgba(150,153,158,.55)"; g.lineWidth = 2; mark(-0.88, 0.328, -0.474, 0.328);
  } else {
    g.strokeStyle = white ? "rgba(90,94,100,.8)" : "rgba(0,0,0,.9)"; g.lineWidth = 4; mark(-0.892, 0.243, -0.462, 0.243);
    g.strokeStyle = "rgba(170,173,178,.5)"; g.lineWidth = 1.5; mark(-0.892, 0.249, -0.462, 0.249);
  }
  const [left, right] = COURSES[kind], first = 0.088, step = 0.034, near = 0.125;
  g.font = `500 ${0.0215 * k}px Roboto, "Helvetica Neue", Arial, sans-serif`; g.textBaseline = "middle"; g.lineWidth = 1.6;
  for (const [names, side] of [[left, -1], [right, 1]]) names.forEach((name, i) => {
    const y = first + i * step; g.fillStyle = `${print}.85)`; g.strokeStyle = `${print}.45)`; g.textAlign = side < 0 ? "left" : "right";
    g.fillText(name, X(side * 0.245), y * k); const width = g.measureText(name).width / k;
    const from = 0.245 - width - 0.01; if (from > near) mark(side * from, y, side * near, y);
  });
  const button = (x, y, r, draw) => { g.save(); g.translate(X(x), y * k); g.strokeStyle = g.fillStyle = `${print}.8)`; g.lineWidth = 2.4; g.beginPath(); g.arc(0, 0, r * k, 0, TAU); g.globalAlpha = 0.45; g.stroke(); g.globalAlpha = 1; draw(r * k); g.restore(); };
  const by = 0.176, bx = 0.318, br = 0.03;
  button(-bx, by, br, (r) => { g.beginPath(); g.arc(0, 1, r * 0.42, -PI * 0.3, PI * 1.3); g.moveTo(0, -r * 0.55); g.lineTo(0, -r * 0.05); g.stroke(); });
  button(bx, by, br, (r) => { g.beginPath(); g.moveTo(-r * 0.5, -r * 0.38); g.lineTo(r * 0.06, 0); g.lineTo(-r * 0.5, r * 0.38); g.closePath(); g.fill(); g.fillRect(r * 0.2, -r * 0.38, r * 0.13, r * 0.76); g.fillRect(r * 0.42, -r * 0.38, r * 0.13, r * 0.76); });
  const [x0, y0, x1, y1] = [0.406, 0.076, 0.896, 0.27];
  box(x0, y0, x1, y1, 0.008); g.fillStyle = "#040506"; g.fill();

  // lit
  g.fillStyle = "#000"; g.fillRect(0, h, w, h);
  if (!lit) return;
  g.save(); g.translate(0, h);
  const chars = [...(d.display || "")], size = 0.108 * k, cw = 0.056 * k, gap = 0.013 * k, colon = 0.026 * k;
  let x = X(x0 + 0.022); const y = (y0 + 0.02) * k;
  g.shadowColor = light; g.shadowBlur = 9;
  for (const c of chars) {
    if (c === ":") { g.fillStyle = blink ? light : "#1c1d1f"; for (const q of [0.32, 0.7]) { g.beginPath(); g.arc(x + colon * 0.4 + (1 - q) * 5, y + size * q, size * 0.062, 0, TAU); g.fill(); } x += colon; }
    else { digit(g, c, x, y, cw, size, d.held && !blink ? "#2a2c2e" : light); x += cw + gap; }
  }
  // the lights beside the time: Wi-Fi, Remote Start, Child Lock
  const icon = (i, active, draw) => { g.save(); g.translate(X(x0 + 0.308 + i * 0.07), y + size * 0.3); g.scale(0.9, 0.9); g.strokeStyle = g.fillStyle = active ? light : "#17191b"; g.lineWidth = 5; g.shadowBlur = active ? 7 : 0; draw(); g.restore(); };
  icon(0, d.wifi, () => { for (const r of [24, 13]) { g.beginPath(); g.arc(0, 13, r, -PI * 0.76, -PI * 0.24); g.stroke(); } g.beginPath(); g.arc(0, 11, 4.5, 0, TAU); g.fill(); });
  icon(1, d.remote, () => { g.beginPath(); g.roundRect(-11, -18, 22, 36, 5); g.stroke(); g.beginPath(); g.moveTo(-3, -7); g.lineTo(6, 0); g.lineTo(-3, 7); g.closePath(); g.fill(); });
  icon(2, d.locked, () => { g.beginPath(); g.arc(0, -5, 9, PI, 0); g.lineTo(9, 1); g.moveTo(-9, -5); g.lineTo(-9, 1); g.stroke(); g.beginPath(); g.roundRect(-15, 0, 30, 19, 4); g.fill(); });
  // options, lit while they are on
  g.textAlign = "left"; g.textBaseline = "middle"; g.font = `600 ${0.0225 * k}px Roboto, "Helvetica Neue", Arial, sans-serif`;
  [["Steam", d.steam], [washer ? "TurboWash" : "Heat", washer ? d.turbo : d.phase === "drying"]].forEach(([name, on], i) => {
    g.shadowBlur = on ? 6 : 0; g.fillStyle = on ? light : "#26282b"; g.fillText(name, X(x0 + 0.283 + i * 0.075), y + size * 0.84);
  });
  // the steps of the cycle, below
  const steps = washer ? [["detecting", "filling", "detergent", "pre_wash", "washing"], ["rinsing", "rinse_hold"], ["spinning"]] : [["drying"], ["cooling"]];
  const at = steps.findIndex((q) => q.includes(d.phase)), ended = ["done", "wrinkle_care", "refreshing"].includes(d.state), total = x1 - x0 - 0.05, sw = (total - 0.02 * (steps.length - 1)) / steps.length;
  steps.forEach((_, i) => {
    g.fillStyle = ended || i < at ? "#8d9399" : i === at ? (blink || d.held ? light : "#5c6165") : "#1a1c1e"; g.shadowBlur = i === at ? 7 : 0;
    box(x0 + 0.025 + i * (sw + 0.02), y1 - 0.036, x0 + 0.025 + i * (sw + 0.02) + sw, y1 - 0.024, 0.006); g.fill();
  });
  // Start blinks while the machine waits for it; the light is under the button's sign
  if (d.state === "confirm_start" && blink) { g.shadowBlur = 16; g.shadowColor = g.strokeStyle = d.accent; g.lineWidth = 6; g.beginPath(); g.arc(X(bx), by * k, br * k * 1.15, 0, TAU); g.stroke(); }
  // the course the dial points to
  if (!d.error) { g.shadowBlur = 8; g.shadowColor = g.fillStyle = light; const a = d.dial * 135 * (PI / 180), q = 0.115 * k; g.beginPath(); g.arc(X(0) + sin(a) * q, 0.172 * k - cos(a) * q, 0.0075 * k, 0, TAU); g.fill(); }
  g.restore();
}

// ---- what flies ----------------------------------------------------------------------------------------------------

const BITS = 760, BIT = 13;
class Bits { // instances for BIT_VS, in the order they are drawn
  constructor() { this.a = new Float32Array(BITS * BIT); this.n = 0; }
  put(x, y, z, dx, dy, dz, w, h, kind, c, alpha) {
    if (this.n >= BITS || alpha <= 0.004) return;
    this.a.set([x, y, z, dx, dy, dz, w, h, kind, c[0], c[1], c[2], alpha], this.n++ * BIT);
  }
}
const WHITE = [0.93, 0.97, 1], SUDS = [0.86, 0.92, 0.97];

class Flying {
  constructor() {
    const r = random(5);
    this.suds = Array.from({ length: 230 }, () => ({ x: (r() * 2 - 1), z: -0.19 - r() ** 1.7 * 0.7, s: r(), h: r(), p: r() * TAU, v: r() })).sort((a, b) => a.z - b.z || a.h - b.h);
    this.clear = Array.from({ length: 26 }, () => ({ x: (r() * 2 - 1) * 0.58, z: -0.18 - r() * 0.25, s: 0.008 + r() * 0.014, p: r(), v: 0.35 + r() * 0.5 }));
    this.drops = Array.from({ length: 80 }, () => ({ a: r() * TAU, p: r(), s: r(), z: -0.25 - r() * 0.6, v: r() }));
    this.puffs = Array.from({ length: 18 }, () => ({ x: r() * 2 - 1, p: r(), s: r(), z: r(), v: 0.7 + r() * 0.6 }));
    this.air = Array.from({ length: 16 }, (_, i) => ({ a: (i / 16) * TAU * 3 + r(), p: r(), r: 0.22 + r() * 0.45, v: 0.8 + r() * 0.5 }));
    this.stars = Array.from({ length: 13 }, () => ({ x: (r() * 2 - 1) * 0.5, y: r() * 0.85 - 0.45, p: r(), s: 0.035 + r() * 0.055, v: 0.6 + r() * 0.5 }));
  }

  // in the drum, behind the water's front
  inside(b, s, t, view) {
    const { surface } = view, bright = 0.3 + 0.75 * s.lamp;
    const col = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
    // water running in at the top, and the shower while rinsing
    const pour = (x, z, spread, amount, tint, seed, slope) => {
      if (amount < 0.02) return;
      for (let i = 0; i < 26; i++) {
        const k = (i / 26 + t * 1.5 + seed) % 1, u = this.drops[(i * 3) % 80], y = 0.58 - 1.3 * k * k - 0.12 * k;
        const px = x + slope * k + (u.s - 0.5) * spread * (0.3 + k), end = surface(px, z);
        if (y < end) continue;
        b.put(px, y, z + (u.v - 0.5) * 0.05, slope * 0.4, -1, 0, 0.055 + 0.06 * k, 0.012 + 0.012 * (1 - k), 2, col(tint, bright), 0.75 * amount);
      }
      const y = surface(x + slope, z); // where it lands
      for (let i = 0; i < 9; i++) {
        const u = this.drops[i * 5], k = (u.p + t * (1.4 + u.v)) % 1;
        b.put(x + slope + (u.s - 0.5) * 0.36 * k, y + (0.5 + u.v) * 0.28 * k * (1 - k) * 2, z + 0.02, 0, 0, 0, 0.013, 0.013, 2, col(WHITE, bright), amount * (1 - k));
      }
    };
    const soapy = [mix(0.72, 0.36, s.soap), mix(0.9, 0.62, s.soap), 1];
    pour(-0.16, -0.32, 0.06, s.inlet, soapy, 0, 0.1); pour(0.13, -0.4, 0.05, s.inlet, soapy, 0.4, -0.06);
    for (let k = 0; k < 4; k++) pour(-0.42 + k * 0.28, -0.35 - 0.1 * (k % 2), 0.09, s.shower * 0.75, [0.75, 0.92, 1], k * 0.27, 0.05 * (1.5 - k));
    // TurboWash: jets from the gasket, across the load
    if (s.jets > 0.02) for (let j = 0; j < 4; j++) for (let i = 0; i < 20; i++) {
      const side = j % 2 ? 1 : -1, high = j < 2 ? 0.44 : 0.12, k = (i / 20 + t * 2.2 + j * 0.21) % 1, u = this.drops[(i + j * 20) % 80];
      const x = side * (0.56 - 0.9 * k), y = high - 0.18 * k - 0.55 * k * k, fan = (u.s - 0.5) * 0.3 * k;
      if (hypot(x, y + fan) > 0.68 || y + fan < surface(x, -0.3)) continue;
      b.put(x, y + fan, -0.24 - 0.32 * k + (u.v - 0.5) * 0.2 * k, -side * 0.95, -0.2 - 1.1 * k, -0.2, 0.05 + 0.03 * k, 0.008 + 0.012 * k, 2, col([0.8, 0.94, 1], bright), s.jets * 0.75 * (1 - 0.6 * k));
    }
    // suds: heaps on the water, some climbing the glass
    if (s.foam > 0.01) for (const u of this.suds) {
      if (u.v > s.foam) continue;
      const y0 = surface(u.x * 0.6, u.z), half = sqrt(max(0.02, DRUM * DRUM - y0 * y0)) - 0.03, x = u.x * half;
      const heap = 0.1 * s.foam * (0.5 + 0.5 * sin(x * 5 + u.z * 3 + t * 0.35)) + 0.05 * s.foam, up = u.h * heap * (1 - (u.x * 0.8) ** 2);
      const pop = (t * 0.05 * (0.5 + u.s) + u.p) % 1, size = (0.018 + 0.045 * u.s ** 2) * smooth(0, 0.12, pop) * (1 - smooth(0.96, 1, pop)) * (0.6 + 0.4 * s.foam);
      const y = surface(x, u.z) + up + 0.006 * sin(t * 2 + u.p);
      if (hypot(x, y) > DRUM - 0.03) continue;
      b.put(x, y, u.z, 0, 0, 0, size, size, 0, col(SUDS, bright * (0.72 + 0.35 * u.h)), 0.95);
    }
    // the load is weighed: a sheet of light sweeps through the drum
    if (s.scan > 0.02) {
      const y = 0.6 * sin(t * 1.3), half = sqrt(max(0, 0.66 ** 2 - y * y));
      const c = view.data.state === "diagnosis" ? rgb(VIOLET) : view.accent;
      for (const z of [-0.3, -0.55, -0.8, -1.05]) b.put(0, y, z, 1, 0, 0, half, 0.035, 6, c, s.scan * 0.8);
      b.put(0, y, -0.35, 1, 0, 0, half, 0.2, 6, c, s.scan * 0.28);
    }
    // warm, cool or fresh air blowing from the back to the front, round and round
    const wind = max(s.heat, s.cool, s.fresh * 0.8);
    if (wind > 0.02) {
      const c = [s.heat * 1 + s.cool * 0.35 + s.fresh * 0.45, s.heat * 0.42 + s.cool * 0.75 + s.fresh * 0.95, s.heat * 0.1 + s.cool * 1 + s.fresh * 0.75];
      for (const u of this.air) for (let i = 0; i < 9; i++) {
        const k = (u.p + t * 0.17 * u.v) % 1.15 - i * 0.016; if (k < 0 || k > 1) continue;
        const a = u.a - k * 5.2, r = u.r * (0.7 + 0.35 * sin(k * PI)), x = r * cos(a), y = r * sin(a);
        b.put(x, y, mix(-1.1, -0.24, k), sin(a), -cos(a), 0.25, 0.062, 0.009 * (0.4 + 0.6 * (1 - i / 9)), 6, c, wind * 0.62 * sin(k * PI) * (1 - i / 9));
      }
      if (s.heat > 0.02) {
        b.put(0, -0.05, -1.0, 0, 0, 0, 0.95, 0.95, 5, [1, 0.36, 0.08], s.heat * (0.07 + 0.02 * sin(t * 2.3)));
        for (let i = 0; i < 12; i++) { // shimmer rising off the load
          const u = this.puffs[i], k = (u.p + t * 0.22 * u.v) % 1;
          b.put(u.x * 0.5 + 0.06 * sin(t * 1.4 + u.p * 9 + k * 5), -0.55 + 1.05 * k, -0.35 - u.z * 0.5, 0.25 * cos(t * 1.4 + u.p * 9 + k * 5), 1, 0, 0.13, 0.016, 6, [1, 0.55, 0.2], s.heat * 0.26 * sin(k * PI));
        }
      }
      if (s.cool > 0.02) b.put(0, 0, -1, 0, 0, 0, 0.9, 0.9, 5, [0.12, 0.4, 0.7], s.cool * 0.14);
    }
    // water thrown off the spinning load
    if (s.fling > 0.02 && abs(view.omega) > 4) {
      const k0 = min(1, abs(view.omega) / 14), way = Math.sign(view.omega);
      for (const u of this.drops) {
        const k = (u.p + t * (1.4 + u.v)) % 1, a = u.a + way * (t * 2.2 + k * 1.5), r = 0.42 + 0.25 * k;
        b.put(r * cos(a), r * sin(a), u.z, -way * sin(a) + 0.35 * cos(a), way * cos(a) + 0.35 * sin(a), 0, 0.02 + 0.045 * k0, 0.006 + 0.006 * u.s, 2, col([0.75, 0.9, 1], bright), s.fling * k0 * 0.75 * (1 - k));
      }
    }
    // off the load itself
    for (const u of view.load.spray) b.put(u.x, u.y, u.z, u.vx, u.vy, u.vz, 0.012 + 0.012 * min(2, abs(u.vy)), 0.007 + 0.006 * u.s, 2, col([0.8, 0.93, 1], bright), 0.8);
    // steam in the drum
    if (s.steam > 0.02) for (const u of this.puffs) {
      const k = (u.p + t * 0.12 * u.v) % 1;
      b.put(u.x * 0.5 * (1 + 0.3 * k), mix(-0.4, 0.55, k), -0.3 - u.z * 0.5, 0, 0, 0, 0.2 + 0.2 * k, 0.2 + 0.2 * k, 3, col([0.86, 0.9, 0.94], bright), s.steam * 0.42 * sin(k * PI));
    }
  }

  // in front of the water, behind the glass
  front(b, s, t, view) {
    const { surface } = view, bright = 0.35 + 0.7 * s.lamp;
    if (s.bubbles > 0.02) for (const u of this.clear) {
      const top = surface(u.x, u.z), k = (u.p + t * 0.3 * u.v) % 1, bottom = -sqrt(max(0, 0.6 ** 2 - u.x * u.x)), y = mix(bottom, top, k);
      if (top < bottom) continue;
      b.put(u.x + 0.015 * sin(t * 3 + u.p * 20), y, -0.17, 0, 0, 0, u.s, u.s, 1, [0.85 * bright, 0.95 * bright, bright], s.bubbles * 0.75 * smooth(0, 0.1, k));
    }
    if (s.sparkle > 0.02) for (const u of this.stars) {
      const k = (u.p + t * 0.3 * u.v) % 1, a = sin(PI * clamp(k * 1.8)) ** 2; if (k > 0.56) continue;
      b.put(u.x, u.y, -0.2, 0, 0, 0, u.s * (0.5 + 0.6 * a), u.s * (0.5 + 0.6 * a), 4, [1, 1, 0.96], a * s.sparkle);
    }
  }
}

// ---- the stage: one WebGL context for all cards --------------------------------------------------------------------

let stage = null;

const SHADOW = 512; // the shadow's points along each side
class Stage {
  constructor() {
    this.canvas = document.createElement("canvas"); this.canvas.width = this.canvas.height = 64;
    const gl = this.gl = this.canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: "low-power" });
    if (!gl) throw new Error("no WebGL 2");
    this.views = new Set(); this.bits = new Bits(); this.pool = new Map();
    this.canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.lost = true; });
    this.canvas.addEventListener("webglcontextrestored", () => { this.lost = false; this.pool.clear(); this.build(); for (const v of this.views) { v.dirty = true; v.drawn = ""; } this.wake(); });
    this.onVisible = () => this.wake();
    document.addEventListener("visibilitychange", this.onVisible);
    this.tick = this.tick.bind(this);
    this.build();
  }

  build() {
    const { gl } = this;
    const program = (vs, fs) => {
      const p = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
      const u = {};
      for (let i = 0; i < (gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0); i++) {
        const name = gl.getActiveUniform(p, i).name; u[name.replace("[0]", "")] = gl.getUniformLocation(p, name);
      }
      return { p, u };
    };
    this.solid = program(SOLID_VS, SOLID_FS); this.glass = program(SOLID_VS, GLASS_FS); this.cloth = program(CLOTH_VS, CLOTH_FS); this.shade = program(CLOTH_VS, SHADE_FS);
    this.water = program(WATER_VS, WATER_FS); this.bit = program(BIT_VS, BIT_FS); this.flat = program(FLAT_VS, FLAT_FS);
    this.meshes = { washer: this.mesh(cabinet("washer")), dryer: this.mesh(cabinet("dryer")), drum: this.mesh(drum()), doors: { washer: this.mesh(door("washer")), dryer: this.mesh(door("dryer")) },
      outer: this.mesh(glassOuter()), inner: this.mesh(glassInner()), dial: this.mesh(dial()) };
    // the water: its surface as a grid, its front as a strip
    const v = [], idx = [], nx = 36, nz = 16;
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) v.push(mix(-DRUM, DRUM, i / nx), mix(BACK + 0.02, FRONT + 0.025, j / nz), 0);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const o = j * (nx + 1) + i; idx.push(o, o + 1, o + nx + 2, o, o + nx + 2, o + nx + 1); }
    this.surfaceCount = idx.length; const first = v.length / 3;
    for (let i = 0; i <= 48; i++) v.push(mix(-0.63, 0.63, i / 48), 0, 1, mix(-0.63, 0.63, i / 48), 1, 1);
    for (let i = 0; i < 48; i++) { const o = first + i * 2; idx.push(o, o + 2, o + 3, o, o + 3, o + 1); }
    this.waterMesh = this.vao([[new Float32Array(v), [[0, 3, 0]], 12]], new Uint16Array(idx));
    const corner = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    // what the lamp sees: straight along SUN, wide enough for the whole drum
    const [x, y, z] = SUN, f = hypot(y, z), a = [f, -x * y / f, -x * z / f], up = [0, z / f, -y / f], k = 1 / 0.9, mid = [0, CY, -0.68];
    this.sun = M.mul(new Float32Array([a[0] * k, up[0] * k, -x * k, 0, a[1] * k, up[1] * k, -y * k, 0, a[2] * k, up[2] * k, -z * k, 0, 0, 0, 0, 1]), M.move(-mid[0], -mid[1], -mid[2]));
    this.shadowMap = gl.createTexture(); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.shadowMap); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT16, SHADOW, SHADOW);
    for (const [name, value] of [["MIN_FILTER", gl.NEAREST], ["MAG_FILTER", gl.NEAREST], ["WRAP_S", gl.CLAMP_TO_EDGE], ["WRAP_T", gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${name}`], value);
    gl.activeTexture(gl.TEXTURE0);
    this.shadowBuffer = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowBuffer); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowMap, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.square = this.vao([[corner, [[0, 2, 0]], 8]]);
    this.bitBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.bitBuffer); gl.bufferData(gl.ARRAY_BUFFER, BITS * BIT * 4, gl.DYNAMIC_DRAW);
    this.bitMesh = this.vao([[corner, [[0, 2, 0]], 8], [this.bitBuffer, [[1, 3, 0], [2, 3, 12], [3, 3, 24], [4, 4, 36]], BIT * 4, 1]]);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  vao(buffers, index) {
    const { gl } = this, vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    for (const [data, attributes, stride, each] of buffers) {
      const b = data instanceof WebGLBuffer ? data : gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      if (b !== data) gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      for (const [at, size, offset] of attributes) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride, offset); if (each) gl.vertexAttribDivisor(at, 1); }
    }
    if (index) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW); }
    gl.bindVertexArray(null);
    return { vao, count: index?.length };
  }
  mesh(s) { return this.vao([[new Float32Array(s.v), [[0, 3, 0], [1, 3, 12], [2, 2, 24], [3, 1, 32]], 36]], new Uint16Array(s.i)); }

  clothes(load) { // the buffers for this kind of load, shared by the cards that show it
    let m = this.pool.get(load.name);
    if (!m) {
      const b = this.gl.createBuffer(); this.gl.bindBuffer(this.gl.ARRAY_BUFFER, b); this.gl.bufferData(this.gl.ARRAY_BUFFER, load.out.byteLength, this.gl.DYNAMIC_DRAW);
      m = { ...this.vao([[b, [[0, 3, 0], [1, 3, 12], [2, 1, 24]], 28], [load.uv, [[3, 3, 0]], 12]], load.tri), b,
        color: new Float32Array(32), trim: new Float32Array(32) };
      load.items.forEach(([cut, a, c, pattern], i) => { m.color.set([...rgb(a), CUT[cut]], i * 4); m.trim.set([...rgb(c), pattern], i * 4); });
      this.pool.set(load.name, m);
    }
    return m;
  }

  texture(w, h) {
    const { gl } = this, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, h === 1 ? gl.REPEAT : gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  // the next picture; while every card that moves is under a dialog, only a look now and then whether it's still there
  wake() { if (!this.frame && !this.closed) this.frame = requestAnimationFrame(this.tick); }
  tick(now) {
    this.frame = 0;
    if (document.hidden || this.lost) return;
    let more = false, later = false;
    for (const v of this.views) {
      if (!v.shown) continue;
      if (v.under(now)) later = true; else more = v.tick(now) || more;
    }
    if (more) this.wake();
    else if (later && !this.look) this.look = setTimeout(() => { this.look = 0; this.wake(); }, LOOK);
  }

  remove(view) {
    this.views.delete(view);
    if (this.views.size) return;
    // the last card is gone: give everything back, unless one comes right away (the dashboard moves cards about)
    setTimeout(() => {
      if (this.views.size || this.closed) return;
      this.closed = true; cancelAnimationFrame(this.frame); document.removeEventListener("visibilitychange", this.onVisible);
      this.gl.getExtension("WEBGL_lose_context")?.loseContext(); this.canvas.width = this.canvas.height = 1;
      if (stage === this) stage = null;
    }, 1500);
  }
}

// Is a dialog over the whole picture? Only a dialog counts: a dashboard may lay a clear button over the card, and then it can
// still be seen.
const LOOK = 500; // how often to look, in ms
const DIALOG = /dialog|sheet|pop-?up/;
const parent = (node) => node.assignedSlot || node.parentNode || node.host;
function covered(canvas) {
  const box = canvas.getBoundingClientRect(), ours = new Set();
  for (let node = canvas; node; node = parent(node)) ours.add(node);
  let over = false;
  for (const part of [0.15, 0.5, 0.85]) {
    let top = null;
    for (let root = document; root;) {
      const hit = root.elementFromPoint(box.left + box.width / 2, box.top + box.height * part);
      if (!hit || hit === top) break;
      top = hit; root = hit.shadowRoot;
    }
    if (!top) continue; // this part is outside the window
    let node = top;
    while (node && !ours.has(node) && !(node.nodeType === 1 && (DIALOG.test(node.localName) || DIALOG.test(node.role || node.getAttribute("role") || "")))) node = parent(node);
    if (!node || ours.has(node)) return false;
    over = true;
  }
  return over;
}

// ---- the view: one machine in one card -----------------------------------------------------------------------------

export const ASPECT = 0.76; // width : height

class View {
  constructor(canvas, kind) {
    if (!stage) stage = new Stage();
    this.stage = stage; this.canvas = canvas; this.kind = kind;
    this.g = canvas.getContext("2d");
    this.data = { ...DATA }; this.scene = { ...NOTHING, ...SCENES.off };
    this.fly = new Flying(); this.lights = new Uint8Array(LIGHTS * 4);
    this.time = 0; this.phaseTime = 0; this.omega = 0; this.angle = 0.4; this.tilt = 0; this.open = 0; this.dial = 0; this.quiet = 0; this.shake = 0;
    this.tint = [...TINT.warm];
    this.shown = false; this.dirty = true; this.last = 0; this.quality = 1; this.cost = 0; this.drawn = "";
    this.surface = this.surface.bind(this);
    this.panel = document.createElement("canvas"); [this.panel.width, this.panel.height] = PANEL; this.pen = this.panel.getContext("2d");
    stage.views.add(this);
  }

  surface(x, z) { // as in COMMON
    const s = this.scene, t = this.time;
    return s.water + this.tilt * x + s.chop * (sin(3.1 * x + 2.3 * t) * 0.5 + sin(5.3 * z - 3.1 * t + 1.7 * x) * 0.3 + sin(9 * x - 4.3 * t + 2 * z) * 0.2);
  }

  update(data) {
    const before = this.data, d = this.data = { ...DATA, ...data }, first = !this.load;
    this.accent = rgb(d.accent); this.white = d.finish === "white";
    if (d.phase !== before.phase) this.phaseTime = 0;
    if (first || this.load.name !== d.load) this.load = new Load(d.load);
    this.target = this.aim();
    if (first || d.still) this.settle();
    this.dirty = true; this.quiet = 0;
    this.stage.wake();
  }

  aim() {
    const d = this.data, s = { ...NOTHING, ...(SCENES[d.phase] || SCENES.idle) };
    const wash = ["pre_wash", "washing"].includes(d.phase);
    if (wash) { s.murk = d.soil * (d.phase === "pre_wash" ? 1.6 : 1); s.fog += d.temp === "hot" ? 0.4 : d.temp === "cold" ? -0.12 : 0; }
    if (wash && d.temp === "hot") s.steam = 0.45;
    if (d.phase === "drying") s.fog = 0.42 * clamp(1 - d.progress / 0.8);              // the glass clears as the load dries
    if (d.phase === "drying") s.wet = 0.6 * clamp(1 - d.progress / 0.7);               // and the clothes get lighter
    if (d.phase === "cooling") s.fog = 0.05;
    if (d.steam) s.steam = 1;
    if (d.turbo && (wash || d.phase === "rinsing")) s.jets = 1;
    if (d.phase === "spinning" && !d.spin) s.fling = 0;
    if (d.load === "none") s.foam *= 0.5;
    if (d.fill !== undefined && s.wet) s.water = mix(-0.7, 0.62, clamp(d.fill));
    if (d.held) { Object.assign(s, { inlet: 0, shower: 0, jets: 0, fling: 0, scan: 0, steam: s.steam * 0.3, chop: 0.006, bubbles: 0.15, foam: s.foam * 0.7, heat: 0, cool: 0, lamp: 0.16 }); }   // its light is off
    if (d.door) Object.assign(s, { water: -0.86, foam: 0, bubbles: 0, lamp: 1.15, steam: 0, fog: s.fog * 0.6, heat: 0, cool: 0 });
    if (d.error) Object.assign(s, { inlet: 0, shower: 0, jets: 0, fling: 0, scan: 0, sparkle: 0, steam: 0, chop: 0.005, lamp: 0.3, heat: 0 });
    return s;
  }

  drumSpeed() {
    const d = this.data;
    if (d.held || d.error || d.turning === false) return 0;
    if (d.turning && !TURN[d.phase]) return -3;
    return TURN[d.phase]?.(this.phaseTime, d) ?? 0;
  }

  // straight to how it looks after a while: the first picture, and every one while nothing may move
  settle() {
    this.scene = { ...this.target }; this.open = this.data.door ? 1 : 0; this.dial = this.data.dial; this.goTint(1);
    // the load stays as it lies until something else happens to it: only the time and the ring change every minute
    const { load, phase, held, door, error, spin, turning, fill, still } = this.data, lies = [load, phase, held, door, error, spin, turning, fill].join();
    if (still && lies === this.lies) return;
    this.lies = lies;
    this.phaseTime = 8.2;
    const steps = this.data.still ? 260 : 70;
    this.omega = this.data.still && this.data.phase === "spinning" ? 0 : this.drumSpeed();
    if (this.data.phase === "spinning" && this.data.spin) { this.load = new Load(this.data.load); for (let i = 0; i < 60; i++) this.move(1 / 60, -4.6); this.omega = this.drumSpeed(); for (let i = 0; i < 60; i++) this.move(1 / 60, this.omega); return; }
    for (let i = 0; i < steps; i++) { this.phaseTime += 1 / 60; this.move(1 / 60, this.drumSpeed()); }
  }

  move(dt, speed) {
    this.time += dt; this.omega = speed; this.angle += speed * dt;
    this.load.step(dt, { omega: speed, angle: this.angle, water: this.surface, wet: this.scene.wet, wind: this.kind === "dryer" && speed ? 1 : 0 });
  }

  goTint(k) {
    const to = ["rinsing", "rinse_hold"].includes(this.data.phase) ? TINT.rinse : TINT[this.data.temp] || TINT.warm;
    for (let i = 0; i < 3; i++) this.tint[i] = mix(this.tint[i], to[i], k);
  }

  advance(dt) {
    this.lies = undefined;
    const s = this.scene, to = this.target, near = (rate) => 1 - exp(-dt * rate);
    for (const k in to) s[k] += (to[k] - s[k]) * near(k === "water" ? (to.water > s.water ? 0.35 : 0.8) : k === "foam" ? 0.6 : k === "fog" || k === "wet" ? 0.5 : 2.2);
    this.goTint(near(0.8)); this.phaseTime += dt;
    this.open += ((this.data.door ? 1 : 0) - this.open) * near(3.2); this.dial += (this.data.dial - this.dial) * near(5);
    const want = this.drumSpeed(), most = (this.data.phase === "spinning" ? 6 : 9) * dt; // the drum is heavy
    const speed = this.omega + clamp(want - this.omega, -most, most);
    this.tilt += (clamp(speed * 0.045, -0.16, 0.16) - this.tilt) * near(2.5);
    this.shake = mix(this.shake, abs(speed) > 7 ? min(1, abs(speed) / 20) : 0, near(3));
    this.moving = abs(speed) > 0.01 || abs(want) > 0.01;
    if (this.moving) this.quiet = 0; else this.quiet += dt;
    const cloth = this.moving || this.quiet < 5 || s.water > -0.75;
    if (cloth) this.move(dt, speed); else this.time += dt;
    this.cloth = cloth;
  }

  // how often this has to be drawn: 60 when things move and the device keeps up, less for a breathing light, 0 when still
  rate() {
    const d = this.data;
    if (d.still) return 0;
    const s = this.scene, t = this.target;
    for (const k in t) if (abs(t[k] - s[k]) > 0.01) return this.best || 60;
    if (abs(this.open - (d.door ? 1 : 0)) > 0.002 || abs(this.dial - d.dial) > 0.002) return 60;
    if (this.moving || this.quiet < 5 || s.steam > 0.02 || s.scan > 0.02 || s.inlet > 0.02 || s.heat > 0.02) return this.best || 60;
    if (["off", "unavailable", "idle"].includes(d.state) && !d.error) return 0;
    return 20;
  }

  // under a dialog: the picture stays as it is. What has changed is still drawn, once.
  under(now) {
    if (this.dirty || !this.rate()) return false;
    if (!(now - this.looked < LOOK - 50)) { this.looked = now; this.hidden = covered(this.canvas); }
    if (this.hidden) this.last = 0;
    return this.hidden;
  }

  tick(now) {
    const rate = this.rate();
    if (!rate && !this.dirty) { this.last = 0; return false; }
    if (rate && this.last && now - this.last < 1000 / rate - 3) return true;
    const gap = this.last ? now - this.last : 16;
    this.last = now;
    const began = performance.now();
    if (!this.data.still) {
      const dt = min(0.05, gap / 1000), n = dt > 0.024 ? 2 : 1;
      for (let i = 0; i < n; i++) this.advance(dt / n);
    }
    this.draw();
    this.dirty = false;
    // a slow device: half the frames, then fewer pixels where it has more than one per point, then a third of the frames
    if (rate > 30 && gap < 200) {
      this.cost = mix(this.cost, max(performance.now() - began, gap > 26 ? gap * 0.6 : 0), 0.05);
      if (this.cost > 11 && !this.best) { this.best = 30; this.cost = 0; }
    } else if (rate === 30 && this.best === 30) {
      this.cost = mix(this.cost, max(performance.now() - began, gap > 45 ? gap : 0), 0.05);
      if (this.cost > 24) {
        const fewer = max(this.quality * 0.75, 1 / min(2, devicePixelRatio || 1));
        if (fewer < this.quality) this.quality = fewer; else this.best = 20;
        this.cost = 0;
      }
    }
    return true;
  }

  resize() { this.dirty = true; this.stage.wake(); }
  show(shown) { if (shown === this.shown) return; this.shown = shown; this.last = 0; if (shown) { this.best = 0; this.quality = 1; this.cost = 0; this.dirty = true; this.stage.wake(); } }
  destroy() {
    const { gl } = this.stage;
    if (this.ringTexture) { gl.deleteTexture(this.ringTexture); gl.deleteTexture(this.panelTexture); }
    this.shown = false; this.stage.remove(this);
  }

  textures() {
    const { gl } = this.stage, d = this.data;
    if (this.owner !== this.stage.solid) { this.owner = this.stage.solid; this.ringTexture = this.stage.texture(LIGHTS, 1); this.panelTexture = this.stage.texture(...PANEL); this.drawn = ""; }
    lights(this.lights, d, this.time);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.ringTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, LIGHTS, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.lights); gl.generateMipmap(gl.TEXTURE_2D);
    const alive = !["off", "unavailable", "idle", "done"].includes(d.state), blink = !alive || d.still || (this.time * (d.held || d.state === "confirm_start" ? 0.9 : 0.5)) % 1 < 0.6;
    const key = [blink, d.state, d.phase, d.held, d.display, d.steam, d.turbo, d.accent, this.white, d.error, d.wifi, d.locked, d.remote, d.dial.toFixed(2)].join();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.panelTexture);
    if (key !== this.drawn) {
      this.drawn = key; panel(this.pen, this.kind, d, blink, this.white);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.panel); gl.generateMipmap(gl.TEXTURE_2D);
    }
  }

  // Straight at the front, never turned: the cabinet stays a clean rectangle and the camera is close enough to look into
  // the drum. It backs off while the door is open.
  camera() {
    const o = this.open, side = Math.sign(HINGE[this.kind]), far = mix(4.6, 9, o), eye = [0, CY, far];
    const high = mix(3.06, 3.9, o), low = mix(-0.13, -0.5, o), x = mix(0, 0.33, o) * side, wide = high * ASPECT, near = 2, k = near / far;
    const l = (x - wide / 2) * k, t = (low + high - eye[1]) * k, b = (low - eye[1]) * k, w = wide * k, h = high * k, end = 14;
    this.eye = eye; this.view = M.move(-eye[0], -eye[1], -eye[2]);
    this.lens = new Float32Array([(2 * near) / w, 0, 0, 0, 0, (2 * near) / h, 0, 0, (2 * l + w) / w, (t + b) / h, -(end + near) / (end - near), -1, 0, 0, (-2 * end * near) / (end - near), 0]);
    this.both = M.mul(this.lens, this.view);
  }

  draw() {
    const st = this.stage, { gl } = st, box = this.canvas.clientWidth;
    if (!box || st.lost) return;
    const w = floor(min(900, box * min(2, devicePixelRatio || 1) * this.quality)), h = floor(w / ASPECT);
    if (this.canvas.width !== w) { this.canvas.width = w; this.canvas.height = h; }
    if (st.canvas.width < w || st.canvas.height < h) { st.canvas.width = max(w, st.canvas.width); st.canvas.height = max(h, st.canvas.height); }
    this.camera(); this.textures();
    if (this.load.n) this.load.drape();
    const fast = this.load.pinned || abs(this.omega) > 7, n = fast ? (this.best ? 3 : 5) : 1, g = this.g;
    for (let k = 0; k < n; k++) {
      this.paint(w, h, k / n, k === 0);
      if (k === 0) { g.clearRect(0, 0, w, h); g.drawImage(st.canvas, 0, st.canvas.height - h, w, h, 0, 0, w, h); continue; }
      // a fast drum is blurred, as the eye sees it: several moments laid over each other, behind the window only
      g.save(); g.beginPath();
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * TAU, x = WINDOW * cos(a), y = CY + WINDOW * sin(a), z = 0.055, m = this.both;
        const q = m[3] * x + m[7] * y + m[11] * z + m[15];
        g.lineTo(((m[0] * x + m[4] * y + m[8] * z + m[12]) / q * 0.5 + 0.5) * w, (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / q * 0.5) * h);
      }
      g.clip(); g.globalAlpha = 1 / (k + 1); g.drawImage(st.canvas, 0, st.canvas.height - h, w, h, 0, 0, w, h); g.restore();
    }
  }

  paint(w, h, part, upload) {
    const st = this.stage, { gl } = st, s = this.scene, d = this.data, t = this.time, blur = clamp((abs(this.omega) - 5) / 9);
    const spun = -this.omega * part / 60 * 1.4, jolt = this.shake * 0.006, shift = [jolt * sin(t * 71), jolt * 0.6 * abs(sin(t * 83)), 0];
    const lamp = [s.lamp, s.lamp * mix(0.97, 0.6, s.heat), s.lamp * mix(0.92, 0.3, s.heat)];
    if (s.cool > 0.01) { lamp[0] *= 1 - 0.2 * s.cool; lamp[2] *= 1 + 0.15 * s.cool; }
    const glow = 0.85 + 0.15 * sin(t * 2.3), hot = s.heat * mix(0.7, 1.25, d.heat) * glow;
    const heat = d.error ? [0.5 * (0.6 + 0.4 * sin(t * 2.1)), 0.02, 0.015] : [hot * 0.95, hot * 0.27, hot * 0.05];
    if (d.state === "delayed") { lamp[0] *= 0.55; lamp[1] *= 0.75; lamp[2] *= 1.3; }
    const hinge = HINGE[this.kind], base = M.move(...shift), spin = this.load.pinned ? this.load.turned + spun : 0;
    const centre = (m) => M.mul(base, M.mul(M.move(0, CY, 0), m));
    const drumModel = centre(M.turnZ(this.angle + (blur > 0 ? spun : 0)));
    const clothModel = M.mul(base, M.mul(M.move(0, CY, 0), M.mul(M.turnZ(spin), M.move(0, -CY, 0))));
    const doorModel = M.mul(base, M.mul(M.move(hinge, CY, 0), M.mul(M.turnY(1.75 * this.open * Math.sign(hinge)), M.move(-hinge, 0, 0))));
    const dialModel = M.mul(base, M.mul(M.move(0, DIAL_Y, 0), M.turnZ(-this.dial * 135 * (PI / 180))));
    const lit = !["off", "unavailable"].includes(d.state), still = lit ? 1 : 0;
    const shaded = this.load.n ? s.load : 0;
    const use = (program, more = {}) => {
      const { p, u } = program; gl.useProgram(p);
      const set = { uEye: this.eye, uLamp: lamp, uHeat: heat, uTint: this.tint, uTime: t, uTheme: d.dark ? 0 : 1, uGlow: still, uWater: [s.water, s.chop, this.tilt, s.murk], uCamera: this.both, uView: this.view, uLens: this.lens, uShift: shift,
        uPanel: 0, uRing: 1, uShadow: 2, uSun: st.sun, uShaded: shaded, uBody: this.white ? [0.8, 0.81, 0.825] : [0.1, 0.095, 0.092], uWhite: this.white ? 1 : 0, uAccent: d.error ? rgb(RED) : this.accent, uKind: this.kind === "washer" ? 0 : 1, uBlur: blur, uOpen: this.open, uDial: still, uTurn: [cos(this.dial * 135 * (PI / 180)), -sin(this.dial * 135 * (PI / 180)), 0], uBlob: this.load.blobs, ...more };
      for (const k in u) {
        const v = set[k], at = u[k]; if (v === undefined) continue;
        if (k === "uPanel" || k === "uRing" || k === "uShadow") gl.uniform1i(at, v);
        else if (typeof v === "number") gl.uniform1f(at, v);
        else if (v.length === 3) gl.uniform3fv(at, v); else if (v.length === 16) gl.uniformMatrix4fv(at, false, v); else gl.uniform4fv(at, v);
      }
      return u;
    };
    const mesh = (m, count = m.count, from = 0) => { gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, from); };

    // the load's shadow, while it can be seen moving; at full speed everything is a blur
    let garments = null;
    const clothes = () => { gl.bindVertexArray(garments.vao); gl.drawElementsInstanced(gl.TRIANGLES, garments.count, gl.UNSIGNED_SHORT, 0, 2); };
    if (this.load.n && s.load > 0.02) {
      garments = st.clothes(this.load); gl.bindBuffer(gl.ARRAY_BUFFER, garments.b); if (upload) gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.load.out);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, st.shadowBuffer); gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, SHADOW, SHADOW);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clear(gl.DEPTH_BUFFER_BIT);
      use(st.shade, { uCamera: st.sun, uModel: clothModel, uColor: garments.color, uWet: s.wet }); clothes();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, st.shadowMap); gl.activeTexture(gl.TEXTURE0);

    gl.viewport(0, 0, w, h); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // the floor
    gl.depthMask(false);
    let sum = [0, 0, 0]; for (let i = 32; i < 96; i++) for (const e of [0, 1, 2]) sum[e] += this.lights[i * 4 + e] / 255 / 64;
    use(st.flat, { uWhat: 0, uSpill: sum.map((x, i) => (x * 0.6 + (heat[i] * 0.2 + lamp[i] * 0.05) * still) * (d.dark ? 1 : 0)) });
    gl.bindVertexArray(st.square.vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // what is solid
    gl.depthMask(true); gl.disable(gl.BLEND);
    let u = use(st.solid, { uModel: base }); mesh(st.meshes[this.kind]);
    gl.uniformMatrix4fv(u.uModel, false, drumModel); mesh(st.meshes.drum);
    gl.uniformMatrix4fv(u.uModel, false, dialModel); mesh(st.meshes.dial);
    gl.uniformMatrix4fv(u.uModel, false, doorModel); mesh(st.meshes.doors[this.kind]);

    // the load
    if (garments) {
      use(st.cloth, { uModel: clothModel, uColor: garments.color, uTrim: garments.trim, uWet: s.wet, uFade: s.load });
      gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.colorMask(true, true, true, false);
      clothes();
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.colorMask(true, true, true, true);
    }

    // what is seen through, from the back to the front
    gl.enable(gl.BLEND); gl.depthMask(false);
    const bits = (fill) => {
      const b = st.bits; b.n = 0; this.fly[fill](b, s, t, this); if (!b.n) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, st.bitBuffer); gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.a, 0, b.n * BIT);
      use(st.bit); gl.bindVertexArray(st.bitMesh.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.n);
    };
    const wet = s.water > -0.79;
    if (wet) { use(st.water, { uFoam: s.foam }); mesh(st.waterMesh, st.surfaceCount); }
    bits("inside");
    if (wet) { use(st.water, { uFoam: s.foam }); mesh(st.waterMesh, st.waterMesh.count - st.surfaceCount, st.surfaceCount * 2); }
    bits("front");
    use(st.glass, { uModel: doorModel, uFog: s.fog, uWetGlass: s.drops }); mesh(st.meshes.inner); mesh(st.meshes.outer);
    if (still) { use(st.flat, { uWhat: 1, uModel: doorModel, uSpill: sum }); gl.bindVertexArray(st.square.vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    gl.bindVertexArray(null);
  }
}

export const createView = (canvas, kind) => new View(canvas, kind);
