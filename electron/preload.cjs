const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("churchStudio", {
  getAppInfo: () => ipcRenderer.invoke("app:info"),
  startRemote: () => ipcRenderer.invoke("remote:start"),
  stopRemote: () => ipcRenderer.invoke("remote:stop"),
  getRemoteStatus: () => ipcRenderer.invoke("remote:status"),
  startWorldwideRemote: (config) => ipcRenderer.invoke("remote:worldwide-start", config),
  stopWorldwideRemote: () => ipcRenderer.invoke("remote:worldwide-stop"),
  getWorldwideRemoteStatus: () => ipcRenderer.invoke("remote:worldwide-status"),

  createConnectAccount: (input) => ipcRenderer.invoke("connect:account-create", input),
  signInConnectAccount: (input) => ipcRenderer.invoke("connect:account-signin", input),
  getConnectAccountStatus: () => ipcRenderer.invoke("connect:account-status"),
  getConnectAccountDevices: () => ipcRenderer.invoke("connect:account-devices"),
  linkConnectAccountDevice: (input) => ipcRenderer.invoke("connect:account-link-device", input),
  onWorldwideRemoteStatus: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on("remote:worldwide-status", listener);
    return () => ipcRenderer.removeListener("remote:worldwide-status", listener);
  },
  onRemoteCommand: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on("remote:command", listener);
    return () => ipcRenderer.removeListener("remote:command", listener);
  },
  listPlugins: () => ipcRenderer.invoke("plugins:list"),
  installPlugin: () => ipcRenderer.invoke("plugins:install"),
  setPluginEnabled: (pluginId, enabled) => ipcRenderer.invoke("plugins:set-enabled", pluginId, enabled),
  removePlugin: (pluginId) => ipcRenderer.invoke("plugins:remove", pluginId),
  readBibleFile: (fileName) => ipcRenderer.invoke("bible:read", fileName),
  checkForUpdates: () => ipcRenderer.invoke("updates:check"),
  downloadUpdate: () => ipcRenderer.invoke("updates:download"),
  installUpdate: () => ipcRenderer.invoke("updates:install"),
  onUpdateStatus: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on("updates:status", listener);
    return () => ipcRenderer.removeListener("updates:status", listener);
  },
  startNdi: () => ipcRenderer.invoke("ndi:start"),
  stopNdi: () => ipcRenderer.invoke("ndi:stop"),
  sendNdiFrame: (frame) => ipcRenderer.invoke("ndi:frame", frame),
  onNdiStatus: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on("ndi:status", listener);
    return () => ipcRenderer.removeListener("ndi:status", listener);
  }
});
