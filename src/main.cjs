const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, session } = require('electron');
const path = require('node:path'),
  fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const updater = require('./update.cjs');
const liveWait = require('./live-timer.cjs');
const { Companion } = require('./companion.cjs');
const page = pathToFileURL(path.join(__dirname, 'index.html')).href;
const ids = [0x8009, 0x800a, 0x880d, 0xfdfd, 0xfefe];
const recognised = (d) => d.vendorId === 0xc45 && ids.includes(d.productId);
let win,
  tray,
  authorised,
  lastChoice,
  choosing = false;
const restore = () => {
  if (win) {
    win.show();
    win.restore();
    win.focus();
  }
};
app.setName('Prism AK820');
// Keep HID callbacks at normal priority when minimized. Idle windows still
// use background timer throttling and explicitly stop drawing previews.
if (process.platform === 'win32') app.commandLine.appendSwitch('disable-renderer-backgrounding');
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', restore);
  app.whenReady().then(start);
  app.on('window-all-closed', () => app.quit());
}
async function start() {
  const file = path.join(app.getPath('userData'), 'resume-device.json');
  try {
    authorised = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_, callback) => callback({ cancel: true }),
  );
  const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png'));
  const windows = process.platform === 'win32';
  const simulate = !app.isPackaged && process.argv.includes('--test-service');
  const companion = windows && process.arch === 'x64' && (app.isPackaged || simulate)
    ? new Companion(app.getPath('userData'), simulate) : null;
  let pendingTray, transferring = false, keepLive = false, quitting = false, transferTimer;
  app.on('before-quit', () => { quitting = true; });
  if (windows) app.setAppUserModelId('Prism.AK820.Controller');
  win = new BrowserWindow({
    title: 'Prism · AK820 Pro',
    width: 1290,
    height: 935,
    minWidth: 944,
    minHeight: 680,
    backgroundColor: '#0e0f14',
    show: false,
    paintWhenInitiallyHidden: false,
    icon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  const local = (wc) => wc && wc === win?.webContents && wc.getURL() === page;
  const checkSender = (e) => {
    if (!local(e.sender) || e.senderFrame !== win.webContents.mainFrame) throw Error('Unexpected window');
  };
  // HID transfers need millisecond timers even in the tray. While unthrottled,
  // Chromium reports the page as visible, so send the native window state too.
  ipcMain.handle('device-active', (e, active) => {
    checkSender(e);
    e.sender.setBackgroundThrottling(active !== true);
  });
  let waiting = false;
  ipcMain.handle('live-wait', async (e, ms) => {
    checkSender(e);
    if (waiting || e.sender.getBackgroundThrottling() || !Number.isFinite(ms) || ms < 1 || ms > 65)
      throw Error('Invalid Live wait');
    waiting = true;
    try {
      await liveWait(ms);
    } finally {
      waiting = false;
    }
  });
  const sendVisibility = () =>
    win.webContents.send('window-visible', win.isVisible() && !win.isMinimized());
  win.webContents.on('did-finish-load', sendVisibility);
  for (const event of ['show', 'hide', 'minimize', 'restore']) win.on(event, sendVisibility);
  ses.setPermissionCheckHandler((wc, permission, origin, details) => {
    if (wc ? !local(wc) : !origin?.startsWith('file:')) return false;
    return permission === 'hid' || permission === 'media';
  });
  ses.setPermissionRequestHandler(async (wc, permission, reply, details) => {
    if (!local(wc) || permission !== 'media' || details.mediaTypes?.includes('video')) return reply(false);
    const r = await dialog.showMessageBox(win, {
      type: 'question',
      message: 'Use your microphone for audio lighting?',
      detail:
        'Prism reads volume and frequency levels locally while Audio is running. No sound is recorded or sent anywhere.',
      buttons: ['Cancel', 'Allow'],
      defaultId: 0,
      cancelId: 0,
    });
    reply(r.response === 1);
  });
  // getDevices() and hotplug events need permission even before the chooser
  // has run. Keep serials in the main process and check them before live resume.
  const detected = new Map();
  ses.setDevicePermissionHandler(({ deviceType, device, origin }) => {
    if (simulate || deviceType !== 'hid' || !origin?.startsWith('file:') || !local(win?.webContents) ||
        !recognised(device)) return false;
    const pid = device.productId;
    const serial = device.serialNumber || '';
    if (detected.has(pid) && detected.get(pid)?.serial !== serial) detected.set(pid, null);
    else detected.set(pid, { pid, serial });
    return true;
  });
  ipcMain.handle('detected-device', (e, pid) => {
    checkSender(e);
    if (!pid) return detected.clear();
    if (detected.get(pid) === null) throw Error('Multiple devices detected. Click Connect to choose one.');
    lastChoice = simulate ? { pid, serial: '' } : detected.get(pid);
    return !!lastChoice && authorised?.pid === pid &&
      (!authorised.serial || lastChoice.serial === authorised.serial);
  });
  ses.on('select-hid-device', async (e, details, callback) => {
    e.preventDefault();
    if (choosing || details.frame !== win.webContents.mainFrame) return callback();
    const devices = [
      ...new Map(details.deviceList.filter(recognised).map((d) => [d.deviceId, d])).values(),
    ];
    if (!devices.length) return callback();
    choosing = true;
    try {
      const labels = devices.map(
        (d) =>
          ([0xfdfd, 0xfefe].includes(d.productId) ? '2.4 GHz' : 'USB') +
          ' · ' +
          (d.name || 'Keyboard') +
          ' (' +
          d.productId.toString(16).toUpperCase() +
          ')',
      );
      const result = await dialog.showMessageBox(win, {
        type: 'question',
        title: 'Connect',
        message: 'Choose your AK820 Pro',
        detail:
          'Select only your AJAZZ AK820 Pro or its receiver. Other keyboards may share these IDs. Close the official driver first.',
        buttons: [...labels, 'Cancel'],
        defaultId: 0,
        cancelId: labels.length,
        noLink: true,
      });
      const d = devices[result.response];
      if (d) lastChoice = { pid: d.productId, serial: d.serialNumber || '' };
      callback(d?.deviceId);
    } catch {
      callback();
    } finally {
      choosing = false;
    }
  });
  ipcMain.handle('resume', (e, pid) => {
    checkSender(e);
    if (pid && pid !== lastChoice?.pid && pid !== authorised?.pid)
      throw Error('Connect the keyboard first.');
    authorised = pid ? (lastChoice?.pid === pid ? lastChoice : authorised) : null;
    fs.writeFileSync(file, JSON.stringify(authorised));
    return !!authorised;
  });
  ipcMain.handle('startup', (e, value) => {
    checkSender(e);
    if (!windows) return false;
    const opts = { path: process.execPath, args: ['--tray'] };
    if (typeof value === 'boolean') app.setLoginItemSettings({ openAtLogin: value, ...opts });
    return app.getLoginItemSettings(opts).openAtLogin;
  });
  const updatesEnabled = windows && app.isPackaged && process.arch === 'x64';
  let available = null,
    installing = false;
  function readTray(stop) {
    try {
      return stop ? companion?.takeBack() : companion?.peek();
    } catch (error) {
      // If we cannot verify the old writer stopped, do not start a second one.
      dialog.showErrorBox('Prism lighting', error.message);
      app.exit(1);
    }
  }
  ipcMain.handle('app-info', (e) => {
    checkSender(e);
    const current = readTray(false);
    pendingTray = current?.state.active ? current.device : null;
    const trayState = pendingTray ? current.state : current && readTray(true)?.state;
    return { version: app.getVersion(), updatesEnabled, background: !!companion, trayState };
  });
  ipcMain.handle('claim-tray', (e, pid) => {
    checkSender(e);
    if (!pendingTray || pendingTray.pid !== pid || lastChoice?.pid !== pid ||
        lastChoice.serial !== pendingTray.serial)
      throw Error('Connect the same USB keyboard that is running in the tray.');
    // The editor already has an open FF13 handle. Stop the old writer only
    // now, immediately before the first WebHID frame.
    const result = readTray(true);
    pendingTray = null;
    return result?.state;
  });
  ipcMain.on('keep-live', (e, enabled) => {
    checkSender(e);
    keepLive = enabled === true;
  });
  ipcMain.handle('background', async (e, state) => {
    checkSender(e);
    if (!companion || pendingTray || win.isVisible() || installing || transferring || quitting)
      throw Error('Prism is staying open.');
    transferring = true;
    try {
      const device = state.light ? lastChoice : null;
      const reconnect = device && state.resume && authorised?.pid === device.pid &&
        authorised.serial === device.serial;
      await companion.launch(state, device, reconnect);
      if (win.isVisible() || installing || quitting) {
        readTray(true);
        throw Error('Prism is staying open.');
      }
      ses.flushStorageData();
      win.destroy();
    } finally {
      transferring = false;
    }
  });
  ipcMain.handle('check-updates', async (e) => {
    checkSender(e);
    if (!updatesEnabled) return null;
    available = await updater.checkLatest(app.getVersion());
    return available?.version || null;
  });
  ipcMain.handle('install-update', async (e, version) => {
    checkSender(e);
    if (!updatesEnabled || !available || available.version !== version || installing || pendingTray)
      throw Error('Check for updates again.');
    installing = true;
    try {
      await updater.install(available);
    } catch (error) {
      installing = false;
      throw error;
    }
  });
  if (windows) {
    tray = new Tray(icon.resize({ width: 32, height: 32 }));
    tray.setToolTip('Prism · AK820 Pro');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Prism', click: restore },
        { type: 'separator' },
        { label: 'Quit Prism', click: () => {
          if (transferring) return;
          if (pendingTray) {
            readTray(true);
            pendingTray = null;
          }
          keepLive = false;
          win.close();
        } },
      ]),
    );
    tray.on('click', restore);
    win.on('minimize', () => {
      if (tray) win.hide();
    });
    if (companion) {
      win.on('close', (event) => {
        if (!keepLive || quitting || installing) return;
        event.preventDefault();
        win.hide();
      });
      win.on('hide', () => {
        clearTimeout(transferTimer);
        transferTimer = setTimeout(() => {
          if (win && !win.isVisible() && !transferring) win.webContents.send('to-background');
        }, 300);
      });
      win.on('show', () => clearTimeout(transferTimer));
    }
  }
  win.webContents.on('will-prevent-unload', () => {
    if (win && !win.isVisible()) restore();
  });
  win.on('closed', () => {
    clearTimeout(transferTimer);
    tray?.destroy();
    tray = null;
    win = null;
  });
  await win.loadFile(path.join(__dirname, 'index.html'));
  if (!tray || !process.argv.includes('--tray')) win.show();
  else if (companion) win.webContents.send('to-background');
}
