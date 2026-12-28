// Makes the still pictures from the card's own drawing: frontend/washer.png and dryer.png (for notifications), the icon, and
// what the setup app shows: the machines (setup-tool/ui/pictures/washer-*.webp, dryer-*.webp) and whole cards (card-*.webp).
//
//     node dev/pictures.mjs           needs Node 22 or newer and Google Chrome (CHROME=/path/to/chrome for another place)
//
// frontend/washer.svg and dryer.svg, which the card shows in browsers without WebGL 2, are drawn by hand to look the same.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";

const root = join(import.meta.dirname, ".."), ours = "custom_components/lg_laundry";
const PICTURES = [ // file, size, kind, state
  [`${ours}/frontend/washer.png`, 480, "washer", "done"],
  [`${ours}/frontend/dryer.png`, 480, "dryer", "done"],
  [`${ours}/brand/icon.png`, 256, "washer", "washing"],
  [`${ours}/brand/icon@2x.png`, 512, "washer", "washing"],
];

const MACHINES = [["washer", "washing"], ["dryer", "drying"]].flatMap(([kind, state]) => ["black", "white"].map((finish) => ({ kind, state, finish })));
const CARDS = [["washer", "washing"], ["dryer", "drying"]].flatMap(([kind, state]) => ["light", "dark"].map((theme) => ({ kind, state, theme })));

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml" };
const server = createServer((request, reply) => {
  try {
    const path = normalize(new URL(request.url, "http://x").pathname), file = readFileSync(join(root, path));
    reply.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream" }).end(file);
  } catch { reply.writeHead(404).end(); }
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));

const profile = mkdtempSync(join(tmpdir(), "laundry-pictures-"));
const chrome = spawn(process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const closed = new Promise((done) => chrome.on("close", done));
const slow = setTimeout(() => { console.error("gave up after a minute"); chrome.kill("SIGKILL"); process.exit(1); }, 60000);
try {
  const address = await new Promise((found, failed) => {
    let said = ""; chrome.on("error", failed); closed.then(() => failed(new Error("Chrome ended")));
    chrome.stderr.on("data", (text) => { const m = (said += text).match(/ws:\/\/\S+/); if (m) found(m[0]); });
  });
  const socket = new WebSocket(address), waiting = new Map(); let id = 0, sessionId;
  await new Promise((open) => { socket.onopen = open; });
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m.result); waiting.delete(m.id); };
  const send = (method, params = {}) => new Promise((done) => { waiting.set(++id, done); socket.send(JSON.stringify({ id, method, params, sessionId })); });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }));
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }); // one still picture
  await send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 1000, deviceScaleFactor: 2, mobile: false });
  for (const [file, size, kind, state] of PICTURES) {
    await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/dev/states.html?picture=1&width=250&kind=${kind}&state=${state}` });
    const { result, exceptionDetails } = await send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async () => {
      let from; while (!(from = window.cards?.[0]?.shadowRoot?.querySelector(".art canvas")) || from.width < 389) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 500));
      const to = Object.assign(document.createElement("canvas"), { width: ${size}, height: ${size} }), g = to.getContext("2d"), w = ${size} * from.width / from.height;
      g.imageSmoothingQuality = "high"; g.drawImage(from, (${size} - w) / 2, 0, w, ${size});
      return to.toDataURL("image/png").split(",")[1]; })()` });
    if (!result?.value) throw new Error(`${file}: ${exceptionDetails?.exception?.description || "nothing drawn"}`);
    writeFileSync(join(root, file), Buffer.from(result.value, "base64"));
    console.log(file);
  }
  for (const { kind, state, finish } of MACHINES) {
    await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/dev/states.html?picture=1&width=250&kind=${kind}&state=${state}&finish=${finish}` });
    const { result } = await send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async () => {
      let from; while (!(from = window.cards?.[0]?.shadowRoot?.querySelector(".art canvas")) || from.width < 389) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 500));
      const to = Object.assign(document.createElement("canvas"), { width: 480, height: 632 }), g = to.getContext("2d");
      g.imageSmoothingQuality = "high"; g.drawImage(from, 0, 0, 480, 632);
      return to.toDataURL("image/webp", 0.88).split(",")[1]; })()` });
    const file = `setup-tool/ui/pictures/${kind}-${finish}.webp`;
    writeFileSync(join(root, file), Buffer.from(result.value, "base64"));
    console.log(file);
  }
  for (const { kind, state, theme } of CARDS) {
    await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/dev/states.html?width=390&kind=${kind}&state=${state}&theme=${theme}&finish=${theme === "dark" ? "white" : ""}` });
    const { result } = await send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async () => {
      while (!((window.cards?.[0]?.shadowRoot?.querySelector(".art canvas")?.width ?? 0) > 100)) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 700));
      document.querySelectorAll("figcaption, #heights").forEach((e) => { e.style.visibility = "hidden"; });
      const { x, y, width, height } = window.cards[0].getBoundingClientRect(); return { x: x - 10, y: y - 10, width: width + 20, height: height + 20, scale: 1 }; })()` });
    const { data } = await send("Page.captureScreenshot", { format: "webp", quality: 88, clip: result.value });
    const file = `setup-tool/ui/pictures/card-${kind}-${theme}.webp`;
    writeFileSync(join(root, file), Buffer.from(data, "base64"));
    console.log(file);
  }
} finally {
  clearTimeout(slow); chrome.kill(); server.close(); await closed;
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
