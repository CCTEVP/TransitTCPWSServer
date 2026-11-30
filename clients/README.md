# Transit WebSocket clients

Browser clients for the [Transit TCP → WebSocket bridge](https://github.com/CCTEVP/TransitTCPWSServer).
Each one connects to the server's `/content` WebSocket channel and reacts to four
display commands. The server's README has the
[architecture diagram](https://github.com/CCTEVP/TransitTCPWSServer#architecture) and the
[message format](https://github.com/CCTEVP/TransitTCPWSServer#endpoints).

| Folder | What it shows |
|---|---|
| `v1/` | Inspector: connect and disconnect by hand, see the latest raw message |
| `v2/` | Full-screen image per state (`images/`) |
| `v3/` | Full-screen looping video per state (`videos/`, 1080×1920) |

The server also serves its own display at `/content` (v4: videos plus a 10 s countdown on
ARRIVING); use that when you don't need a standalone page.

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

The presets are in `SERVER_PRESETS` at the top of each `app.js`. In v1 the
**Local server** and **Cloud Run** buttons fill in the URL field.

A page served over `https` can only connect to `wss://` servers, so `?server=local` works
from a local page, not from a hosted one.

## Running

Open `index.html` from a folder directly, or serve the repository with any static server
and open, for example, `http://localhost:5500/v3/?server=local`. Start the server first
(`npm start` in TransitTCPWSServer, port 8282).

v2 and v3 reconnect automatically after a dropped connection or when the server's
heartbeat stops arriving. v1 connects only when you press **Connect**.
