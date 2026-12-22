const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "GET,POST,OPTIONS" } });
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const randomHex = (length = 32) => { const b = new Uint8Array(length); crypto.getRandomValues(b); return hex(b); };
const digest = async (value) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
const validId = (id) => typeof id === "string" && /^[a-f0-9-]{20,64}$/i.test(id);
const validCommand = (body) => {
  const commands = new Set(["show-welcome", "blackout", "restore", "next-verse", "previous-verse", "next-section", "previous-section", "navigate"]);
  const pages = new Set(["Dashboard", "Bible", "Hymns", "Songs", "Presentations", "Countdown", "NDI & OBS", "Live Composition", "Service Planner"]);
  return body && commands.has(body.command) && (body.command !== "navigate" || pages.has(body.page));
};

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "GET,POST,OPTIONS" } });
    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/mobile") return new Response(MOBILE_HTML, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    // Account identity API. Recovery keys are generated once and stored only as SHA-256 hashes.
    if (url.pathname === "/v1/accounts/create" && request.method === "POST") {
      const accountId = crypto.randomUUID();
      const recoveryKey = randomHex(32);
      const sessionToken = randomHex(32);
      const hub = env.ACCOUNT_HUB.get(env.ACCOUNT_HUB.idFromName(accountId));
      const created = await hub.fetch("https://account-hub.internal/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ recoveryKey, sessionToken }) });
      if (!created.ok) return json({ ok: false, error: "Could not create PRIMORA account." }, 500);
      return json({ ok: true, accountId, recoveryKey, sessionToken, expiresInSeconds: 2592000 });
    }
    if (url.pathname === "/v1/accounts/authenticate" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!validId(body.accountId) || typeof body.recoveryKey !== "string" || !/^[a-f0-9]{64}$/i.test(body.recoveryKey)) return json({ ok: false, error: "Enter a valid PRIMORA Account ID and Recovery Key." }, 400);
      const hub = env.ACCOUNT_HUB.get(env.ACCOUNT_HUB.idFromName(body.accountId.toLowerCase()));
      return hub.fetch("https://account-hub.internal/authenticate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ recoveryKey: body.recoveryKey }) });
    }
    const accountMatch = url.pathname.match(/^\/v1\/accounts\/([^/]+)(?:\/(.*))?$/);
    if (accountMatch && validId(accountMatch[1])) {
      const hub = env.ACCOUNT_HUB.get(env.ACCOUNT_HUB.idFromName(accountMatch[1].toLowerCase()));
      const path = accountMatch[2] || "devices";
      const headers = new Headers(request.headers);
      const forwarded = new Request(new URL("/" + path, "https://account-hub.internal"), { method: request.method, headers, body: request.method === "GET" || request.method === "HEAD" ? undefined : await request.text() });
      return hub.fetch(forwarded);
    }
    const match = url.pathname.match(/^\/v1\/devices\/([^/]+)(?:\/(.*))?$/);
    if (!match || !validId(match[1])) return json({ ok: false, error: "Unknown PRIMORA endpoint." }, 404);
    if (["account-command", "account-status", "account-link"].includes(match[2] || "")) return json({ ok: false, error: "Unknown PRIMORA endpoint." }, 404);
    const id = match[1].toLowerCase();
    const stub = env.DEVICE_HUB.get(env.DEVICE_HUB.idFromName(id));
    const forwarded = new Request(new URL("/" + (match[2] || ""), "https://device-hub.internal"), request);
    return stub.fetch(forwarded);
  }
};

export class AccountHub {
  constructor(state, env) { this.state = state; this.env = env; }
  async fetch(request) {
    const url = new URL(request.url);
    const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
    let account = await this.state.storage.get("account");
    if (url.pathname === "/create" && request.method === "POST") {
      if (account) return json({ ok: false, error: "Account already exists." }, 409);
      if (!/^[a-f0-9]{64}$/i.test(body.recoveryKey || "") || !/^[a-f0-9]{64}$/i.test(body.sessionToken || "")) return json({ ok: false, error: "Invalid account credentials." }, 400);
      account = { recoveryKeyHash: await digest(body.recoveryKey), sessions: [{ hash: await digest(body.sessionToken), expires: Date.now() + 30 * 24 * 60 * 60 * 1000, createdAt: Date.now() }], devices: [], createdAt: Date.now() };
      await this.state.storage.put("account", account);
      return json({ ok: true });
    }
    if (!account) return json({ ok: false, error: "PRIMORA account was not found." }, 404);
    if (url.pathname === "/authenticate" && request.method === "POST") {
      if (!/^[a-f0-9]{64}$/i.test(body.recoveryKey || "") || await digest(body.recoveryKey) !== account.recoveryKeyHash) return json({ ok: false, error: "Account ID or Recovery Key is incorrect." }, 401);
      const sessionToken = randomHex(32);
      account.sessions = (account.sessions || []).filter(s => s.expires > Date.now()).slice(-19);
      account.sessions.push({ hash: await digest(sessionToken), expires: Date.now() + 30 * 24 * 60 * 60 * 1000, createdAt: Date.now() });
      await this.state.storage.put("account", account);
      return json({ ok: true, sessionToken, expiresInSeconds: 2592000 });
    }
    const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
    const tokenHash = await digest(token);
    const session = (account.sessions || []).find(s => s.hash === tokenHash && s.expires > Date.now());
    if (!session) return json({ ok: false, error: "PRIMORA account session is invalid or expired. Sign in again." }, 401);
    if (url.pathname === "/devices" && request.method === "GET") {
      const devices = [];
      for (const item of account.devices || []) {
        const stub = this.env.DEVICE_HUB.get(this.env.DEVICE_HUB.idFromName(item.deviceId));
        const statusResponse = await stub.fetch("https://device-hub.internal/account-status", { headers: { "x-primora-account-hub": "true" } });
        const status = await statusResponse.json().catch(() => ({}));
        devices.push({ ...item, online: !!status.online, lastSeen: status.lastSeen || null, name: status.name || item.name });
      }
      return json({ ok: true, devices });
    }
    if (url.pathname === "/devices" && request.method === "POST") {
      if (!validId(body.deviceId) || typeof body.name !== "string" || !body.name.trim() || typeof body.deviceSecret !== "string" || body.deviceSecret.length < 40) return json({ ok: false, error: "A valid device ID, name and device proof are required." }, 400);
      const deviceId = body.deviceId.toLowerCase();
      const deviceStub = this.env.DEVICE_HUB.get(this.env.DEVICE_HUB.idFromName(deviceId));
      const proofResponse = await deviceStub.fetch("https://device-hub.internal/account-link", {
        method: "POST", headers: { "content-type": "application/json", "x-primora-account-hub": "true" },
        body: JSON.stringify({ secret: body.deviceSecret })
      });
      if (!proofResponse.ok) return json({ ok: false, error: "This computer could not prove ownership of its device identity." }, 403);
      const devices = account.devices || [];
      const existing = devices.find(d => d.deviceId === deviceId);
      if (existing) existing.name = body.name.trim().slice(0, 80);
      else devices.push({ deviceId, name: body.name.trim().slice(0, 80), addedAt: Date.now() });
      account.devices = devices.slice(-50);
      await this.state.storage.put("account", account);
      return json({ ok: true, devices: account.devices });
    }
    const commandMatch = url.pathname.match(/^\/devices\/([^/]+)\/command$/);
    if (commandMatch && request.method === "POST") {
      const deviceId = commandMatch[1].toLowerCase();
      if (!(account.devices || []).some(d => d.deviceId === deviceId)) return json({ ok: false, error: "This computer is not linked to your PRIMORA account." }, 403);
      if (!validCommand(body)) return json({ ok: false, error: "Unsupported PRIMORA command." }, 400);
      const stub = this.env.DEVICE_HUB.get(this.env.DEVICE_HUB.idFromName(deviceId));
      const result = await stub.fetch("https://device-hub.internal/account-command", {
        method: "POST", headers: { "content-type": "application/json", "x-primora-account-hub": "true" },
        body: JSON.stringify({ command: body.command, page: body.page || null })
      });
      return new Response(await result.text(), { status: result.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    }
    const remove = url.pathname.match(/^\/devices\/([^/]+)$/);
    if (remove && request.method === "DELETE") {
      account.devices = (account.devices || []).filter(d => d.deviceId !== remove[1].toLowerCase());
      await this.state.storage.put("account", account);
      return json({ ok: true, devices: account.devices });
    }
    if (url.pathname === "/sessions/revoke-others" && request.method === "POST") {
      account.sessions = [session];
      await this.state.storage.put("account", account);
      return json({ ok: true });
    }
    return json({ ok: false, error: "Unknown PRIMORA account endpoint." }, 404);
  }
}

export class DeviceHub {
  constructor(state) { this.state = state; this.sockets = new Set(); }
  async fetch(request) {
    const url = new URL(request.url);
    const data = request.method === "POST" ? await request.json().catch(() => ({})) : {};
    const record = await this.state.storage.get("device") || null;
    if (url.pathname === "/register" && request.method === "POST") {
      if (record && record.secretHash !== await digest(data.secret || "")) return json({ ok: false, error: "Device authentication failed." }, 401);
      if (!record && (typeof data.secret !== "string" || data.secret.length < 40 || typeof data.name !== "string")) return json({ ok: false, error: "A strong device secret and computer name are required." }, 400);
      const next = record || { secretHash: await digest(data.secret), name: data.name.slice(0, 80), createdAt: Date.now(), phoneTokens: [] };
      next.name = data.name.slice(0, 80);
      next.lastSeen = Date.now();
      await this.state.storage.put("device", next);
      return json({ ok: true, name: next.name });
    }
    if (!record) return json({ ok: false, error: "This PRIMORA computer has not registered yet." }, 404);
    if (url.pathname === "/connect" && request.headers.get("upgrade") === "websocket") {
      const secret = url.searchParams.get("secret") || "";
      if (await digest(secret) !== record.secretHash) return json({ ok: false, error: "Device authentication failed." }, 401);
      const pair = new WebSocketPair();
      const client = pair[0], server = pair[1];
      this.state.acceptWebSocket(server, ["computer"]);
      server.send(JSON.stringify({ type: "connected", at: Date.now() }));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === "/pair/create" && request.method === "POST") {
      if (await digest(data.secret || "") !== record.secretHash) return json({ ok: false, error: "Device authentication failed." }, 401);
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
      await this.state.storage.put("pair:" + await digest(code), { expires: Date.now() + 5 * 60 * 1000 });
      return json({ ok: true, code, expiresInSeconds: 300, deviceName: record.name });
    }
    if (url.pathname === "/pair/claim" && request.method === "POST") {
      const key = "pair:" + await digest(data.code || "");
      const pair = await this.state.storage.get(key);
      if (!pair || pair.expires < Date.now()) { await this.state.storage.delete(key); return json({ ok: false, error: "Pairing code is invalid or expired." }, 403); }
      await this.state.storage.delete(key);
      const token = randomHex(32);
      const phones = record.phoneTokens || [];
      phones.push({ hash: await digest(token), name: String(data.phoneName || "Android phone").slice(0, 80), createdAt: Date.now() });
      record.phoneTokens = phones.slice(-20);
      await this.state.storage.put("device", record);
      return json({ ok: true, token, deviceName: record.name });
    }
    if (url.pathname === "/account-link" && request.method === "POST" && request.headers.get("x-primora-account-hub") === "true") {
      if (await digest(data.secret || "") !== record.secretHash) return json({ ok: false, error: "Device proof failed." }, 403);
      return json({ ok: true });
    }
    if (url.pathname === "/account-status" && request.headers.get("x-primora-account-hub") === "true") {
      return json({ ok: true, name: record.name, online: Date.now() - (record.lastSeen || 0) < 45000, lastSeen: record.lastSeen || null });
    }
    if (url.pathname === "/account-command" && request.method === "POST" && request.headers.get("x-primora-account-hub") === "true") {
      if (!validCommand(data)) return json({ ok: false, error: "Unsupported PRIMORA command." }, 400);
      const sockets = this.state.getWebSockets("computer");
      if (!sockets.length) return json({ ok: false, error: "PRIMORA computer is currently offline." }, 409);
      for (const socket of sockets) socket.send(JSON.stringify({ type: "command", command: data.command, page: data.page || null, sentAt: Date.now() }));
      return json({ ok: true, message: "Command delivered to PRIMORA." });
    }
    if (url.pathname === "/status" && request.method === "GET") {
      const token = url.searchParams.get("token") || "";
      const tokenHash = await digest(token);
      if (!(record.phoneTokens || []).some((p) => p.hash === tokenHash)) return json({ ok: false, error: "This phone is not authorised." }, 403);
      return json({ ok: true, name: record.name, online: Date.now() - (record.lastSeen || 0) < 45000, lastSeen: record.lastSeen || null });
    }
    if (url.pathname === "/command" && request.method === "POST") {
      const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || data.token || "";
      const tokenHash = await digest(token);
      if (!(record.phoneTokens || []).some((p) => p.hash === tokenHash)) return json({ ok: false, error: "This phone is not authorised." }, 403);
      if (!validCommand(data)) return json({ ok: false, error: "Unsupported PRIMORA command." }, 400);
      const sockets = this.state.getWebSockets("computer");
      if (!sockets.length) return json({ ok: false, error: "PRIMORA computer is currently offline." }, 409);
      for (const socket of sockets) socket.send(JSON.stringify({ type: "command", command: data.command, page: data.page || null, sentAt: Date.now() }));
      return json({ ok: true, message: "Command delivered to PRIMORA." });
    }
    if (url.pathname === "/discover" && request.method === "GET") {
      return json({ ok: true, name: record.name, online: Date.now() - (record.lastSeen || 0) < 45000 });
    }
    return json({ ok: false, error: "Unknown device endpoint." }, 404);
  }
  async webSocketMessage(_socket, message) {
    let data; try { data = JSON.parse(message); } catch { return; }
    if (data.type === "heartbeat") {
      const record = await this.state.storage.get("device");
      if (record) { record.lastSeen = Date.now(); await this.state.storage.put("device", record); }
    }
  }
  async webSocketClose() {}
  async webSocketError() {}
}

const MOBILE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#10131b"><title>PRIMORA Connect</title><style>
*{box-sizing:border-box}body{margin:0;background:#0c1018;color:#f4f2ed;font:16px system-ui;padding:22px;max-width:620px;margin:auto}header{text-align:center;padding:22px 0}header small{color:#d6b66e;letter-spacing:2px}h1{margin:8px 0;font-size:28px}p{color:#aab3c1;line-height:1.5}.panel{background:#171d28;border:1px solid #30394a;border-radius:16px;padding:18px;margin:14px 0}label{display:block;font-size:13px;color:#d6b66e;margin:12px 0 7px}input{width:100%;padding:14px;border-radius:10px;border:1px solid #465168;background:#0d121b;color:white;font-size:16px}button{width:100%;padding:14px;border:0;border-radius:10px;background:#d6b66e;color:#19160e;font-weight:750;font-size:15px;margin-top:10px}button.secondary{background:#283448;color:#f3f5f8}#reader{width:100%;overflow:hidden;border-radius:12px;margin-top:10px}#status{white-space:pre-wrap;font-size:13px;color:#b9c3d2;margin-top:12px}.controls{display:grid;grid-template-columns:1fr 1fr;gap:9px}.controls button{background:#283448;color:#fff}.hidden{display:none}.hint{font-size:12px;color:#818c9c}a{color:#e5c978}</style></head><body><header><small>PRIMORA · WORLDWIDE CONNECT</small><h1>Connect to your computer</h1><p>Scan the PRIMORA Windows QR code or enter its unique device address/code. Both devices need internet access.</p></header>
<section class="panel"><h2>PRIMORA account sign-in</h2><p>Use the same Account ID and Recovery Key you created in PRIMORA Windows. Your recovery key is never added to the QR link.</p><label for="accountId">Account ID</label><input id="accountId" autocomplete="username" placeholder="PRIMORA Account ID"><label for="recoveryKey">Recovery Key</label><input id="recoveryKey" type="password" autocomplete="current-password" placeholder="64-character recovery key"><button id="accountLogin">Sign in and find my computers</button><div id="accountStatus" class="hint" role="status"></div><div id="accountDevices"></div></section>
<section class="panel"><h2>Scan QR code</h2><p class="hint">Allow camera access when prompted. HTTPS is required for camera scanning.</p><button id="scan">Open camera scanner</button><div id="reader"></div></section>
<section class="panel"><h2>Find a registered computer</h2><label for="device">PRIMORA device ID / address</label><input id="device" placeholder="Enter the computer's unique ID"><label for="pair">Six-digit pairing code</label><input id="pair" inputmode="numeric" maxlength="6" placeholder="Shown on PRIMORA Windows"><button id="connect">Find and pair computer</button><div id="status" role="status"></div></section>
<section class="panel hidden" id="remote"><h2 id="computer">Connected computer</h2><p>Remote controls</p><div class="controls"><button data-cmd="show-welcome">Show welcome</button><button data-cmd="blackout">Blackout</button><button data-cmd="restore">Restore output</button><button data-cmd="previous-verse">Previous verse</button><button data-cmd="next-verse">Next verse</button><button data-cmd="previous-section">Previous song section</button><button data-cmd="next-section">Next song section</button><button data-page="Bible">Open Bible</button><button data-page="Hymns">Open Hymns</button><button data-page="Songs">Open Songs</button><button data-page="Presentations">Presentations</button></div><button class="secondary" id="disconnect">Disconnect this phone</button></section>
<script>
let deviceId="",token="",gateway=location.origin,accountId="",accountToken="";
const $=id=>document.getElementById(id),status=m=>$("status").textContent=m;
async function api(path,body){const r=await fetch(gateway+"/v1/devices/"+encodeURIComponent(deviceId)+path,{method:body?"POST":"GET",headers:{"content-type":"application/json",...(token?{authorization:"Bearer "+token}:{})},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||"Connection failed");return d;}
async function pair(){deviceId=$("device").value.trim().toLowerCase();const code=$("pair").value.trim();if(!/^[a-f0-9-]{20,64}$/.test(deviceId))throw Error("Enter the complete PRIMORA device ID.");if(!/^\d{6}$/.test(code))throw Error("Enter the six-digit code shown on the computer.");status("Finding computer…");const found=await api("/discover");status("Found "+found.name+". Approving this phone…");const paired=await api("/pair/claim",{code,phoneName:navigator.userAgent.slice(0,70)});token=paired.token;$("computer").textContent=paired.deviceName;$("remote").classList.remove("hidden");status("Connected to "+paired.deviceName+".");}
$("connect").onclick=()=>pair().catch(e=>status(e.message));
document.querySelectorAll("[data-cmd],[data-page]").forEach(b=>b.onclick=async()=>{try{await api("/command",{command:b.dataset.cmd||"navigate",page:b.dataset.page||undefined});status("Command sent.");}catch(e){status(e.message);}});
$("disconnect").onclick=()=>{token="";$("remote").classList.add("hidden");status("Phone disconnected. Re-pair to reconnect.");};
$("scan").onclick=async()=>{try{if(!("BarcodeDetector" in window))throw Error("QR scanning is unavailable in this browser. Use your phone camera or enter the device ID manually.");const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"}});const video=document.createElement("video");video.srcObject=stream;video.setAttribute("playsinline","");await video.play();$("reader").replaceChildren(video);const detector=new BarcodeDetector({formats:["qr_code"]});const scan=async()=>{const codes=await detector.detect(video);if(codes.length){const u=new URL(codes[0].rawValue);$("device").value=u.searchParams.get("device")||u.pathname.split("/").filter(Boolean).pop()||"";$("pair").value=u.searchParams.get("code")||"";stream.getTracks().forEach(t=>t.stop());status("QR scanned. Tap Find and pair computer.");return;}requestAnimationFrame(scan);};scan();}catch(e){status(e.message);}};

async function accountRequest(path,body){
 const r=await fetch(gateway+"/v1/accounts/"+encodeURIComponent(accountId)+path,{method:body?"POST":"GET",headers:{"content-type":"application/json",...(accountToken?{authorization:"Bearer "+accountToken}:{})},body:body?JSON.stringify(body):undefined});
 const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||"Account request failed.");return d;
}
async function loadAccountDevices(){
 const d=await accountRequest("/devices");const root=$("accountDevices");root.replaceChildren();
 if(!d.devices.length){root.textContent="No computers have been added to this account yet. Register a Windows computer and choose Add this computer to my account.";return;}
 for(const item of d.devices){
  const card=document.createElement("div");card.className="panel";
  const title=document.createElement("strong");title.textContent=item.name||"PRIMORA computer";card.append(title);
  const state=document.createElement("p");state.textContent=item.online?"Online":"Offline";card.append(state);
  const controls=document.createElement("div");controls.className="controls";
  for(const [label,command,page] of [["Show welcome","show-welcome"],["Blackout","blackout"],["Restore","restore"],["Previous verse","previous-verse"],["Next verse","next-verse"],["Open Bible","navigate","Bible"],["Open Hymns","navigate","Hymns"],["Open Songs","navigate","Songs"]]){
   const button=document.createElement("button");button.textContent=label;button.onclick=async()=>{try{await accountRequest("/devices/"+encodeURIComponent(item.deviceId)+"/command",{command,page});$("accountStatus").textContent="Command sent to "+(item.name||"computer")+".";
    }catch(e){$("accountStatus").textContent=e.message;}};controls.append(button);
  }
  card.append(controls);root.append(card);
 }
}
$("accountLogin").onclick=async()=>{
 try{accountId=$("accountId").value.trim();const recoveryKey=$("recoveryKey").value.trim();if(!accountId||!recoveryKey)throw Error("Enter both your Account ID and Recovery Key.");
  $("accountStatus").textContent="Signing in…";const r=await fetch(gateway+"/v1/accounts/authenticate",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({accountId,recoveryKey})});const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||"Sign-in failed.");
  accountToken=d.sessionToken;$("recoveryKey").value="";$("accountStatus").textContent="Signed in. Loading your computers…";await loadAccountDevices();$("accountStatus").textContent="Signed in. Your account computers are listed below.";
 }catch(e){$("accountStatus").textContent=e.message;}
};
const params=new URLSearchParams(location.search);if(params.get("device"))$("device").value=params.get("device");if(params.get("code"))$("pair").value=params.get("code");
</script></body></html>`;
