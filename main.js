require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const path   = require('path');
const fs     = require('fs');
const http   = require('http');

const CLIENT_ID     = '56z4r5k1uu0buqbugu2fiy6ov0uvax';
const CLIENT_SECRET = process.env.TWITCH_CLIENT_SECRET;
const REDIRECT_URI  = 'http://localhost:3517/callback';
const REDIRECT_PORT = 3517;

let mainWindow;
let storePath;

function getStorePath() {
  if (!storePath) {
    storePath = path.join(app.getPath('userData'), 'streamer-tools.json');
  }
  return storePath;
}

function storeRead() {
  try { return JSON.parse(fs.readFileSync(getStorePath(), 'utf8')); }
  catch { return {}; }
}

function storeGet(key) {
  const data = storeRead();
  return key ? data[key] : data;
}

function storeSet(key, value) {
  const data = storeRead();
  data[key] = value;
  fs.writeFileSync(getStorePath(), JSON.stringify(data, null, 2));
}

function storeDelete(key) {
  const data = storeRead();
  delete data[key];
  fs.writeFileSync(getStorePath(), JSON.stringify(data, null, 2));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 750,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    icon: path.join(__dirname, 'src', 'favicon.ico'),
    backgroundColor: '#0E0E10',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  mainWindow.loadFile('index.html');
}

app.whenReady().then(() => {
  app.setAppUserModelId('com.vik.streamer-tools');
  createWindow();

  // ── Auto-updater (sólo en builds empaquetados) ─────────────────
  if (app.isPackaged) {
    autoUpdater.autoDownload        = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('update-available', (info) => {
      mainWindow.webContents.send('update:available', info);
    });
    autoUpdater.on('download-progress', (prog) => {
      mainWindow.webContents.send('update:progress', prog);
    });
    autoUpdater.on('update-downloaded', (info) => {
      mainWindow.webContents.send('update:downloaded', info);
    });
    autoUpdater.on('error', (err) => {
      console.error('[updater]', err.message);
    });

    // Retrasa 3s para que la UI cargue antes de comprobar
    setTimeout(() => autoUpdater.checkForUpdatesAndNotify(), 3000);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ── IPC: Misc ────────────────────────────────────────────────
ipcMain.handle('app:version',    () => app.getVersion());
ipcMain.handle('update:check',   () => {
  if (app.isPackaged) {
    return autoUpdater.checkForUpdatesAndNotify().then(() => true).catch(() => false);
  }
  return Promise.resolve(false);
});
ipcMain.handle('update:install', () => autoUpdater.quitAndInstall());
ipcMain.handle('open:external',  (_, url) => shell.openExternal(url));

// ─── AUTH (Authorization Code Flow + servidor HTTP local) ─────────────────────

ipcMain.handle('auth:login', () => {
  return new Promise((resolve, reject) => {
    let resolved  = false;
    let authWindow;
    let server;

    // ── 1. Intercambiar code → token ──────────────────────────────
    const exchangeCode = async (code) => {
      if (resolved) return;
      resolved = true;

      try { server?.close(); } catch {}
      try { authWindow?.destroy(); } catch {}

      const body = new URLSearchParams({
        client_id:     CLIENT_ID,
        client_secret: CLIENT_SECRET,
        code,
        grant_type:    'authorization_code',
        redirect_uri:  REDIRECT_URI,
      });

      const res  = await fetch('https://id.twitch.tv/oauth2/token', {
        method:  'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body:    body.toString(),
      });
      const data = await res.json();

      if (data.access_token) {
        storeSet('access_token', data.access_token);
        resolve({ token: data.access_token });
      } else {
        reject(new Error(data.message || 'No se recibió un token'));
      }
    };

    // ── 2. Servidor HTTP en localhost:3517 ────────────────────────
    server = http.createServer((req, res) => {
      try {
        const url  = new URL(req.url, `http://localhost:${REDIRECT_PORT}`);
        const code = url.searchParams.get('code');

        if (url.pathname === '/callback' && code) {
          // Respuesta visual para la pestaña que abrió Twitch
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<!DOCTYPE html><html><head><meta charset="UTF-8">
            <style>*{margin:0;padding:0;box-sizing:border-box}
            body{background:#0E0E10;color:#EFEFF1;font-family:system-ui,sans-serif;
            display:flex;align-items:center;justify-content:center;height:100vh;flex-direction:column;gap:16px}
            h2{font-size:24px}p{color:#ADADB8;font-size:14px}</style></head>
            <body><h2>✅ ¡Autenticado con éxito!</h2>
            <p>Puedes cerrar esta ventana y volver a Streamer Tools.</p></body></html>`);

          exchangeCode(code).catch(reject);
        } else {
          res.writeHead(404); res.end();
        }
      } catch (e) {
        res.writeHead(500); res.end();
      }
    });

    server.on('error', (err) => {
      reject(new Error(`No se pudo abrir el puerto ${REDIRECT_PORT}: ${err.message}`));
    });

    server.listen(REDIRECT_PORT, '127.0.0.1', () => {
      // ── 3. Abrir ventana de Twitch OAuth ─────────────────────────
      const scopes = encodeURIComponent(
        'chat:read chat:edit user:write:chat channel:read:subscriptions moderator:read:followers user:read:email channel:manage:broadcast moderator:manage:chat_messages moderator:manage:banned_users moderator:manage:chat_settings'
      );
      const authUrl =
        `https://id.twitch.tv/oauth2/authorize` +
        `?client_id=${CLIENT_ID}` +
        `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
        `&response_type=code` +
        `&scope=${scopes}`;

      authWindow = new BrowserWindow({
        width: 520,
        height: 680,
        parent: mainWindow,
        modal: true,
        title: 'Conectar con Twitch',
        autoHideMenuBar: true,
        webPreferences: { nodeIntegration: false, contextIsolation: true }
      });

      authWindow.loadURL(authUrl);

      authWindow.on('closed', () => {
        try { server?.close(); } catch {}
        if (!resolved) reject(new Error('Ventana cerrada por el usuario'));
      });
    });
  });
});

ipcMain.handle('auth:logout', () => {
  storeDelete('access_token');
  storeDelete('user');
});

// ─── STORE ────────────────────────────────────────────────────────────────────

ipcMain.handle('store:get',    (_e, key)        => storeGet(key));
ipcMain.handle('store:set',    (_e, key, value) => storeSet(key, value));
ipcMain.handle('store:delete', (_e, key)        => storeDelete(key));

// ─── WINDOW CONTROLS ──────────────────────────────────────────────────────────

ipcMain.on('window:minimize', () => mainWindow.minimize());
ipcMain.on('window:maximize', () => {
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('window:close', () => mainWindow.close());
