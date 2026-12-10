const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("storyForgeDesktop", {
  isDesktop: true,
  platform: process.platform,
  pickFolder: (options) => ipcRenderer.invoke("sf:dialog:pick-folder", options ?? {}),
  updater: {
    getState: () => ipcRenderer.invoke("sf:updater:get-state"),
    checkForUpdates: () => ipcRenderer.invoke("sf:updater:check"),
    downloadUpdate: () => ipcRenderer.invoke("sf:updater:download"),
    installUpdate: () => ipcRenderer.invoke("sf:updater:install"),
    setAutoInstallOnReady: (enabled) => ipcRenderer.invoke("sf:updater:set-auto-install", Boolean(enabled)),
    openReleasePage: () => ipcRenderer.invoke("sf:updater:open-release"),
    onStateChange: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("sf:updater:state", listener);
      return () => ipcRenderer.removeListener("sf:updater:state", listener);
    },
  },
});
