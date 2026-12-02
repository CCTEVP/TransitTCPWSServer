const { test } = require("node:test");
const assert = require("node:assert/strict");

const { buildService, transitEnvFrom } = require("../deploy/render-service.js");

const IMAGES = { imageTransit: "europe-west1-docker.pkg.dev/p/r/transitproject:abc", imageClients: "europe-west1-docker.pkg.dev/p/r/transitproject-clients:abc" };

// Shape of `gcloud run services describe --format=json` for a single-container service.
const LIVE = {
  apiVersion: "serving.knative.dev/v1",
  kind: "Service",
  metadata: {
    name: "transitproject",
    uid: "1234",
    resourceVersion: "AAA",
    generation: 7,
    labels: { "cloud.googleapis.com/location": "europe-west1", team: "displays" },
    annotations: {
      "serving.knative.dev/creator": "someone@example.com",
      "run.googleapis.com/ingress": "all",
      "run.googleapis.com/operation-id": "op-1",
    },
  },
  spec: {
    template: {
      metadata: {
        name: "transitproject-00007-abc",
        annotations: { "autoscaling.knative.dev/minScale": "1", "run.googleapis.com/cpu-throttling": "false", "client.knative.dev/user-image": "old" },
      },
      spec: {
        containerConcurrency: 80,
        timeoutSeconds: 300,
        serviceAccountName: "runner@p.iam.gserviceaccount.com",
        containers: [
          { name: "transitproject-1", image: "old-image", ports: [{ name: "http1", containerPort: 8080 }], resources: { limits: { cpu: "1", memory: "1Gi" } } },
        ],
      },
    },
    traffic: [{ revisionName: "transitproject-00006-xyz", percent: 100 }],
  },
  status: { url: "https://transitproject-1.europe-west1.run.app" },
};

test("replaces the containers with exactly transit (ingress) and clients (sidecar)", () => {
  const svc = buildService({ current: LIVE, service: "transitproject", ...IMAGES, transitEnv: { PORT: "8282" } });
  const [transit, clients] = svc.spec.template.spec.containers;
  assert.equal(svc.spec.template.spec.containers.length, 2);
  assert.equal(transit.name, "transit");
  assert.equal(transit.image, IMAGES.imageTransit);
  assert.deepEqual(transit.ports, [{ name: "http1", containerPort: 8282 }]);
  assert.equal(clients.name, "clients");
  assert.equal(clients.image, IMAGES.imageClients);
  assert.equal(clients.ports, undefined, "only the ingress container exposes a port");
  assert.equal(clients.startupProbe.httpGet.path, "/healthz");
  assert.equal(svc.spec.template.metadata.annotations["run.googleapis.com/container-dependencies"], '{"transit":["clients"]}');
});

test("keeps settings made elsewhere and drops server-managed fields", () => {
  const svc = buildService({ current: LIVE, service: "transitproject", ...IMAGES, transitEnv: {} });
  const template = svc.spec.template;
  assert.equal(template.metadata.annotations["autoscaling.knative.dev/minScale"], "1");
  assert.equal(template.metadata.annotations["run.googleapis.com/cpu-throttling"], "false");
  assert.equal(template.metadata.annotations["client.knative.dev/user-image"], undefined);
  assert.equal(template.metadata.name, undefined, "new revision gets a fresh name");
  assert.equal(template.spec.serviceAccountName, "runner@p.iam.gserviceaccount.com");
  assert.equal(template.spec.containerConcurrency, 80);
  assert.deepEqual(template.spec.containers[0].resources, { limits: { cpu: "1", memory: "1Gi" } });
  assert.equal(svc.metadata.annotations["run.googleapis.com/ingress"], "all");
  assert.equal(svc.metadata.annotations["serving.knative.dev/creator"], undefined);
  assert.equal(svc.metadata.labels.team, "displays");
  assert.equal(svc.metadata.uid, undefined);
  assert.equal(svc.status, undefined);
  assert.deepEqual(svc.spec.traffic, [{ percent: 100, latestRevision: true }]);
});

test("raises the request timeout so WebSocket clients are not cut after 5 minutes", () => {
  assert.equal(buildService({ current: LIVE, service: "s", ...IMAGES, transitEnv: {} }).spec.template.spec.timeoutSeconds, 3600);
});

test("creates a complete definition when the service does not exist yet", () => {
  const svc = buildService({ current: null, service: "transitproject", ...IMAGES, transitEnv: {} });
  assert.equal(svc.metadata.name, "transitproject");
  assert.equal(svc.spec.template.spec.containers.length, 2);
  assert.equal(svc.spec.template.spec.timeoutSeconds, 3600);
});

test("transit settings come from TRANSIT_ENV_* and keep commas and # intact", () => {
  const env = transitEnvFrom({
    TRANSIT_ENV_USERSTOPCODES: "HA1161,HA1162,HA1141,HA1142",
    TRANSIT_ENV_LINEPLANNINGNUMBERS: "1###",
    UNRELATED: "x",
  });
  assert.deepEqual(env, { USERSTOPCODES: "HA1161,HA1162,HA1141,HA1142", LINEPLANNINGNUMBERS: "1###" });

  const svc = buildService({ current: null, service: "s", ...IMAGES, transitEnv: env });
  const transitEnv = Object.fromEntries(svc.spec.template.spec.containers[0].env.map((entry) => [entry.name, entry.value]));
  assert.equal(transitEnv.USERSTOPCODES, "HA1161,HA1162,HA1141,HA1142");
  assert.equal(transitEnv.LINEPLANNINGNUMBERS, "1###");
  assert.equal(transitEnv.CLIENTS_UPSTREAM, "http://127.0.0.1:8484");
});
