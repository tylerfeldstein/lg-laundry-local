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
    let said = ""; app.on("error", failed);
    setTimeout(() => { failed(new Error("Chrome doesn't start")); if (!said.includes("ws://")) app.kill("SIGKILL"); }, 30_000).unref();
    closed.then(() => failed(new Error("Chrome ended")));
    app.stderr.on("data", (text) => { const m = (said += text).match(/ws:\/\/\S+/); if (m) found(m[0]); });
  });
  const socket = new WebSocket(address), waiting = new Map(); let id = 0;
  await new Promise((open) => { socket.onopen = open; });
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const send = (sessionId, method, params = {}) => new Promise((done, failed) => {
    waiting.set(++id, (m) => (m.error ? failed(new Error(`${method}: ${m.error.message}`)) : done(m.result)));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const close = async () => {
    // It doesn't always end when it's told to.
    void send(undefined, "Browser.close").catch(() => {});
    const late = setTimeout(() => app.kill("SIGKILL"), 3000);
    await closed;
    clearTimeout(late); socket.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  };
  return { send, close };
}
