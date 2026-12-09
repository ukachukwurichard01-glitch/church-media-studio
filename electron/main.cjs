const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const zlib = require("zlib");
const { spawn } = require("child_process");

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

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on("before-quit", stopNdiProcess);
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
