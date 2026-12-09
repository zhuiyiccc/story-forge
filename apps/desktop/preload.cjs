const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("storyForgeDesktop", {
  isDesktop: true,
  platform: process.platform,
});
