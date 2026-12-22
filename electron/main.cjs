const { app, BrowserWindow, ipcMain, dialog, safeStorage } = require("electron");
const path = require("path");
const fs = require("fs");
const zlib = require("zlib");
const { spawn } = require("child_process");
const http = require("http");
const os = require("os");
const crypto = require("crypto");
const QRCode = require("qrcode");

// Keep Chromium's disk cache in a dedicated, writable Windows user cache folder.
// This avoids permission/locking problems in the default Electron cache location.
const localCacheRoot = process.env.LOCALAPPDATA || app.getPath("temp");
const chromiumCachePath = path.join(localCacheRoot, "ChurchMediaStudio", "Cache");
try {
  fs.mkdirSync(chromiumCachePath, { recursive: true });
  app.setPath("cache", chromiumCachePath);
  app.commandLine.appendSwitch("disk-cache-dir", chromiumCachePath);
  app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");
} catch (error) {
  console.warn("Could not configure the dedicated Chromium cache folder:", error);
}

let ndiProcess = null;
let ndiReady = false;
let ndiStartPromise = null;
let ndiFrameWritePromise = Promise.resolve();
const FRAME_BYTES = 960 * 540 * 4;

function ndiPaths() {
  if (app.isPackaged) {
    const dir = path.join(process.resourcesPath, "ndi");
    return { exe: path.join(dir, "ndi_sender.exe"), dllDirs: [dir] };
  }
  const releaseDir = path.join(__dirname, "..", "native", "build", "Release");
  return {
    exe: path.join(releaseDir, "ndi_sender.exe"),
    dllDirs: [releaseDir, path.join(__dirname, "..", "native", "bin"),
      "C:\\Program Files\\NDI\\NDI 6 SDK\\Bin\\x64",
      "C:\\Program Files\\NDI\\NDI 6 Runtime\\v6"]
  };
}

function sendNdiStatus(message) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("ndi:status", message);
  }
}

function stopNdiProcess() {
  const child = ndiProcess;
  ndiProcess = null;
  ndiReady = false;
  ndiStartPromise = null;
  if (!child) return;
  try {
    if (child.stdin && !child.stdin.destroyed && child.stdin.writable) child.stdin.end();
  } catch (_) {}
  const killTimer = setTimeout(() => {
    try { if (child.exitCode === null && !child.killed) child.kill(); } catch (_) {}
  }, 1200);
  killTimer.unref?.();
  child.once("close", () => clearTimeout(killTimer));
}

ipcMain.handle("ndi:start", async () => {
  if (process.platform !== "win32") {
    const message = "NDI output is not yet available in this macOS build. The current NDI sender uses the Windows NDI runtime.";
    sendNdiStatus({ type: "error", text: message });
    return { ok: false, error: message };
  }
  if (ndiReady && ndiProcess && ndiProcess.exitCode === null) {
    return { ok: true, ready: true, alreadyRunning: true };
  }
  if (ndiStartPromise) return ndiStartPromise;

  ndiStartPromise = new Promise((resolve) => {
    const paths = ndiPaths();
    if (!fs.existsSync(paths.exe)) {
      ndiStartPromise = null;
      resolve({ ok: false, error: "NDI sender executable not found: " + paths.exe + ". Run npm.cmd run build:ndi." });
      return;
    }

    const dllDirs = paths.dllDirs.filter(dir => fs.existsSync(dir));
    const dllPath = dllDirs.join(path.delimiter);
    const child = spawn(paths.exe, [], {
      cwd: path.dirname(paths.exe),
      env: { ...process.env, PATH: dllPath + path.delimiter + (process.env.PATH || "") },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    ndiProcess = child;
    ndiReady = false;
    let settled = false;
    let stdoutBuffer = "";
    let stderrBuffer = "";
    const readyTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      sendNdiStatus({ type: "error", text: "NDI sender did not report READY within 12 seconds. " + (stderrBuffer || "Check NDI 6 Runtime and the sender DLL.") });
      stopNdiProcess();
      resolve({ ok: false, error: "NDI sender did not become ready. " + (stderrBuffer || "Check NDI 6 Runtime and DLL files.") });
      ndiStartPromise = null;
    }, 12000);

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() || "";
      for (const line of lines.filter(Boolean)) {
        if (line.startsWith("READY:")) {
          ndiReady = true;
          sendNdiStatus({ type: "ready", text: line });
          if (!settled) {
            settled = true;
            clearTimeout(readyTimer);
            resolve({ ok: true, ready: true });
          }
        } else {
          sendNdiStatus({ type: "status", text: line });
        }
      }
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", chunk => {
      stderrBuffer = (stderrBuffer + chunk).slice(-4000);
      sendNdiStatus({ type: "error", text: chunk.trim() });
    });

    child.stdin.on("error", error => {
      ndiReady = false;
      sendNdiStatus({ type: "error", text: "NDI input pipe error: " + error.message });
    });

    child.on("error", error => {
      ndiReady = false;
      if (ndiProcess === child) ndiProcess = null;
      clearTimeout(readyTimer);
      const message = "Could not launch NDI sender: " + error.message;
      sendNdiStatus({ type: "error", text: message });
      if (!settled) {
        settled = true;
        resolve({ ok: false, error: message });
      }
      ndiStartPromise = null;
    });

    child.on("close", (code, signal) => {
      ndiReady = false;
      if (ndiProcess === child) ndiProcess = null;
      const detail = `NDI sender exited (code ${code}, signal ${signal || "none"})`;
      sendNdiStatus({ type: "stopped", text: detail + (stderrBuffer ? " · " + stderrBuffer.trim() : "") });
      if (!settled) {
        settled = true;
        clearTimeout(readyTimer);
        resolve({ ok: false, error: detail + (stderrBuffer ? ": " + stderrBuffer.trim() : "") });
      }
      ndiStartPromise = null;
    });
  });

  return ndiStartPromise;
});

ipcMain.handle("ndi:stop", async () => {
  stopNdiProcess();
  sendNdiStatus({ type: "stopped", text: "NDI sender stopped by user." });
  return { ok: true };
});

ipcMain.handle("ndi:frame", async (_event, frameData) => {
  const child = ndiProcess;
  if (!child || child.exitCode !== null || child.killed || !ndiReady ||
      !child.stdin || child.stdin.destroyed || !child.stdin.writable) {
    return { ok: false, error: "NDI sender is not ready." };
  }

  let buffer;
  try { buffer = Buffer.from(frameData); }
  catch (error) { return { ok: false, error: "Invalid NDI frame data: " + error.message }; }

  if (buffer.length !== FRAME_BYTES) {
    return { ok: false, error: "Invalid NDI frame size: " + buffer.length + "; expected " + FRAME_BYTES };
  }

  // Serialize complete frame writes to prevent overlapping pipe transfers.
  const writeTask = ndiFrameWritePromise.then(() => new Promise((resolve) => {
    if (ndiProcess !== child || !ndiReady || child.stdin.destroyed || !child.stdin.writable) {
      resolve({ ok: false, error: "NDI sender stopped before the frame could be written." });
      return;
    }
    try {
      child.stdin.write(buffer, (error) => {
        if (error) {
          ndiReady = false;
          const message = "NDI frame pipe write failed: " + error.message;
          sendNdiStatus({ type: "error", text: message });
          resolve({ ok: false, error: message });
        } else {
          resolve({ ok: true });
        }
      });
    } catch (error) {
      ndiReady = false;
      const message = "Could not write NDI frame: " + error.message;
      sendNdiStatus({ type: "error", text: message });
      resolve({ ok: false, error: message });
    }
  }));
  ndiFrameWritePromise = writeTask.then(() => undefined, () => undefined);
  return writeTask;
});

// GitHub Releases updater. The repository owner/name are configured in package.json.
let autoUpdater = null;
try {
  ({ autoUpdater } = require("electron-updater"));
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;

  const sendUpdateStatus = (message) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("updates:status", message);
    }
  };
  autoUpdater.on("checking-for-update", () => sendUpdateStatus({ type: "checking" }));
  autoUpdater.on("update-available", info => sendUpdateStatus({ type: "available", info: {
    version: info.version, releaseNotes: info.releaseNotes || ""
  }}));
  autoUpdater.on("update-not-available", () => sendUpdateStatus({ type: "not-available" }));
  autoUpdater.on("download-progress", progress => sendUpdateStatus({ type: "progress", percent: progress.percent }));
  autoUpdater.on("update-downloaded", info => sendUpdateStatus({ type: "downloaded", info: {
    version: info.version, releaseNotes: info.releaseNotes || ""
  }}));
  autoUpdater.on("error", error => sendUpdateStatus({ type: "error", text: error?.message || "Updater error." }));
} catch (error) {
  console.error("PRIMORA updater could not load:", error);
}

ipcMain.handle("bible:read", async (_event, fileName) => {
  if (typeof fileName !== "string" || !/^[a-z0-9_-]+\.txt$/i.test(fileName)) {
    throw new Error("Invalid bundled Bible filename.");
  }
  const baseDir = app.isPackaged
    ? path.join(app.getAppPath(), "dist", "bibles")
    : path.join(__dirname, "..", "public", "bibles");
  const packedPath = path.resolve(baseDir, fileName + ".gz");
  const safeRoot = path.resolve(baseDir) + path.sep;
  if (!packedPath.startsWith(safeRoot)) throw new Error("Invalid Bible file path.");
  const compressed = await fs.promises.readFile(packedPath);
  return zlib.gunzipSync(compressed).toString("utf8");
});

ipcMain.handle("app:info", () => ({
  name: "PRIMORA",
  version: app.getVersion(),
  platform: process.platform,
  isPackaged: app.isPackaged
}));

ipcMain.handle("updates:check", async () => {
  if (!app.isPackaged) return { ok: false, error: "Update checks are available in the installed Windows application, not the development preview." };
  if (!autoUpdater) return { ok: false, error: "The update module is missing. Install dependencies and rebuild the application." };
  try {
    await autoUpdater.checkForUpdates();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error?.message || "Could not check GitHub Releases." };
  }
});

ipcMain.handle("updates:download", async () => {
  if (!app.isPackaged || !autoUpdater) return { ok: false, error: "The updater is not available in this build." };
  try {
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error?.message || "Could not download the update." };
  }
});

ipcMain.handle("updates:install", () => {
  if (!app.isPackaged || !autoUpdater) return { ok: false, error: "The updater is not available in this build." };
  autoUpdater.quitAndInstall(false, true);
  return { ok: true };
});


// PRIMORA declarative plugin manager. Plugin packages are data-only; no plugin code is executed.
const PLUGIN_PAGES = new Set(["Dashboard","Bible","Hymns","Songs","Presentations","Service Planner","Live Composition","Templates & 3D","Lower Thirds","Media Library","Announcements","Countdown","Stage Views","Recording Studio","NDI & OBS","Updates","Plugins","Settings"]);
const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9.-]{2,63}$/;
function getPluginRoot() { return path.join(app.getPath("userData"), "plugins"); }
function getPluginStatePath() { return path.join(getPluginRoot(), "plugin-state.json"); }
function validatePluginManifest(m) {
  if (!m || typeof m !== "object" || Array.isArray(m)) throw new Error("Plugin manifest must be a JSON object.");
  if (typeof m.id !== "string" || !PLUGIN_ID_PATTERN.test(m.id)) throw new Error("Plugin ID must be 3–64 lowercase letters, numbers, dots or hyphens.");
  if (typeof m.name !== "string" || !m.name.trim() || m.name.length > 80) throw new Error("Plugin name is missing or too long.");
  if (typeof m.version !== "string" || !/^\d+\.\d+\.\d+([+-][a-zA-Z0-9.-]+)?$/.test(m.version)) throw new Error("Plugin version must use semantic versioning, such as 1.0.0.");
  if (typeof m.description !== "string" || m.description.length > 500) throw new Error("Plugin description is missing or too long.");
  if (typeof m.author !== "string" || m.author.length > 100) throw new Error("Plugin author is missing or too long.");
  const actions = m.quickActions ?? [];
  if (!Array.isArray(actions) || actions.length > 20) throw new Error("A plugin may provide at most 20 quick actions.");
  const ids = new Set();
  for (const a of actions) {
    if (!a || typeof a !== "object" || typeof a.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(a.id) ||
        typeof a.label !== "string" || !a.label.trim() || a.label.length > 50 ||
        typeof a.description !== "string" || a.description.length > 160 ||
        a.action?.type !== "open-page" || !PLUGIN_PAGES.has(a.action.page)) throw new Error("Invalid quick action. Only approved open-page actions are supported.");
    if (ids.has(a.id)) throw new Error("Plugin quick-action IDs must be unique.");
    ids.add(a.id);
  }
  return { id:m.id, name:m.name.trim(), version:m.version, description:m.description.trim(), author:m.author.trim(),
    quickActions:actions.map(a=>({id:a.id,label:a.label.trim(),description:a.description.trim(),action:{type:"open-page",page:a.action.page}})) };
}
async function readPluginState() {
  try { const v=JSON.parse(await fs.promises.readFile(getPluginStatePath(),"utf8")); return v && typeof v==="object" && !Array.isArray(v) ? v : {}; }
  catch { return {}; }
}
async function listInstalledPlugins() {
  const root=getPluginRoot(); await fs.promises.mkdir(root,{recursive:true});
  const state=await readPluginState(), entries=await fs.promises.readdir(root,{withFileTypes:true}), plugins=[];
  for (const entry of entries) {
    if (!entry.isDirectory() || !PLUGIN_ID_PATTERN.test(entry.name)) continue;
    try {
      const manifest=validatePluginManifest(JSON.parse(await fs.promises.readFile(path.join(root,entry.name,"manifest.json"),"utf8")));
      if (manifest.id===entry.name) plugins.push({manifest,enabled:state[manifest.id]!==false});
    } catch (error) { console.warn("Skipping invalid PRIMORA plugin:",entry.name,error.message); }
  }
  return plugins.sort((a,b)=>a.manifest.name.localeCompare(b.manifest.name));
}
function extractPluginZip(zipPath,destination) {
  return new Promise((resolve,reject)=>{
    if (process.platform!=="win32") return reject(new Error("ZIP plugin installation is currently supported on Windows only."));
    const script = [
      "Add-Type -AssemblyName System.IO.Compression.FileSystem",
      "$zipPath = $env:PRIMORA_PLUGIN_ZIP",
      "$dest = [IO.Path]::GetFullPath($env:PRIMORA_PLUGIN_DEST)",
      "$root = $dest.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar",
      "$archive = [IO.Compression.ZipFile]::OpenRead($zipPath)",
      "try {",
      "  $total = 0; $count = 0",
      "  foreach ($entry in $archive.Entries) {",
      "    $count++; if ($count -gt 1000) { throw 'Plugin archive contains too many files.' }",
      "    $name = $entry.FullName.Replace('/', '\\\\')",
      "    if ([IO.Path]::IsPathRooted($name) -or $name -match '(^|\\\\)\\.\\.(\\\\|$)' -or $name -match '^[A-Za-z]:') { throw 'Unsafe path in plugin archive.' }",
      "    $target = [IO.Path]::GetFullPath((Join-Path $dest $name))",
      "    if (-not $target.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe path in plugin archive.' }",
      "    $total += $entry.Length; if ($total -gt 157286400) { throw 'Plugin expands beyond the 150 MB safety limit.' }",
      "  }",
      "} finally { $archive.Dispose() }",
      "[IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $dest)"
    ].join("\n");
    const child=spawn("powershell.exe",["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-Command",script],{
      windowsHide:true,env:{...process.env,PRIMORA_PLUGIN_ZIP:zipPath,PRIMORA_PLUGIN_DEST:destination}
    });
    let stderr=""; child.stderr.setEncoding("utf8"); child.stderr.on("data",chunk=>{stderr=(stderr+chunk).slice(-4000);});
    child.on("error",reject); child.on("close",code=>code===0?resolve():reject(new Error(stderr.trim()||"Could not safely extract the plugin ZIP.")));
  });
}
ipcMain.handle("plugins:list",async()=>({ok:true,plugins:await listInstalledPlugins()}));
ipcMain.handle("plugins:install",async()=>{
  const picked=await dialog.showOpenDialog({title:"Install PRIMORA plugin",properties:["openFile"],filters:[{name:"PRIMORA Plugin ZIP",extensions:["zip"]}]});
  if(picked.canceled||!picked.filePaths?.[0]) return {ok:false,canceled:true};
  const zipPath=picked.filePaths[0], stat=await fs.promises.stat(zipPath);
  if(stat.size>200*1024*1024) return {ok:false,error:"Plugin ZIP exceeds the 200 MB compressed-size limit."};
  const root=getPluginRoot(); await fs.promises.mkdir(root,{recursive:true});
  const staging=path.join(root,".staging-"+Date.now()+"-"+Math.random().toString(36).slice(2));
  await fs.promises.mkdir(staging,{recursive:false});
  let backup="";
  try {
    await extractPluginZip(zipPath,staging);
    const manifest=validatePluginManifest(JSON.parse(await fs.promises.readFile(path.join(staging,"manifest.json"),"utf8")));
    const target=path.join(root,manifest.id); backup=target+".previous-"+Date.now();
    try { await fs.promises.rename(target,backup); } catch(error) { if(error.code!=="ENOENT") throw error; }
    try { await fs.promises.rename(staging,target); }
    catch(error) { try { await fs.promises.rename(backup,target); } catch(_) {} throw error; }
    if(backup) await fs.promises.rm(backup,{recursive:true,force:true});
    return {ok:true,plugins:await listInstalledPlugins()};
  } catch(error) {
    await fs.promises.rm(staging,{recursive:true,force:true});
    return {ok:false,error:error?.message||"Plugin installation failed."};
  }
});
ipcMain.handle("plugins:set-enabled",async(_event,pluginId,enabled)=>{
  if(typeof pluginId!=="string"||!PLUGIN_ID_PATTERN.test(pluginId)||typeof enabled!=="boolean") return {ok:false,error:"Invalid plugin setting."};
  const installed=await listInstalledPlugins();
  if(!installed.some(item=>item.manifest.id===pluginId)) return {ok:false,error:"Plugin is not installed."};
  const state=await readPluginState(); state[pluginId]=enabled;
  await fs.promises.mkdir(getPluginRoot(),{recursive:true});
  await fs.promises.writeFile(getPluginStatePath(),JSON.stringify(state,null,2),"utf8");
  return {ok:true,plugins:await listInstalledPlugins()};
});
ipcMain.handle("plugins:remove",async(_event,pluginId)=>{
  if(typeof pluginId!=="string"||!PLUGIN_ID_PATTERN.test(pluginId)) return {ok:false,error:"Invalid plugin ID."};
  await fs.promises.rm(path.join(getPluginRoot(),pluginId),{recursive:true,force:true});
  const state=await readPluginState(); delete state[pluginId];
  await fs.promises.writeFile(getPluginStatePath(),JSON.stringify(state,null,2),"utf8");
  return {ok:true,plugins:await listInstalledPlugins()};
});


// PRIMORA phone remote: local-network only, random per-session pairing token, no cloud relay.
let remoteServer = null;
let remoteSession = null;
const REMOTE_PAGES = new Set(["Dashboard","Bible","Hymns","Songs","Presentations","Countdown","NDI & OBS","Live Composition","Service Planner"]);
const REMOTE_COMMANDS = new Set(["show-welcome","blackout","restore","next-verse","previous-verse","next-section","previous-section","navigate"]);
function findLanIPv4() {
  const interfaces = os.networkInterfaces();
  const addresses = Object.values(interfaces).flat().filter(item => item && item.family === "IPv4" && !item.internal);
  const preferred = addresses.find(item => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address));
  return (preferred || addresses[0])?.address || "";
}
function tokenMatches(candidate, expected) {
  if (typeof candidate !== "string" || typeof expected !== "string") return false;
  const left = Buffer.from(candidate), right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function remoteHtml(token) {
  return [
    "<!doctype html><html lang='en'><head><meta name='viewport' content='width=device-width,initial-scale=1'><meta name='theme-color' content='#0b0d13'><title>PRIMORA Remote</title><style>",
    "*{box-sizing:border-box}body{margin:0;padding:20px;background:#090c13;color:#f5f1e8;font:16px system-ui;max-width:620px;margin:auto}",
    "header{padding:16px 4px 22px;border-bottom:1px solid #33313a}small{color:#d8b76e;letter-spacing:2px}h1{font-size:27px;margin:8px 0}p{color:#aab2c0;line-height:1.5}",
    ".grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:18px 0}button{border:1px solid #45404a;border-radius:12px;background:#171b25;color:#f5f1e8;padding:17px 10px;font-size:15px;font-weight:650;min-height:66px}",
    "button:active{background:#41341e;border-color:#d8b76e}.gold{background:#d8b76e;color:#17130b;border:0}.danger{border-color:#8e4848;color:#ffbcbc}.wide{grid-column:1/-1}",
    ".status{padding:12px;border:1px solid #343b49;border-radius:9px;color:#aeb8c7;font-size:13px;margin-top:14px}.group{color:#d8b76e;font-size:11px;letter-spacing:1.5px;margin:22px 0 8px}footer{font-size:11px;color:#7e8795;text-align:center;padding:24px 0}",
    "</style></head><body><header><small>PRIMORA · PHONE REMOTE</small><h1>Service Control</h1><p>Connected to your local PRIMORA computer. Keep both devices on the same Wi-Fi network.</p></header>",
    "<div class='group'>LIVE OUTPUT</div><div class='grid'><button class='gold wide' onclick=\"send('show-welcome')\">Show Welcome</button><button class='danger' onclick=\"send('blackout')\">Blackout</button><button onclick=\"send('restore')\">Restore Output</button></div>",
    "<div class='group'>SCRIPTURE & WORSHIP</div><div class='grid'><button onclick=\"send('previous-verse')\">← Previous Verse</button><button onclick=\"send('next-verse')\">Next Verse →</button><button onclick=\"send('previous-section')\">← Previous Song Section</button><button onclick=\"send('next-section')\">Next Song Section →</button></div>",
    "<div class='group'>OPEN WORKSPACE</div><div class='grid'><button onclick=\"send('navigate','Bible')\">Bible</button><button onclick=\"send('navigate','Hymns')\">Hymns</button><button onclick=\"send('navigate','Songs')\">Songs</button><button onclick=\"send('navigate','Presentations')\">Presentations</button><button onclick=\"send('navigate','Countdown')\">Countdown</button><button onclick=\"send('navigate','NDI & OBS')\">NDI & OBS</button><button class='wide' onclick=\"send('navigate','Live Composition')\">Live Camera & Composition</button></div>",
    "<div id='status' class='status'>Ready. Choose a control.</div><footer>PRIMORA Remote · Local network session · Pairing token protected</footer>",
    "<script>const token='", token, "';async function send(command,page){const s=document.getElementById('status');s.textContent='Sending command…';try{const r=await fetch('/api/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,command,page})});const d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||'Command rejected');s.textContent='✓ '+(d.message||'Command sent to PRIMORA');}catch(e){s.textContent='Connection error: '+e.message;}}</script></body></html>"
  ].join("");
}
async function startRemoteServer() {
  if (remoteServer && remoteSession) return { ok:true, ...remoteSession };
  const ip = findLanIPv4();
  if (!ip) return { ok:false, error:"No active LAN IPv4 address was found. Connect this PC to the same Wi-Fi network as your phone." };
  const token = crypto.randomBytes(32).toString("hex");
  const server = http.createServer((req,res) => {
    const requestUrl = new URL(req.url, "http://127.0.0.1");
    res.setHeader("Cache-Control","no-store");
    if (req.method === "GET" && requestUrl.pathname === "/remote") {
      if (!tokenMatches(requestUrl.searchParams.get("token"),token)) { res.writeHead(403); res.end("Pairing token required."); return; }
      res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","X-Content-Type-Options":"nosniff"});
      res.end(remoteHtml(token)); return;
    }
    if (req.method === "POST" && requestUrl.pathname === "/api/control") {
      let raw="", tooLarge=false;
      req.on("data",chunk=>{raw+=chunk;if(raw.length>8192){tooLarge=true;req.destroy();}});
      req.on("end",()=>{
        if(tooLarge)return;
        try {
          const body=JSON.parse(raw||"{}");
          if(!tokenMatches(body.token,token)){res.writeHead(403,{"Content-Type":"application/json"});res.end(JSON.stringify({ok:false,error:"Pairing token is invalid."}));return;}
          if(!REMOTE_COMMANDS.has(body.command)){res.writeHead(400,{"Content-Type":"application/json"});res.end(JSON.stringify({ok:false,error:"Unsupported remote command."}));return;}
          if(body.command==="navigate"&&!REMOTE_PAGES.has(body.page)){res.writeHead(400,{"Content-Type":"application/json"});res.end(JSON.stringify({ok:false,error:"Workspace is not available to the remote."}));return;}
          const message={command:body.command,page:body.page};
          for(const win of BrowserWindow.getAllWindows()){if(!win.isDestroyed())win.webContents.send("remote:command",message);}
          res.writeHead(200,{"Content-Type":"application/json"});res.end(JSON.stringify({ok:true,message:"Command sent."}));
        } catch {res.writeHead(400,{"Content-Type":"application/json"});res.end(JSON.stringify({ok:false,error:"Invalid command request."}));}
      }); return;
    }
    res.writeHead(404,{"Content-Type":"text/plain"});res.end("Not found.");
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"0.0.0.0",resolve);});
  const port=server.address().port;
  const url="http://"+ip+":"+port+"/remote?token="+token;
  const qrDataUrl=await QRCode.toDataURL(url,{width:300,margin:2,errorCorrectionLevel:"M"});
  remoteServer=server; remoteSession={url,qrDataUrl,ip,port};
  return {ok:true,...remoteSession};
}
function stopRemoteServer() {
  if(remoteServer){try{remoteServer.close();}catch(_){}}
  remoteServer=null;remoteSession=null;
  return {ok:true};
}
ipcMain.handle("remote:start",startRemoteServer);
ipcMain.handle("remote:stop",()=>stopRemoteServer());
ipcMain.handle("remote:status",()=>({ok:true,active:!!remoteServer,session:remoteSession}));


/* PRIMORA Worldwide Remote — outbound connection to the public gateway.
   The desktop never opens an inbound router port. Device secrets are encrypted
   with Electron safeStorage (Windows DPAPI) before being written to userData. */
let worldwideSocket = null;
let worldwideHeartbeat = null;
let worldwideReconnectTimer = null;
let worldwideConfig = null;
let worldwideActive = false;
let worldwideWanted = false;
let worldwideGateway = "";
let worldwidePairing = null;
let worldwideStarting = false;

function worldwideConfigPath() { return path.join(app.getPath("userData"), "worldwide-remote.json"); }
async function loadWorldwideConfig() {
  if (worldwideConfig) return worldwideConfig;
  try {
    const saved = JSON.parse(await fs.promises.readFile(worldwideConfigPath(), "utf8"));
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure storage is unavailable.");
    worldwideConfig = { gateway: saved.gateway, deviceId: saved.deviceId, secret: safeStorage.decryptString(Buffer.from(saved.encryptedSecret, "base64")) };
    return worldwideConfig;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
async function saveWorldwideConfig(config) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure storage is unavailable; PRIMORA will not save the device secret in plaintext.");
  const encryptedSecret = safeStorage.encryptString(config.secret).toString("base64");
  await fs.promises.writeFile(worldwideConfigPath(), JSON.stringify({ gateway: config.gateway, deviceId: config.deviceId, encryptedSecret }, null, 2), { mode: 0o600 });
  worldwideConfig = config;
}
function normalizeWorldwideGateway(value) {
  const parsed = new URL(String(value || ""));
  if (parsed.protocol !== "https:") throw new Error("Worldwide remote requires a public HTTPS gateway URL.");
  return parsed.origin;
}
function sendWorldwideStatus(payload) {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send("remote:worldwide-status", payload);
}
function stopWorldwideSocket() {
  worldwideWanted = false;
  worldwideActive = false;
  if (worldwideHeartbeat) clearInterval(worldwideHeartbeat);
  if (worldwideReconnectTimer) clearTimeout(worldwideReconnectTimer);
  worldwideHeartbeat = null; worldwideReconnectTimer = null;
  const socket = worldwideSocket; worldwideSocket = null;
  try { socket?.close(1000, "PRIMORA remote stopped"); } catch (_) {}
}
function connectWorldwideSocket(config) {
  stopWorldwideSocket();
  worldwideWanted = true;
  const endpoint = config.gateway.replace(/^https:/, "wss:") + "/v1/devices/" + encodeURIComponent(config.deviceId) + "/connect?secret=" + encodeURIComponent(config.secret);
  let socket;
  try {
    if (typeof WebSocket !== "function") throw new Error("This Electron runtime does not provide the WebSocket client required for worldwide remote. Update Electron before enabling this feature.");
    socket = new WebSocket(endpoint);
  } catch (error) {
    sendWorldwideStatus({ type: "error", text: error.message });
    return;
  }
  worldwideSocket = socket;
  socket.addEventListener("open", () => {
    worldwideActive = true;
    sendWorldwideStatus({ type: "connected", text: "Connected securely to the PRIMORA worldwide gateway." });
    worldwideHeartbeat = setInterval(() => {
      try { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "heartbeat" })); } catch (_) {}
    }, 20000);
  });
  socket.addEventListener("message", event => {
    try {
      const data = JSON.parse(String(event.data || "{}"));
      if (data.type === "command" && REMOTE_COMMANDS.has(data.command) &&
          (data.command !== "navigate" || REMOTE_PAGES.has(data.page))) {
        const message = { command: data.command, page: data.page || undefined };
        for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send("remote:command", message);
        sendWorldwideStatus({ type: "command", text: "A remote command was received." });
      }
    } catch (error) { console.warn("Ignored invalid worldwide remote message:", error.message); }
  });
  socket.addEventListener("close", () => {
    if (worldwideSocket === socket) worldwideSocket = null;
    worldwideActive = false;
    if (worldwideHeartbeat) clearInterval(worldwideHeartbeat);
    worldwideHeartbeat = null;
    sendWorldwideStatus({ type: "reconnecting", text: "Worldwide connection interrupted. Reconnecting…" });
    if (worldwideWanted && worldwideConfig) worldwideReconnectTimer = setTimeout(() => connectWorldwideSocket(worldwideConfig), 5000);
  });
  socket.addEventListener("error", () => sendWorldwideStatus({ type: "error", text: "Worldwide gateway connection error." }));
}
async function startWorldwideRemote(input = {}) {
  if (worldwideStarting) throw new Error("Worldwide remote is already starting.");
  worldwideStarting = true;
  try {
    const requestedGateway = normalizeWorldwideGateway(input.gateway || worldwideConfig?.gateway || (await loadWorldwideConfig())?.gateway);
    let config = await loadWorldwideConfig();
    if (!config) config = { gateway: requestedGateway, deviceId: crypto.randomUUID(), secret: crypto.randomBytes(32).toString("hex") };
    config.gateway = requestedGateway;
    const register = await fetch(config.gateway + "/v1/devices/" + encodeURIComponent(config.deviceId) + "/register", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: config.secret, name: os.hostname().slice(0, 80) })
    });
    const registered = await register.json().catch(() => ({}));
    if (!register.ok || !registered.ok) throw new Error(registered.error || "Could not register this PRIMORA computer with the gateway.");
    const pairResponse = await fetch(config.gateway + "/v1/devices/" + encodeURIComponent(config.deviceId) + "/pair/create", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret: config.secret })
    });
    const pairData = await pairResponse.json().catch(() => ({}));
    if (!pairResponse.ok || !pairData.ok) throw new Error(pairData.error || "Could not create a phone pairing code.");
    await saveWorldwideConfig(config);
    worldwidePairing = { code: pairData.code, expiresAt: Date.now() + (pairData.expiresInSeconds || 300) * 1000 };
    const address = config.gateway + "/mobile?device=" + encodeURIComponent(config.deviceId) + "&code=" + encodeURIComponent(pairData.code);
    const qrDataUrl = await QRCode.toDataURL(address, { width: 320, margin: 2, errorCorrectionLevel: "M" });
    worldwideGateway = config.gateway;
    connectWorldwideSocket(config);
    return { ok: true, gateway: config.gateway, deviceId: config.deviceId, deviceName: os.hostname(), code: pairData.code, address, qrDataUrl, expiresInSeconds: pairData.expiresInSeconds || 300 };
  } finally { worldwideStarting = false; }
}
ipcMain.handle("remote:worldwide-start", async (_event, input) => {
  try { return await startWorldwideRemote(input || {}); }
  catch (error) { return { ok: false, error: error?.message || "Could not start worldwide remote." }; }
});
ipcMain.handle("remote:worldwide-stop", () => {
  stopWorldwideSocket(); worldwidePairing = null;
  sendWorldwideStatus({ type: "stopped", text: "Worldwide remote disconnected." });
  return { ok: true };
});
ipcMain.handle("remote:worldwide-status", async () => {
  const config = await loadWorldwideConfig().catch(() => null);
  return { ok: true, configured: !!config, active: worldwideActive, gateway: config?.gateway || "", deviceId: config?.deviceId || "", pairing: worldwidePairing };
});


/* PRIMORA Connect account credentials. Session and recovery secrets are protected by safeStorage. */
let connectAccountCache = null;
function connectAccountPath() { return path.join(app.getPath("userData"), "connect-account.json"); }
async function loadConnectAccount() {
  if (connectAccountCache) return connectAccountCache;
  try {
    const saved = JSON.parse(await fs.promises.readFile(connectAccountPath(), "utf8"));
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure storage is unavailable.");
    connectAccountCache = {
      gateway: saved.gateway,
      accountId: saved.accountId,
      recoveryKey: safeStorage.decryptString(Buffer.from(saved.encryptedRecoveryKey, "base64")),
      sessionToken: safeStorage.decryptString(Buffer.from(saved.encryptedSessionToken, "base64"))
    };
    return connectAccountCache;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
async function saveConnectAccount(account) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Secure storage is unavailable; PRIMORA will not save account secrets in plaintext.");
  const record = {
    gateway: normalizeWorldwideGateway(account.gateway),
    accountId: account.accountId,
    encryptedRecoveryKey: safeStorage.encryptString(account.recoveryKey).toString("base64"),
    encryptedSessionToken: safeStorage.encryptString(account.sessionToken).toString("base64")
  };
  await fs.promises.writeFile(connectAccountPath(), JSON.stringify(record, null, 2), { mode: 0o600 });
  connectAccountCache = account;
}
async function connectAccountFetch(gateway, route, options = {}) {
  const origin = normalizeWorldwideGateway(gateway);
  const response = await fetch(origin + route, {
    method: options.method || "GET",
    headers: { "Content-Type": "application/json", ...(options.token ? { Authorization: "Bearer " + options.token } : {}) },
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.error || "PRIMORA account request failed.");
  return data;
}
ipcMain.handle("connect:account-create", async (_event, input = {}) => {
  try {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure storage is unavailable. PRIMORA will not create an account until it can protect your Recovery Key.");
    const gateway = normalizeWorldwideGateway(input.gateway);
    const data = await connectAccountFetch(gateway, "/v1/accounts/create", { method: "POST", body: {} });
    const account = { gateway, accountId: data.accountId, recoveryKey: data.recoveryKey, sessionToken: data.sessionToken };
    await saveConnectAccount(account);
    return { ok: true, accountId: data.accountId, recoveryKey: data.recoveryKey };
  } catch (error) { return { ok: false, error: error?.message || "Could not create PRIMORA account." }; }
});
ipcMain.handle("connect:account-signin", async (_event, input = {}) => {
  try {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure storage is unavailable. PRIMORA will not sign in until it can protect your session.");
    const gateway = normalizeWorldwideGateway(input.gateway);
    const data = await connectAccountFetch(gateway, "/v1/accounts/authenticate", { method: "POST", body: { accountId: input.accountId, recoveryKey: input.recoveryKey } });
    await saveConnectAccount({ gateway, accountId: input.accountId, recoveryKey: input.recoveryKey, sessionToken: data.sessionToken });
    return { ok: true, accountId: input.accountId };
  } catch (error) { return { ok: false, error: error?.message || "Could not sign in to PRIMORA account." }; }
});
ipcMain.handle("connect:account-status", async () => {
  try {
    const account = await loadConnectAccount();
    return { ok: true, signedIn: !!account, accountId: account?.accountId || "", gateway: account?.gateway || "" };
  } catch (error) { return { ok: false, signedIn: false, error: error?.message || "Could not read PRIMORA account." }; }
});
ipcMain.handle("connect:account-devices", async () => {
  try {
    const account = await loadConnectAccount();
    if (!account) throw new Error("Sign in to your PRIMORA account first.");
    const data = await connectAccountFetch(account.gateway, "/v1/accounts/" + encodeURIComponent(account.accountId) + "/devices", { token: account.sessionToken });
    return { ok: true, devices: data.devices || [] };
  } catch (error) { return { ok: false, error: error?.message || "Could not load account devices." }; }
});
ipcMain.handle("connect:account-link-device", async (_event, input = {}) => {
  try {
    const account = await loadConnectAccount();
    const device = await loadWorldwideConfig();
    if (!account || !device) throw new Error("Sign in and register this PRIMORA computer first.");
    const data = await connectAccountFetch(account.gateway, "/v1/accounts/" + encodeURIComponent(account.accountId) + "/devices", {
      method: "POST", token: account.sessionToken, body: { deviceId: device.deviceId, name: input.name || os.hostname(), deviceSecret: device.secret }
    });
    return { ok: true, devices: data.devices || [] };
  } catch (error) { return { ok: false, error: error?.message || "Could not link this computer to your account." }; }
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1500, height: 950, minWidth: 1100, minHeight: 700,
    backgroundColor: "#080a10", title: "PRIMORA",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  if (process.env.NODE_ENV === "development" || !app.isPackaged) {
    win.loadURL("http://127.0.0.1:5173");
  } else {
    win.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}

app.whenReady().then(async () => {
  const savedWorldwideConfig = await loadWorldwideConfig().catch(error => { console.warn("PRIMORA worldwide remote could not restore its saved connection:", error.message); return null; });
  if (savedWorldwideConfig) connectWorldwideSocket(savedWorldwideConfig);
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on("before-quit", () => { stopNdiProcess(); stopRemoteServer(); });
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
