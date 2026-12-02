/**
 * Control panel: start, stop and watch every local service from one page.
 *
 *   node control-panel/server.js           # http://127.0.0.1:8181
 *   node control-panel/server.js --open    # and open it in the browser
 *   PANEL_PORT=9100 node control-panel/server.js
 *
 * Listens on 127.0.0.1 only. Services run as child processes of the panel and
 * stop when it exits. A service whose port is already answering (for example a
 * server you started yourself) is shown as "external" and left alone.
 */
const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const { defaultServices } = require("./services");

const DEFAULT_PANEL_PORT = 8181;
const LOG_LINES = 400;
const STOP_TIMEOUT_MS = 5000;
const PUBLIC_DIR = path.join(__dirname, "public");
const STATIC_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/panel.js": ["panel.js", "text/javascript; charset=utf-8"],
  "/panel.css": ["panel.css", "text/css; charset=utf-8"],
};

/** GET http://127.0.0.1:<port><path>; resolves true when anything answers below 500. */
function probe(port, probePath, timeoutMs = 800) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: probePath, timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode < 500);
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
  });
}

class ServiceRunner {
  constructor(definition) {
    this.def = definition;
    this.child = null;
    this.startedAt = null;
    this.lastExit = null;
    this.logs = [];
    this.logSeq = 0;
    this.stopping = false;
  }

  log(stream, text) {
    for (const line of String(text).split(/\r?\n/)) {
      if (!line) continue;
      this.logSeq += 1;
      this.logs.push({ seq: this.logSeq, at: new Date().toISOString(), stream, line });
    }
    if (this.logs.length > LOG_LINES) {
      this.logs.splice(0, this.logs.length - LOG_LINES);
    }
  }

  get running() {
    return Boolean(this.child);
  }

  async status() {
    const answering = await probe(this.def.port, this.def.healthPath);
    let state;
    if (this.running) {
      state = this.stopping ? "stopping" : answering ? "running" : "starting";
    } else {
      state = answering ? "external" : "stopped";
    }
    return {
      id: this.def.id,
      name: this.def.name,
      description: this.def.description,
      port: this.def.port,
      state,
      pid: this.child?.pid ?? null,
      startedAt: this.startedAt,
      lastExit: this.lastExit,
      url: `http://localhost:${this.def.port}`,
      links: this.def.links.map((link) => ({ ...link, url: `http://localhost:${this.def.port}${link.path}` })),
      logSeq: this.logSeq,
    };
  }

  async start() {
    if (this.running) {
      return { ok: true, message: "Already running" };
    }
    if (await probe(this.def.port, this.def.healthPath)) {
      return {
        ok: false,
        message: `Port ${this.def.port} is already in use by another process; stop that first.`,
      };
    }
    const child = spawn(process.execPath, [this.def.script, ...(this.def.args || [])], {
      cwd: this.def.cwd,
      env: { ...process.env, ...this.def.env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child = child;
    this.stopping = false;
    this.startedAt = new Date().toISOString();
    this.lastExit = null;
    this.log("panel", `Started ${this.def.script} (pid ${child.pid}) on port ${this.def.port}`);
    child.stdout.on("data", (chunk) => this.log("out", chunk));
    child.stderr.on("data", (chunk) => this.log("err", chunk));
    child.on("error", (error) => this.log("panel", `Failed to start: ${error.message}`));
    child.on("exit", (code, signal) => {
      this.lastExit = { code, signal, at: new Date().toISOString() };
      this.log("panel", `Exited (${signal || `code ${code}`})`);
      if (this.child === child) {
        this.child = null;
        this.startedAt = null;
        this.stopping = false;
      }
    });
    return { ok: true, message: "Starting" };
  }

  stop() {
    const child = this.child;
    if (!child) {
      return Promise.resolve({ ok: true, message: "Not running" });
    }
    this.stopping = true;
    this.log("panel", "Stopping");
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.log("panel", "Did not exit in time; killing");
        child.kill("SIGKILL");
      }, STOP_TIMEOUT_MS);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve({ ok: true, message: "Stopped" });
      });
      child.kill();
    });
  }

  async restart() {
    await this.stop();
    return this.start();
  }

  logsSince(seq) {
    return this.logs.filter((entry) => entry.seq > seq);
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

/**
 * Requests must come from this panel's own page: the Host must be this loopback
 * port (blocks DNS rebinding), and actions need the X-Control-Panel header, which
 * another site's page cannot send without a CORS preflight this server never grants.
 */
function isTrustedRequest(req, port) {
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (!allowedHosts.has(String(req.headers.host || "").toLowerCase())) {
    return false;
  }
  if (req.method !== "POST") {
    return true;
  }
  if (req.headers["x-control-panel"] !== "1") {
    return false;
  }
  const origin = req.headers.origin;
  return !origin || allowedHosts.has(origin.replace(/^https?:\/\//, "").toLowerCase());
}

function createControlPanel({ services = defaultServices(), port = DEFAULT_PANEL_PORT } = {}) {
  const runners = new Map(services.map((definition) => [definition.id, new ServiceRunner(definition)]));
  let listeningPort = port;

  const server = http.createServer(async (req, res) => {
    if (!isTrustedRequest(req, listeningPort)) {
      sendJson(res, 403, { ok: false, message: "Forbidden" });
      return;
    }
    const url = new URL(req.url, "http://localhost");

    if (req.method === "GET" && STATIC_FILES[url.pathname]) {
      const [file, type] = STATIC_FILES[url.pathname];
      fs.readFile(path.join(PUBLIC_DIR, file), (error, data) => {
        if (error) {
          sendJson(res, 500, { ok: false, message: "Panel files missing" });
          return;
        }
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" });
        res.end(data);
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/services") {
      sendJson(res, 200, await Promise.all([...runners.values()].map((runner) => runner.status())));
      return;
    }

    const logsMatch = /^\/api\/services\/([\w-]+)\/logs$/.exec(url.pathname);
    if (req.method === "GET" && logsMatch) {
      const runner = runners.get(logsMatch[1]);
      if (!runner) {
        sendJson(res, 404, { ok: false, message: "Unknown service" });
        return;
      }
      sendJson(res, 200, runner.logsSince(Number(url.searchParams.get("since") || 0)));
      return;
    }

    const actionMatch = /^\/api\/services\/([\w-]+)\/(start|stop|restart)$/.exec(url.pathname);
    if (req.method === "POST" && actionMatch) {
      const runner = runners.get(actionMatch[1]);
      if (!runner) {
        sendJson(res, 404, { ok: false, message: "Unknown service" });
        return;
      }
      const result = await runner[actionMatch[2]]();
      sendJson(res, result.ok ? 200 : 409, result);
      return;
    }

    const allMatch = /^\/api\/all\/(start|stop)$/.exec(url.pathname);
    if (req.method === "POST" && allMatch) {
      const results = {};
      for (const [id, runner] of runners) {
        results[id] = await runner[allMatch[1]]();
      }
      sendJson(res, 200, results);
      return;
    }

    sendJson(res, 404, { ok: false, message: "Not found" });
  });

  const originalListen = server.listen.bind(server);
  server.listen = (...args) => {
    server.once("listening", () => {
      listeningPort = server.address().port;
    });
    return originalListen(...args);
  };

  async function stopAll() {
    await Promise.all([...runners.values()].map((runner) => runner.stop()));
  }

  return { server, runners, stopAll };
}

function openInBrowser(url) {
  const command =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  spawn(command[0], command[1], { stdio: "ignore", detached: true, windowsHide: true }).unref();
}

if (require.main === module) {
  const port = Number(process.env.PANEL_PORT || DEFAULT_PANEL_PORT);
  const panel = createControlPanel({ port });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("[panel] Stopping services…");
    await panel.stopAll();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  panel.server.on("error", (error) => {
    console.error(`[panel] Cannot listen on 127.0.0.1:${port}: ${error.message}`);
    process.exit(1);
  });
  panel.server.listen(port, "127.0.0.1", () => {
    const url = `http://localhost:${port}`;
    console.log(`[panel] Control panel on ${url} (Ctrl+C stops it and every service it started)`);
    if (process.argv.includes("--open")) {
      openInBrowser(url);
    }
  });
}

module.exports = { createControlPanel, isTrustedRequest, probe, DEFAULT_PANEL_PORT };
