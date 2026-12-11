// Socin Studio cho máy tính (macOS, Windows, Linux).
// Chạy server Socin Studio (server.js) ở nền bằng chính Node có trong Electron, không cần cài Node.
// Có biểu tượng khay / menu bar, tự khởi động cùng máy, tự cập nhật từ GitHub Releases, máy trạm nối Socin.
'use strict';
const { app, BrowserWindow, Tray, Menu, shell, dialog, Notification, nativeImage, ipcMain } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { fork } = require('child_process');
const core = require('./lib/core');
const { bannerScript } = require('./lib/banner');
const pkg = require('./package.json');

const HIDDEN = process.argv.includes('--hidden');
const IS_MAC = process.platform === 'darwin';
const IS_LINUX = process.platform === 'linux';

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const SRV_DIR = core.serverDir({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, here: __dirname });
const USER_DATA = app.getPath('userData');
const PREFS_FILE = path.join(USER_DATA, 'desktop.json');
const LOG_FILE = path.join(USER_DATA, 'logs', 'server.log');
let prefs = core.loadPrefs(PREFS_FILE);

let win = null, tray = null, child = null, port = 0, external = false, quitting = false;
let restartHistory = [], serverError = '', station = null, uiKey = '';
let upd = { phase: 'none', version: '', current: app.getVersion(), percent: 0, reason: '' };
let updater = null, manualCheck = false;

const logLine = (s) => { try { fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true }); fs.appendFileSync(LOG_FILE, s + '\n'); } catch {} };
const url = (p = '/') => `http://127.0.0.1:${port}${p}`;
// Mở trang kèm mã giao diện (?k=, server đặt cookie rồi bỏ k khỏi địa chỉ): giao diện mới quản lý được cổng MCP (uiauth.js)
const openUrl = (p = '/') => url(p) + (uiKey ? (p.includes('?') ? '&' : '?') + 'k=' + encodeURIComponent(uiKey) : '');

// ---------- Server nền ----------
function fixPath() {
  const shellPath = core.loginShellPath(process.platform);
  process.env.PATH = core.augmentPath({ platform: process.platform, current: process.env.PATH || '', shellPath, home: os.homedir() });
}

async function startServer() {
  const cfgFile = core.ensureConfig({ userData: USER_DATA, srvDir: SRV_DIR, platform: process.platform });
  const want = Number(core.readConfig(cfgFile).port) || 4777;
  // Đã có Socin Studio chạy (ví dụ mở bằng start.command): dùng luôn, tránh hai máy trạm tranh một khoá.
  const ext = await core.probeStudio(want, true);
  if (ext) { port = want; external = true; uiKey = core.readUiKey(ext.workspace); serverError = ''; refreshTray(); return; }
  external = false;
  const log = core.openLog(LOG_FILE);
  log.write(`\n=== ${new Date().toISOString()} Socin Studio ${app.getVersion()} khởi động server (${SRV_DIR}) ===\n`);
  child = fork(path.join(SRV_DIR, 'server.js'), [], {
    cwd: SRV_DIR,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SHUB_CONFIG: cfgFile, SOCIN_STUDIO_VERSION: app.getVersion(), SOCIN_DESKTOP: '1' },
  });
  child.stdout.on('data', (d) => log.write(d.toString()));
  child.stderr.on('data', (d) => log.write(d.toString()));
  const ready = new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 30000);
    child.on('message', (m) => { if (m && m.type === 'listening') { port = m.port; uiKey = String(m.uiKey || ''); clearTimeout(t); resolve(true); } });
    child.once('exit', () => { clearTimeout(t); resolve(false); });
  });
  const me = child;
  child.on('exit', (code, sig) => {
    log.write(`=== server dừng (code ${code}, ${sig || ''}) ===\n`); log.end();
    if (me !== child) return;
    child = null;
    if (quitting) return;
    const r = core.shouldRestart(restartHistory, Date.now()); restartHistory = r.history;
    if (r.ok) { serverError = 'Server dừng bất ngờ, đang chạy lại…'; refreshTray(); setTimeout(() => startServer().then(() => win && win.loadURL(openUrl())).catch(() => {}), 2000); }
    else { serverError = 'Server dừng nhiều lần. Xem nhật ký để biết lỗi.'; refreshTray(); }
  });
  if (await ready) { serverError = ''; refreshTray(); }
  else if (child) serverError = 'Server chưa báo sẵn sàng sau 30 giây. Xem nhật ký.';
}

function stopServer() {
  if (!child) return Promise.resolve();
  const c = child; child = null;
  return new Promise((resolve) => {
    const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch {} resolve(); }, 4000);
    c.once('exit', () => { clearTimeout(t); resolve(); });
    try { c.kill(); } catch { resolve(); }
  });
}

// ---------- Cửa sổ ----------
function showWindow(p = '/') {
  if (!port) return;
  if (IS_MAC && app.dock) app.dock.show();
  if (win && !win.isDestroyed()) {
    if (p !== '/' || !win.webContents.getURL().startsWith(url())) win.loadURL(openUrl(p));
    win.show(); win.focus(); return;
  }
  win = new BrowserWindow({
    width: 1280, height: 840, minWidth: 900, minHeight: 600, title: 'Socin Studio', show: false,
    backgroundColor: '#0f1a1f', icon: IS_LINUX ? path.join(__dirname, 'build', 'tray-linux.png') : undefined,
    webPreferences: { preload: path.join(__dirname, 'lib', 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.once('ready-to-show', () => win.show());
  // Chỉ trang local ở trong app; liên kết ra ngoài mở bằng trình duyệt mặc định.
  const local = (u) => u.startsWith(`http://127.0.0.1:${port}/`) || u.startsWith(`http://localhost:${port}/`);
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    if (local(u)) return { action: 'allow' };
    if (/^https?:\/\//.test(u)) shell.openExternal(u);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, u) => { if (!local(u)) { e.preventDefault(); if (/^https?:\/\//.test(u)) shell.openExternal(u); } });
  win.webContents.on('did-finish-load', () => pushBanner());
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault(); win.hide(); // đóng cửa sổ = ẩn xuống khay, server và máy trạm vẫn chạy
    if (IS_MAC && app.dock) app.dock.hide();
    if (!prefs.toldTray) { prefs.toldTray = true; core.savePrefs(PREFS_FILE, prefs); notify('Socin Studio vẫn chạy nền', 'Máy trạm vẫn nhận việc. Mở lại hoặc thoát từ biểu tượng trên ' + (IS_MAC ? 'thanh menu.' : 'khay hệ thống.')); }
  });
  win.loadURL(openUrl(p));
}

function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  if (onClick) n.on('click', onClick);
  n.show();
}

// ---------- Tự khởi động cùng máy ----------
function applyLoginItem() {
  if (!app.isPackaged) return; // chạy từ mã nguồn thì không đăng ký
  if (IS_LINUX) {
    core.setLinuxAutostart(prefs.openAtLogin, { home: os.homedir(), exec: process.env.APPIMAGE || process.execPath });
  } else {
    app.setLoginItemSettings({ openAtLogin: prefs.openAtLogin, openAsHidden: true, args: ['--hidden'] });
  }
}
function loginItemOn() {
  if (IS_LINUX) return core.linuxAutostartOn(os.homedir());
  try { return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin; } catch { return prefs.openAtLogin; }
}

// ---------- Máy trạm (trạng thái cho menu khay) ----------
async function pollStation() {
  if (!port) return;
  try { const r = await core.api(port, 'GET', '/api/station/status'); station = r.status === 200 ? r.json : null; } catch { station = null; }
  // Đang dùng bản mở sẵn (start.command) mà bản đó đã tắt: tự chạy server riêng.
  if (external && !station && !(await core.probeStudio(port))) { external = false; port = 0; await startServer(); if (win && !win.isDestroyed() && port) win.loadURL(openUrl()); }
  refreshTray();
}
async function toggleStation() {
  if (!station || !station.paired) return showWindow('/station.html');
  try { await core.api(port, 'POST', '/api/station/config', { enabled: !station.enabled }); } catch {}
  pollStation();
}

// ---------- Tự cập nhật (GitHub Releases) ----------
function pushBanner() {
  if (win && !win.isDestroyed()) win.webContents.executeJavaScript(bannerScript(upd)).catch(() => {});
}
function setUpd(patch) { upd = { ...upd, ...patch }; pushBanner(); refreshTray(); if (win && !win.isDestroyed()) win.setProgressBar(upd.phase === 'downloading' ? (upd.percent || 0) / 100 : -1); }

function initUpdater() {
  if (!app.isPackaged) return;
  try { ({ autoUpdater: updater } = require('electron-updater')); } catch { return; }
  updater.autoDownload = false;          // chờ người dùng bấm "Cập nhật"
  updater.autoInstallOnAppQuit = true;   // đã tải mà chưa bấm thì cài khi thoát app
  updater.logger = { info: (e) => logLine('[cập nhật] ' + e), warn: (e) => logLine('[cập nhật] ' + e), error: (e) => logLine('[cập nhật] lỗi: ' + e), debug: () => {} };
  updater.on('update-available', (i) => {
    setUpd({ phase: 'available', version: i.version, percent: 0 });
    if (manualCheck || prefs.skipVersion !== i.version) {
      notify('Có bản Socin Studio mới ' + i.version, 'Bấm để xem và cập nhật.', () => showWindow());
    }
    manualCheck = false;
  });
  updater.on('update-not-available', () => {
    if (manualCheck) dialog.showMessageBox({ type: 'info', message: 'Socin Studio đang là bản mới nhất', detail: 'Phiên bản ' + app.getVersion() });
    manualCheck = false; if (upd.phase === 'available') setUpd({ phase: 'none' });
  });
  updater.on('download-progress', (p) => setUpd({ phase: 'downloading', percent: p.percent }));
  updater.on('update-downloaded', (i) => {
    setUpd({ phase: 'ready', version: i.version });
    notify('Đã tải xong Socin Studio ' + i.version, 'Bấm "Khởi động lại" để cài.', () => showWindow());
  });
  updater.on('error', (e) => {
    const msg = String((e && e.message) || e);
    logLine('[cập nhật] lỗi: ' + msg);
    // Bản Mac ký ad-hoc (chưa có Developer ID) không tự cài được: hướng người dùng tải bản cài mới.
    if (upd.phase === 'downloading' || upd.phase === 'ready' || (IS_MAC && /sign|code ?sign|Squirrel/i.test(msg))) setUpd({ phase: 'manual', reason: IS_MAC ? 'bản Mac chưa ký Developer ID' : 'lỗi khi tải' });
    if (manualCheck) dialog.showMessageBox({ type: 'warning', message: 'Không kiểm tra được bản mới', detail: msg.slice(0, 300) });
    manualCheck = false;
  });
  const check = () => updater.checkForUpdates().catch(() => {});
  setTimeout(check, 15000);
  setInterval(check, 4 * 3600 * 1000);
}
function checkUpdateNow() {
  if (!updater) { dialog.showMessageBox({ type: 'info', message: 'Chỉ bản cài mới tự cập nhật', detail: 'Bạn đang chạy từ mã nguồn.' }); return; }
  manualCheck = true; updater.checkForUpdates().catch(() => {});
}
async function installUpdate() {
  if (upd.phase === 'available' && updater) { setUpd({ phase: 'downloading', percent: 0 }); updater.downloadUpdate().catch(() => {}); return; }
  if (upd.phase === 'ready' && updater) { quitting = true; await stopServer(); updater.quitAndInstall(false, true); return; }
  if (upd.phase === 'manual') shell.openExternal(core.releasePage(pkg.build && pkg.build.publish));
}

ipcMain.handle('desktop:info', () => ({ version: app.getVersion(), platform: process.platform, arch: process.arch, update: upd, external }));
ipcMain.handle('desktop:check-update', () => { checkUpdateNow(); return true; });
ipcMain.handle('desktop:install-update', () => { installUpdate(); return true; });
ipcMain.handle('desktop:skip-update', () => { if (upd.phase === 'available') { prefs.skipVersion = upd.version; core.savePrefs(PREFS_FILE, prefs); } return true; });

// ---------- Khay / menu bar ----------
function trayIcon() {
  const f = IS_MAC ? 'trayTemplate.png' : IS_LINUX ? 'tray-linux.png' : 'tray-color.png';
  const img = nativeImage.createFromPath(path.join(__dirname, 'build', f));
  if (IS_MAC) img.setTemplateImage(true);
  return img;
}
function refreshTray() {
  if (!tray) return;
  const updItem = upd.phase === 'available' ? [{ label: `⬆ Cập nhật lên ${upd.version}`, click: installUpdate }]
    : upd.phase === 'downloading' ? [{ label: `Đang tải bản ${upd.version}… ${Math.round(upd.percent)}%`, enabled: false }]
    : upd.phase === 'ready' ? [{ label: `⟳ Khởi động lại để cài ${upd.version}`, click: installUpdate }]
    : upd.phase === 'manual' ? [{ label: `⬇ Tải bản ${upd.version}`, click: installUpdate }] : [];
  const st = core.stationLabel(station);
  const menu = Menu.buildFromTemplate([
    { label: 'Mở Socin Studio', click: () => showWindow(), enabled: !!port },
    { type: 'separator' },
    { label: serverError || (port ? `Đang chạy · cổng ${port}${external ? ' (bản mở sẵn)' : ''}` : 'Đang khởi động…'), enabled: false },
    { label: st, enabled: false },
    station && station.paired
      ? { label: station.enabled ? 'Tạm tắt máy trạm' : 'Bật máy trạm', click: toggleStation }
      : { label: 'Ghép cặp máy trạm…', click: () => showWindow('/station.html'), enabled: !!port },
    { label: 'Đăng nhập Socin / tài khoản…', click: () => showWindow('/'), enabled: !!port },
    { type: 'separator' },
    ...updItem,
    { label: 'Kiểm tra cập nhật', click: checkUpdateNow },
    { label: 'Mở cùng máy tính', type: 'checkbox', checked: app.isPackaged ? loginItemOn() : prefs.openAtLogin, enabled: app.isPackaged,
      click: (it) => { prefs.openAtLogin = it.checked; core.savePrefs(PREFS_FILE, prefs); applyLoginItem(); } },
    { label: 'Thư mục dữ liệu', click: () => shell.openPath(USER_DATA) },
    { label: 'Nhật ký server', click: () => shell.openPath(LOG_FILE) },
    ...(serverError ? [{ label: 'Chạy lại server', click: () => { restartHistory = []; stopServer().then(startServer); } }] : []),
    { type: 'separator' },
    { label: `Socin Studio ${app.getVersion()}`, enabled: false },
    { label: 'Thoát Socin Studio', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(`Socin Studio · ${st}`);
}

// ---------- Vòng đời app ----------
app.on('second-instance', () => showWindow());
app.on('activate', () => showWindow());
app.on('window-all-closed', () => { /* chạy nền ở khay, không thoát */ });
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', (e) => {
  if (child) { e.preventDefault(); stopServer().then(() => app.quit()); }
});

app.whenReady().then(async () => {
  app.setAppUserModelId('org.socin.studio');
  fixPath();
  tray = new Tray(trayIcon());
  if (!IS_MAC) tray.on('click', () => showWindow()); // Windows/Linux: bấm biểu tượng là mở
  refreshTray();
  if (prefs.firstRun) { prefs.firstRun = false; core.savePrefs(PREFS_FILE, prefs); applyLoginItem(); } // lần đầu: bật tự khởi động
  await startServer();
  const openedAtLogin = IS_MAC && (() => { try { return app.getLoginItemSettings().wasOpenedAtLogin; } catch { return false; } })();
  if (!HIDDEN && !openedAtLogin) showWindow(); else if (IS_MAC && app.dock) app.dock.hide();
  pollStation(); setInterval(pollStation, 10000);
  initUpdater();
});
