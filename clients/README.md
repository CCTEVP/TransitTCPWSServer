# Transit WebSocket clients

Browser clients for the [Transit TCP → WebSocket bridge](../README.md). Each one connects
to the transit server's `/content` WebSocket channel and reacts to four display
commands. The main README has the [architecture diagram](../README.md#architecture) and
the [message format](../README.md#endpoints).

| Folder | What it shows |
|---|---|
| `v1/` | Inspector: connect and disconnect by hand, see the latest raw message |
| `v2/` | Full-screen image per state (`images/`) |
| `v3/` | Full-screen looping video per state (`videos/`, 1080×1920) |

The server also serves its own display at `/content` (v4: videos plus a 10 s countdown on
ARRIVING); use that when you don't need a standalone page.

On Cloud Run these pages are at `https://<service URL>/clients/`: `server.js` runs as a
sidecar container next to the transit server, which relays `/clients/*` to it. Pages
served there connect to that same server by default.

## Commands

| Command | v2 / v3 shows |
|---|---|
| `RET_NO_TRAIN` | no-train image / video |
| `RET_TRAIN_ARRIVING_15S` | arriving |
| `RET_TRAIN_ARRIVED` | arrived |
| `RET_TRAIN_DEPARTED` | departed |

A newly connected client receives the last command straight away, so a reloaded page
shows the current state.

## Choosing the server

Add `?server=` to the page address:

| Address | Connects to |
|---|---|
| no `?server=` | local (`ws://localhost:8282`) when the page is opened from a file or `localhost`; Cloud Run otherwise |
| `?server=local` | `ws://localhost:8282` |
| `?server=remote` | Cloud Run: `wss://transitproject-763503917257.europe-west1.run.app` |
| `?server=host:port` or a full URL | that server |

The presets are in `SERVER_PRESETS` in [`../shared/server-select.js`](../shared/server-select.js), shared with the server's own display. In v1 the
**Local server** and **Cloud Run** buttons fill in the URL field.

A page served over `https` can only connect to `wss://` servers, so `?server=local` works
from a local page, not from a hosted one.

## Running

From the repository root, either use the control panel (`npm run panel` or
`control-panel.cmd`, then **Start all**), or start the two servers yourself:

```bash
npm start               # transit server, port 8282
npm run start:clients   # these pages, http://localhost:8484
```

http://localhost:8484 lists the clients with Default / Local server / Cloud Run links.
`server.js` serves only this folder, never the `.ref` design files, and supports byte
ranges so the videos can seek and loop. Opening an `index.html` straight from disk also
works.

v2 and v3 reconnect automatically after a dropped connection or when the server's
heartbeat stops arriving. v1 connects only when you press **Connect**.
