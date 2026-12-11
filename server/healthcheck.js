// Docker HEALTHCHECK: asks the running server for /api/health using the container's own settings
// (PORT, HOST, JCAM_PASSWORD, JCAM_ALLOWED_HOSTS), so the check passes however the server is configured.
import http from "node:http";

const port = Number(process.env.PORT || 8080);
const bind = (process.env.HOST || "").trim();
const host = !bind || bind === "0.0.0.0" || bind === "::" ? "127.0.0.1" : bind.replace(/^\[|\]$/g, "");
const allowed = (process.env.JCAM_ALLOWED_HOSTS || "").split(",").map(s => s.trim()).filter(Boolean)[0];
const headers = { "X-JCAM": "1", Host: allowed || `${host.includes(":") ? `[${host}]` : host}:${port}` };
if (process.env.JCAM_PASSWORD) headers.Authorization = "Basic " + Buffer.from("health:" + process.env.JCAM_PASSWORD).toString("base64");

const req = http.get({ host, port, path: "/api/health", headers, timeout: 4000 }, res => {
  res.resume();
  if (res.statusCode !== 200) console.error(`health: HTTP ${res.statusCode}`);
  process.exit(res.statusCode === 200 ? 0 : 1);
});
req.on("timeout", () => { console.error("health: timed out"); req.destroy(); process.exit(1); });
req.on("error", e => { console.error("health:", e.message); process.exit(1); });
