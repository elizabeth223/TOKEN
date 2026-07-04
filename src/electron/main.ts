/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { app, BrowserWindow } from 'electron';
import path from 'path';
import { fork, ChildProcess } from 'child_process';
import axios from 'axios';
import fs from 'fs';

let expressProcess: ChildProcess | null = null;
let mainWindow: BrowserWindow | null = null;
let splashWindow: BrowserWindow | null = null;

const isPackaged = app.isPackaged;

// Helper to get SETTINGS_PATH dynamically
function getSettingsPath() {
  const base = app.isReady() ? app.getPath('userData') : process.cwd();
  return path.resolve(base, 'settings.json');
}

/**
 * Loads previous window coordinates and state from the local configuration store.
 */
function getSavedWindowState() {
  try {
    const settingsPath = getSettingsPath();
    if (fs.existsSync(settingsPath)) {
      const rawData = fs.readFileSync(settingsPath, 'utf8');
      const parsed = JSON.parse(rawData);
      if (parsed.windowSize && parsed.windowPosition) {
        return {
          width: Number(parsed.windowSize.width) || 1200,
          height: Number(parsed.windowSize.height) || 800,
          x: typeof parsed.windowPosition.x === 'number' ? parsed.windowPosition.x : undefined,
          y: typeof parsed.windowPosition.y === 'number' ? parsed.windowPosition.y : undefined,
        };
      }
    }
  } catch (error) {
    console.error('[Electron]: Failed to load window geometry settings:', error);
  }
  return { width: 1200, height: 800, x: undefined, y: undefined };
}

/**
 * Saves current window coordinates and state back to the settings configuration store.
 */
function saveWindowState(width: number, height: number, x: number, y: number) {
  try {
    const settingsPath = getSettingsPath();
    const dataDir = path.dirname(settingsPath);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    let currentConfig: any = {};
    if (fs.existsSync(settingsPath)) {
      try {
        currentConfig = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      } catch (e) {
        currentConfig = {};
      }
    }

    currentConfig.windowSize = { width, height };
    currentConfig.windowPosition = { x, y };

    fs.writeFileSync(settingsPath, JSON.stringify(currentConfig, null, 2), 'utf8');
    console.log('[Electron]: Saved window layout geometry.');
  } catch (error) {
    console.error('[Electron]: Failed to write window geometry settings:', error);
  }
}

/**
 * Spawns the auxiliary Express backend server.
 */
function startExpressServer() {
  const isProd = app.isPackaged || process.env.NODE_ENV === 'production';
  let serverPath = '';

  try {
    if (isProd) {
      // In production, server.cjs should be in the same directory as main.cjs
      const distDir = path.join(__dirname, '..', 'dist');
      serverPath = path.join(distDir, 'server.cjs');
      
      // If running from ASAR archive, unpack it
      if (serverPath.includes('app.asar')) {
        serverPath = serverPath.replace(/app\.asar(?![.]unpacked)/, 'app.asar.unpacked');
      }

      console.log('[Electron Debug]: Production mode - serverPath:', serverPath);
      console.log('[Electron Debug]: File exists:', fs.existsSync(serverPath));

      if (!fs.existsSync(serverPath)) {
        const altPath = path.join(__dirname, 'server.cjs');
        console.log('[Electron Debug]: Trying alternate path:', altPath);
        if (fs.existsSync(altPath)) {
          serverPath = altPath;
        } else {
          console.error('[Electron]: server.cjs not found at expected locations!');
          return;
        }
      }
    } else {
      // In development
      serverPath = path.resolve(__dirname, '..', '..', 'server.ts');
      if (!fs.existsSync(serverPath)) {
        serverPath = path.resolve(__dirname, '..', 'server.ts');
      }
      console.log('[Electron Debug]: Development mode - serverPath:', serverPath);
    }

    const userDataPath = app.getPath('userData');

    if (isProd) {
      console.log('[Electron]: Spawning Express server from:', serverPath);
      expressProcess = fork(serverPath, [], {
        env: { NODE_ENV: 'production', USER_DATA_PATH: userDataPath, ...process.env },
        silent: false,
      });

      expressProcess.on('error', (err) => {
        console.error('[Electron]: Express process error:', err);
      });

      expressProcess.on('exit', (code, signal) => {
        console.log('[Electron]: Express process exited with code', code, 'signal', signal);
      });
    } else {
      const localTsxPath = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
      expressProcess = fork(serverPath, [], {
        execPath: fs.existsSync(localTsxPath) ? localTsxPath : 'npx',
        execArgv: !fs.existsSync(localTsxPath) ? ['tsx'] : [],
        env: { USER_DATA_PATH: userDataPath, ...process.env },
        silent: false,
      });
    }

    console.log(`[Electron]: Express backend process started (PID: ${expressProcess?.pid})`);
  } catch (error) {
    console.error('[Electron]: Failed to start Express server:', error);
  }
}

/**
 * Polls the backend health check endpoint until it starts returning HTTP 200.
 */
async function pollExpressHealth(maxAttempts = 30): Promise<boolean> {
  console.log('[Electron]: Waiting for local server on port 3000 to bind and respond...');
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await axios.get('http://localhost:3000/api/health', { timeout: 800 });
      if (response.status === 200 && response.data.status === 'healthy') {
        console.log('[Electron]: Express service successfully verified online!');
        return true;
      }
    } catch (err) {
      if (attempt % 10 === 0) {
        console.log(`[Electron]: Health check attempt ${attempt}/${maxAttempts}...`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

/**
 * Renders the initial loading placeholder window.
 */
function showSplashScreen() {
  splashWindow = new BrowserWindow({
    width: 580,
    height: 380,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    center: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  const splashPath = path.join(__dirname, 'splash.html');
  console.log('[Electron Debug]: Loading splash screen from:', splashPath);
  console.log('[Electron Debug]: Splash file exists:', fs.existsSync(splashPath));

  splashWindow.loadFile(splashPath).catch((err) => {
    console.error('[Electron]: Failed to load splash screen:', err);
  });

  console.log('[Electron]: Splash Screen displayed.');
}

/**
 * Creates the primary app container window.
 */
function createMainWindow() {
  const { width, height, x, y } = getSavedWindowState();

  mainWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    show: false,
    title: 'Crypto Auto Publisher',
    backgroundColor: '#0a0a0c',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  mainWindow.loadURL('http://localhost:3000').catch((err) => {
    console.error('[Electron]: Failed to load main window:', err);
  });

  mainWindow.once('ready-to-show', () => {
    if (splashWindow) {
      splashWindow.close();
      splashWindow = null;
    }
    mainWindow?.show();
    mainWindow?.focus();
    console.log('[Electron]: Main Window displayed.');
  });

  mainWindow.on('close', () => {
    if (mainWindow) {
      const bounds = mainWindow.getBounds();
      saveWindowState(bounds.width, bounds.height, bounds.x || 100, bounds.y || 100);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// App bootstrapping pipeline
app.whenReady().then(async () => {
  console.log('[Electron]: App ready. isPackaged:', app.isPackaged);
  console.log('[Electron]: App path:', app.getAppPath());
  console.log('[Electron]: User data path:', app.getPath('userData'));

  showSplashScreen();
  startExpressServer();

  const isServerReady = await pollExpressHealth();
  if (isServerReady) {
    createMainWindow();
  } else {
    console.warn('[Electron]: Server health check timed out. Force-launching shell.');
    createMainWindow();
  }
});

// App termination lifecycle handlers
app.on('window-all-closed', () => {
  if (expressProcess) {
    expressProcess.kill();
    console.log('[Electron]: Express backend process terminated.');
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createMainWindow();
  }
});

process.on('uncaughtException', (error) => {
  console.error('[Electron]: Uncaught exception:', error);
});