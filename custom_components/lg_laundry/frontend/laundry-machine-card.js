// Laundry Room machine card: the washer or dryer drawing (same as the .svg files here), alive with what the machine is
// doing, beside its status, time and settings. Everything comes from lg_laundry's entities, found by prefix:
// sensor.<p>_status, _time_remaining, _progress, _finishes_at, _cycle_time, _course, _temperature, (washer) _spin,
// _soil_level, _extra_rinse, _rinse, _drying_mode, _delay_wash, _washes_since_tub_clean, (dryer) _dry_level, _delay, _time_dry, _more_less_time;
// binary_sensor.<p>_turbowash, _steam, _remote_start, _child_lock, _wrinkle_care, _turbo_steam, _drum_turning, _error and the other
// options. Entities that don't exist are left out.
//
//   type: custom:laundry-machine-card
//   kind: washer | dryer        (the drawing; also the default prefix and name)
//   prefix: washer               (optional)
//   name: Washer                 (optional)
//   preview: washing             (optional, for trying the drawing: show this state whatever the machine reports)
//
// In the drawing the load is a pair of jeans, two T-shirts, a towel and a sock, and every phase looks like itself:
//   detecting   the drum rocks the load while a light sweeps the ring (weighing it)
//   filling     water runs in from the top and rises; detergent: the stream turns blue and suds start
//   washing     the drum turns back and forth, the load tumbles through sudsy water, clouded by the soil level and
//               tinted by the temperature (blue cold, teal warm, warmer and steaming hot); TurboWash sprays jets in
//   rinsing     clear water, a fresh stream, no suds; rinse hold: still water, the display blinking
//   spinning    the water drains, the load is pressed to the drum wall and whirls at the set spin speed, water flies
//               off it and the machine shakes
//   drying      (dryer) the drum turns, the load tumbles, heat glows and shimmers, the glass fogs with the load's damp
//               and clears as it dries; cooling: cool air instead of heat
//   wrinkle care, FreshCare   a short tumble now and then on a finished load (the dryer's tumbles follow its drum)
//   paused      everything stops where it is; door open pause: the door swings open
//   done        the load rests, the ring turns green and the clean load sparkles
//   error       the display shows the code and the ring pulses red
// The display shows the time left as the machine does (H:MM, the delay while delayed, "End" when done), the ring fills
// with progress, the dial turns to the course, the Wi-Fi light is lit while the machine is on and reporting, and the
// lock and phone lights show Child Lock and Remote Start.
// prefers-reduced-motion keeps it still.

// lg_laundry appliances.RUNNING
const RUNNING = ["detecting", "filling", "detergent", "pre_wash", "washing", "rinsing", "rinse_hold", "spinning", "drying",
  "paused", "door_open_pause", "cooling"];
const ENDED = ["done", "wrinkle_care", "refreshing"]; // Wrinkle Care and FreshCare tumble a finished load
const HELD = ["paused", "door_open_pause"];          // keep showing the phase the cycle stopped in
const ACCENT = { washer: "#4FC3F7", dryer: "#FFB74D" };
const OPTIONS = [
  ["wrinkle_care", "Wrinkle Care", "mdi:hanger"],
  ["damp_dry_signal", "Damp Dry Signal", "mdi:water-alert-outline"],
  ["energy_saver", "Energy Saver", "mdi:leaf"],
  ["turbo_steam", "Turbo Steam", "mdi:weather-fog"],
  ["reduce_static", "Reduce Static", "mdi:flash-off-outline"],
  ["turbowash", "TurboWash", "mdi:rocket-launch-outline"],
  ["steam", "Steam", "mdi:kettle-steam"],
  ["pre_wash", "Pre-wash", "mdi:water-sync"],
  ["cold_wash", "Cold Wash", "mdi:snowflake"],
  ["freshcare", "FreshCare", "mdi:fan"],
  ["add_item", "Add Item", "mdi:tshirt-crew-outline"],
  ["auto_soak", "Auto Soak", "mdi:water"],
  ["soak", "Soak", "mdi:water"],
  ["intensive", "Intensive", "mdi:arm-flex-outline"],
  ["stain_care", "Stain Care", "mdi:liquid-spot"],
  ["crease_care", "Crease Care", "mdi:iron-outline"],
  ["hand_iron", "Hand Iron", "mdi:iron-outline"],
  ["steam_softener", "Steam Softener", "mdi:kettle-steam-outline"],
  ["medic_rinse", "Medic Rinse", "mdi:water-check"],
  ["water_plus", "Water Plus", "mdi:water-plus"],
  ["rinse_spin", "Rinse+Spin", "mdi:water-sync"],
];
// Shown whenever they are on, not only during a cycle.
const REFILL = [
  ["detergent_refill", "Refill detergent", "mdi:cup-outline"],
  ["softener_refill", "Refill softener", "mdi:cup-outline"],
];
const RING = 2 * Math.PI * 63;
const WATER = { cold: "#3b8fd0", warm: "#2fa3b5", hot: "#3aa59a" };
const TEMP = { tap_cold: "cold", cold: "cold", eco_warm: "warm", warm: "warm", warm_rinse: "warm", hot: "hot", extra_hot: "hot",
  semi_warm: "warm", cold_hot: "warm", "20c": "cold", "30c": "warm", "40c": "warm", "50c": "hot", "60c": "hot", "95c": "hot" };
const SOIL = { light: 0.06, light_normal: 0.12, normal: 0.2, normal_heavy: 0.28, heavy: 0.36, medium: 0.2, intensive: 0.36 };
const SPIN = { low: 1.3, medium: 0.9, high: 0.6, extra_high: 0.42, max: 0.42 }; // seconds a turn
const turn = (spin) => SPIN[spin] || (parseInt(spin, 10) ? Math.min(1.3, 600 / parseInt(spin, 10)) : 0.6); // 1200_rpm

// The load: each garment drawn round its own middle. [shape, rest x, y, angle, spun x, y, angle, tumble s, delay s]
// At rest it lies in the bottom of the drum; spun, it is pressed to the drum wall (radius 32).
const SHIRT = (body, trim) => `<path d="M-7-11h4q3 3.5 6 0h4l6 6-3.4 3.6-2.6-2.4V11H-7V-3.8l-2.6 2.4L-13-5z" fill="${body}"/>
  <path d="M-3-11q3 3.5 6 0" fill="none" stroke="${trim}" stroke-width="1.6"/>
  <path d="M-7 9h14" stroke="${trim}" stroke-width="1" opacity=".5"/>`;
const GARMENTS = [
  [`<path d="M-8-11h16l2.2 22h-7.4L0-1.5-2.8 11h-7.4z" fill="#3f6aa6"/>
    <path d="M-8-8.2h16M0-8.2v6.7" stroke="#2d4f80" stroke-width="1.2" fill="none"/>
    <path d="M-6.5 9.6h4.6M2 9.6h4.6" stroke="#8fb0dd" stroke-width=".8" stroke-dasharray="1 1"/>`,
    86, 167, -25, 100, 174, 0, 2.9, 0],
  [SHIRT("#e8735f", "#b84d3c"), 111, 163, 14, 69.6, 151.9, 72, 3.3, -1.1],
  [`<rect x="-12" y="-7" width="24" height="14" rx="2.2" fill="#f1c453"/>
    <path d="M-12 2.6h24M-12 4.8h24" stroke="#d99a2b" stroke-width="1.1"/>
    <path d="M-10-7v14" stroke="#fff" stroke-opacity=".25" stroke-width="2"/>`,
    101, 177, 4, 81.2, 116.1, 144, 3.1, -2.2],
  [`<path d="M-4.5-10h7.5v11.5l6.3 3.3q2.6 1.9.6 5.4-1.6 2.1-4.5.9L-2.6 8.4Q-5.8 6.9-4.5 2.6z" fill="#eef1f3"/>
    <path d="M-4.5-7.4h7.5" stroke="#9fb3c1" stroke-width="2.2"/>`,
    124, 172, 35, 118.8, 116.1, 216, 2.6, -0.6],
  [SHIRT("#5fb37a", "#3f8a58"), 80, 178, -40, 130.4, 151.9, 288, 3.6, -1.7],
];

function drawing(kind) {
  const washer = kind === "washer";
  const dialX = washer ? 122 : 104;
  const panel = washer
    ? `<rect x="22" y="20" width="52" height="26" rx="4" fill="#1b1d20" stroke="#4a4e54"/>
       <line x1="28" y1="40" x2="68" y2="40" stroke="#3a3d42" stroke-width="2" stroke-linecap="round"/>`
    : `<rect x="22" y="22" width="34" height="22" rx="3" fill="#1b1d20" stroke="#4a4e54"/>
       <path d="M28 33h22M28 38h14" stroke="#3a3d42" stroke-width="2" stroke-linecap="round"/>`;
  const garments = GARMENTS.map(([shape, rx, ry, rr, sx, sy, sr, t, d], i) =>
    `<g class="slot" style="--rx:${rx}px;--ry:${ry}px;--rr:${rr}deg;--sx:${sx}px;--sy:${sy}px;--sr:${sr}deg">
       <g class="tumble" style="--t:${t}s;--d:${d}s;--n:${i}">${shape}</g></g>`).join("");
  const wave = (y) => `M40 ${y}q12.5-5 25 0t25 0t25 0t25 0t25 0t25 0t25 0v70H40z`;
  const ring = (n, f) => Array.from({ length: n }, (_, i) => f(i, (i * 360) / n)).join("");
  return `
<svg viewBox="0 -30 200 266" role="img" aria-hidden="true">
  <defs>
    <linearGradient id="body" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4a4e55"/><stop offset=".55" stop-color="#2c2f34"/><stop offset="1" stop-color="#1e2024"/></linearGradient>
    <linearGradient id="panel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3e44"/><stop offset="1" stop-color="#2a2d32"/></linearGradient>
    <linearGradient id="chrome" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9dde2"/><stop offset=".45" stop-color="#7c838b"/><stop offset=".7" stop-color="#4a5058"/><stop offset="1" stop-color="#a9b0b8"/></linearGradient>
    <radialGradient id="back" cx=".5" cy=".45" r=".6"><stop offset="0" stop-color="#3a4552"/><stop offset=".7" stop-color="#1f262e"/><stop offset="1" stop-color="#11161b"/></radialGradient>
    <radialGradient id="glass" cx=".35" cy=".3" r=".85"><stop offset="0" stop-color="#9fc3e6" stop-opacity=".16"/><stop offset=".6" stop-color="#0b1016" stop-opacity=".1"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></radialGradient>
    <radialGradient id="knob" cx=".35" cy=".3" r=".9"><stop offset="0" stop-color="#f2f4f6"/><stop offset=".5" stop-color="#9aa1a9"/><stop offset="1" stop-color="#565c63"/></radialGradient>
    <radialGradient id="heat" cx=".5" cy=".62" r=".6"><stop offset="0" stop-color="#ffb74d" stop-opacity=".85"/><stop offset="1" stop-color="#ff7043" stop-opacity="0"/></radialGradient>
    <radialGradient id="cool" cx=".5" cy=".5" r=".6"><stop offset="0" stop-color="#81d4fa" stop-opacity=".6"/><stop offset="1" stop-color="#4fc3f7" stop-opacity="0"/></radialGradient>
    <clipPath id="window"><circle cx="100" cy="142" r="47"/></clipPath>
  </defs>
  <g class="steam">
    <path d="M78 4c-6-8 6-14 0-22s6-12 0-18"/><path d="M100 2c-6-8 6-14 0-22s6-12 0-18"/><path d="M122 4c-6-8 6-14 0-22s6-12 0-18"/>
  </g>
  <ellipse cx="100" cy="233" rx="86" ry="4" fill="#000" opacity=".25"/>
  <g class="cabinet">
  <rect x="10" y="8" width="180" height="222" rx="14" fill="url(#body)" stroke="#5a5f66" stroke-width="1.2"/>
  <path d="M10 22a14 14 0 0 1 14-14h152a14 14 0 0 1 14 14v34H10z" fill="url(#panel)"/>
  <line x1="10" y1="56" x2="190" y2="56" stroke="#17191c" stroke-width="1.5"/>
  ${panel}
  <circle cx="${dialX}" cy="33" r="15" fill="#1b1d20"/>
  <g class="dial" style="transform-origin:${dialX}px 33px">
    <circle cx="${dialX}" cy="33" r="12" fill="url(#knob)"/>
    <line x1="${dialX}" y1="33" x2="${dialX}" y2="24" stroke="#2a2d32" stroke-width="2" stroke-linecap="round"/>
  </g>
  <rect x="145" y="24" width="34" height="18" rx="3" fill="#07090c" stroke="#4a4e54"/>
  <text class="lcd" x="162" y="36.6" text-anchor="middle"></text>
  <path class="icon wifi" d="M146.5 48.2a5 5 0 0 1 7 0M148 49.8a2.8 2.8 0 0 1 4 0"/><circle class="icon wifi dot" cx="150" cy="51.4" r=".9"/>
  <path class="icon lock" d="M158.3 47.4v-1.2a1.7 1.7 0 0 1 3.4 0v1.2"/><rect class="icon lock dot" x="157.4" y="47.4" width="5.2" height="4.4" rx=".8"/>
  <rect class="icon remote-start" x="166" y="45.6" width="4" height="6.6" rx=".9"/><path class="icon remote-start dot" d="M167.3 47.4v3l2.2-1.5z"/>
  <circle class="led" cx="183" cy="50" r="1.8"/>
  <circle cx="100" cy="142" r="66" fill="#15171a"/>
  <circle class="ring-track" cx="100" cy="142" r="63"/>
  <circle class="ring" cx="100" cy="142" r="63" stroke-dasharray="0 ${RING}"/>
  <circle class="sense" cx="100" cy="142" r="63" stroke-dasharray="22 ${RING}"/>
  <circle cx="100" cy="142" r="52" fill="#0d0f11"/>
  <g clip-path="url(#window)">
    <circle cx="100" cy="142" r="47" fill="url(#back)"/>
    <circle class="heat" cx="100" cy="142" r="47" fill="url(#heat)"/>
    <circle class="cool" cx="100" cy="142" r="47" fill="url(#cool)"/>
    <g class="drum">
      <circle cx="100" cy="142" r="40" fill="none" stroke="#4a525b" stroke-width="1.2" stroke-dasharray="1.2 3.6" opacity=".8"/>
      <circle cx="100" cy="142" r="30" fill="none" stroke="#4a525b" stroke-width="1" stroke-dasharray="1 4" opacity=".5"/>
      ${ring(3, (i, a) => `<path d="M96.6 96h6.8l-1.4 10h-4z" fill="#59616b" transform="rotate(${a + 30} 100 142)"/>`)}
    </g>
    ${washer ? `<g class="lvl"><path class="wave back" d="${wave(150)}"/></g>` : ""}
    <g class="shimmer">${[78, 100, 122].map((x, i) =>
      `<path d="M${x} 186c-4-6 4-10 0-16s4-10 0-16" style="--d:${-i * 0.9}s"/>`).join("")}</g>
    <g class="load">
      <g class="streaks">${ring(3, (i, a) =>
        `<path d="M100 108a34 34 0 0 1 29 16" transform="rotate(${a} 100 142)"/>`)}</g>
      ${garments}
      <g class="spray">${ring(10, (i, a) =>
        `<g transform="rotate(${a + 18} 100 142)"><path d="M100 103v-6" style="--d:${-i * 0.07}s"/></g>`)}</g>
    </g>
    ${washer ? `
    <path class="inlet" d="M97 92c3 10-3 18 0 28s-3 18 0 30"/>
    <g class="jets"><path d="M66 104l20 26M70 100l24 22"/><path d="M134 104l-20 26M130 100l-24 22"/></g>
    <g class="lvl front">
      <path class="wave" d="${wave(150)}"/>
      <rect class="murk" x="40" y="152" width="120" height="70"/>
      <g class="foam">${[[56, 2.5], [63, 4], [70, 3], [79, 5], [88, 3.5], [96, 4.5], [104, 3], [112, 5], [121, 3.5],
        [129, 4.5], [137, 3], [144, 2.5]].map(([x, r], i) => `<g style="--d:${-i * 0.37}s">
          <circle cx="${x}" cy="${151 - r * 0.4}" r="${r}"/><circle cx="${x + r * 0.7}" cy="${152.5}" r="${r * 0.6}"/>
          <circle cx="${x - r * 0.4}" cy="${149 - r * 0.9}" r="${r * 0.45}" class="pop"/></g>`).join("")}
        <rect x="52" y="150" width="96" height="4" rx="2"/></g>
      <g class="bubbles">${[64, 76, 90, 103, 114, 127, 138, 84, 120].map((x, i) =>
        `<circle cx="${x}" cy="${168 + ((i * 7) % 18)}" r="${1.2 + (i % 3) * 0.7}" style="--d:${-i * 0.45}s"/>`).join("")}</g>
    </g>` : ""}
    <g class="vapor">${[[86, 112], [108, 104], [120, 122], [92, 128]].map(([x, y], i) =>
      `<circle cx="${x}" cy="${y}" r="${9 + (i % 2) * 4}" style="--d:${-i * 0.8}s"/>`).join("")}</g>
    <g class="air">${[[80, 120], [112, 112], [96, 150], [124, 140]].map(([x, y], i) =>
      `<path d="M${x} ${y}c4-5 10-5 12 0s-3 7-6 4" style="--d:${-i * 0.7}s"/>`).join("")}</g>
  </g>
  <g class="door">
    <path d="M100 84a58 58 0 1 0 .01 0zM100 91a51 51 0 1 1-.01 0z" fill="url(#chrome)" fill-rule="evenodd"/>
    <circle cx="100" cy="142" r="51" fill="none" stroke="#1a1c20" stroke-width="4"/>
    <circle cx="100" cy="142" r="47" fill="url(#glass)"/>
    <g class="damp">${[[78, 118, 1.8], [90, 108, 1.4], [116, 112, 2], [128, 130, 1.5], [70, 140, 1.6], [124, 158, 2.1],
      [84, 166, 1.3], [104, 124, 1.2], [110, 172, 1.7], [72, 160, 1.2], [136, 148, 1.3], [96, 98, 1.1]].map(([x, y, r]) =>
      `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 1.3}"/>`).join("")}</g>
    <g class="sparkle">${[[80, 120, 1], [118, 130, 0.8], [104, 104, 0.6], [126, 112, 0.7]].map(([x, y, s], i) =>
      `<path d="M0-6Q.8-.8 6 0Q.8.8 0 6Q-.8.8-6 0Q-.8-.8 0-6z" style="--x:${x}px;--y:${y}px;--s:${s};--d:${-i * 0.6}s"/>`).join("")}</g>
    <path d="M70 118A40 40 0 0 1 104 100" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="4" stroke-linecap="round"/>
    <rect x="156" y="126" width="6" height="32" rx="3" fill="#6b7179"/>
  </g>
  <rect x="22" y="226" width="22" height="6" rx="2" fill="#16181b"/><rect x="156" y="226" width="22" height="6" rx="2" fill="#16181b"/>
  </g>
</svg>`;
}

const STYLE = `
  :host { display: block; }
  ha-card { display: block; container-type: inline-size; overflow: hidden; cursor: pointer; }
  .wrap { display: grid; grid-template-columns: minmax(130px, 40%) 1fr; gap: 8px 18px; padding: 16px 18px 18px 10px; align-items: center;
          --water: ${WATER.warm}; --murk: 0; --damp: 0; --spin: .6s; }
  @container (max-width: 340px) { .wrap { grid-template-columns: 1fr; padding: 14px; } .art { max-width: 190px; margin: 0 auto; } }
  .art svg { width: 100%; height: auto; display: block; overflow: visible; transition: opacity .6s, filter .6s; }
  .name { font-size: 0.95em; color: var(--secondary-text-color); display: flex; align-items: center; gap: 6px; }
  .name .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--disabled-color, #666); }
  .running .name .dot { background: var(--accent); box-shadow: 0 0 8px var(--accent); }
  .status { font-size: 1.7em; font-weight: 600; line-height: 1.2; margin-top: 2px; }
  .course { color: var(--secondary-text-color); margin-top: 2px; min-height: 1.2em; }
  .time { margin-top: 14px; display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
  .time .big { font-size: 2.1em; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
  .time .small { color: var(--secondary-text-color); }
  .bar { height: 6px; border-radius: 3px; background: var(--divider-color, rgba(127,127,127,.25)); margin-top: 10px; overflow: hidden; }
  .bar div { height: 100%; width: 0; border-radius: 3px; background: var(--accent); transition: width 1s; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 14px; }
  .chip { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px 4px 8px; border-radius: 14px; font-size: 0.85em;
          background: var(--secondary-background-color, rgba(127,127,127,.12)); color: var(--primary-text-color); }
  .chip ha-icon { --mdc-icon-size: 16px; color: var(--accent); }
  .error { display: none; margin-top: 12px; padding: 8px 10px; border-radius: 8px; background: rgba(219,68,55,.15); color: var(--error-color, #db4437); }
  .has-error .error { display: block; }
  [hidden] { display: none !important; }

  /* the drawing: what's always there */
  .lcd { font: 600 9.5px ui-monospace, "SF Mono", Menlo, monospace; fill: var(--accent); }
  .led { fill: #2a2d32; }
  .on .led { fill: var(--accent); filter: drop-shadow(0 0 2px var(--accent)); }
  .icon { fill: none; stroke: #33373c; stroke-width: 1.1; stroke-linecap: round; }
  .icon.dot { fill: #33373c; stroke: none; }
  .connected .wifi, .locked .lock, .remote .remote-start { stroke: var(--accent); }
  .connected .wifi.dot, .locked .lock.dot, .remote .remote-start.dot { fill: var(--accent); stroke: none; }
  .ring-track { fill: none; stroke: #23262a; stroke-width: 4; }
  .ring, .sense { fill: none; stroke: var(--accent); stroke-width: 4; stroke-linecap: round; transform: rotate(-90deg); transform-origin: 100px 142px; }
  .ring { transition: stroke-dasharray 1s, stroke .6s; filter: drop-shadow(0 0 3px var(--accent)); }
  .sense { opacity: 0; stroke-width: 2; }
  .dial { transition: transform .8s cubic-bezier(.3,1.4,.5,1); }
  .drum, .load { transform-origin: 100px 142px; }
  .door { transform-origin: 34px 142px; transition: transform 1.2s cubic-bezier(.4,1.3,.5,1); }
  .heat, .cool { opacity: 0; transition: opacity 2s; }
  .wave { fill: var(--water); opacity: .5; animation: wave 3s linear infinite; transition: fill 2s; }
  .wave.back { opacity: .35; animation-duration: 4.2s; animation-direction: reverse; }
  .lvl { transform: translateY(80px); transition: transform 3s ease-in-out; }
  .murk { fill: #8a7a5a; opacity: 0; transition: opacity 3s; }
  .foam { opacity: 0; transition: opacity 1.5s; }
  .foam circle, .foam rect { fill: #eef5fa; }
  .foam .pop { fill: none; stroke: #eef5fa; stroke-width: .6; }
  .bubbles circle { fill: none; stroke: #e6f4ff; stroke-width: .7; opacity: 0; }
  .inlet { fill: none; stroke: #b9e3ff; stroke-width: 3; stroke-linecap: round; stroke-dasharray: 7 5; opacity: 0; transition: opacity .8s, stroke 1s; }
  .jets path { fill: none; stroke: #d4efff; stroke-width: 1.6; stroke-linecap: round; stroke-dasharray: 3 4; opacity: 0; }
  .slot { transform: translate(var(--rx), var(--ry)) rotate(var(--rr)); transition: transform 1.6s cubic-bezier(.5,0,.3,1); }
  .tumble { transition: filter 3s; }
  .washer .load { filter: brightness(var(--wet, 1)) saturate(var(--wet, 1)); transition: filter 3s; }
  .streaks path { fill: none; stroke: #cfe3f2; stroke-width: 7; stroke-linecap: round; opacity: 0; }
  .spray path { stroke: #bfe6ff; stroke-width: 1.4; stroke-linecap: round; opacity: 0; }
  .shimmer path { fill: none; stroke: #ffd59a; stroke-width: 1.6; stroke-linecap: round; opacity: 0; }
  .vapor circle { fill: #e9eef2; opacity: 0; filter: blur(4px); }
  .air path { fill: none; stroke: #b2ebf2; stroke-width: 1.4; stroke-linecap: round; opacity: 0; }
  .damp ellipse { fill: #e8f2fa; opacity: .55; }
  .damp { opacity: var(--damp); transition: opacity 4s; }
  .sparkle path { fill: #fff; opacity: 0; transform: translate(var(--x), var(--y)) scale(var(--s)); }
  .steam path { fill: none; stroke: #cfd8dc; stroke-width: 3; stroke-linecap: round; opacity: 0; }
  .off svg { opacity: .55; filter: grayscale(.4); }
  .empty .load { display: none; }

  /* the phases */
  .s-detecting .drum { animation: rock 3s ease-in-out infinite; }
  .s-detecting .tumble { animation: slosh 3s ease-in-out infinite; }
  .s-detecting .sense { opacity: .9; animation: sweep 1.6s linear infinite; }
  .s-detecting .lvl { transform: translateY(36px); }

  .s-filling .lvl { transform: translateY(14px); }
  .s-filling .inlet, .s-detergent .inlet { opacity: .9; animation: pour .5s linear infinite; }
  .s-detergent .inlet { stroke: #4dd0e1; }
  .s-detergent .lvl { transform: translateY(8px); }
  .s-filling .tumble, .s-detergent .tumble { animation: slosh 3.4s ease-in-out infinite; animation-delay: var(--d); }
  .s-filling .drum, .s-detergent .drum { animation: rock 3.4s ease-in-out infinite; }

  .s-washing .lvl, .s-pre_wash .lvl, .s-rinsing .lvl, .s-rinse_hold .lvl { transform: translateY(0); }
  .s-washing .drum, .s-pre_wash .drum { animation: agitate 4.8s ease-in-out infinite; }
  .s-washing .tumble, .s-pre_wash .tumble { animation: tumble var(--t) cubic-bezier(.45,.05,.55,.95) infinite; animation-delay: var(--d); }
  .s-washing .murk, .s-pre_wash .murk { opacity: var(--murk); }
  .s-detergent .foam { opacity: .45; }
  .s-washing .foam, .s-pre_wash .foam { opacity: .8; }
  .s-detergent .foam g, .s-washing .foam g, .s-pre_wash .foam g { animation: bob 2.2s ease-in-out infinite; animation-delay: var(--d); }
  .s-detergent .bubbles circle, .s-washing .bubbles circle, .s-pre_wash .bubbles circle, .s-rinsing .bubbles circle { animation: bubble 2.6s ease-in infinite; animation-delay: var(--d); }
  .temp-hot.s-washing .vapor circle, .temp-hot.s-pre_wash .vapor circle { animation: vapor 4s ease-in-out infinite; animation-delay: var(--d); }
  .turbo.s-washing .jets path, .turbo.s-rinsing .jets path, .turbo.s-pre_wash .jets path { opacity: .8; animation: pour .35s linear infinite; }

  .s-rinsing { --water: #5ab6e6; }
  .s-rinsing .inlet { opacity: .45; stroke: #d6f0ff; animation: pour .5s linear infinite; }
  .s-rinsing .drum { animation: agitate 6s ease-in-out infinite; }
  .s-rinsing .tumble { animation: tumble calc(var(--t) * 1.3) cubic-bezier(.45,.05,.55,.95) infinite; animation-delay: var(--d); }
  .s-rinse_hold { --water: #5ab6e6; }
  .s-rinse_hold .lcd { animation: blink 2s steps(2) infinite; }

  .s-spinning .lvl { transform: translateY(46px); transition-duration: 6s; }
  .s-spinning .slot { transform: translate(var(--sx), var(--sy)) rotate(var(--sr)); }
  .s-spinning .load, .s-spinning .drum { animation: spin var(--spin) linear infinite; }
  .s-spinning .streaks path { opacity: .12; }
  .s-spinning .spray path { animation: fling .5s ease-out infinite; animation-delay: var(--d); }
  .s-spinning .cabinet { animation: shake .14s linear infinite; }
  .no-spin.s-spinning .load, .no-spin.s-spinning .drum, .no-spin.s-spinning .cabinet { animation: none; }
  .no-spin.s-spinning .slot { transform: translate(var(--rx), var(--ry)) rotate(var(--rr)); }

  .s-drying .drum, .s-cooling .drum { animation: spin 3.2s linear infinite; }
  .s-drying .tumble { animation: tumble var(--t) cubic-bezier(.45,.05,.55,.95) infinite; animation-delay: var(--d); }
  .s-cooling .tumble { animation: tumble calc(var(--t) * 1.4) cubic-bezier(.45,.05,.55,.95) infinite; animation-delay: var(--d); }
  .s-drying .heat { opacity: .75; animation: glow 3s ease-in-out infinite; }
  .s-drying .shimmer path { animation: rise 2.7s ease-in infinite; animation-delay: var(--d); }
  .s-cooling .cool { opacity: .6; }
  .s-cooling .air path { stroke: #b3e5fc; animation: drift 3.2s ease-in-out infinite; animation-delay: var(--d); }

  .s-wrinkle_care .drum { animation: now-and-then 14s ease-in-out infinite; }
  .s-wrinkle_care .tumble, .s-refreshing .tumble { animation: tumble-now-and-then 14s ease-in-out infinite; animation-delay: calc(var(--d) * .15); }
  .s-refreshing .drum { animation: now-and-then 14s ease-in-out infinite; }
  .turning.s-wrinkle_care .drum { animation: spin 4s linear infinite; }
  .turning.s-wrinkle_care .tumble { animation: tumble calc(var(--t) * 1.3) cubic-bezier(.45,.05,.55,.95) infinite; animation-delay: var(--d); }
  .still .drum, .still .tumble { animation: none !important; }
  .s-refreshing .air path { animation: drift 3.6s ease-in-out infinite; animation-delay: var(--d); }

  .s-done .ring, .s-wrinkle_care .ring, .s-refreshing .ring { stroke: var(--success-color, #43a047); filter: drop-shadow(0 0 4px var(--success-color, #43a047)); }
  .s-done .sparkle path, .s-wrinkle_care .sparkle path, .s-refreshing .sparkle path { animation: twinkle 2.4s ease-in-out infinite; animation-delay: var(--d); }
  .s-delayed .led { animation: blink 2s steps(2) infinite; }

  .steaming .steam path { animation: steam 3.2s ease-in infinite; }
  .steaming .steam path:nth-child(2) { animation-delay: 1.1s; }
  .steaming .steam path:nth-child(3) { animation-delay: 2.2s; }
  .steaming .vapor circle { animation: vapor 4s ease-in-out infinite; animation-delay: var(--d); }

  /* paused: everything stops where it is (the display blinks); the door opens on a door open pause */
  .held svg *:not(.lcd) { animation-play-state: paused !important; }
  .held .lcd { animation: blink 1.2s steps(2) infinite; }
  .door-open .door { transform: scaleX(.22) skewY(-8deg); }
  .has-error .lcd { fill: var(--error-color, #db4437); }
  .has-error .ring { stroke: var(--error-color, #db4437); animation: alarm 1.4s ease-in-out infinite; filter: drop-shadow(0 0 4px var(--error-color, #db4437)); }

  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes agitate { 0%, 100% { transform: rotate(-80deg); } 50% { transform: rotate(80deg); } }
  @keyframes rock { 0%, 100% { transform: rotate(-14deg); } 50% { transform: rotate(14deg); } }
  @keyframes now-and-then { 0% { transform: rotate(0); } 18%, 100% { transform: rotate(400deg); } }
  /* a garment is carried up the side of the drum by a lifter, turns over at the top and drops back */
  @keyframes tumble {
    0%, 100% { transform: translate(0, 0) rotate(0); }
    30% { transform: translate(-15px, -22px) rotate(-80deg); }
    50% { transform: translate(-5px, -36px) rotate(-170deg); }
    68% { transform: translate(9px, -18px) rotate(-260deg); }
    84% { transform: translate(4px, 1px) rotate(-330deg); }
  }
  @keyframes tumble-now-and-then {
    0%, 22%, 100% { transform: translate(0, 0) rotate(0); }
    6% { transform: translate(-14px, -22px) rotate(-90deg); }
    11% { transform: translate(-4px, -34px) rotate(-180deg); }
    16% { transform: translate(8px, -14px) rotate(-280deg); }
  }
  @keyframes slosh { 0%, 100% { transform: translate(-5px, -3px) rotate(-12deg); } 50% { transform: translate(5px, -6px) rotate(12deg); } }
  @keyframes wave { to { transform: translateX(-50px); } }
  @keyframes pour { to { stroke-dashoffset: -24; } }
  @keyframes bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-2px); } }
  @keyframes bubble { 0% { opacity: 0; transform: translateY(0); } 20% { opacity: .9; } 100% { opacity: 0; transform: translateY(-22px); } }
  @keyframes vapor { 0%, 100% { opacity: 0; transform: translateY(6px); } 50% { opacity: .35; transform: translateY(-4px); } }
  @keyframes fling { 0% { opacity: .9; transform: translateY(0); } 100% { opacity: 0; transform: translateY(-6px); } }
  @keyframes shake { 0%, 100% { transform: translate(0, 0); } 25% { transform: translate(.6px, -.3px); } 75% { transform: translate(-.6px, .3px); } }
  @keyframes rise { 0% { opacity: 0; transform: translateY(8px); } 35% { opacity: .7; } 100% { opacity: 0; transform: translateY(-26px); } }
  @keyframes drift { 0%, 100% { opacity: 0; transform: translate(-4px, 4px); } 50% { opacity: .8; transform: translate(4px, -4px); } }
  @keyframes glow { 0%, 100% { opacity: .55; } 50% { opacity: .9; } }
  @keyframes blink { 50% { opacity: 0; } }
  @keyframes alarm { 50% { opacity: .35; } }
  @keyframes sweep { to { transform: rotate(270deg); } }
  @keyframes twinkle { 0%, 100% { opacity: 0; transform: translate(var(--x), var(--y)) scale(calc(var(--s) * .3)); }
                       50% { opacity: .95; transform: translate(var(--x), var(--y)) scale(var(--s)) rotate(45deg); } }
  @keyframes steam { 0% { opacity: 0; transform: translateY(8px); } 30% { opacity: .5; } 100% { opacity: 0; transform: translateY(-14px); } }
  @media (prefers-reduced-motion: reduce) { .art svg * { animation: none !important; } }
`;

class LaundryMachineCard extends HTMLElement {
  setConfig(config) {
    const kind = config.kind === "dryer" ? "dryer" : "washer";
    this.config = { kind, prefix: kind, name: kind === "dryer" ? "Dryer" : "Washer", ...config };
    this._key = undefined;
  }

  build() {
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${STYLE}</style>
      <ha-card>
        <div class="wrap">
          <div class="art">${drawing(this.config.kind)}</div>
          <div class="info">
            <div class="name"><span class="dot"></span><span class="label"></span></div>
            <div class="status"></div>
            <div class="course"></div>
            <div class="time"><span class="big"></span><span class="small"></span></div>
            <div class="bar"><div></div></div>
            <div class="chips"></div>
            <div class="error">The machine reports an error. Check its display.</div>
          </div>
        </div>
      </ha-card>`;
    this.$ = (s) => root.querySelector(s);
    this.style.setProperty("--accent", ACCENT[this.config.kind]);
    this.$("ha-card").addEventListener("click", () =>
      this.dispatchEvent(new CustomEvent("hass-more-info", {
        detail: { entityId: `sensor.${this.config.prefix}_status` }, bubbles: true, composed: true })));
  }

  set hass(hass) {
    this._hass = hass;
    const p = this.config.prefix;
    const ids = Object.keys(hass.states).filter((id) => id.startsWith(`sensor.${p}_`) || id.startsWith(`binary_sensor.${p}_`));
    const key = ids.map((id) => id + "=" + hass.states[id].state).join("|");
    if (key === this._key) return;
    this._key = key;
    if (!this.shadowRoot) this.build();
    this.update();
  }

  get(domain, name) {
    return this._hass.states[`${domain}.${this.config.prefix}_${name}`];
  }

  on(name) {
    return this.get("binary_sensor", name)?.state === "on";
  }

  value(name) {
    const s = this.get("sensor", name);
    return s && !["unknown", "unavailable", "none"].includes(s.state) ? s : undefined;
  }

  text(s, state = s?.state) {
    return s ? (this._hass.formatEntityState ? this._hass.formatEntityState(s, state) : state) : "";
  }

  clock(date) {
    return date.toLocaleTimeString(this._hass.locale?.language || undefined, { hour: "numeric", minute: "2-digit" });
  }

  update() {
    const { kind } = this.config;
    const washer = kind === "washer";
    const status = this.get("sensor", "status");
    const state = this.config.preview || (status ? status.state : "unavailable");
    const running = RUNNING.includes(state);
    const ended = ENDED.includes(state);
    const held = HELD.includes(state);
    // what the drum is doing: paused keeps the phase the cycle stopped in
    if (running && !held) this._phase = state;
    if (!running) this._phase = undefined;
    const phase = held ? this._phase || (washer ? "washing" : "drying") : state;
    const remaining = Number(this.value("time_remaining")?.state ?? 0);
    const progress = Number(this.value("progress")?.state ?? 0);
    const course = this.value("course");
    const temp = this.value("temperature");
    const spin = this.value("spin");
    const soil = this.value("soil_level");
    const error = this.on("error");
    const steam = running && !held && (this.on("steam") || this.on("turbo_steam") || /steam/.test(course?.state || ""));
    const art = this.$(".wrap");
    art.className = [
      "wrap", kind, `s-${phase}`, running && "running on", (ended || ["idle", "delayed"].includes(state)) && "on",
      ["off", "unavailable"].includes(state) && "off", held && "held", state === "door_open_pause" && "door-open",
      steam && "steaming", this.on("turbowash") && "turbo", this.on("remote_start") && "remote", this.on("child_lock") && "locked",
      // the Wi-Fi light, as on the panel: lit while the machine is on and reporting (it's dark when the machine is off)
      !["off", "unavailable", "unknown"].includes(state) && "connected",
      temp && `temp-${TEMP[temp.state] || temp.state}`, spin?.state === "no_spin" && "no-spin",
      course?.state === "tub_clean" && "empty", error && "has-error",
      // the dryer says whether its drum is turning: follow it instead of the drawing's own rhythm
      this.get("binary_sensor", "drum_turning") && (this.on("drum_turning") ? "turning" : "still"),
    ].filter(Boolean).join(" ");
    art.style.setProperty("--water", WATER[TEMP[temp?.state]] || WATER.warm);
    art.style.setProperty("--murk", SOIL[soil?.state] ?? 0.15);
    art.style.setProperty("--spin", `${turn(spin?.state)}s`);
    // the glass fogs with the load's damp: the washer's while there's water, the dryer's until it is dry
    const wet = washer ? ["filling", "detergent", "pre_wash", "washing", "rinsing", "rinse_hold", "spinning"].includes(phase)
      : ["drying", "cooling"].includes(phase);
    art.style.setProperty("--damp", wet ? (washer ? 0.7 : Math.max(0, 1 - progress / 85)) : 0);
    art.style.setProperty("--wet", washer && wet && phase !== "spinning" ? 0.82 : 1);

    // the drawing
    const hm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
    const delay = Number((this.value("delay_wash") || this.value("delay"))?.state || 0);
    const code = this.get("binary_sensor", "error")?.attributes.error;
    this.$(".lcd").textContent = error ? code || "Err" : running ? hm(remaining) : ended ? "End"
      : state === "delayed" && delay ? hm(delay) : ["idle", "delayed"].includes(state) ? "- -" : "";
    const fill = ended || error ? 1 : running ? Math.max(0.02, progress / 100) : 0;
    this.$(".ring").setAttribute("stroke-dasharray", `${fill * RING} ${RING}`);
    const options = course?.attributes.options || [];
    const index = course ? options.indexOf(course.state) : -1;
    this.$(".dial").style.transform = `rotate(${index < 0 ? 0 : -135 + (270 * index) / Math.max(1, options.length - 1)}deg)`;

    // the words
    this.$(".label").textContent = this.config.name;
    this.$(".status").textContent = !status ? "Not found" : state === "unavailable" ? "Unavailable"
      : state === "unknown" ? "No report yet" : this.text(status, this.config.preview);
    const parts = [course && this.text(course)];
    if (temp && temp.state !== "none") parts.push(washer ? this.text(temp) : `${this.text(temp)} heat`);
    if (washer && spin && spin.state !== "none") parts.push(`${this.text(spin)} spin`);
    if (washer && soil && soil.state !== "not_selected") parts.push(`${this.text(soil)} soil`);
    const rinse = this.value("rinse");
    if (rinse && rinse.state !== "normal") parts.push(this.text(rinse));
    const drying = this.value("drying_mode"); // a washer-dryer
    if (drying && drying.state !== "off") parts.push(`${this.text(drying)} drying`);
    const level = this.value("dry_level");
    if (level && course?.state !== "time_dry") {
      const t = this.text(level);
      parts.push(/dry/i.test(t) ? t : `${t} dry`);
    }
    const timeDry = this.value("time_dry");
    if (timeDry && course?.state === "time_dry") {   // the length set, adjusted by More/Less Time
      parts.push(`${Number(timeDry.state) + Number(this.value("more_less_time")?.state || 0)} min`);
    }
    // what the panel is set to; left out while off, when the machine still holds the last load's settings
    this.$(".course").textContent = state === "off" || state === "unavailable" ? "" : parts.filter(Boolean).join(" · ");

    let big = "", small = "";
    if (running) {
      big = remaining >= 60 ? `${Math.floor(remaining / 60)} h ${remaining % 60} min` : `${remaining} min`;
      const finish = this.value("finishes_at");
      small = held ? `left · ${state === "door_open_pause" ? "door open" : "paused"}`
        : finish ? `left · done at ${this.clock(new Date(finish.state))}` : "left";
    } else if (ended) {
      // finishes_at holds the real end once the cycle is over; last_changed would move on a restart or done → wrinkle_care
      const finished = this.value("finishes_at");
      big = this.clock(new Date(finished ? finished.state : status.last_changed));
      small = "finished" + (this.on("wrinkle_care") ? " · Wrinkle Care keeps it tumbling" : "");
    } else if (state === "delayed" && delay) {
      big = delay >= 60 ? `${Math.floor(delay / 60)} h ${delay % 60} min` : `${delay} min`;
      small = "until it starts";
    } else if (!status) {
      small = `There is no sensor.${this.config.prefix}_status. Set the entity prefix in the card's settings.`;
    } else if (state === "unknown") {
      small = `Turn the ${kind} on or press a button on it.`;
    } else {
      const last = this.value("cycle_time");
      const washes = this.value("washes_since_tub_clean");
      small = [last && `Last cycle ${last.state} min`, washes && `${washes.state} washes since Tub Clean`]
        .filter(Boolean).join(" · ");
    }
    this.$(".time .big").textContent = big;
    this.$(".time .big").hidden = !big; // or its gap moves the small text to the right
    this.$(".time .small").textContent = small;
    this.$(".time").hidden = !big && !small;
    this.$(".bar").hidden = !running;
    this.$(".bar div").style.width = `${progress}%`;

    const chips = this.$(".chips");
    chips.replaceChildren();
    const more = this.value("more_less_time");
    if (running && more && Number(more.state) && course?.state !== "time_dry") {   // Time Dry already shows it
      chips.append(this.chip("mdi:timer-plus-outline", `${Number(more.state) > 0 ? "+" : ""}${more.state} min`));
    }
    const rinses = Number(this.value("extra_rinse")?.state || 0);
    if (rinses && (running || ended)) chips.append(this.chip("mdi:water-plus", `Extra Rinse +${rinses}`));
    for (const [name, label, icon] of OPTIONS) {
      if (this.on(name) && (running || ended)) chips.append(this.chip(icon, label));
    }
    for (const [name, label, icon] of REFILL) if (this.on(name)) chips.append(this.chip(icon, label));
    chips.hidden = !chips.children.length;
  }

  chip(icon, label) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.innerHTML = `<ha-icon icon="${icon}"></ha-icon>`;
    chip.append(label);
    return chip;
  }

  // What "Add card" starts with, and the fields it shows.
  static getStubConfig(hass) {
    const kind = hass?.states["sensor.washer_status"] || !hass?.states["sensor.dryer_status"] ? "washer" : "dryer";
    return { kind };
  }

  static getConfigForm() {
    return {
      schema: [
        { name: "kind", required: true, selector: { select: { mode: "dropdown", options: [{ value: "washer", label: "Washer" }, { value: "dryer", label: "Dryer" }] } } },
        { name: "prefix", selector: { text: {} } },
        { name: "name", selector: { text: {} } },
      ],
      computeLabel: ({ name }) => ({ kind: "Machine", prefix: "Entity prefix", name: "Name on the card" })[name],
      computeHelper: ({ name }) => ({
        prefix: "Only if the appliance has another name than Washer or Dryer: my_washer for sensor.my_washer_status",
      })[name],
    };
  }

  getCardSize() {
    return 4;
  }

  getGridOptions() {
    return { columns: 12, rows: "auto", min_columns: 6 };
  }
}

// Not twice: an older copy may still be installed by hand as a dashboard resource.
if (!customElements.get("laundry-machine-card")) customElements.define("laundry-machine-card", LaundryMachineCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "laundry-machine-card", name: "Laundry machine", preview: true, description: "LG washer or dryer, animated with its state" });
