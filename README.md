# Transit TCP → WebSocket bridge

Turns the NDOV/GOVI realtime ZeroMQ feeds into four simple display commands for one
tram stop (Beurs, Rotterdam by default) and pushes them to browsers over WebSocket.
A display page plays a video per state; an operator dashboard shows what the server
sees.

| Folder | What it is | Port |
|---|---|---|
| `server/` | Transit server (`server.js`: feeds → commands → WebSocket, `clients-proxy.js`) and the pages it serves (`public/`: dashboard, display v4). Cloud Run ingress container | 8282 |
| `clients/` | Standalone clients v1–v3 and their static server ([clients/README.md](clients/README.md)). Cloud Run sidecar | 8484 |
| `control-panel/` | Local launcher that starts, stops and watches both servers | 8181 |
| `shared/` | `server-select.js`, used by every page that connects; both servers serve it at `/shared/` | |
| `deploy/` | `render-service.js`: builds the two-container Cloud Run service definition | |
| `tools/` | Feed capture and replay, arrival monitor | |
| `test/` | Unit tests (`npm test`) | |
| `docs/architecture/` | Architecture diagram (archify source, SVG, interactive HTML) | |

The clients were merged in from the former TransitWSClient repository with their full
history (`git log --follow clients/v3/app.js`).

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture/transit-architecture.dark.svg">
  <img alt="Architecture: one Cloud Run instance (transitproject) with two containers. In the transit container, NDOV RIG and GOVI KV8 feeds arrive over ZeroMQ at the feed subscribers, then message parsing, upcoming forecasts and the RET state engine, which pushes RET commands through the WebSocket hub to the display player and standalone clients (/content) and the status dashboard (/control). Its HTTP server serves the dashboard, display and /api/status and relays /clients/* to the client pages sidecar. The local-only control panel starts both servers when running locally." src="docs/architecture/transit-architecture.light.svg">
</picture>

The outer frame is one Cloud Run instance of the `transitproject` service. Its inner
frame is the transit container (`server/server.js`); beside it runs the client pages
sidecar, reachable only on `localhost`, to which the transit server relays `/clients/*`.
Locally the same two servers run as separate processes, started by the control panel.
Solid arrows are data flow; dashed arrows are page loads and process control.
Interactive version with links to the source lines: download
[`docs/architecture/transit-architecture.html`](docs/architecture/transit-architecture.html)
and open it in a browser. The diagram was made with [archify](https://github.com/tt-a1i/archify);
see [Updating the diagram](#updating-the-diagram).

### From a passing tram to a display command

1. **Feed subscribers** hold one ZeroMQ SUB socket per feed: RIG (KV6/KV17 vehicle
   events) and GOVI KV8 (expected arrival times). Each frame is gunzipped and dropped
   unless it mentions a tracked stop (`USERSTOPCODES`, `GOVI_USERSTOPCODES`).
2. **Message parsing** turns RIG XML into stop events (filtered by stop and line,
   `LINEPLANNINGNUMBERS`) and GOVI rows into per-vehicle ETA forecasts.
3. **Upcoming forecasts** keeps the expected vehicles per stop, in memory only.
4. The **RET state engine** decides the stop's state:
   - a forecast with command ETA at or below `ARRIVING_ETA_SEC` gives
     `RET_TRAIN_ARRIVING_15S` and starts a countdown to `RET_TRAIN_ARRIVED`;
   - RIG `ARRIVAL`/`ONSTOP` gives `RET_TRAIN_ARRIVED`, `DEPARTURE` gives `RET_TRAIN_DEPARTED`;
   - `RET_NO_TRAIN` follows a departure after `NO_TRAIN_AFTER_DEPARTURE_MS`, or startup
     after `NO_TRAIN_INITIAL_DELAY_MS` when nothing has happened yet.
   A one-second loop re-checks the cached forecasts so ARRIVING also fires between frames.
5. The **WebSocket hub** sends each command to every connected client.

### Display commands

| Command | Meaning | Display v4 |
|---|---|---|
| `RET_NO_TRAIN` | No tram expected soon | idle video |
| `RET_TRAIN_ARRIVING_15S` | Next tram is about to arrive | arriving video + 10 s countdown |
| `RET_TRAIN_ARRIVED` | Tram at the stop | arrived video |
| `RET_TRAIN_DEPARTED` | Tram left | departed video |

### Endpoints

| Path | Type | Used by |
|---|---|---|
| `/` | page | status dashboard (`/status`, `/dashboard/status` redirect here) |
| `/content` | page | display player (`server/public/content/transit/v4`) |
| `/api/status` | JSON | dashboard: feed state, counters, upcoming vehicles, clients |
| `/shared/server-select.js` | script | server choice for the display (and the standalone clients) |
| `/clients/` | pages | standalone clients, relayed to the client pages server (sidecar on Cloud Run) |
| `ws://…/content` | WebSocket | displays: minimal commands, deduplicated |
| `ws://…/control` | WebSocket | dashboard: full commands, feed rows, client events |

A new `/content` client receives the last command immediately. Its messages look like:

```json
{
  "type": "transit-command",
  "protocol": "RET",
  "command": "RET_TRAIN_ARRIVED",
  "receivedAt": "2026-07-23T10:00:00.000Z",
  "vehiclenumber": "2142"
}
```

`/control` receives the same commands with their `entity` and `data`, plus
`transit-update` feed rows and `ws-event` messages. Both channels get a JSON
`heartbeat` every `WS_PING_INTERVAL_MS`.

## Clients and server selection

Clients choose their server from the page address:

| Address | Connects to |
|---|---|
| no `?server=` | pages served by this server: the same server. Standalone pages: local when opened from a file or `localhost`, Cloud Run otherwise |
| `?server=local` | `ws://localhost:8282` |
| `?server=remote` | the Cloud Run service (`SERVER_PRESETS.remote` in `shared/server-select.js`) |
| `?server=host:port` or a full URL | that server |

Example: `http://localhost:8282/content/?server=remote` shows the remote server's state
on a locally served display. The standalone clients in `clients/` (v1 inspector, v2
images, v3 videos) connect to `/content` the same way; serve them with
`npm run start:clients` and open http://localhost:8484. All of them use the same script,
`shared/server-select.js`, for this choice.

## Run locally

```bash
npm install
copy .env.example .env      # then adjust stops, lines, timings
```

### Control panel (recommended)

Double-click `control-panel.cmd`, or run:

```bash
npm run panel               # opens http://localhost:8181
```

The panel lists each service with its status, Start / Stop / Restart buttons, links
(dashboard, display, status JSON, client pages) and its live log. **Start all** brings up
the transit server and the client server. A port that is already answered by something
you started yourself shows as "Running elsewhere" and is left alone. Ports come from
`.env` (`PORT`, `CLIENT_PORT`); the panel's own port is `PANEL_PORT` (default 8181).
The panel listens on 127.0.0.1 only. Closing its window, or Ctrl+C, stops every service it
started.

### One service at a time

```bash
npm start                   # transit server; or: npm run dev (restarts on change)
npm run start:clients       # client pages on http://localhost:8484
```

Open http://localhost:8282 (dashboard) and http://localhost:8282/content (display).

If the `zeromq` native module crashes on your machine, run the service in Docker:

```bash
docker build -f server/Dockerfile -t transit-tcp-ws-server:local .
docker run --rm -p 8282:8282 --env-file .env transit-tcp-ws-server:local
```

To try the Cloud Run pair locally (two containers sharing `localhost`, only the transit
port published), then open http://localhost:8282/clients/:

```bash
docker build -f clients/Dockerfile -t transit-clients:local .
docker run -d --name transit-clients -p 8282:8282 transit-clients:local
docker run -d --name transit-server --network container:transit-clients --env-file .env transit-tcp-ws-server:local
```

`docker --env-file` keeps quotes, so write `LINEPLANNINGNUMBERS=1###` (no quotes) in the
file you pass to Docker.

## Configuration

Set in `.env` locally and in `cloudbuild.yaml` substitutions for Cloud Run.

| Variable | Code default | Purpose |
|---|---|---|
| `PORT` | `8282` | HTTP and WebSocket port |
| `ZMQ_ENDPOINT` | `tcp://pubsub.besteffort.ndovloket.nl:7658` | RIG feed |
| `ZMQ_TOPICS` | `/RIG/KV17cvlinfo,/RIG/KV6posinfo` | RIG topic prefixes |
| `ZMQ_TURBO_ENABLED` | `true` | use the GOVI KV8 feed |
| `ZMQ_TURBO_ENDPOINT` | `tcp://pubsub.besteffort.ndovloket.nl:7817` | GOVI feed |
| `ZMQ_TURBO_TOPICS` | `/GOVI/KV8passtimes/RET` | GOVI topic prefixes |
| `ZMQ_TURBO_ON_DEMAND` | `true` | switch feed subscriptions by phase. **Set `false`** (as `.env.example` and `cloudbuild.yaml` do): a replay showed on-demand switching can miss a tram |
| `ZMQ_TURBO_IDLE_UNSUBSCRIBE_MS` | `60000` | idle time before unsubscribing in on-demand mode |
| `USERSTOPCODES` | empty (all) | RIG stops to track, e.g. `HA1162` |
| `GOVI_USERSTOPCODES` | `USERSTOPCODES` | GOVI stops to track |
| `LINEPLANNINGNUMBERS` | empty (all) | line filter; `#` = one digit, `*` = any run, e.g. `1###` |
| `ROTTERDAM_TOPIC_PREFIX` | `/RIG/` | topics that produce RET commands |
| `ARRIVING_ETA_SEC` | `30` | send ARRIVING when the command ETA is at or below this |
| `COMMAND_ETA_OFFSET_SEC` | `0` | send ARRIVING/ARRIVED this many seconds early |
| `NO_TRAIN_INITIAL_DELAY_MS` | `30000` | first NO_TRAIN after startup without data |
| `NO_TRAIN_AFTER_DEPARTURE_MS` | `30000` | NO_TRAIN after a departure |
| `UPCOMING_STALE_MS` | `120000` | drop a forecast GOVI has not refreshed for this long (while subscribed) |
| `UPCOMING_OVERDUE_KEEP_SEC` | `90` | keep a forecast this many seconds past its ETA |
| `UPCOMING_DISPLAY_LIMIT` | `5` | vehicles listed in `/api/status` |
| `TRANSIT_TIMEZONE` | `Europe/Amsterdam` | time zone of feed wall-clock times |
| `MAX_PAYLOAD_BYTES` | `200000` | drop larger frames before decoding |
| `WS_PING_INTERVAL_MS` | `25000` | WebSocket ping and heartbeat interval |
| `CLIENT_PORT` | `8484` | client pages server (`clients/server.js`) |
| `CLIENTS_UPSTREAM` | `http://127.0.0.1:8484` | where the transit server relays `/clients/*` |
| `PANEL_PORT` | `8181` | control panel (`control-panel/server.js`) |

GOVI fair use allows one connection per datastream per consumer, so avoid running
several servers against the live feed at once.

## Development checks

```bash
npm test        # unit tests: server helpers, display, server selection, client server and proxy, control panel, deploy definition
npm run lint    # ESLint: undefined variables, unused values
```

Tests stub `zeromq` and need no network.

## Capture and replay (regression check)

Record a slice of the live feed once, then replay it into two server builds and compare
what the display receives. Replays never touch the live feed.

```bash
# 1. Capture (inside the image, so zeromq works). Keeps only frames for the tracked stops.
docker run --rm --env-file .env -v "$PWD/captures:/captures" --entrypoint node \
  transit-tcp-ws-server:local tools/capture-feed.js 900 /captures/feed.jsonl

# 2. Build the two versions to compare (here: main vs the working tree).
git archive main | docker build -t transit-tcp-ws-server:main -   # main before the reorganisation; later: add -f server/Dockerfile
docker build -f server/Dockerfile -t transit-tcp-ws-server:local .

# 3. Replay into both at 1x speed and compare (exit code 1 on any difference).
node tools/run-replay.js captures/feed.jsonl transit-tcp-ws-server:main transit-tcp-ws-server:local

# Compare a setting on one image: B:KEY=VALUE overrides it for side B only.
node tools/run-replay.js captures/feed.jsonl transit-tcp-ws-server:local transit-tcp-ws-server:local B:ZMQ_TURBO_ON_DEMAND=false
```

`tools/clock-shift.js` shifts each server's clock so the recorded timestamps look
current. `captures/` is gitignored.

## Deployment (Cloud Run)

> **Status (December 2026):** the Cloud Run service is down and the project runs
> locally, with the [control panel](#control-panel-recommended). The deployment below is
> ready for when it comes back; until then `?server=remote` has nothing to connect to.

Pushing to `main` deploys (`cloudbuild.yaml`). Day-to-day work happens on the
`optimization` branch, so nothing deploys until it is merged.

Everything runs in **one Cloud Run service**, `transitproject` in `europe-west1`
(`_SERVICE`, `_REGION`), the one the clients' `remote` preset calls at
`transitproject-763503917257.europe-west1.run.app`. Each instance has two containers:

| Container | Image | Port | Role |
|---|---|---|---|
| `transit` | `server/Dockerfile` → `<repo>/transitproject` | 8282, ingress | feeds, WebSocket, dashboard, display; relays `/clients/*` |
| `clients` | `clients/Dockerfile` → `<repo>/transitproject-clients` | 8484, `localhost` only | standalone client pages (sidecar) |

`<repo>` is `europe-west1-docker.pkg.dev/<project>/cloud-run-source-deploy`. The control
panel is not deployed: on Cloud Run the platform starts the containers.

The build:

1. builds and pushes both images;
2. reads the live service (`gcloud run services describe`), so settings made elsewhere
   (scaling, service account, CPU and memory) are kept;
3. `deploy/render-service.js` writes the two-container definition: the transit container
   starts after the sidecar's `/healthz` probe passes, the request timeout is 3600 s so
   WebSocket clients are not cut after 5 minutes, and each setting from the substitutions
   is passed as its own variable;
4. `gcloud run services replace` applies it, and the service stays public
   (`allUsers` → `roles/run.invoker`).

The service consumes the feeds only while an instance runs. Cloud Run may scale it to
zero or throttle CPU between requests when no display is connected; set minimum
instances to 1 and CPU always allocated on the service if trams must be tracked
continuously (the build keeps those settings).

### One-time Google Cloud setup

1. Enable the APIs:

   ```bash
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
   ```

2. Create the Artifact Registry repository (in `_REGION`):

   ```bash
   gcloud artifacts repositories create cloud-run-source-deploy \
     --repository-format=docker \
     --location=europe-west1
   ```

3. Let Cloud Build deploy to Cloud Run:

   ```bash
   PROJECT_NUMBER=$(gcloud projects describe "$GOOGLE_CLOUD_PROJECT" --format='value(projectNumber)')
   gcloud projects add-iam-policy-binding "$GOOGLE_CLOUD_PROJECT" \
     --member="serviceAccount:${PROJECT_NUMBER}@cloudbuild.gserviceaccount.com" \
     --role="roles/run.admin"

   gcloud projects add-iam-policy-binding "$GOOGLE_CLOUD_PROJECT" \
     --member="serviceAccount:${PROJECT_NUMBER}@cloudbuild.gserviceaccount.com" \
     --role="roles/iam.serviceAccountUser"
   ```

4. Create a trigger: Cloud Build → Triggers → Create trigger; event "push to a branch",
   branch regex `^main$`, configuration file `cloudbuild.yaml` at the repository root.

`substitutions` in `cloudbuild.yaml` set the service name, region, registry and every
server variable from the [Configuration](#configuration) table.

## Updating the diagram

`docs/architecture/transit-architecture.architecture.json` is the archify source. Each
component cites the source lines it describes, pinned to a commit in `meta.repository`;
`finalize` checks those citations against that commit.

1. Install or clone [archify](https://github.com/tt-a1i/archify) (an agent skill; its CLI
   is `archify/bin/archify.mjs`, Node 18+, plus Chrome or Chromium).
2. Update the JSON: components, connections, and `meta.repository.revision` (the commit
   whose lines the `sources` cite). Commit the code first so the cited lines exist at that
   revision.
3. Validate, render and export:

   ```bash
   node <archify>/bin/archify.mjs finalize architecture docs/architecture/transit-architecture.architecture.json \
     .archify/transit-architecture.html --repo-root . --quality showcase --json
   node <archify>/bin/export-svg.mjs .archify/transit-architecture.html docs/architecture/transit-architecture.light.svg light
   node <archify>/bin/export-svg.mjs .archify/transit-architecture.html docs/architecture/transit-architecture.dark.svg dark
   ```

   Set `meta.output` to the HTML path you pass, then copy the HTML to `docs/architecture/`.
   On Windows, Node's path-based `stat` can report device `0`, which makes archify refuse to
   publish its receipts. Run these commands in a Linux container instead (for example
   `node:22-bookworm-slim` with `chromium`, `ARCHIFY_CHROME=/usr/bin/chromium`,
   `ARCHIFY_CHROME_NO_SANDBOX=1`), on a clone inside the container at the pinned revision,
   with `git remote set-url origin https://github.com/CCTEVP/TransitTCPWSServer` so the
   citations' origin matches.
