/**
 * Static server for the standalone clients (v1 inspector, v2 images, v3 videos).
 *
 *   node clients/server.js            # http://localhost:8484
 *   CLIENT_PORT=9000 node clients/server.js
 *
 * No dependencies. Serves the client folders (v1, v2, …) plus the shared
 * server-selection script (shared/, at /shared/ so the pages' relative path works
 * here, from disk and behind the transit server's /clients/ proxy). Never serves
 * dot-folders such as .ref (design sources) or this folder's own files. Links and
 * redirects are relative, so the pages also work under a path prefix. Supports
 * HTTP Range for video and lists the clients at /.
 */
const fs = require("fs");
const http = require("http");
const path = require("path");

const DEFAULT_PORT = 8484;
const SHARED_PREFIX = "/shared/";
const SHARED_DIR = path.join(__dirname, "..", "shared");
// Only the client folders are public: v1, v2, v3, …
const CLIENT_FOLDER = /^v\d+$/;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

const CLIENTS = [
  { folder: "v1", title: "v1 · Inspector", text: "Connect by hand and see the latest raw message." },
  { folder: "v2", title: "v2 · Images", text: "Full-screen image per state." },
  { folder: "v3", title: "v3 · Videos", text: "Full-screen looping video per state (1080×1920)." },
];

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function indexPage() {
  const rows = CLIENTS.map(
    ({ folder, title, text }) => `
      <li>
        <h2>${escapeHtml(title)}</h2>
        <p>${escapeHtml(text)}</p>
        <p class="links">
          <a href="${folder}/">Default</a>
          <a href="${folder}/?server=local">Local server</a>
          <a href="${folder}/?server=remote">Cloud Run</a>
        </p>
      </li>`,
  ).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Transit clients</title>
<style>
  :root { color-scheme: light dark; --ink: #16303b; --muted: #5a717c; --line: #c9d6db; --bg: #eef3f6; --card: #fff; --accent: #0d6e85; }
  @media (prefers-color-scheme: dark) { :root { --ink: #e6eef2; --muted: #9fb3bd; --line: #2d4450; --bg: #0f1a20; --card: #16242c; --accent: #5cc6de; } }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.45 "Segoe UI", system-ui, sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 1.25rem 1rem 2rem; }
  h1 { margin: 0 0 0.25rem; font-size: 1.4rem; }
  .sub { margin: 0 0 1rem; color: var(--muted); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.75rem; }
  li { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 0.85rem 1rem; }
  h2 { margin: 0 0 0.2rem; font-size: 1.05rem; }
  p { margin: 0.2rem 0; color: var(--muted); }
  .links { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.55rem; }
  .links a { color: var(--accent); border: 1px solid var(--line); border-radius: 8px; padding: 0.3rem 0.7rem; text-decoration: none; }
  .links a:hover { border-color: var(--accent); }
</style>
</head>
<body>
<main>
  <h1>Transit clients</h1>
  <p class="sub">Each client connects to a transit server's <code>/content</code> channel. "Default" picks the local server when this page runs on localhost, otherwise Cloud Run.</p>
  <ul>${rows}</ul>
</main>
</body>
</html>`;
}

/** Map a URL path to a file under root, or null when it escapes root or touches a dot-segment. */
function resolveFile(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const segments = decoded.split(/[\\/]+/).filter(Boolean);
  if (segments.some((segment) => segment.startsWith(".") || segment.includes("\0"))) {
    return null;
  }
  const filePath = path.resolve(root, ...segments);
  const relative = path.relative(root, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  return filePath;
}

function sendText(res, status, text, headers = {}) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...headers });
  res.end(text);
}

/** Parse a single "bytes=start-end" range; returns null for no/unsupported range, false when unsatisfiable. */
function parseRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return null;
  let start;
  let end;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (suffix === 0) return false;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start >= size || start > end) return false;
  return { start, end };
}

function createClientServer({ root = __dirname, sharedDir = SHARED_DIR } = {}) {
  const rootDir = path.resolve(root);
  const sharedRoot = path.resolve(sharedDir);

  return http.createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendText(res, 405, "Method not allowed", { Allow: "GET, HEAD" });
      return;
    }

    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/healthz") {
      sendText(res, 200, "ok", { "Cache-Control": "no-store" });
      return;
    }
    if (url.pathname === "/") {
      res.writeHead(200, { "Content-Type": MIME_TYPES[".html"], "Cache-Control": "no-cache" });
      res.end(req.method === "HEAD" ? undefined : indexPage());
      return;
    }

    const isShared = url.pathname.startsWith(SHARED_PREFIX);
    const topFolder = url.pathname.split("/").filter(Boolean)[0] || "";
    if (!isShared && !CLIENT_FOLDER.test(topFolder)) {
      sendText(res, 404, "Not found");
      return;
    }
    const filePath = isShared
      ? resolveFile(sharedRoot, url.pathname.slice(SHARED_PREFIX.length))
      : resolveFile(rootDir, url.pathname);
    if (!filePath) {
      sendText(res, 404, "Not found");
      return;
    }

    fs.stat(filePath, (statError, stats) => {
      if (statError) {
        sendText(res, 404, "Not found");
        return;
      }
      if (stats.isDirectory()) {
        if (!url.pathname.endsWith("/")) {
          // Relative, so it also works behind a path prefix such as /clients/.
          res.writeHead(301, { Location: `${path.posix.basename(url.pathname)}/${url.search}` });
          res.end();
          return;
        }
        const indexFile = path.join(filePath, "index.html");
        fs.stat(indexFile, (indexError, indexStats) => {
          if (indexError || !indexStats.isFile()) {
            sendText(res, 404, "Not found");
            return;
          }
          sendFile(req, res, indexFile, indexStats);
        });
        return;
      }
      if (!stats.isFile()) {
        sendText(res, 404, "Not found");
        return;
      }
      sendFile(req, res, filePath, stats);
    });
  });
}

function sendFile(req, res, filePath, stats) {
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME_TYPES[ext] || "application/octet-stream";
  const isMedia = type.startsWith("video/") || type.startsWith("image/");
  const headers = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Last-Modified": stats.mtime.toUTCString(),
    // Code changes often while testing; media is large and stable.
    "Cache-Control": isMedia ? "public, max-age=3600" : "no-cache",
  };

  const range = parseRange(req.headers.range, stats.size);
  if (range === false) {
    sendText(res, 416, "Range not satisfiable", { "Content-Range": `bytes */${stats.size}` });
    return;
  }

  const start = range ? range.start : 0;
  const end = range ? range.end : stats.size - 1;
  headers["Content-Length"] = stats.size === 0 ? 0 : end - start + 1;
  if (range) {
    headers["Content-Range"] = `bytes ${start}-${end}/${stats.size}`;
  }
  res.writeHead(range ? 206 : 200, headers);

  if (req.method === "HEAD" || stats.size === 0) {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath, { start, end });
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

if (require.main === module) {
  const port = Number(process.env.CLIENT_PORT || DEFAULT_PORT);
  createClientServer().listen(port, () => {
    console.log(`[clients] Serving ${__dirname} on http://localhost:${port}`);
  });
}

module.exports = { createClientServer, resolveFile, parseRange, DEFAULT_PORT };
