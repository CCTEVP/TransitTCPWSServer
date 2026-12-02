/**
 * Builds the Cloud Run service definition for `gcloud run services replace`:
 * one service, two containers.
 *
 *   transit  ingress container (port 8282): feeds, WebSocket, dashboard, display,
 *            and /clients/* relayed to the sidecar
 *   clients  sidecar (port 8484, localhost only): the standalone client pages
 *
 * Starts from the live service (gcloud run services describe --format=json) so
 * settings made elsewhere (scaling, service account, CPU, memory, ...) are kept;
 * only the container list, start order and request timeout are set here.
 *
 *   node deploy/render-service.js <current.json|missing> <out.json>
 *
 * Environment:
 *   SERVICE, IMAGE_TRANSIT, IMAGE_CLIENTS   required
 *   TRANSIT_ENV_<NAME>=<value>              becomes <NAME> in the transit container
 */
const fs = require("fs");

const TRANSIT_PORT = 8282;
const CLIENTS_PORT = 8484;
// WebSocket clients stay connected; Cloud Run's default request timeout (300 s) would cut them.
const REQUEST_TIMEOUT_SECONDS = 3600;
const SERVER_MANAGED = [/^serving\.knative\.dev\//, /^client\.knative\.dev\//, /^run\.googleapis\.com\/(operation-id|ingress-status|urls|creator|lastModifier)$/];

function keepUserKeys(map = {}) {
  return Object.fromEntries(Object.entries(map).filter(([key]) => !SERVER_MANAGED.some((pattern) => pattern.test(key))));
}

function buildService({ current, service, imageTransit, imageClients, transitEnv }) {
  const spec = current?.spec?.template?.spec || {};
  const previousIngress = (spec.containers || []).find((container) => (container.ports || []).length > 0) || {};
  const templateAnnotations = keepUserKeys(current?.spec?.template?.metadata?.annotations);
  templateAnnotations["run.googleapis.com/container-dependencies"] = JSON.stringify({ transit: ["clients"] });

  const transit = {
    name: "transit",
    image: imageTransit,
    ports: [{ name: previousIngress.ports?.[0]?.name || "http1", containerPort: TRANSIT_PORT }],
    env: [
      ...Object.entries(transitEnv).map(([name, value]) => ({ name, value: String(value) })),
      { name: "CLIENTS_UPSTREAM", value: `http://127.0.0.1:${CLIENTS_PORT}` },
    ],
    ...(previousIngress.resources ? { resources: previousIngress.resources } : {}),
  };
  const clients = {
    name: "clients",
    image: imageClients,
    env: [{ name: "CLIENT_PORT", value: String(CLIENTS_PORT) }],
    startupProbe: {
      httpGet: { path: "/healthz", port: CLIENTS_PORT },
      periodSeconds: 2,
      timeoutSeconds: 1,
      failureThreshold: 15,
    },
  };

  const templateSpec = { ...spec, containers: [transit, clients] };
  templateSpec.timeoutSeconds = Math.max(Number(spec.timeoutSeconds) || 0, REQUEST_TIMEOUT_SECONDS);

  return {
    apiVersion: "serving.knative.dev/v1",
    kind: "Service",
    metadata: {
      name: service,
      ...(current?.metadata?.labels ? { labels: keepUserKeys(current.metadata.labels) } : {}),
      annotations: keepUserKeys(current?.metadata?.annotations),
    },
    spec: {
      template: {
        metadata: {
          ...(current?.spec?.template?.metadata?.labels ? { labels: keepUserKeys(current.spec.template.metadata.labels) } : {}),
          annotations: templateAnnotations,
        },
        spec: templateSpec,
      },
      traffic: [{ percent: 100, latestRevision: true }],
    },
  };
}

function readCurrent(path) {
  try {
    const text = fs.readFileSync(path, "utf8").trim();
    return text ? JSON.parse(text) : null;
  } catch {
    return null; // first deploy: the service does not exist yet
  }
}

function transitEnvFrom(env) {
  return Object.fromEntries(
    Object.entries(env)
      .filter(([key]) => key.startsWith("TRANSIT_ENV_"))
      .map(([key, value]) => [key.slice("TRANSIT_ENV_".length), value]),
  );
}

if (require.main === module) {
  const [currentPath, outPath] = process.argv.slice(2);
  for (const name of ["SERVICE", "IMAGE_TRANSIT", "IMAGE_CLIENTS"]) {
    if (!process.env[name]) {
      console.error(`${name} is required`);
      process.exit(1);
    }
  }
  const current = readCurrent(currentPath);
  const service = buildService({
    current,
    service: process.env.SERVICE,
    imageTransit: process.env.IMAGE_TRANSIT,
    imageClients: process.env.IMAGE_CLIENTS,
    transitEnv: transitEnvFrom(process.env),
  });
  fs.writeFileSync(outPath, JSON.stringify(service, null, 2) + "\n");
  console.log(
    `${current ? "Updating" : "Creating"} ${process.env.SERVICE}: containers ${service.spec.template.spec.containers
      .map((container) => container.name)
      .join(" + ")}, ${Object.keys(transitEnvFrom(process.env)).length} transit settings`,
  );
}

module.exports = { buildService, transitEnvFrom, readCurrent };
