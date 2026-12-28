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
//   finish: black | white        (optional, the machine's colour; black is black steel)
//   picture_only: true           (optional: the machine alone, without the words and the card round it, for a page of your own)
//   preview: washing             (optional, for trying the drawing: show this state whatever the machine reports)
//
// The machine is a 3D model that shows what is going on inside (laundry-machine-3d.js, loaded when it is first needed): the
// drum turns, the load is cloth that tumbles, soaks and is pressed to the wall, and every phase looks like itself:
//   detecting   the drum rocks the load while a sheet of light sweeps through it and two lights chase round the door
//   filling     water runs in and rises; detergent: it runs in blue and suds start
//   washing     the load tumbles through sudsy water, clouded by the soil level and tinted by the temperature (blue cold,
//               teal warm, green and steaming hot); TurboWash sprays jets across it; pre-wash: less water, fewer suds
//   rinsing     clear water and a shower from the top; rinse hold: still water, a slow light
//   spinning    the water drains, the load is pressed to the wall and whirls at the set spin speed, water flies off it
//   drying      hot air blows through the drum, warmer or cooler with the temperature, and the glass clears as the load
//               dries; cooling: cool air
//   Wrinkle Care, FreshCare   the finished load is tumbled now and then (the dryer's as its drum reports it)
//   paused      the drum stops and goes dark, the load settles, the ring breaks into amber dashes; door open pause: the door swings open
//   delayed     the drum is dark and the ring is a clock; confirm start: the ring runs and Start blinks
//   done        the drum is lit, the ring is green and the clean load sparkles
//   error       the display shows the code, the ring and the drum are red; diagnosis: violet lights scan
//   off         everything is dark and the drum is empty
// The load goes with the course: towels, jeans, bedding, whites and so on, nothing for Tub Clean. The ring fills with
// progress. The display shows the time left as the machine does (H:MM, the delay while delayed, "End" when done), the
// steps of the cycle, Wi-Fi, Remote Start and Child Lock, and the dial points to the course.
// It stands still with prefers-reduced-motion, and costs nothing while it is off screen, under a dialog, or nothing moves. Without WebGL 2
// the drawing is washer.svg or dryer.svg, with the ring, the display, the water and the heat.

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
const TEMP = { tap_cold: "cold", cold: "cold", eco_warm: "warm", warm: "warm", warm_rinse: "warm", hot: "hot", extra_hot: "hot",
  semi_warm: "warm", cold_hot: "warm", "20c": "cold", "30c": "warm", "40c": "warm", "50c": "hot", "60c": "hot", "95c": "hot" };
const HEAT = { ultra_low: 0.1, low: 0.3, medium: 0.55, mid_high: 0.75, high: 1 };
const SOIL = { light: 0.06, light_normal: 0.12, normal: 0.2, normal_heavy: 0.28, heavy: 0.36, medium: 0.2, intensive: 0.36 };
const SPIN = { no_spin: 0, low: 0.15, medium: 0.45, high: 0.7, extra_high: 1, max: 1 };
const spinning = (spin) => SPIN[spin] ?? Math.min(1, (parseInt(spin, 10) || 1000) / 1400); // 1200_rpm
// What is in the drum
const LOADS = [
  ["none", /(tub|drum|dispenser)_clean|(drum|condenser)_care/],
  ["towels", /towel/],
  ["jeans", /jeans|denim/],
  ["bedding", /bedding|duvet|jumbo|blanket|big_size/],
  ["whites", /whites|sanitary|antibacterial|allerg/],
  ["delicates", /delicate|gentle|hand|wool|silk|lingerie/],
  ["sports", /sport|swim|active|gym|outerwear|down_jacket|waterproof/],
  ["kids", /kid|baby/],
];
// What the codes on the display mean and what to do first, in short, from LG's own manuals and support pages. A code whose meaning
// depends on the model (AE and PF on washers) or that LG doesn't explain isn't here: the card then shows the code alone.
const SERVICE = "If it comes back, call LG service";
const FAULTS = {
  washer: {
    ie: ["No water comes in", "Open the taps, straighten the inlet hose and clean its filter"],
    oe: ["Can't drain", "Straighten the drain hose, then clean the drain pump filter"],
    ue: ["Load is unbalanced", "Spread the laundry out, or add a few items"],
    fe: ["Too much water", "Close the taps, then call LG service"],
    pe: ["Water level sensor fault", `Unplug it for a minute. ${SERVICE}`],
    te: ["Heating fault", `Unplug it for an hour. ${SERVICE}`],
    le: ["Motor is overloaded", "Take out some laundry, wait 30 minutes and start again"],
    ce: ["Motor fault", `Unplug it for a minute. ${SERVICE}`],
    dhe: ["Drying doesn't work", `Unplug it for 5 minutes. ${SERVICE}`],
    ff: ["Frozen", "Thaw the hoses with warm water, never boiling"],
    ee: ["Control board fault", `Unplug it for 10 minutes. ${SERVICE}`],
    loe: ["Detergent doesn't come out"],
    ps: ["Wrong supply voltage", "Plug it straight into the wall, not into a power strip"],
    de: ["Door isn't closed", "Make sure nothing is caught in it, then close it firmly"],
    de2: ["Door isn't locked", "Make sure nothing is caught in it, then close it firmly"],
    vs: ["Vibration sensor fault", `Press Start again. ${SERVICE}`],
    sud: ["Too many suds", "The washer rinses them away. Use less detergent next time"],
    ed1: ["Dispenser fault", `Clean the detergent drawer. ${SERVICE}`],
    ed5: ["Dispenser fault", `Unplug it for a minute. ${SERVICE}`],
  },
  dryer: {
    te1: ["Temperature fault", `Unplug it for a minute. ${SERVICE}`],
    te2: ["Temperature fault", "Clean the lint filter and the vent outside, then start again"],
    ce1: ["Compressor fault", `Unplug it for a minute. ${SERVICE}`],
    le1: ["Drum can't turn", "Take out some laundry, then start again"],
    le3: ["Fan motor fault", `Unplug it for a minute. ${SERVICE}`],
    e1: ["Steam fault", `Unplug it for a minute. ${SERVICE}`],
    e5: ["No water for the steam", "Open the tap, straighten the inlet hose and clean its filter"],
    oe: ["Water can't drain", "Empty the water container and straighten the drain hose"],
    de1: ["Door is open", "Close it firmly"],
    de2: ["Door switch fault", "Call LG service"],
    de4: ["Door isn't closed", "Seat the lint filter, then close the door firmly"],
    f1: ["Heating fault", `Unplug it for a minute. ${SERVICE}`],
    ps: ["Power cord is wired wrong", "Have the cord's wiring checked"],
    hs: ["Humidity sensor fault", "Clean the sensors below the lint filter and let them dry"],
    np: ["No power for the heater", "Check the plug, then switch the breaker off and on"],
    cc: ["Cover is missing", "Open the access panel and fit the cover"],
    d80: ["Exhaust duct is blocked", "Clean the lint filter, the duct and the vent outside"],
  },
};
for (const [kind, as] of [["washer", { le1: "le", de1: "de", de4: "de", ed2: "ed1", ed3: "ed1", ed4: "ed1" }],
  ["dryer", { te3: "te1", te4: "te1", te5: "te1", te6: "te1", le2: "ce1", ae: "ce1", e4: "e1", de: "de1", d90: "d80", d95: "d80" }]])
  for (const code in as) FAULTS[kind][code] = FAULTS[kind][as[code]];

const load = (course = "") => LOADS.find(([, words]) => words.test(course))?.[0] || "mixed";

// The 3D model, once for all cards; with this file's ?v=, so that both are loaded anew together.
const beside = (file) => new URL(file + new URL(import.meta.url).search, import.meta.url).href;
let model;
const loadModel = () => (model ||= import(beside("laundry-machine-3d.js")));

const STYLE = `
  /* Every part has a place of its own that is there whether or not it has something to show, and text that doesn't fit is cut
     off. So the height depends on the card's width only: never on the machine, its state or its settings. */
  :host { display: block; height: 100%; }
  ha-card { display: grid; align-items: center; height: 100%; box-sizing: border-box; container-type: inline-size; overflow: hidden; cursor: pointer; }
  .wrap { display: grid; grid-template-columns: minmax(136px, 42%) minmax(0, 1fr); gap: 8px 18px; padding: 16px 18px 16px 10px; align-items: center; }
  .art { margin: -10px -6px -10px -4px; aspect-ratio: 76 / 100; }
  .art canvas { width: 100%; height: 100%; display: block; transition: opacity .6s, filter .6s; }
  .s-unavailable .art canvas { opacity: .5; filter: grayscale(.7); }
  .info { min-width: 0; }
  .name, .status, .big, .small { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .name { font-size: 0.95em; line-height: 1.4; height: 1.4em; color: var(--secondary-text-color); }
  .name .dot { display: inline-block; width: 8px; height: 8px; margin-right: 6px; border-radius: 50%; vertical-align: 1px; background: var(--disabled-color, #666); }
  .running .name .dot { background: var(--accent); }
  .held .name .dot { background: none; box-shadow: inset 0 0 0 2px var(--secondary-text-color); }
  .ended .name .dot { background: var(--success-color, #43a047); }
  .has-error .name .dot { background: var(--error-color, #db4437); }
  .status { font-size: clamp(1.25em, 6.2cqi, 1.7em); font-weight: 600; line-height: 1.25; height: 1.25em; margin-top: 2px; }
  .course { --lines: 2; color: var(--secondary-text-color); margin-top: 4px; font-size: 0.95em; line-height: 1.35; height: calc(var(--lines) * 1.35em);
            overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: var(--lines); }
  .big { margin-top: 10px; font-size: clamp(1.5em, 7.5cqi, 2.1em); line-height: 1.2; height: 1.2em; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
  .quiet .big { color: var(--secondary-text-color); }
  .small { font-size: 0.95em; line-height: 1.4; height: 1.4em; color: var(--secondary-text-color); }
  .bar { height: 6px; border-radius: 3px; background: var(--divider-color, rgba(127,127,127,.25)); margin-top: 10px; overflow: hidden; }
  .bar div { height: 100%; width: 0; border-radius: 3px; background: var(--accent); transition: width 1s; }
  .held .bar div { background: var(--secondary-text-color); }
  .ended .bar div { background: var(--success-color, #43a047); }
  .has-error .bar div { background: var(--error-color, #db4437); }
  .chips { display: flex; gap: 6px; margin-top: 12px; height: 28px; overflow: hidden; }
  .chip { flex: none; display: inline-flex; align-items: center; gap: 4px; box-sizing: border-box; height: 28px; max-width: 100%; padding: 0 10px 0 8px;
          border-radius: 14px; font-size: 0.85em; white-space: nowrap; background: var(--secondary-background-color, rgba(127,127,127,.12)); color: var(--primary-text-color); }
  .chip.more { padding: 0 8px; }
  .chip ha-icon { --mdc-icon-size: 16px; flex: none; width: 16px; height: 16px; display: inline-flex; color: var(--accent); }
  @container (max-width: 380px) { .course { --lines: 3; } }
  @container (max-width: 310px) { .wrap { grid-template-columns: minmax(0, 1fr); padding: 14px; } .art { width: 100%; max-width: 230px; margin: -8px auto; } .course { --lines: 2; } }
  [hidden] { display: none !important; }

  /* picture_only: as wide as the place it gets. Never see-through, because something may be behind it. */
  ha-card.picture { background: none; border: 0; box-shadow: none; backdrop-filter: none; border-radius: 0; }
  .picture .wrap { display: block; padding: 0; }
  .picture .art { width: 100%; max-width: none; margin: 0; }
  .picture .info { display: none; }
  .picture .s-unavailable .art canvas { opacity: 1; filter: grayscale(.7) brightness(.8); }

  /* the drawing without WebGL: the parts of washer.svg and dryer.svg that show something */
  .art svg { width: 100%; height: 100%; display: block; transition: opacity .6s, filter .6s; }
    .art svg .ring { stroke: var(--accent); stroke-dasharray: var(--dashes); transition: stroke-dasharray 1s; }
  .art svg .water { opacity: 1; transform: translateY(calc((1 - var(--water)) * 90px)); fill: var(--tint); transition: transform 3s ease-in-out; }
  .art svg .heat { opacity: var(--heat); transition: opacity 2s; }
  .art svg .load, .art svg .sparkle { opacity: 0; transition: opacity 1s; }
  .loaded .art svg .load, .ended .art svg .sparkle { opacity: 1; }
  .held .art svg .ring { stroke: #ffb02e; stroke-linecap: butt; transition: none; }
  .held .art svg .load, .held .art svg .water { opacity: .4; }
  .ended .art svg .ring { stroke: var(--success-color, #43a047); }
  .has-error .art svg .ring { stroke: var(--error-color, #db4437); }
  .has-error .art svg .lcd { fill: var(--error-color, #db4437); }
  .off .art svg { filter: brightness(.75) grayscale(.4); }
`;

class LaundryMachineCard extends HTMLElement {
  setConfig(config) {
    const kind = config.kind === "dryer" ? "dryer" : "washer";
    this.config = { kind, prefix: kind, name: kind === "dryer" ? "Dryer" : "Washer", ...config };
    this._key = undefined;
    if (this.shadowRoot) {
      this.look();
      this.style.setProperty("--accent", ACCENT[kind]);
      if (this._kind !== kind) this.stop();
    }
    this._kind = kind;
    if (this._hass) this.hass = this._hass;
  }

  build() {
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${STYLE}</style>
      <ha-card>
        <div class="wrap">
          <div class="art"></div>
          <div class="info">
            <div class="name"><span class="dot"></span><span class="label"></span></div>
            <div class="status"><span></span></div>
            <div class="course"></div>
            <div class="big"></div>
            <div class="small"></div>
            <div class="bar"><div></div></div>
            <div class="chips"></div>
          </div>
        </div>
      </ha-card>`;
    this.$ = (s) => root.querySelector(s);
    this.style.setProperty("--accent", ACCENT[this.config.kind]);
    this.look();
    this.$("ha-card").addEventListener("click", () =>
      this.dispatchEvent(new CustomEvent("hass-more-info", {
        detail: { entityId: `sensor.${this.config.prefix}_status` }, bubbles: true, composed: true })));
  }

  look() {
    const only = Boolean(this.config.picture_only), art = this.$(".art");
    this.$("ha-card").classList.toggle("picture", only);
    if (only) art.setAttribute("role", "img"); else for (const name of ["role", "aria-label"]) art.removeAttribute(name);
  }

  // The drawing lives while the card is on the page; its WebGL context and cloth are given back when the card goes.
  connectedCallback() {
    this._still = matchMedia("(prefers-reduced-motion: reduce)");
    this._onStill = () => this.draw();
    this._still.addEventListener("change", this._onStill);
    this._seen = new IntersectionObserver(([entry]) => { this._onScreen = entry.isIntersecting; this._view?.show(this._onScreen); });
    this._seen.observe(this);
    this._sized = new ResizeObserver(() => { this._view?.resize(); this.fit(); });
    this._sized.observe(this);
    if (this.shadowRoot && this._drawing) this.start();
  }

  disconnectedCallback() {
    this._still?.removeEventListener("change", this._onStill);
    this._seen?.disconnect();
    this._sized?.disconnect();
    this.stop();
  }

  stop() {
    this._starting = undefined;
    this._view?.destroy();
    this._view = undefined;
    this.$?.(".art").replaceChildren();
  }

  async start() {
    if (this._view || this._starting || !this.isConnected) return;
    const mine = (this._starting = {}); // another start, or none, may have come in the meantime
    const { kind } = this.config, art = this.$(".art");
    try {
      const { createView } = await loadModel();
      if (this._starting !== mine) return;
      const canvas = document.createElement("canvas");
      this._view = createView(canvas, kind);
      art.replaceChildren(canvas);
      this._view.show(this._onScreen ?? true);
    } catch (err) { // no WebGL 2
      console.info("laundry-machine-card: drawing without 3D:", err.message);
      const svg = await fetch(beside(`${kind}.svg`)).then((reply) => (reply.ok ? reply.text() : ""), () => "");
      if (this._starting !== mine) return;
      art.innerHTML = svg;
    }
    this._starting = undefined;
    this.draw();
  }

  draw() {
    const d = this._drawing;
    if (!d) return;
    d.still = this._still?.matches ?? false;
    if (this._view) return this._view.update(d);
    const lcd = this.$(".art svg .lcd");
    if (!lcd) return this.start();
    const wet = { filling: 0.75, detergent: 0.8, pre_wash: 0.7, washing: 0.85, rinsing: 0.95, rinse_hold: 1 }[d.phase] || 0;
    const style = this.$(".wrap").style;
    lcd.textContent = d.display;
    const done = d.ended || d.error ? 100 : Math.round(d.progress * 100);
    let dashes = `${done} 100`;
    if (d.held && done) { // the same length, in pieces
      const pieces = Array.from({ length: Math.ceil(done / 3) }, (_, i) => Math.min(1.5, done - i * 3));
      dashes = pieces.map((piece, i) => `${piece} ${i < pieces.length - 1 ? 3 - piece : 100}`).join(" ");
    }
    style.setProperty("--dashes", dashes);
    style.setProperty("--water", d.door ? 0 : wet);
    style.setProperty("--tint", { cold: "#3f8fd6", warm: "#36a9bd", hot: "#4bb0a0" }[d.temp]);
    style.setProperty("--heat", d.phase === "drying" && !d.held ? 1 : 0);
  }

  set hass(hass) {
    this._hass = hass;
    const p = this.config.prefix;
    const ids = Object.keys(hass.states).filter((id) => id.startsWith(`sensor.${p}_`) || id.startsWith(`binary_sensor.${p}_`));
    const key = [hass.themes?.darkMode, new Date().toDateString(), ...ids.map((id) => id + "=" + hass.states[id].state), hass.states[`binary_sensor.${p}_error`]?.attributes.error].join("|");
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

  // "today", "yesterday", "Friday" in the last week, then "Jan 5"
  day(date) {
    const start = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()), now = new Date();
    const ago = Math.round((start(now) - start(date)) / 864e5);
    return ago < 1 ? "today" : ago === 1 ? "yesterday"
      : date.toLocaleDateString("en", ago < 7 ? { weekday: "long" } : { month: "short", day: "numeric", year: ago < 300 ? undefined : "numeric" });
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
    const demo = this.config.preview && running && !RUNNING.includes(status?.state); // nothing of a cycle to show: make it up
    const remaining = demo ? 42 : Number(this.value("time_remaining")?.state ?? 0);
    const progress = demo ? 40 : Number(this.value("progress")?.state ?? 0);
    const course = this.value("course");
    const temp = this.value("temperature");
    const spin = this.value("spin");
    const soil = this.value("soil_level");
    const failed = this.on("error") || state === "error";
    const steam = running && !held && (this.on("steam") || this.on("turbo_steam") || /steam/.test(course?.state || ""));
    const off = ["off", "unavailable"].includes(state);
    this.$(".wrap").className = ["wrap", kind, `s-${state}`, running && "running", held && "held", off && "off", ended && "ended", failed && "has-error",
      !running && !ended && !failed && state !== "delayed" && "quiet",
      !off && state !== "unknown" && load(course?.state) !== "none" && "loaded"].filter(Boolean).join(" ");

    // the drawing
    const hm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
    const delay = Number((this.value("delay_wash") || this.value("delay"))?.state || 0);
    const code = this.get("binary_sensor", "error")?.attributes.error;
    const spelled = /\s/.test(code || "");       // some models' files have words instead of a code: "Filter missing"
    const [wrong, help] = failed ? (spelled ? [code] : FAULTS[kind][String(code).toLowerCase()]) || [] : [];
    const options = course?.attributes.options || [];
    const index = course ? options.indexOf(course.state) : -1;
    this._drawing = {
      state, phase, held, ended, door: state === "door_open_pause", error: failed,
      progress: Math.min(1, progress / 100),
      display: String(failed ? (!spelled && code) || "Err" : running ? hm(remaining) : ended ? "End" : state === "delayed" && delay ? hm(delay)
        : off ? "" : "--").slice(0, 5),
      temp: TEMP[temp?.state] || "warm",
      soil: SOIL[soil?.state] ?? 0.15,
      spin: spinning(spin?.state),
      heat: HEAT[temp?.state] ?? 0.65,
      steam, turbo: this.on("turbowash"),
      // the dryer says whether its drum is turning: follow it instead of the drawing's own rhythm
      turning: this.get("binary_sensor", "drum_turning") && !this.config.preview ? this.on("drum_turning") : undefined,
      // lit while the machine is on and reporting, as on the panel (it's dark when the machine is off)
      wifi: !off && state !== "unknown",
      remote: this.on("remote_start"), locked: this.on("child_lock"),
      load: load(course?.state),
      dial: index < 0 ? 0 : -1 + (2 * index) / Math.max(1, options.length - 1),
      accent: ACCENT[kind], finish: this.config.finish, dark: Boolean(this._hass.themes?.darkMode),
    };
    this.draw();

    // the words
    this.$(".label").textContent = this.config.name;
    this.$(".status span").textContent = wrong || (!status ? "Not found" : state === "unavailable" ? "Unavailable"
      : state === "unknown" ? "No report yet" : this.text(status, this.config.preview));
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

    // The time, or what there is to say in its place. Each line is always there, see STYLE.
    const length = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
    let about = parts.filter(Boolean).map((part) => part.replaceAll(" ", "\u00a0")).join("\u00a0· "), big = "–", small = "";
    if (failed) {
      big = (!spelled && code) || "–";
      small = wrong && !spelled ? "error code" : `See the ${kind}'s display`;
      if (help) about = help;
    } else if (running) {
      big = length(remaining);
      const finish = this.value("finishes_at");
      small = held ? `left · ${state === "door_open_pause" ? "door open" : "paused"}`
        : finish ? `left · done at ${this.clock(new Date(finish.state))}` : "left";
    } else if (ended) {
      // finishes_at holds the real end once the cycle is over; last_changed would move on a restart or done → wrinkle_care
      const finished = this.value("finishes_at");
      big = this.clock(new Date(finished ? finished.state : status.last_changed));
      small = "finished";
    } else if (state === "delayed" && delay) {
      big = length(delay);
      small = "until it starts";
    } else if (!status) {
      about = "Set the entity prefix in the card's settings.";
      small = `No sensor.${this.config.prefix}_status`;
    } else if (state === "unknown") {
      about = `Turn the ${kind} on or press a button on it.`;
    } else if (state === "unavailable") {
      about = "";
    } else {
      const last = this.value("cycle_time"), took = last && length(Number(last.state));
      const washes = this.value("washes_since_tub_clean");
      const finished = this.value("finishes_at"), end = finished && new Date(finished.state);
      if (last) [big, small] = [took, "last cycle"];
      if (state === "off") {
        const known = end <= new Date(); // it's still to come if the cycle ended while Home Assistant was down
        if (known) [big, small] = [this.clock(end), `ended ${this.day(end)}`];
        // not the settings: while off the machine still holds the last load's
        about = [known && last && `took ${took}`, washes && `${washes.state} washes since Tub Clean`].filter(Boolean)
          .map((part) => part.replaceAll(" ", "\u00a0")).join("\u00a0· ").replace(/^t/, "T");
      }
    }
    this.$(".course").textContent = about;
    this.$(".big").textContent = big;
    this.$(".small").textContent = small;
    if (this.config.picture_only) this.$(".art").setAttribute("aria-label", [this.config.name, this.$(".status span").textContent, `${big} ${small}`].join(", "));
    this.$(".bar div").style.width = `${ended ? 100 : running || failed ? progress : 0}%`;

    // One row: what needs attention first, and "+2" for what doesn't fit.
    const chips = [];
    for (const [name, label, icon] of REFILL) if (this.on(name)) chips.push(this.chip(icon, label));
    const more = this.value("more_less_time");
    if (running && more && Number(more.state) && course?.state !== "time_dry") {   // Time Dry already shows it
      chips.push(this.chip("mdi:timer-plus-outline", `${Number(more.state) > 0 ? "+" : ""}${more.state} min`));
    }
    const rinses = Number(this.value("extra_rinse")?.state || 0);
    if (rinses && (running || ended)) chips.push(this.chip("mdi:water-plus", `Extra Rinse +${rinses}`));
    for (const [name, label, icon] of OPTIONS) {
      if (this.on(name) && (running || ended)) chips.push(this.chip(icon, label));
    }
    this._chips = chips;
    this.fit();
  }

  fit() {
    const row = this._chips && this.$(".chips");
    if (!row?.clientWidth) return; // not on the page yet: the ResizeObserver calls again
    // a long status ("Dispensing detergent") gets smaller letters; its line keeps its height
    const status = this.$(".status"), words = status.firstChild;
    words.style.fontSize = "";
    for (let size = 95; size >= 55 && words.offsetWidth > status.clientWidth; size -= 5) words.style.fontSize = `${size}%`;
    const shown = [...this._chips];
    row.replaceChildren(...shown);
    while (shown.length > 1 && row.scrollWidth > row.clientWidth) {
      shown.pop();
      const hidden = this._chips.slice(shown.length);
      const more = document.createElement("span");
      more.className = "chip more";
      more.textContent = `+${hidden.length}`;
      more.title = hidden.map((c) => c.textContent).join(", ");
      row.replaceChildren(...shown, more);
    }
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
        { name: "finish", selector: { select: { mode: "dropdown", options: [{ value: "black", label: "Black steel" }, { value: "white", label: "White" }] } } },
        { name: "picture_only", selector: { boolean: {} } },
        { name: "prefix", selector: { text: {} } },
        { name: "name", selector: { text: {} } },
      ],
      computeLabel: ({ name }) => ({ kind: "Machine", finish: "Colour", picture_only: "Picture only", prefix: "Entity prefix", name: "Name on the card" })[name],
      computeHelper: ({ name }) => ({
        picture_only: "The machine alone, without the words and without a card around it",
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
