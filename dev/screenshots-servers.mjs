// Takes the guides' pictures of DNS servers, proxies, and Home Assistant, in docs/images/servers/. They are the real programs, in
// the made-up home of dev/servers.py:
//
//     python3 dev/servers.py up
//     node dev/screenshots-servers.mjs [adguard pihole technitium openwrt traefik npm ha]
//     python3 dev/servers.py down
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chrome } from "./chrome.mjs";

const out = join(import.meta.dirname, "../docs/images/servers"), home = join(tmpdir(), "lg-pictures"), LOGIN = "pictures-only";
const NAME = "common.lgthinq.com", HA = "192.168.1.20";
mkdirSync(out, { recursive: true });

// In the page. Home Assistant's elements are in shadow roots, so everything is looked for there too.
const HELPERS = `
  window.wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.all = (selector = "*") => { const found = []; const go = (root) => { for (const e of root.querySelectorAll("*")) { if (e.matches(selector)) found.push(e); if (e.shadowRoot) go(e.shadowRoot); } }; go(document); return found; };
  window.seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  window.named = (text, selector) => all(selector).filter((e) => seen(e) && [e.textContent.trim(), e.getAttribute("aria-label"), e.placeholder, e.label, e.header].includes(text))
    .sort((a, b) => a.getBoundingClientRect().width * a.getBoundingClientRect().height - b.getBoundingClientRect().width * b.getBoundingClientRect().height)[0];
  window.until = async (find, what, seconds = 12) => { for (let i = 0; i < seconds * 10; i++) { const x = find(); if (x) return x; await wait(100); } throw new Error("never saw " + what); };`;

async function page(browser, height = 850) {
  const { browserContextId } = await browser.send(undefined, "Target.createBrowserContext");
  const { targetId } = await browser.send(undefined, "Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await browser.send(undefined, "Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => browser.send(sessionId, method, params);
  await send("Page.enable");
  await send("DOM.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: HELPERS });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "light" }] });
  const size = (width, tall) => send("Emulation.setDeviceMetricsOverride", { width, height: tall, deviceScaleFactor: 2, mobile: false });
  await size(1100, height);
  const run = async (code) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async () => { ${code} })()` });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description);
    return result.value;
  };
  const go = async (url, ms = 1500) => { await send("Page.navigate", { url }); await sleep(ms); };
  const at = async (x, y) => { for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); await sleep(400); };
  /** Clicks what has this text, label or placeholder, like a person: at its place on the screen. */
  const click = async (text, selector = "*") => {
    const [x, y] = await run(`const e = await until(() => named(${JSON.stringify(text)}, ${JSON.stringify(selector)}), ${JSON.stringify(text)});
      e.scrollIntoView({ block: "nearest" }); await wait(250); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];`);
    await at(x, y);
  };
  const type = async (text) => { await send("Input.insertText", { text }); await sleep(150); };
  const key = async (name, code) => { 
    // A page that sends its form on Enter is gone before it answers.
    for (const t of ["keyDown", "keyUp"]) await Promise.race([sleep(1500), send("Input.dispatchKeyEvent", { type: t, key: name, code: name, windowsVirtualKeyCode: code, text: name === "Enter" ? "\r" : undefined })]);
    await sleep(400);
  };
  const enter = () => key("Enter", 13);
  /** `what`: code that gives an element, or several to put a frame around. */
  const shot = async (name, what, room = 0) => {
    const clip = await run(`document.activeElement?.blur?.(); await wait(400); const e = [${what}].flat().filter(Boolean).map((x) => x.getBoundingClientRect()); if (!e.length) throw new Error("nothing to show for ${name}");
      const x = Math.max(0, Math.min(...e.map((r) => r.left)) - ${room}), y = Math.max(0, Math.min(...e.map((r) => r.top)) - ${room});
      return { x, y, width: Math.min(innerWidth, Math.max(...e.map((r) => r.right)) + ${room}) - x, height: Math.min(innerHeight, Math.max(...e.map((r) => r.bottom)) + ${room}) - y, scale: 1 };`);
    const { data } = await send("Page.captureScreenshot", { format: "webp", quality: 88, clip });
    const picture = Buffer.from(data, "base64");
    writeFileSync(join(out, `${name}.webp`), picture);
    console.log(`${name}.webp  ${Math.round(clip.width)}x${Math.round(clip.height)}  ${Math.round(picture.length / 1024)} KB`);
  };
  return { send, run, go, at, click, type, enter, key, shot, size };
}

const SCENES = {
  async adguard({ go, click, type, enter, shot }) {
    await fetch("http://127.0.0.1:18080/control/rewrite/delete", { method: "POST", body: JSON.stringify({ domain: NAME, answer: HA }), headers: { "Content-Type": "application/json", Authorization: `Basic ${btoa(`admin:${LOGIN}`)}` } });
    await go("http://127.0.0.1:18080/");
    await click("Enter username", "input"); await type("admin"); await click("Enter password", "input"); await type(LOGIN); await enter(); await sleep(1000);
    await go("http://127.0.0.1:18080/#dns_rewrites", 1000);
    await click("Add DNS rewrite", "button");
    await click("Enter the domain name or wildcard", "input"); await type(NAME);
    await click("Enter IP address, CNAME record, A, or AAAA", "input"); await type(HA);
    await shot("adguard-home-add", `[named("Add DNS rewrite", "h1,h2,h3,div,span"), named("Cancel", "button"), document.querySelector("#domain"), document.querySelector("#answer")]`, 24);
    await click("Add", "button"); await sleep(900);
    await shot("adguard-home", `[...all().filter((e) => seen(e) && e.textContent.trim() === "DNS rewrites"), named("Add DNS rewrite"), named("Domain"), named("${HA}"), all("button").filter((e) => seen(e) && Math.abs(e.getBoundingClientRect().y - named("${HA}").getBoundingClientRect().y) < 30).at(-1)]`, 24);
  },
  async pihole({ go, click, type, enter, shot, run }) {
    await go("http://127.0.0.1:18081/admin/login");
    await click("Password", "input"); await type(LOGIN); await enter(); await sleep(1200);
    await go("http://127.0.0.1:18081/admin/settings/dnsrecords", 1800);
    const card = `document.querySelector("#customdns-table, table").closest(".box")`;
    await run(`document.querySelector(".btn-danger")?.click(); await wait(1200);`);
    await run(`const t = ${card}; t.querySelector('input[placeholder="Domain"]').focus();`); await type(NAME);
    await run(`${card}.querySelector('input[placeholder="Associated IP"]').focus();`); await type(HA);
    await shot("pi-hole-add", `[${card}.querySelector("table"), ${card}.querySelector("h3")]`, 5);
    await run(`${card}.querySelector("tfoot button, button.btn-success").click(); await wait(1500);`);
    await shot("pi-hole", `[${card}.querySelector("table"), ${card}.querySelector("h3")]`, 5);
  },
  async technitium({ go, click, type, shot, run }) {
    await go("http://127.0.0.1:18082/");
    await click("username", "input"); await type("admin"); await click("password", "input"); await type(LOGIN); await click("Login", "button"); await sleep(1500);
    await run(`[...document.querySelectorAll("a")].find((a) => a.textContent.trim() === "Zones").click(); await wait(700);`);
    await click("Add Zone", "button"); await sleep(900);
    await click("example.com or 192.168.0.0/24 or 2001:db8::/64", "input"); await type(NAME);
    await run(`document.querySelector("#btnAddZone").click(); await wait(1200);`);
    await click("Add Record", "button"); await sleep(900);
    await run(`const set = (e, v) => { e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); };
      set(document.querySelector("#txtAddEditRecordName"), "@"); set(document.querySelector("#txtAddEditRecordTtl"), "300"); set(document.querySelector("#txtAddEditRecordDataValue"), "${HA}");`);
    await shot("technitium", `document.querySelector("#modalAddEditRecord .modal-content")`);
  },
  async openwrt({ go, type, enter, shot, run }) {
    await go("http://127.0.0.1:18083/", 2500);
    await run(`document.querySelector("input[type=password]").focus();`); await type(LOGIN); await enter(); await sleep(2500);
    await go("http://127.0.0.1:18083/cgi-bin/luci/admin/network/dns", 1500);
    await run(`const i = await until(() => all("input").find((e) => seen(e) && e.placeholder.startsWith("/router.local")), "Addresses"); i.focus();`);
    await type(`/${NAME}/${HA}`); await enter();
    await shot("openwrt", `[document.querySelector("header"), document.querySelector(".cbi-tabmenu"), all("label").find((e) => seen(e) && e.textContent.trim() === "Addresses").closest(".cbi-value")]`, 8);
  },
  async traefik({ go, click, shot }) {
    await go("http://127.0.0.1:18084/dashboard/#/http/routers", 2500);
    await click("lg-laundry@file"); await sleep(1200);
    await shot("traefik", `[named("lg-laundry@file", "h1,h2"), named("Entrypoints"), named("HTTP Router").parentElement, named("Passthrough").parentElement.parentElement, named("lg-laundry", "a").closest("div").parentElement]`, 24);
  },
  async npm({ send, go, click, type, key, enter, shot, run }) {
    await go("http://127.0.0.1:18085/", 2000);
    await click("Email address", "input"); await type("alex@example.com"); await click("Password", "input"); await type(LOGIN); await enter(); await sleep(1500);
    await go("http://127.0.0.1:18085/certificates", 1500);
    await click("Add Certificate", "button"); await click("Custom Certificate"); await sleep(500);
    const files = async (selector, path) => { const { root } = await send("DOM.getDocument"); const { nodeIds } = await send("DOM.querySelectorAll", { nodeId: root.nodeId, selector }); await send("DOM.setFileInputFiles", { nodeId: nodeIds[path[1]], files: [path[0]] }); };
    await run(`document.querySelector(".modal input:not([type=file])").focus();`); await type("LG Laundry");
    await files(".modal input[type=file]", [join(home, "servers/server.key"), 0]); await files(".modal input[type=file]", [join(home, "servers/server.crt"), 1]);
    await shot("nginx-proxy-manager-certificate", `document.querySelector(".modal-content")`);
    await click("Save", "button"); await sleep(1500);
    await go("http://127.0.0.1:18085/nginx/proxy", 1500);
    await click("Add Proxy Host", "button"); await sleep(500);
    await run(`document.querySelector(".modal input").focus();`); await type(NAME); await enter();
    await click("example.com", "input"); await type(HA); await click("eg: 8081", "input"); await type("8123");
    await shot("nginx-proxy-manager", `document.querySelector(".modal-content")`);
    await click("SSL", "a"); await sleep(300);
    await run(`document.querySelector(".modal .tab-pane.active input, .modal .active.show input").focus();`); await key("ArrowDown", 40);
    await run(`const o = [...document.querySelectorAll(".modal [role=option], .modal [class*=option]")].find((e) => e.textContent.includes("LG Laundry")); if (!o) throw new Error("no certificate to choose"); o.click(); await wait(300);`);
    await shot("nginx-proxy-manager-ssl", `document.querySelector(".modal-content")`);
    await click("Save", "button"); await sleep(1500);
  },
  async ha({ go, click, type, shot, run, size, at }) {
    const url = "http://127.0.0.1:18123", tokens = { ...JSON.parse(readFileSync(join(home, "tokens.json"))), hassUrl: url, clientId: `${url}/`, expires: Date.now() + 1.2e6 };
    await go(`${url}/manifest.json`, 500);
    await run(`localStorage.setItem("hassTokens", ${JSON.stringify(JSON.stringify(tokens))}); localStorage.setItem("dockedSidebar", '"always_hidden"');`);
    await go(`${url}/config/integrations/integration/lg_laundry`, 3000);
    // The machines need a moment until they have reported, and the page reads their entities once.
    await run(`const { conn } = await window.hassConnection; for (let i = 0; i < 60; i++) { const s = await conn.sendMessagePromise({ type: "get_states" }); if (["sensor.washer_course", "sensor.dryer_course"].every((id) => s.some((e) => e.entity_id === id && e.state !== "unknown"))) return; await wait(1000); } throw new Error("the machines never reported");`);
    await go(`${url}/config/integrations/integration/lg_laundry`, 3000);
    await shot("integration", `[named("LG Laundry (local)"), all("img").find((e) => seen(e) && /lg_laundry/.test(e.src)), named("Dryer"), named("Hubs"), named("Add hub"), { getBoundingClientRect: () => { const r = named("Washer").getBoundingClientRect(); return new DOMRect(r.x, r.y, r.width, r.height + 22); } }]`, 24);
    const [x, y] = await run(`const r = all("ha-icon-button").filter((e) => seen(e) && e.label === "Menu")[1].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];`);
    await at(x, y); await sleep(600);
    await shot("diagnostics", `[named("LG Laundry (local)"), all("img").find((e) => seen(e) && /lg_laundry/.test(e.src)), named("Delete"), named("Dryer").closest("ha-card") ?? named("Dryer"), all("ha-icon-button").filter((e) => seen(e) && e.label === "Menu")[1], named("Hubs")]`, 24);

    await size(1000, 1750);
    await go(url + await run(`const { conn } = await window.hassConnection; const d = await conn.sendMessagePromise({ type: "config/device_registry/list" }); return "/config/devices/device/" + d.find((x) => (x.name_by_user || x.name) === "Washer" && x.manufacturer === "LG").id;`), 3000);
    await shot("device", `all("ha-card").filter(seen)`, 8);

    await size(1000, 1500); await go(`${url}/config/mqtt`, 2500);
    await click("Topic to subscribe to"); await type("$aws/rules/#"); await click("Start listening"); await sleep(700);
    await run(`const c = all("ha-card").find((e) => seen(e) && e.header === "Listen to a topic"); await until(() => all().filter((e) => /^Message \\d+ received/.test(e.textContent.trim()) && seen(e)).length >= 1, "a message", 40); c.scrollIntoView();`);
    await sleep(500);
    await shot("mqtt-listen", `all("ha-card").find((e) => seen(e) && e.header === "Listen to a topic")`, 12);

    await size(1000, 1900); await go(`${url}/config/network`, 2500);
    await click("Reverse proxy"); await sleep(600);
    const [sx, sy] = await run(`const r = all("ha-switch").filter(seen).find((e) => /Forwarded/.test(e.textContent + e.label)).getBoundingClientRect(); return [r.right - 24, r.y + r.height / 2];`);
    await at(sx, sy); await click("Add Trusted proxies"); await sleep(400);
    await run(`(await until(() => all("input").find((e) => seen(e) && !e.value && e.type !== "checkbox" && e.getBoundingClientRect().y > ${sy}), "the new proxy")).focus();`); await type("192.168.1.30");
    await shot("reverse-proxy", `all("ha-card").find((e) => seen(e) && e.header === "HTTP server")`, 12);

    await size(1000, 850);
    await run(`await window.hassConnection.then(async ({ conn }) => {
      await conn.sendMessagePromise({ type: "lovelace/dashboards/create", url_path: "my-home", title: "Home", mode: "storage" }).catch(() => {});
      await conn.sendMessagePromise({ type: "lovelace/config/save", url_path: "my-home", config: { views: [{ type: "sections", title: "Home", sections: [{ type: "grid", cards: [] }] }] } }); });`);
    await go(`${url}/my-home/0?edit=1`, 2500);
    await click("Add card", "button"); await click("By card"); await sleep(600);
    await run(`(await until(() => all("input").filter(seen).at(-1), "the search")).focus();`); await type("laundry"); await sleep(1500);
    await shot("add-card", `document.documentElement`);
  },
};

const browser = await chrome();
const slow = setTimeout(() => { console.error("gave up after 100 seconds"); process.exit(1); }, 100_000);
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SCENES);
await Promise.all(wanted.map(async (name) => {
  const tab = await page(browser);
  try { await SCENES[name](tab); } catch (error) { if (process.env.DEBUG) writeFileSync(`${process.env.DEBUG}/${name}.png`, Buffer.from((await tab.send("Page.captureScreenshot", { format: "png" })).data, "base64")); console.error(`${name}: ${error.message}`); process.exitCode = 1; }
}));
clearTimeout(slow);
await browser.close();
