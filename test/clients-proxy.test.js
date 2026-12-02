const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");

const { createClientsProxy } = require("../server/clients-proxy.js");

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

function request(port, method, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on("error", reject);
    req.end();
  });
}

let upstream;
let upstreamPort;
let app;
let appPort;
let deadApp;
let deadPort;
const seen = [];

before(async () => {
  // Stands in for the client pages server (the sidecar).
  upstream = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, range: req.headers.range, prefix: req.headers["x-forwarded-prefix"] });
    if (req.headers.range) {
      res.writeHead(206, { "Content-Range": "bytes 0-1/10", "Content-Type": "video/mp4" });
      res.end("ab");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain", Connection: "keep-alive" });
    res.end(`upstream saw ${req.url}`);
  });
  upstreamPort = await listen(upstream);

  const proxyApp = express();
  proxyApp.use("/clients", createClientsProxy({ upstream: `http://127.0.0.1:${upstreamPort}` }));
  app = http.createServer(proxyApp);
  appPort = await listen(app);

  // Upstream port that nothing listens on: the sidecar is down.
  const closed = http.createServer();
  const closedPort = await listen(closed);
  await new Promise((resolve) => closed.close(resolve));
  const deadProxyApp = express();
  deadProxyApp.use("/clients", createClientsProxy({ upstream: `http://127.0.0.1:${closedPort}` }));
  deadApp = http.createServer(deadProxyApp);
  deadPort = await listen(deadApp);
});

after(async () => {
  await Promise.all([upstream, app, deadApp].map((server) => new Promise((resolve) => server.close(resolve))));
});

test("forwards /clients/* with the prefix removed", async () => {
  const res = await request(appPort, "GET", "/clients/v3/app.js?server=local");
  assert.equal(res.status, 200);
  assert.equal(res.body, "upstream saw /v3/app.js?server=local");
  assert.equal(seen.at(-1).prefix, "/clients");
});

test("passes byte ranges through for video seeking", async () => {
  const res = await request(appPort, "GET", "/clients/v3/videos/a.mp4", { Range: "bytes=0-1" });
  assert.equal(res.status, 206);
  assert.equal(res.headers["content-range"], "bytes 0-1/10");
  assert.equal(seen.at(-1).range, "bytes=0-1");
});

test("redirects /clients to /clients/ so relative links resolve", async () => {
  const res = await request(appPort, "GET", "/clients?server=remote");
  assert.equal(res.status, 301);
  assert.equal(res.headers.location, "/clients/?server=remote");
});

test("only GET and HEAD are relayed", async () => {
  const before = seen.length;
  const res = await request(appPort, "POST", "/clients/v1/");
  assert.equal(res.status, 405);
  assert.equal(seen.length, before, "nothing reached the upstream");
});

test("answers 502 when the client pages server is not running", async () => {
  const res = await request(deadPort, "GET", "/clients/v1/");
  assert.equal(res.status, 502);
  assert.match(res.body, /not available/);
});
