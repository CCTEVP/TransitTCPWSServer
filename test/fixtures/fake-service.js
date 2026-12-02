// Minimal service for control panel tests: answers /health on FAKE_PORT and logs one line.
const http = require("http");

const port = Number(process.env.FAKE_PORT);
http
  .createServer((req, res) => {
    res.writeHead(req.url === "/health" ? 200 : 404);
    res.end("ok");
  })
  .listen(port, "127.0.0.1", () => {
    console.log(`fake service ready on ${port}`);
  });
