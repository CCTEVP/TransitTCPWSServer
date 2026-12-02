const POLL_MS = 2000;
const STATE_LABELS = {
  running: "Running",
  starting: "Starting…",
  stopping: "Stopping…",
  stopped: "Stopped",
  exited: "Exited",
  external: "Running elsewhere",
};

const servicesEl = document.getElementById("services");
const template = document.getElementById("service-template");
const noticeEl = document.getElementById("notice");
const cards = new Map();
const logCursor = new Map();
let busy = false;

function showNotice(text) {
  noticeEl.textContent = text;
  noticeEl.hidden = !text;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "X-Control-Panel": "1", ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, body };
}

function formatUptime(startedAt) {
  if (!startedAt) return "";
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(startedAt)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function describe(service) {
  const parts = [`Port ${service.port}`];
  if (service.state === "external") {
    parts.push("started outside this panel; it is left alone");
  } else if (service.pid) {
    parts.push(`pid ${service.pid}`, `up ${formatUptime(service.startedAt)}`);
  } else if (service.lastExit) {
    const how = service.lastExit.signal || `code ${service.lastExit.code}`;
    parts.push(`last exit ${how} at ${new Date(service.lastExit.at).toLocaleTimeString()}`);
  }
  return parts.join(" · ");
}

function createCard(service) {
  const node = template.content.firstElementChild.cloneNode(true);
  node.dataset.id = service.id;
  for (const button of node.querySelectorAll("[data-action]")) {
    button.addEventListener("click", () => runAction(service.id, button.dataset.action));
  }
  node.querySelector("details").addEventListener("toggle", (event) => {
    if (event.target.open) refreshLogs(service.id);
  });
  servicesEl.appendChild(node);
  cards.set(service.id, node);
  logCursor.set(service.id, 0);
  return node;
}

function render(service) {
  const card = cards.get(service.id) || createCard(service);
  const field = (name) => card.querySelector(`[data-field="${name}"]`);

  // A stop with a non-zero exit while nobody asked for it reads as "Exited".
  const crashed =
    service.state === "stopped" &&
    service.lastExit &&
    service.lastExit.code !== 0 &&
    service.lastExit.code !== null;
  const state = crashed ? "exited" : service.state;

  field("name").textContent = service.name;
  field("description").textContent = service.description;
  field("meta").textContent = describe(service);
  const pill = field("state");
  pill.textContent = STATE_LABELS[state] || state;
  pill.dataset.state = state;

  const ours = ["running", "starting", "stopping"].includes(service.state);
  card.querySelector('[data-action="start"]').disabled = busy || ours || service.state === "external";
  card.querySelector('[data-action="stop"]').disabled = busy || !ours;
  card.querySelector('[data-action="restart"]').disabled = busy || !ours;

  const reachable = service.state === "running" || service.state === "external";
  const links = field("links");
  links.replaceChildren(
    ...service.links.map((link) => {
      const anchor = document.createElement("a");
      anchor.href = link.url;
      anchor.target = "_blank";
      anchor.rel = "noopener";
      anchor.textContent = link.label;
      if (!reachable) anchor.setAttribute("aria-disabled", "true");
      return anchor;
    }),
  );

  const details = card.querySelector("details");
  if (details.open && service.logSeq > logCursor.get(service.id)) {
    refreshLogs(service.id);
  }
}

async function refreshLogs(id) {
  const card = cards.get(id);
  const pre = card.querySelector('[data-field="logs"]');
  const { ok, body } = await api(`/api/services/${id}/logs?since=${logCursor.get(id)}`);
  if (!ok || !Array.isArray(body) || body.length === 0) return;

  const nearBottom = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 24;
  for (const entry of body) {
    const line = document.createElement("span");
    line.className = entry.stream;
    line.textContent = `${new Date(entry.at).toLocaleTimeString()}  ${entry.line}\n`;
    pre.appendChild(line);
    logCursor.set(id, entry.seq);
  }
  while (pre.childNodes.length > 400) pre.removeChild(pre.firstChild);
  if (nearBottom) pre.scrollTop = pre.scrollHeight;
}

async function refresh() {
  const { ok, body } = await api("/api/services");
  if (!ok) {
    showNotice("The control panel is not responding.");
    return;
  }
  body.forEach(render);
}

async function runAction(id, action) {
  busy = true;
  await refresh();
  const { ok, body } = await api(`/api/services/${id}/${action}`, { method: "POST" });
  showNotice(ok ? "" : body.message || `Could not ${action}.`);
  busy = false;
  await refresh();
}

for (const button of document.querySelectorAll("[data-all]")) {
  button.addEventListener("click", async () => {
    busy = true;
    const { body } = await api(`/api/all/${button.dataset.all}`, { method: "POST" });
    const failed = Object.values(body || {}).filter((result) => result && !result.ok);
    showNotice(failed.map((result) => result.message).join(" "));
    busy = false;
    await refresh();
  });
}

refresh();
setInterval(refresh, POLL_MS);
