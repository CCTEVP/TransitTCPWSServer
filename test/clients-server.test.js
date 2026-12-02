const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");

const { createClientServer, parseRange } = require("../clients/server.js");

let server;
let base;

function get(urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${base}${urlPath}`, { headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
  });
}

before(async () => {
  server = createClientServer({ root: path.join(__dirname, "..", "clients") });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

test("index lists every client with local and Cloud Run links", async () => {
  const res = await get("/");
  assert.equal(res.status, 200);
  const html = res.body.toString();
  for (const folder of ["v1", "v2", "v3"]) {
    // Relative links, so the index also works behind the /clients/ proxy.
    assert.match(html, new RegExp(`href="${folder}/\\?server=local"`));
    assert.match(html, new RegExp(`href="${folder}/\\?server=remote"`));
  }
});

test("folders redirect to a trailing slash and serve index.html", async () => {
  const redirect = await get("/v3?server=local");
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.location, "v3/?server=local");

  const page = await get("/v3/");
  assert.equal(page.status, 200);
  assert.match(page.headers["content-type"], /^text\/html/);
});

test("scripts get a JavaScript content type", async () => {
  const res = await get("/v3/app.js");
  assert.equal(res.status, 200);
  assert.match(res.headers["content-type"], /^text\/javascript/);
});

test("paths outside clients/ and dot-folders are not served", async () => {
  assert.equal((await get("/../package.json")).status, 404);
  assert.equal((await get("/%2e%2e/package.json")).status, 404);
  assert.equal((await get("/v2/.ref/messages.psd")).status, 404);
  assert.equal((await get("/.gitignore")).status, 404);
  assert.equal((await get("/v3/missing.js")).status, 404);
  // Only the client folders are public, not the server's own files.
  assert.equal((await get("/server.js")).status, 404);
  assert.equal((await get("/README.md")).status, 404);
  assert.equal((await get("/Dockerfile")).status, 404);
});

test("videos support byte ranges", async () => {
  const res = await get("/v3/videos/no-train_1080x1920.mp4", { Range: "bytes=0-99" });
  assert.equal(res.status, 206);
  assert.equal(res.headers["content-type"], "video/mp4");
  assert.equal(res.body.length, 100);
  assert.match(res.headers["content-range"], /^bytes 0-99\/\d+$/);

  const beyond = await get("/v3/videos/no-train_1080x1920.mp4", { Range: "bytes=999999999-" });
  assert.equal(beyond.status, 416);
});

test("parseRange handles suffix, open-ended and invalid ranges", () => {
  assert.deepEqual(parseRange("bytes=-10", 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange("bytes=50-", 100), { start: 50, end: 99 });
  assert.deepEqual(parseRange("bytes=0-1000", 100), { start: 0, end: 99 });
  assert.equal(parseRange("bytes=100-", 100), false);
  assert.equal(parseRange(undefined, 100), null);
  assert.equal(parseRange("items=0-1", 100), null);
});

test("serves the shared server-selection script, but nothing outside clients/ and shared/", async () => {
  const shared = await get("/shared/server-select.js");
  assert.equal(shared.status, 200);
  assert.match(shared.headers["content-type"], /^text\/javascript/);
  assert.match(shared.body.toString(), /TransitServerSelect/);

  assert.equal((await get("/server/public/index.html")).status, 404);
  assert.equal((await get("/shared/../server/server.js")).status, 404);
  assert.equal((await get("/shared/%2e%2e/package.json")).status, 404);
});

test("health check answers ok", async () => {
  const res = await get("/healthz");
  assert.equal(res.status, 200);
  assert.equal(res.body.toString(), "ok");
});
