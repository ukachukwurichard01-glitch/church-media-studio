const http = require("http");
const crypto = require("crypto");
const os = require("os");

const PORT = 47831;
const MAX_BODY = 8192;
const ALLOWED_COMMANDS = new Set([
  "send_live", "clear_live", "countdown_start", "countdown_pause",
  "countdown_reset", "navigate"
]);

function getAddresses() {
  const result = { tailscale: [], local: [] };
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const item of entries || []) {
      if (item.family !== "IPv4" || item.internal) continue;
      const address = item.address;
      const octets = address.split(".").map(Number);
      const isTailscale = octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
      const target = isTailscale ? result.tailscale : result.local;
      if (!target.includes(address)) target.push(address);
    }
  }
  return result;
}

function safeTokenMatch(header, token) {
  const supplied = String(header || "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(supplied);
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (Buffer.byteLength(body) > MAX_BODY) {
        reject(new Error("Request is too large."));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch { reject(new Error("Invalid JSON request.")); }
    });
    req.on("error", reject);
  });
}

function createRemoteControlServer(onCommand) {
  let server = null;
  let token = null;
  let state = { connected: false, live: null, countdown: null, updatedAt: null };
  const recentCommands = new Map();

  async function start() {
    if (server) return getStatus();
    token = crypto.randomBytes(32).toString("hex");
    server = http.createServer(async (req, res) => {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
        });
        res.end();
        return;
      }
      const pathname = new URL(req.url, "http://localhost").pathname;
      if (req.method === "GET" && pathname === "/health") {
        sendJson(res, 200, { app: "Church Media Studio", service: "remote-control", status: "online" });
        return;
      }
      if (!safeTokenMatch(req.headers.authorization, token)) {
        sendJson(res, 401, { ok: false, error: "Pairing token is invalid." });
        return;
      }
      if (req.method === "GET" && pathname === "/api/state") {
        sendJson(res, 200, { ok: true, state });
        return;
      }
      if (req.method === "POST" && pathname === "/api/command") {
        const client = req.socket.remoteAddress || "unknown";
        const now = Date.now();
        const previous = recentCommands.get(client) || [];
        const recent = previous.filter(time => now - time < 1000);
        if (recent.length >= 12) {
          sendJson(res, 429, { ok: false, error: "Too many commands. Please slow down." });
          return;
        }
        recent.push(now);
        recentCommands.set(client, recent);
        try {
          const payload = await readJson(req);
          if (!payload || !ALLOWED_COMMANDS.has(payload.type)) {
            sendJson(res, 400, { ok: false, error: "Command is not allowed." });
            return;
          }
          const command = { type: payload.type };
          if (payload.type === "send_live") {
            if (typeof payload.text !== "string" || !payload.text.trim() || payload.text.length > 2000) {
              sendJson(res, 400, { ok: false, error: "Live text must contain 1–2000 characters." });
              return;
            }
            command.text = payload.text.trim();
            command.reference = typeof payload.reference === "string" ? payload.reference.slice(0, 180) : "MOBILE REMOTE";
            command.kind = "Remote";
          }
          if (payload.type === "navigate") {
            const pages = ["Dashboard", "Bible", "Hymns", "Songs", "Presentations", "Countdown"];
            if (!pages.includes(payload.page)) {
              sendJson(res, 400, { ok: false, error: "This workspace cannot be opened remotely." });
              return;
            }
            command.page = payload.page;
          }
          onCommand(command);
          sendJson(res, 200, { ok: true });
        } catch (error) {
          sendJson(res, 400, { ok: false, error: error.message || "Invalid request." });
        }
        return;
      }
      sendJson(res, 404, { ok: false, error: "Endpoint not found." });
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(PORT, "0.0.0.0", () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    return getStatus();
  }

  function getStatus() {
    const addresses = getAddresses();
    return {
      running: Boolean(server),
      port: PORT,
      addresses,
      token: server ? token : null,
      remoteReady: addresses.tailscale.length > 0
    };
  }

  function publish(nextState) {
    if (!nextState || typeof nextState !== "object") return;
    state = {
      connected: Boolean(nextState.connected),
      live: nextState.live && typeof nextState.live === "object" ? nextState.live : null,
      countdown: nextState.countdown && typeof nextState.countdown === "object" ? nextState.countdown : null,
      updatedAt: Date.now()
    };
  }

  async function stop() {
    const current = server;
    server = null;
    token = null;
    recentCommands.clear();
    if (current) await new Promise(resolve => current.close(() => resolve()));
    return getStatus();
  }

  return { start, stop, getStatus, publish };
}

module.exports = { createRemoteControlServer };
