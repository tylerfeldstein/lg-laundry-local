// Records the two cards through a cycle for the README: docs/images/cards-moving.webp, and -dark.webp.
//
//     node dev/moving.mjs [light|dark]     needs Node 22 or newer, Google Chrome (CHROME=/path/to/chrome for another place),
//                                          and img2webp (brew install webp, apt install webp)
//
// The page gets a clock of its own, which goes on by one picture at a time. So the recording is smooth on a slow computer too.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { chrome } from "./chrome.mjs";

const root = join(import.meta.dirname, ".."), RATE = 12, SCALE = 1.5;
const CYCLE = [["washing", "drying"], ["rinsing", "drying"], ["spinning", "cooling"], ["done", "done"]], SECONDS = [3, 2, 3, 2];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml" };

const CLOCK = `(() => {
  let now = 0, id = 0, waiting = new Map();
  performance.now = () => now;
  window.requestAnimationFrame = (f) => (waiting.set(++id, f), id);
  window.cancelAnimationFrame = (i) => waiting.delete(i);
  window.goOn = (ms) => { for (const end = now + ms; now < end - 0.01;) { now += 1000 / 60; const all = waiting; waiting = new Map(); for (const f of all.values()) f(now); } };
})()`;

const server = createServer((request, reply) => {
  try {
    const path = normalize(new URL(request.url, "http://x").pathname), file = readFileSync(join(root, path));
    reply.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream" }).end(file);
  } catch { reply.writeHead(404).end(); }
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const browser = await chrome(), frames = mkdtempSync(join(tmpdir(), "laundry-frames-"));
const slow = setTimeout(() => { console.error("gave up after two minutes"); process.exit(1); }, 120_000);
try {
  for (const theme of process.argv[2] ? [process.argv[2]] : ["light", "dark"]) {
    const { targetId } = await browser.send(undefined, "Target.createTarget", { url: "about:blank" });
    const { sessionId } = await browser.send(undefined, "Target.attachToTarget", { targetId, flatten: true });
    const send = (method, params) => browser.send(sessionId, method, params);
    const run = async (expression) => {
      const { result, exceptionDetails } = await send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    };
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 880, height: 400, deviceScaleFactor: SCALE, mobile: false });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: CLOCK });
    await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/dev/states.html?width=416&state=washing,drying&theme=${theme}` });
    const clip = await run(`(async () => {
      while (!(window.cards?.length === 4)) await new Promise((r) => setTimeout(r, 50));
      const [washer, , , dryer] = window.cards; window.both = [washer, dryer];
      for (const card of window.cards) if (!window.both.includes(card)) card.closest("figure").remove();
      document.querySelectorAll("figcaption").forEach((e) => e.remove());
      document.querySelector("#heights").style.display = "none";
      window.show = (states) => window.both.forEach((card, i) => { card.hass = window.hassFor(["washer", "dryer"][i], states[i]); });
      window.show(${JSON.stringify(CYCLE[0])});
      while (!window.both.every((card) => card.shadowRoot.querySelector(".art canvas")?.width > 100)) { window.goOn(50); await new Promise((r) => setTimeout(r, 50)); }
      for (let i = 0; i < 60; i++) { window.goOn(100); await new Promise((r) => setTimeout(r, 5)); }
      const all = window.both.map((card) => card.getBoundingClientRect()), pad = 8;
      return { x: all[0].x - pad, y: all[0].y - pad, width: all[1].right - all[0].x + 2 * pad, height: all[0].height + 2 * pad, scale: 1 }; })()`);
    const files = [];
    for (const [i, states] of CYCLE.entries()) {
      await run(`window.show(${JSON.stringify(states)})`);
      for (let n = 0; n < SECONDS[i] * RATE; n++) {
        await run(`window.goOn(${1000 / RATE})`);
        const { data } = await send("Page.captureScreenshot", { format: "png", clip });
        files.push(join(frames, `${theme}-${String(files.length).padStart(3, "0")}.png`));
        writeFileSync(files.at(-1), Buffer.from(data, "base64"));
      }
    }
    const to = `docs/images/cards-moving${theme === "dark" ? "-dark" : ""}.webp`;
    execFileSync("img2webp", ["-loop", "0", "-lossy", "-q", "62", "-m", "4", "-d", String(Math.round(1000 / RATE)), ...files, "-o", join(root, to)], { stdio: "ignore" });
    if (process.env.KEEP) for (const n of [10, 40, 80, 115]) writeFileSync(join(process.env.KEEP, `${theme}-${n}.png`), readFileSync(files[n]));
    console.log(to, `${files.length} pictures`, `${Math.round(statSync(join(root, to)).size / 1024)} KB`);
  }
} finally {
  clearTimeout(slow); await browser.close(); server.close(); rmSync(frames, { recursive: true, force: true });
}
