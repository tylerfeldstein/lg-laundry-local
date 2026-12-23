// A Chrome without a window, for the scripts that take pictures. CHROME=/path/to/chrome for another place.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function chrome() {
  const profile = mkdtempSync(join(tmpdir(), "laundry-screenshots-"));
  const app = spawn(process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const closed = new Promise((done) => app.on("exit", done));
  const address = await new Promise((found, failed) => {
    let said = ""; app.on("error", failed); closed.then(() => failed(new Error("Chrome ended")));
    app.stderr.on("data", (text) => { const m = (said += text).match(/ws:\/\/\S+/); if (m) found(m[0]); });
  });
  const socket = new WebSocket(address), waiting = new Map(); let id = 0;
  await new Promise((open) => { socket.onopen = open; });
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const send = (sessionId, method, params = {}) => new Promise((done, failed) => {
    waiting.set(++id, (m) => (m.error ? failed(new Error(`${method}: ${m.error.message}`)) : done(m.result)));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return { send, close: async () => { app.kill(); await closed; rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } };
}
