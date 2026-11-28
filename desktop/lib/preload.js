// Cầu nối nhỏ giữa trang Socin Studio và app desktop: chỉ lộ vài hàm cập nhật, không lộ Node.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('socinDesktop', {
  isDesktop: true,
  info: () => ipcRenderer.invoke('desktop:info'),
  checkUpdate: () => ipcRenderer.invoke('desktop:check-update'),
  installUpdate: () => ipcRenderer.invoke('desktop:install-update'),
  skipUpdate: () => ipcRenderer.invoke('desktop:skip-update'),
});
