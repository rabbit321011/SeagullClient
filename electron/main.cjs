const path = require('node:path');
const fs = require('node:fs');
const zlib = require('node:zlib');
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, shell, screen, clipboard } = require('electron');

// Windows 10/11 标识
app.setAppUserModelId('com.seagull.client');

let mainWin = null;
let notifyWin = null;
let notifyTimer = null;
let notifyHover = false;
let lastNotifyPayload = null;
let tray = null;
let isQuitting = false;

const ROOT = path.resolve(__dirname, '..');
const DIST_INDEX = path.join(ROOT, 'dist', 'index.html');
const STATE_FILE = path.join(ROOT, 'user-state.json');
const CACHE_DIR = path.join(ROOT, 'cache');

function msgCacheFilePath(account) {
  const safe = String(account || '').trim().replace(/[^A-Za-z0-9_-]/g, '_');
  if (!safe) return null;
  const full = path.resolve(CACHE_DIR, `msg-${safe}.json.gz`);
  if (!full.startsWith(CACHE_DIR + path.sep)) return null;
  return full;
}

function readMsgCacheFile(account) {
  try {
    const fp = msgCacheFilePath(account);
    if (!fp || !fs.existsSync(fp)) return null;
    const raw = zlib.gunzipSync(fs.readFileSync(fp)).toString('utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeMsgCacheFile(account, data) {
  try {
    const fp = msgCacheFilePath(account);
    if (!fp) return false;
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(data), 'utf8'), { level: 6 });
    const tmp = fp + '.tmp';
    fs.writeFileSync(tmp, gz);
    fs.renameSync(tmp, fp);
    return true;
  } catch {
    return false;
  }
}

function clearMsgCacheFile(account) {
  try {
    if (account) {
      const fp = msgCacheFilePath(account);
      if (fp && fs.existsSync(fp)) fs.unlinkSync(fp);
      return true;
    }
    if (fs.existsSync(CACHE_DIR)) {
      for (const name of fs.readdirSync(CACHE_DIR)) {
        if (/^msg-.*\.json\.gz(?:\.tmp)?$/.test(name)) {
          fs.unlinkSync(path.join(CACHE_DIR, name));
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

let lastSelfWriteAt = 0;
let watchTimer = null;

function readStateFile() {
  try {
    if (!fs.existsSync(STATE_FILE)) return null;
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeStateFile(data) {
  try {
    lastSelfWriteAt = Date.now();
    const tmp = STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, STATE_FILE);
    return true;
  } catch {
    return false;
  }
}

function startStateWatcher() {
  try {
    fs.watch(ROOT, (_eventType, filename) => {
      if (filename && filename.toLowerCase() !== 'user-state.json') return;
      if (Date.now() - lastSelfWriteAt < 600) return;
      if (watchTimer) clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        watchTimer = null;
        const data = readStateFile();
        if (data && mainWin && !mainWin.isDestroyed()) {
          mainWin.webContents.send('state-file-changed', data);
        }
      }, 150);
    });
  } catch {
    // ignore watcher error
  }
}

function resolveIconPath() {
  const candidates = [
    path.join(ROOT, 'dist', 'spr', 'RECHAT.png'),
    path.join(ROOT, 'public', 'spr', 'RECHAT.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

function showMainWindow() {
  if (!mainWin) return;
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
  mainWin.flashFrame(false);
}

function createWindow() {
  const iconPath = resolveIconPath();
  mainWin = new BrowserWindow({
    width: 1180,
    height: 900,
    minWidth: 720,
    minHeight: 540,
    title: 'S4U 桌面 · SeagullClient',
    backgroundColor: '#7d5f28',
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWin.setMenuBarVisibility(false);

  // 外部链接用系统默认浏览器打开
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  mainWin.on('focus', () => {
    if (mainWin) mainWin.flashFrame(false);
  });

  // 点关闭按钮时缩到系统托盘继续后台收消息弹窗，右键托盘可彻底退出
  mainWin.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWin.hide();
    }
  });

  mainWin.on('closed', () => {
    mainWin = null;
  });

  const devUrl = process.env.VITE_DEV_URL;
  if (devUrl) {
    mainWin.loadURL(devUrl);
  } else {
    mainWin.loadFile(DIST_INDEX);
  }
}

function createTray() {
  const iconPath = resolveIconPath();
  const img = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip('SeagullClient · S4U 桌面');

  const menu = Menu.buildFromTemplate([
    { label: '打开主窗口', click: () => showMainWindow() },
    { type: 'separator' },
    {
      label: '退出 SeagullClient',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => {
    if (!mainWin) return;
    if (mainWin.isVisible() && mainWin.isFocused()) {
      mainWin.hide();
    } else {
      showMainWindow();
    }
  });
}

// 单实例锁：重复双击 start.bat 直接唤起已有窗口
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showMainWindow());

  app.whenReady().then(() => {
    createWindow();
    createTray();
    startStateWatcher();
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('window-all-closed', () => {
    if (isQuitting) app.quit();
  });
}

function ensureNotifyWindow() {
  if (notifyWin && !notifyWin.isDestroyed()) return notifyWin;
  notifyWin = new BrowserWindow({
    width: 368,
    height: 124,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    show: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });
  notifyWin.setAlwaysOnTop(true, 'screen-saver');
  notifyWin.loadFile(path.join(__dirname, 'notify.html'));
  notifyWin.on('closed', () => { notifyWin = null; });
  return notifyWin;
}

function positionNotifyWindow(win) {
  const { workArea } = screen.getPrimaryDisplay();
  const x = workArea.x + workArea.width - 376;
  const y = workArea.y + workArea.height - 134;
  win.setPosition(x, y, false);
}

function scheduleHideNotify() {
  if (notifyTimer) clearTimeout(notifyTimer);
  if (notifyHover) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    if (notifyWin && !notifyWin.isDestroyed()) notifyWin.hide();
  }, 5000);
}

ipcMain.on('notify-click', () => {
  if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = null; }
  if (notifyWin && !notifyWin.isDestroyed()) notifyWin.hide();
  showMainWindow();
  if (mainWin && lastNotifyPayload && (lastNotifyPayload.account || lastNotifyPayload.conv)) {
    mainWin.webContents.send('open-conv', {
      account: lastNotifyPayload.account,
      conv: lastNotifyPayload.conv,
    });
  }
});

ipcMain.on('notify-close', () => {
  if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = null; }
  if (notifyWin && !notifyWin.isDestroyed()) notifyWin.hide();
});

ipcMain.on('notify-hover', (_e, hovering) => {
  notifyHover = !!hovering;
  if (notifyHover) {
    if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = null; }
  } else {
    scheduleHideNotify();
  }
});

ipcMain.handle('notify', (_event, payload) => {
  lastNotifyPayload = payload || null;
  const win = ensureNotifyWindow();
  positionNotifyWindow(win);

  const deliver = () => {
    if (win.isDestroyed()) return;
    win.webContents.send('notify-data', {
      title: String(payload?.title || '新消息'),
      body: String(payload?.body || ''),
      iconDataUrl: typeof payload?.iconDataUrl === 'string' ? payload.iconDataUrl : '',
    });
    win.showInactive();
    scheduleHideNotify();
  };

  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', deliver);
  } else {
    deliver();
  }

  if (mainWin && (!mainWin.isVisible() || !mainWin.isFocused())) {
    mainWin.flashFrame(true);
  }
  return true;
});

ipcMain.on('read-state-sync', (event) => {
  event.returnValue = readStateFile();
});

ipcMain.handle('write-state', (_event, data) => {
  return writeStateFile(data);
});

ipcMain.handle('read-msg-cache', (_event, account) => {
  return readMsgCacheFile(account);
});

ipcMain.handle('write-msg-cache', (_event, account, data) => {
  return writeMsgCacheFile(account, data);
});

ipcMain.on('write-msg-cache-sync', (event, account, data) => {
  event.returnValue = writeMsgCacheFile(account, data);
});

ipcMain.handle('clear-msg-cache', (_event, account) => {
  return clearMsgCacheFile(account);
});

ipcMain.handle('copy-image', async (_event, src) => {
  try {
    const s = String(src || '');
    if (!s) return false;
    let img = null;
    if (s.startsWith('data:image/')) {
      img = nativeImage.createFromDataURL(s);
    } else if (s.startsWith('file:///')) {
      const localPath = decodeURIComponent(s.replace(/^file:\/\/\//, ''));
      img = nativeImage.createFromPath(localPath);
    } else if (/^https?:\/\//i.test(s)) {
      const res = await fetch(s);
      if (!res.ok) return false;
      const buf = Buffer.from(await res.arrayBuffer());
      img = nativeImage.createFromBuffer(buf);
    }
    if (!img || img.isEmpty()) return false;
    clipboard.writeImage(img);
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('deepseek-chat', async (_event, req) => {
  try {
    const key = String(req?.key || '').trim();
    const payload = req?.payload;
    if (!key || !payload) {
      return { ok: false, status: 400, text: JSON.stringify({ error: { message: 'need key + payload' } }) };
    }
    const r = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + key,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120000),
    });
    const text = await r.text();
    return { ok: r.ok, status: r.status, text };
  } catch (e) {
    return { ok: false, status: 0, text: e instanceof Error ? e.message : String(e) };
  }
});

ipcMain.handle('quit-app', () => {
  isQuitting = true;
  app.quit();
});
