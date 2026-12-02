const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// One server-selection script serves the display (same-origin default) and the
// standalone clients (local on localhost / file, Cloud Run otherwise).
const SCRIPT = path.join(__dirname, "..", "shared", "server-select.js");

function resolveFor(href, mode) {
  const url = new URL(href);
  const context = vm.createContext({
    URLSearchParams,
    location: { protocol: url.protocol, host: url.host, hostname: url.hostname, pathname: url.pathname, search: url.search },
  });
  vm.runInContext(fs.readFileSync(SCRIPT, "utf8"), context);
  return context.TransitServerSelect.resolveServerBase(mode);
}

test("same-origin pages default to the server that served them", () => {
  assert.equal(resolveFor("http://localhost:8282/content/", "same-origin"), "ws://localhost:8282");
  assert.equal(resolveFor("https://transit.example.run.app/content/", "same-origin"), "wss://transit.example.run.app");
});

test("standalone pages default to local on localhost or a file, Cloud Run elsewhere", () => {
  assert.equal(resolveFor("http://localhost:8484/v3/", "standalone"), "ws://localhost:8282");
  assert.equal(resolveFor("file:///E:/clients/v3/index.html", "standalone"), "ws://localhost:8282");
  assert.match(resolveFor("https://displays.example.com/v3/", "standalone"), /^wss:\/\/.+\.run\.app$/);
});

test("standalone pages behind the transit server's /clients/ path use that server", () => {
  assert.equal(resolveFor("https://transitproject-1.europe-west1.run.app/clients/v3/", "standalone"), "wss://transitproject-1.europe-west1.run.app");
  assert.equal(resolveFor("http://localhost:8383/clients/v1/", "standalone"), "ws://localhost:8383");
  // Served by the client pages server directly: unchanged (local preset on localhost).
  assert.equal(resolveFor("http://localhost:8484/v3/", "standalone"), "ws://localhost:8282");
});

test("?server=local and ?server=remote pick the presets in either mode", () => {
  for (const mode of ["same-origin", "standalone"]) {
    assert.equal(resolveFor("https://displays.example.com/?server=local", mode), "ws://localhost:8282");
    assert.match(resolveFor("http://localhost:8282/?server=remote", mode), /^wss:\/\/.+\.run\.app$/);
  }
});

test("?server accepts a host, an http(s) URL or a ws(s) URL", () => {
  assert.equal(resolveFor("http://localhost:8282/?server=192.168.1.20:8282", "same-origin"), "ws://192.168.1.20:8282");
  assert.equal(resolveFor("https://a.run.app/?server=b.run.app", "same-origin"), "wss://b.run.app");
  assert.equal(resolveFor("http://localhost:8282/?server=https://b.run.app/", "same-origin"), "wss://b.run.app");
  assert.equal(resolveFor("http://localhost:8282/?server=wss://b.run.app/content", "same-origin"), "wss://b.run.app");
});

test("every page that connects loads the shared script before its app", () => {
  const pages = {
    "server/public/content/transit/v4/index.html": "/shared/server-select.js",
    "clients/v1/index.html": "../../shared/server-select.js",
    "clients/v2/index.html": "../../shared/server-select.js",
    "clients/v3/index.html": "../../shared/server-select.js",
  };
  for (const [page, src] of Object.entries(pages)) {
    const html = fs.readFileSync(path.join(__dirname, "..", page), "utf8");
    const shared = html.indexOf(`src="${src}"`);
    const app = html.search(/src="(\.\/)?app\.js"/);
    assert.ok(shared >= 0, `${page} loads ${src}`);
    assert.ok(shared < app, `${page} loads the shared script before app.js`);
  }
});
