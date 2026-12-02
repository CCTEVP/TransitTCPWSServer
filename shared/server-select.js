/**
 * Which transit server a page connects to. Shared by the display
 * (server/public/content/transit/v4) and the standalone clients (clients/v1-v3).
 *
 * From the page URL:
 *   ?server=local   -> ws://localhost:8282
 *   ?server=remote  -> Cloud Run (SERVER_PRESETS.remote)
 *   ?server=<host[:port]> or ?server=<ws/wss/http/https URL>
 * Without ?server=:
 *   "same-origin" pages (served by the transit server) use the server that served them;
 *   "standalone" pages served through the transit server's /clients/ path (Cloud Run
 *   sidecar) do the same; other standalone pages use local when opened from a file or
 *   localhost, otherwise remote.
 *
 * A classic script (not a module) so pages opened from disk still load it.
 */
(function (global) {
  const SERVER_PRESETS = {
    local: "ws://localhost:8282",
    remote: "wss://transitproject-763503917257.europe-west1.run.app",
  };

  function wsScheme(location) {
    return location.protocol === "https:" ? "wss" : "ws";
  }

  function isLocalPage(location) {
    return (
      location.protocol === "file:" ||
      ["", "localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
    );
  }

  function resolveServerBase(mode = "same-origin", location = global.location) {
    const choice = new URLSearchParams(location.search).get("server");
    if (!choice) {
      const viaTransitServer = /^\/clients\//.test(location.pathname || "");
      if (mode === "same-origin" || viaTransitServer) {
        return `${wsScheme(location)}://${location.host}`;
      }
      return isLocalPage(location) ? SERVER_PRESETS.local : SERVER_PRESETS.remote;
    }
    if (SERVER_PRESETS[choice]) {
      return SERVER_PRESETS[choice];
    }
    const trimmed = choice.trim().replace(/\/+$/, "").replace(/\/(content|control)$/i, "");
    if (/^wss?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed.replace(/^http/i, "ws");
    }
    return `${wsScheme(location)}://${trimmed}`;
  }

  global.TransitServerSelect = { SERVER_PRESETS, resolveServerBase };
})(typeof window !== "undefined" ? window : globalThis);
