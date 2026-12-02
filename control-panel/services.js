/**
 * Services the control panel can launch. Each runs as a child process of the
 * panel (node <script>), on the port it is configured for in .env.
 */
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

const ROOT = path.resolve(__dirname, "..");

function readEnv() {
  try {
    return dotenv.parse(fs.readFileSync(path.join(ROOT, ".env")));
  } catch {
    return {};
  }
}

function defaultServices(env = { ...readEnv(), ...process.env }) {
  const transitPort = Number(env.PORT || 8282);
  const clientsPort = Number(env.CLIENT_PORT || 8484);

  return [
    {
      id: "transit",
      name: "Transit server",
      description: "Feeds → RET commands → WebSocket. Serves the dashboard and display.",
      cwd: ROOT,
      script: "server/server.js",
      port: transitPort,
      healthPath: "/api/status",
      env: { PORT: String(transitPort) },
      links: [
        { label: "Dashboard", path: "/" },
        { label: "Display", path: "/content/" },
        { label: "Status JSON", path: "/api/status" },
      ],
    },
    {
      id: "clients",
      name: "Client pages",
      description: "Static server for the standalone clients (v1, v2, v3).",
      cwd: ROOT,
      script: "clients/server.js",
      port: clientsPort,
      healthPath: "/healthz",
      env: { CLIENT_PORT: String(clientsPort) },
      links: [
        { label: "Client index", path: "/" },
        { label: "v1 inspector", path: "/v1/?server=local" },
        { label: "v2 images", path: "/v2/?server=local" },
        { label: "v3 videos", path: "/v3/?server=local" },
      ],
    },
  ];
}

module.exports = { defaultServices, ROOT };
