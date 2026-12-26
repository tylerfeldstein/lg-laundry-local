// Takes the pictures of the setup for the guides, in docs/images/setup/. It clicks through the setup with made-up machines
// (setup-tool/tests/pretend.ts), so run it again after a change to the pages:
//
//     cd setup-tool && pnpm install && pnpm build && cd ..
//     node dev/screenshots.mjs           needs Google Chrome (CHROME=/path/to/chrome for another place)
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chrome } from "./chrome.mjs";

const root = join(import.meta.dirname, ".."), out = join(root, "docs/images/setup");
mkdirSync(out, { recursive: true });

// In the page: what a person does, by the words on it.
const HELPERS = `
  window.wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.until = async (find, what) => { for (let i = 0; i < 300; i++) { const x = find(); if (x) return x; await wait(100); } throw new Error("never saw " + what + " in: " + document.querySelector("main")?.innerText.slice(0, 600)); };
  window.by = (selector, text) => [...document.querySelectorAll(selector)].find((e) => e.textContent.includes(text));
  window.press = async (text) => { const b = await until(() => { const x = by("main button", text); return x && !x.disabled && x; }, text); b.click(); await wait(150); };
  window.pick = async (text) => { (await until(() => by("main label", text), text)).click(); await wait(150); };
  window.fill = async (label, value) => {
    const l = await until(() => [...document.querySelectorAll("main label")].find((e) => e.textContent.trim() === label), label), i = document.getElementById(l.htmlFor);
    const [type, event] = i.tagName === "SELECT" ? [HTMLSelectElement, "change"] : [HTMLInputElement, "input"];
    Object.getOwnPropertyDescriptor(type.prototype, "value").set.call(i, value); i.dispatchEvent(new Event(event, { bubbles: true })); await wait(100); };
  window.title = (text) => until(() => document.querySelector("main h1")?.textContent.includes(text), text);
  // From one element to another, as wide as the task.
  window.rows = (first, last) => { const p = document.querySelector("main > div").getBoundingClientRect(), a = first.getBoundingClientRect(), b = last.getBoundingClientRect();
    if (b.bottom <= a.top) throw new Error("these are in the wrong order: " + first.textContent.slice(0, 40) + " / " + last.textContent.slice(0, 40));
    return { getBoundingClientRect: () => new DOMRect(p.left + 16, a.top - 24, p.width - 32, b.bottom - a.top + 48) }; };`;

const servers = [], answers = mkdtempSync(join(tmpdir(), "laundry-pictures-"));

/** One walk through the setup, with its own server and page. */
async function walk(browser, port, pretend, steps) {
  // What is entered is kept there, and must not be there the next time.
  const kept = join(answers, `${port}`);
  mkdirSync(kept);
  const server = spawn(process.execPath, [join(root, "setup-tool/tests/pretend.ts")],
    { env: { ...process.env, PRETEND: pretend, THINQ_PORT: `${port}`, THINQ_KEY: "pictures", THINQ_NO_BROWSER: "1", THINQ_CAPTURES_DIR: kept }, stdio: "ignore" });
  servers.push(server);
  try {
    const { browserContextId } = await browser.send(undefined, "Target.createBrowserContext");
    const { targetId } = await browser.send(undefined, "Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await browser.send(undefined, "Target.attachToTarget", { targetId, flatten: true });
    const send = (method, params) => browser.send(sessionId, method, params);
    await send("Page.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: HELPERS });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "light" }] });
    await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 2, mobile: false });
    const run = async (code) => {
      const { result, exceptionDetails } = await send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async () => { ${code} })()` });
      if (exceptionDetails) throw new Error(`${pretend || "plain"}: ${exceptionDetails.exception?.description}`);
      return result.value;
    };
    const open = async (query = "") => {
      for (let i = 0; i < 50; i++) { if (await fetch(`http://127.0.0.1:${port}/`).catch(() => null)) break; await sleep(100); }
      await send("Page.navigate", { url: `http://127.0.0.1:${port}/${query}#pictures` }); await sleep(700);
    };
    /** `what`: code that gives an element, or [first, last]. Without it, the whole window. `focus`: a list stays open. */
    const shot = async (name, what, room = 0, focus = false) => {
      await run(`${focus ? "" : "document.activeElement?.blur();"} scrollTo(0, 0); await wait(400);`);
      const clip = what
        ? await run(`const e = [${what}].flat().filter(Boolean).map((x) => x.getBoundingClientRect()); const x = Math.min(...e.map((r) => r.left)) - ${room}, y = Math.min(...e.map((r) => r.top)) + scrollY - ${room};
            return { x, y, width: Math.max(...e.map((r) => r.right)) + ${room} - x, height: Math.max(...e.map((r) => r.bottom)) + scrollY + ${room} - y, scale: 1 }`)
        : { x: 0, y: 0, width: 1200, height: 900, scale: 1 };
      const { data } = await send("Page.captureScreenshot", { format: "webp", quality: 86, clip, captureBeyondViewport: true });
      const picture = Buffer.from(data, "base64");
      writeFileSync(join(out, `${name}.webp`), picture);
      console.log(`${name}.webp  ${Math.round(clip.width)}x${Math.round(clip.height)}  ${Math.round(picture.length / 1024)} KB`);
    };
    await open();
    await steps({ run, shot, open, send });
  } finally { server.kill(); }
}

const TASK = `document.querySelector("main > div")`;
const signIn = async ({ run }) => {
  await run(`await pick("Home");`);
  await run(`setTimeout(() => press("Sign in"), 50);`); await sleep(1800);
  await run(`await title("Install");`);
};
const typing = async ({ run, send }, text) => {
  await run(`document.querySelector("main input").focus();`);
  for (const c of text) await send("Input.dispatchKeyEvent", { type: "char", key: c, text: c });
  await run(`await until(() => by("main [role=option]", "${text}"), "the names");`);
};
const byHand = (page) => page.run(`await pick("I copy it myself"); await press("Restart Home Assistant"); await title("is installed"); await press("Continue");`);
const direct = (page) => page.run(`await pick("Home Assistant itself"); await pick("192.168.1.20"); await press("Test it"); await title("connection works");`);

const browser = await chrome();
const end = async () => {
  // One walk that fails leaves the others in the middle.
  for (const server of servers) server.kill();
  await browser.close();
  rmSync(answers, { recursive: true, force: true, maxRetries: 5 });
};
const slow = setTimeout(async () => { console.error("gave up after two minutes"); await end(); process.exit(1); }, 120_000);
try {
  await Promise.all([
    // From start to finish
    walk(browser, 5291, "", async (page) => {
      const { run, shot } = page;
      await run(`await pick("Home");`); await shot("sign-in", TASK);
      await signIn(page);
      await run(`await pick("Marketplace");`); await shot("install", TASK);
      await run(`await press("Install and restart"); await until(() => by("main h2", "Allow it on GitHub"), "GitHub");`); await shot("install-github", TASK);
      await run(`await title("is installed"); await press("Continue"); await pick("Home Assistant itself"); await pick("192.168.1.20");`);
      await shot("connection", `rows(${TASK}.querySelector("h1"), by("main button", "Test it"))`);
      await direct(page); await shot("connection-works", TASK);
      await run(`await press("Continue"); await pick("AdGuard Home"); await fill("User name", "admin"); await fill("Password", "not-a-password");`);
      await shot("window"); await shot("dns", `rows(${TASK}.querySelector("h1"), by("main button", "Check the record"))`); await shot("dns-add", `rows(by("main h2", "In AdGuard Home"), by("main button", "Add the record"))`);
      await run(`await press("Add the record"); await title("DNS record works");`); await shot("dns-works", TASK);
      await run(`await press("Continue"); await fill("Name of your Wi-Fi", "Home Wi-Fi"); await fill("Password", "not-a-password"); await fill("Security", "WPA2_PSK");`); await shot("wifi", TASK);
      await run(`await press("Use this Wi-Fi"); await title("Connect your");`); await shot("setup-mode", `rows(${TASK}.querySelector("h1"), by("main li", "Hold the button"))`);
      await run(`await pick("LGE_");`); await shot("found", `rows(by("main h2", "2. Choose"), by("main button", "Set this machine up"))`);
      await run(`await press("Set this machine up"); await until(() => document.querySelector("main h1").textContent.includes("Waiting for the machine"), "waiting");`); await shot("waiting", TASK);
      await run(`await title("Name your machine"); await fill("Name", "Washer");`); await shot("name", TASK);
      await run(`await press("Add it to Home Assistant"); await title("is connected");`); await shot("machines", TASK);
      await run(`await press("Check its codes"); await title("What Washer reports"); await until(() => document.querySelector("main").innerText.includes("0x7B"), "the course");`);
      await shot("codes", `rows(${TASK}.querySelector("h1"), by("main li button", "Go through the buttons"))`);
      await typing(page, "Bed"); await shot("codes-name", `rows(${TASK}.querySelector("h1"), [...document.querySelectorAll("main [role=option]")].at(-1))`, 0, true);
      await run(`await press("Back to my"); await title("is connected");`);
      await run(`await press("Continue"); await pick("Make a page"); await pick("Show running cycles");`); await shot("finish", TASK);
      await run(`await press("Finish"); await title("complete");`); await shot("complete", TASK);
      await run(`await fill("Phone or tablet", "phone"); await press("Play a sample"); await press("next stage"); await until(() => by("main li", "Rinsing")?.innerText.includes("This is on"), "the next stage");`);
      await shot("sample", `rows(by("main h2", "Try it on"), by("main button", "Finish the cycle"))`);
    }),
    // A model that nobody has added yet, and is read like a similar one
    walk(browser, 5295, "ready,still,new-model", async (page) => {
      const { run, shot } = page;
      const next = async () => { const said = await (await fetch("http://127.0.0.1:5315/press/next/", { method: "POST" })).json(); await sleep(1500); return said.course; };
      // Everything before that is set up already.
      const job = async (name, input = {}) => {
        for (;;) {
          const said = await (await fetch(`http://127.0.0.1:5295/api/${name}`, { method: "POST", headers: { "x-key": "pictures", "Content-Type": "application/json" }, body: JSON.stringify(input) })).json();
          if (!said.message?.startsWith("Something else")) return said;
          await sleep(100);
        }
      };
      await fetch((await job("sign-in", { url: "http://192.168.1.20:8123" })).go, { redirect: "manual" });
      await job("connection", { own: "192.168.1.20", front: "192.168.1.20", brokerAddress: "" }); await job("check"); await job("look");
      await page.open("?step=machines"); await run(`await press("Check its codes"); await title("What Washer reports");`);
      for (let i = 0; i < 2; i++) { const course = await next(); await run(`await until(() => by("main h2, main h3, main p", "${course}"), "${course}"); await press("That’s right");`); await sleep(1500); }
      await run(`await fill("Model on the sticker", "WM4000HWA"); await press("Make the file"); await until(() => by("main a, main button", "Open it on GitHub"), "the steps");`);
      await shot("codes-share", `rows(by("main h2", "Share it with others"), by("main a, main button", "Open it on GitHub"))`);
      await run(`await press("Start the check round");`);
      for (let i = 0; i < 20 && !(await run(`return document.querySelector("main").innerText.includes("The page says Allergiene. Is that right?")`)); i++) await next();
      await shot("codes-check", `rows(${TASK}.querySelector("h1"), by("main button", "Yes"))`);
    }),
    // A reverse proxy that Home Assistant doesn't trust yet, and a broker
    walk(browser, 5292, "docker,untrusted", async (page) => {
      const { run, shot } = page;
      await signIn(page); await byHand(page);
      await run(`await title("Choose what"); await pick("My own MQTT broker"); await fill("Name and port of the broker", "lg-mqtt.home.arpa:8883"); await fill("Address of the broker", "192.168.1.40"); await pick("Nothing yet"); await pick("192.168.1.20");`);
      await shot("broker", `rows(${TASK}.querySelector("h1"), by("main button", "Save and restart"))`);
      await run(`await pick("A reverse proxy"); await fill("Address of the proxy", "192.168.1.30"); await pick("192.168.1.20");`);
      await shot("proxy", `rows(${TASK}.querySelector("h1"), by("main button", "Save and restart"))`);
      await run(`await press("Save and restart"); await until(() => by("main label", "Caddy"), "the proxies"); await pick("NGINX app");`);
      await shot("proxy-settings", `rows(by("main h2", "Set up your proxy"), document.querySelector("main pre"))`);
      await run(`await press("Test it"); await until(() => by("main button", "Trust"), "Trust");`);
      await shot("proxy-trust", `rows(by("main button", "Trust"), by("main p", "answers 400"))`);
    }),
    // A DNS server that is changed by hand, and a record that doesn't arrive
    walk(browser, 5293, "unifi,no-record", async (page) => {
      const { run, shot } = page;
      await signIn(page); await byHand(page); await direct(page);
      await run(`await press("Continue"); await pick("UniFi");`);
      await shot("dns-by-hand", `rows(by("main legend", "Not sure"), [...document.querySelectorAll("main button")].filter((b) => b.textContent.trim() === "Check the record")[1])`);
      await run(`await press("Check the record"); await until(() => by("main h2, main p", "still leads to LG"), "the failure");`);
      await shot("dns-failed", `rows(by("main button", "Check the record"), by("main [role=alert]", "still leads to LG"))`);
    }),
    // The diagrams of the guide
    walk(browser, 5294, "", async (page) => {
      const { run, shot } = page;
      await page.open("?step=guide"); await run(`await title("Connect");`);
      const flow = (n, id) => `document.querySelectorAll("#${id} figure")[${n}].firstElementChild`;
      await shot("diagram-before", flow(0, "how"), 10); await shot("diagram-after", flow(1, "how"), 10);
      await shot("diagram-apart", flow(0, "homes"), 10);
      for (const [name, words] of [["direct", "Port 443 is free"], ["docker", "Docker, with"], ["app", "Mosquitto app"], ["proxy", "A reverse proxy has"], ["broker", "My own MQTT"], ["network", "Machines on a network"]]) {
        await run(`await pick("${words}"); await wait(200);`); await shot(`diagram-${name}`, flow(1, "homes"), 10);
      }
      await shot("diagram-machine", flow(0, "machine"), 10);
    }),
  ]);
} finally {
  clearTimeout(slow);
  await end();
}
