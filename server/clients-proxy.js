/**
 * Forwards /clients/* to the client pages server (clients/server.js).
 *
 * On Cloud Run the client pages server runs as a sidecar in the same instance,
 * reachable only on localhost; this server is the ingress container, so it relays
 * those requests. Locally it reaches the client server started by the control panel.
 *
 *   CLIENTS_UPSTREAM=http://127.0.0.1:8484   (default)
 */
const http = require("http");

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function withoutHopByHop(headers) {
  const result = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!HOP_BY_HOP.has(name.toLowerCase())) result[name] = value;
  }
  return result;
}

/** Express middleware; mount with app.use("/clients", createClientsProxy()). */
function createClientsProxy({
  upstream = process.env.CLIENTS_UPSTREAM || "http://127.0.0.1:8484",
  mountPath = "/clients",
  timeoutMs = 15000,
} = {}) {
  const target = new URL(upstream);

  return function clientsProxy(req, res) {
    // "/clients" without the slash: redirect so the pages' relative links resolve.
    const [originalPath, query = ""] = String(req.originalUrl || req.url).split("?");
    if (originalPath === mountPath) {
      res.writeHead(301, { Location: `${mountPath}/${query ? `?${query}` : ""}` });
      res.end();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method not allowed");
      return;
    }

    const upstreamReq = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        method: req.method,
        path: req.url, // already relative to the mount path
        headers: { ...withoutHopByHop(req.headers), host: target.host, "x-forwarded-prefix": mountPath },
        timeout: timeoutMs,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode, withoutHopByHop(upstreamRes.headers));
        upstreamRes.pipe(res);
      },
    );

    upstreamReq.on("timeout", () => upstreamReq.destroy(new Error("upstream timeout")));
    upstreamReq.on("error", () => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end("Client pages are not available right now (client pages server not running).");
    });
    // A viewer seeking a video drops the old request; stop the upstream read too.
    res.on("close", () => upstreamReq.destroy());
    upstreamReq.end();
  };
}

module.exports = { createClientsProxy };
