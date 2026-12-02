const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");

const { createControlPanel } = require("../control-panel/server.js");

const FIXTURE = path.join(__dirname, "fixtures", "fake-service.js");

function freePort() {
  return new Promise((resolve) => {
    const probe = http.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function request(port, method, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method, path: urlPath, headers: { Host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const action = (port, urlPath) => request(port, "POST", urlPath, { "X-Control-Panel": "1" });

async function waitForState(port, id, wanted, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { body } = await request(port, "GET", "/api/services");
    const service = body.find((entry) => entry.id === id);
    if (service.state === wanted) return service;
    if (Date.now() > deadline) throw new Error(`${id} stayed ${service.state}, wanted ${wanted}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

let panel;
let panelPort;
let fakePort;
let external;
let externalPort;

before(async () => {
  fakePort = await freePort();
  externalPort = await freePort();
  external = http.createServer((req, res) => res.end("ok"));
  await new Promise((resolve) => external.listen(externalPort, "127.0.0.1", resolve));

  const base = { cwd: __dirname, script: FIXTURE, healthPath: "/health", links: [{ label: "Home", path: "/" }] };
  panel = createControlPanel({
    port: 0,
    services: [
      { ...base, id: "fake", name: "Fake", description: "test", port: fakePort, env: { FAKE_PORT: String(fakePort) } },
      { ...base, id: "taken", name: "Taken", description: "test", port: externalPort, env: { FAKE_PORT: String(externalPort) } },
    ],
  });
  await new Promise((resolve) => panel.server.listen(0, "127.0.0.1", resolve));
  panelPort = panel.server.address().port;
});

after(async () => {
  await panel.stopAll();
  await new Promise((resolve) => panel.server.close(resolve));
  await new Promise((resolve) => external.close(resolve));
});

test("serves the panel page", async () => {
  const res = await new Promise((resolve) => {
    http.get({ host: "127.0.0.1", port: panelPort, path: "/", headers: { Host: `localhost:${panelPort}` } }, (r) => {
      r.resume();
      resolve(r);
    });
  });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["content-type"], /^text\/html/);
});

test("actions need the panel header and a loopback Host", async () => {
  assert.equal((await request(panelPort, "POST", "/api/services/fake/start")).status, 403);
  assert.equal(
    (await request(panelPort, "POST", "/api/services/fake/start", { "X-Control-Panel": "1", Host: `evil.example:${panelPort}` })).status,
    403,
  );
  assert.equal(
    (await request(panelPort, "POST", "/api/services/fake/start", { "X-Control-Panel": "1", Origin: "http://evil.example" })).status,
    403,
  );
  assert.equal((await request(panelPort, "GET", "/api/services", { Host: "attacker.example" })).status, 403);
});

test("starts a service, reports it running with logs, and stops it", async () => {
  await waitForState(panelPort, "fake", "stopped");
  const started = await action(panelPort, "/api/services/fake/start");
  assert.equal(started.status, 200);

  const running = await waitForState(panelPort, "fake", "running");
  assert.ok(running.pid > 0);
  assert.equal(running.links[0].url, `http://localhost:${fakePort}/`);

  const deadline = Date.now() + 5000;
  let logs = [];
  while (!logs.some((entry) => entry.line.includes("fake service ready")) && Date.now() < deadline) {
    logs = (await request(panelPort, "GET", "/api/services/fake/logs?since=0")).body;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(logs.some((entry) => entry.line.includes("fake service ready")), "service output reaches the panel");

  const stopped = await action(panelPort, "/api/services/fake/stop");
  assert.equal(stopped.status, 200);
  const after = await waitForState(panelPort, "fake", "stopped");
  assert.ok(after.lastExit);
});

test("a port answered by another process shows as external and is not started", async () => {
  await waitForState(panelPort, "taken", "external");
  const res = await action(panelPort, "/api/services/taken/start");
  assert.equal(res.status, 409);
  assert.match(res.body.message, /already in use/);
});

test("unknown services and routes return 404", async () => {
  assert.equal((await action(panelPort, "/api/services/nope/start")).status, 404);
  assert.equal((await request(panelPort, "GET", "/nothing-here")).status, 404);
});
