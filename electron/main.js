const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, shell } = require('electron');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs/promises');
const fsSync = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { initializeAutoUpdates } = require('./auto-updates');
const { exportWebGamePackage, saveProjectToDirectory } = require('./exporter');
const {
  mediaPluginDefinitions,
  getDefaultMediaProvidersConfig,
  normalizeMediaProvidersConfig,
} = require('../shared/ai-definitions');
const { registerIpcHandler, validateIpcResult, AI_EVENT_CHANNEL, AI_TOOL_REQUEST_CHANNEL, AI_TOOL_RESPONSE_CHANNEL } = require('../shared/ipc-contract.js');
const {
  createAiControlPlane,
  probePaseoDaemon,
  runJimengCliPluginAction,
  runPaseoProviderAction,
  setPaseoProviderEnabled,
  verifyJimengCli,
} = require('./ai');
const { registerOpenFmvMediaPrivileges, registerOpenFmvMediaProtocol } = require('./media-protocol');

registerOpenFmvMediaPrivileges(protocol);

const isDev = !app.isPackaged;
const resolveAppIconPath = () => {
  const publicDir = path.join(__dirname, '..', 'public');
  if (process.platform === 'win32') {
    const winIcoPath = path.join(publicDir, 'logo.ico');
    if (fsSync.existsSync(winIcoPath)) return winIcoPath;
  }
  return path.join(publicDir, 'logo.png');
};
const appIconPath = resolveAppIconPath();
Menu.setApplicationMenu(null);
if (process.platform === 'win32') app.setAppUserModelId('com.openfmv.openfmv');

app.on('browser-window-created', (_event, window) => {
  window.setMenu(null);
  window.removeMenu();
  window.setMenuBarVisibility(false);
});

const resolveConfiguredPort = () => {
  const configuredPort = Number(process.env.OPENFMV_PORT || process.env.PORT || '3000');
  return Number.isFinite(configuredPort) && configuredPort > 0 ? configuredPort : 3000;
};
let serverPort = resolveConfiguredPort();
let nextProcess = null;

const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const createStatusHtml = (title, message) => {
  return `<!doctype html><html><head><meta charset="utf-8" /></head><body style="margin:0;background:#09090b;color:white;font-family:Arial,'Microsoft YaHei',sans-serif;display:grid;place-items:center;height:100vh"><main style="max-width:620px;line-height:1.7;padding:32px"><p style="color:#d97757;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase">OpenFMV</p><h1 style="margin:0 0 12px;font-size:32px">${escapeHtml(title)}</h1><p style="color:#cbd5e1;font-size:15px">${escapeHtml(message)}</p></main></body></html>`;
};

const loadStatusPage = async (win, title, message) => {
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(createStatusHtml(title, message))}`);
};

const ensureDir = async (target) => {
  await fs.mkdir(target, { recursive: true });
  return target;
};

const getWorkspaceDir = async () => {
  return ensureDir(path.join(app.getPath('userData'), 'projects'));
};

const getAssetDir = async () => {
  return ensureDir(path.join(app.getPath('userData'), 'assets'));
};

const mediaPluginById = new Map(mediaPluginDefinitions.map((item) => [item.id, item]));

const getMediaProvidersConfigPath = () => {
  return path.join(app.getPath('userData'), 'media-providers.json');
};

const readMediaProvidersConfig = async () => {
  try {
    const raw = await fs.readFile(getMediaProvidersConfigPath(), 'utf8');
    return normalizeMediaProvidersConfig(JSON.parse(raw));
  } catch {
    return getDefaultMediaProvidersConfig();
  }
};

const saveMediaProvidersConfig = async (config) => {
  const normalized = normalizeMediaProvidersConfig(config);
  const configPath = getMediaProvidersConfigPath();
  await ensureDir(path.dirname(configPath));
  await fs.writeFile(configPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
  return normalized;
};

const probeMediaProviderUrl = async (targetUrl, headers = {}) => {
  if (!targetUrl) return { ok: true, message: 'Configuration looks valid' };
  if (typeof fetch !== 'function') {
    return { ok: true, message: 'Configuration shape is valid, but this runtime cannot probe HTTP.' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const response = await fetch(targetUrl, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    return response.status < 500
      ? { ok: true, message: `HTTP ${response.status}` }
      : { ok: false, message: `HTTP ${response.status}` };
  } catch {
    return { ok: false, message: 'HTTP probe failed' };
  } finally {
    clearTimeout(timeout);
  }
};

const probeCommandBinary = (command) => new Promise((resolve) => {
  const trimmed = typeof command === 'string' ? command.trim() : '';
  if (!trimmed) {
    resolve({ ok: false, message: 'Command is required' });
    return;
  }
  let settled = false;
  const finish = (result) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    resolve(result);
  };
  const timer = setTimeout(() => {
    try {
      child.kill();
    } catch {
      // ignore kill error
    }
    finish({ ok: false, message: `Timed out checking "${trimmed}"` });
  }, 3500);

  let child;
  try {
    child = spawn(trimmed, ['--version'], {
      shell: process.platform === 'win32',
      windowsHide: true,
      stdio: 'ignore',
    });
  } catch {
    finish({ ok: false, message: `Command "${trimmed}" not found in PATH` });
    return;
  }

  child.once('error', () => {
    finish({ ok: false, message: `Command "${trimmed}" not found in PATH` });
  });
  child.once('exit', (code) => {
    if (code === 0) {
      finish({ ok: true, message: `Ready · ${trimmed} detected` });
    } else {
      finish({ ok: false, message: `Command "${trimmed}" exited with code ${code}` });
    }
  });
});

const testMediaProvider = async (target) => {
  if (!target || typeof target !== 'object') {
    return { ok: false, message: 'Invalid plugin test payload' };
  }

  if (target.kind === 'builtin') {
    const plugin = target.plugin;
    const definition = mediaPluginById.get(plugin?.pluginId);
    if (!definition) {
      return { ok: false, message: 'Unknown media plugin' };
    }
    if (definition.requiresApiKey && !String(plugin.apiKey || '').trim()) {
      return { ok: false, message: 'Enter API key' };
    }
    if (definition.secondarySecretEnvVar && !String(plugin.secondarySecret || '').trim()) {
      return { ok: false, message: 'Enter Secret Key' };
    }

    if (definition.id === 'jimeng-cli') {
      const cliCheck = await verifyJimengCli();
      return {
        ok: Boolean(cliCheck.ok && cliCheck.installed && cliCheck.loggedIn),
        message: cliCheck.message || cliCheck.error || 'Jimeng CLI not ready',
      };
    }

    const commandCheck = await probeCommandBinary(definition.command);
    if (!commandCheck.ok) {
      return commandCheck;
    }

    if (definition.id === 'comfyui-mcp') {
      const base = String(plugin.endpoint || definition.defaultEndpoint || '').trim().replace(/\/+$/, '');
      if (base) {
        const headers = String(plugin.apiKey || '').trim()
          ? { Authorization: `Bearer ${String(plugin.apiKey).trim()}` }
          : {};
        const httpProbe = await probeMediaProviderUrl(`${base}/system_stats`, headers);
        if (!httpProbe.ok) {
          return { ok: false, message: `ComfyUI unreachable at ${base} (${httpProbe.message})` };
        }
        return { ok: true, message: `${commandCheck.message} · ComfyUI ${httpProbe.message}` };
      }
    }

    return commandCheck;
  }

  if (target.kind === 'custom') {
    const server = target.server;
    if (!server || typeof server !== 'object') {
      return { ok: false, message: 'Invalid custom MCP server' };
    }
    if (server.transport === 'stdio') {
      return probeCommandBinary(server.command);
    }
    const url = String(server.url || '').trim();
    if (!url) {
      return { ok: false, message: 'Enter MCP server URL' };
    }
    return probeMediaProviderUrl(url, server.headers || {});
  }

  return { ok: false, message: 'Unsupported test target' };
};

const decodeWithLabel = (bytes, label) => {
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return null;
  }
};

const replacementCount = (value) => (value.match(/\uFFFD/g) || []).length;

const mojibakePattern = new RegExp([
  '\\u00c3',
  '\\u00c2',
  '\\u00e2\\u20ac',
  '\\u951f\\u65a4\\u62f7',
  '\\u93c2',
  '\\u7f01',
  '\\u934a',
  '\\u7d31',
  '\\u6f57',
  '\\u6d93',
  '\\u6d58',
].join('|'));

const looksLikeMojibake = (value) => mojibakePattern.test(value);

const decodeTextBuffer = (buffer) => {
  const utf8 = decodeWithLabel(buffer, 'utf-8') || '';
  if (replacementCount(utf8) === 0 && !looksLikeMojibake(utf8)) return utf8;

  return ['gb18030', 'gbk']
    .map((label) => decodeWithLabel(buffer, label))
    .filter(Boolean)
    .reduce((best, candidate) => {
      const bestScore = replacementCount(best) + (looksLikeMojibake(best) ? 2 : 0);
      const candidateScore = replacementCount(candidate) + (looksLikeMojibake(candidate) ? 2 : 0);
      return candidateScore < bestScore ? candidate : best;
    }, utf8);
};

const importAssetAtPath = async (filePath) => {
  const assetDir = await getAssetDir();
  const ext = path.extname(filePath);
  const name = path.basename(filePath);
  const targetName = `${crypto.randomUUID()}${ext}`;
  const targetPath = path.join(assetDir, targetName);
  await fs.copyFile(filePath, targetPath);
  const lower = ext.toLowerCase();
  const type = ['.mp4', '.webm', '.mov', '.mkv'].includes(lower)
    ? 'video'
    : ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'].includes(lower)
      ? 'image'
      : ['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac'].includes(lower)
        ? 'audio'
        : 'text';
  const metadata = {
    originalPath: filePath,
  };

  if (type === 'text') {
    metadata.content = await fs.readFile(targetPath).then(decodeTextBuffer).catch(() => '');
    metadata.title = path.parse(name).name;
  }

  return {
    id: crypto.randomUUID(),
    type,
    name,
    path: targetPath,
    relativePath: pathToFileURL(targetPath).href,
    importedAt: new Date().toISOString(),
    metadata,
  };
};

const requestUrl = (targetUrl) => {
  return new Promise((resolve) => {
    const request = http.get(targetUrl, (response) => {
      response.resume();
      resolve(response.statusCode && response.statusCode < 500);
    });
    request.on('error', () => resolve(false));
    request.setTimeout(1000, () => {
      request.destroy();
      resolve(false);
    });
  });
};

const isPortAvailable = (port) => {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => {
      probe.close(() => resolve(true));
    });
    probe.listen(port);
  });
};

const findAvailablePort = async (startPort) => {
  const maxAttempts = 40;
  for (let i = 0; i < maxAttempts; i += 1) {
    const candidate = startPort + i;
    if (await isPortAvailable(candidate)) return candidate;
  }
  return startPort;
};

const waitForUrl = async (targetUrl, timeoutMs, shouldAbort = () => false) => {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await requestUrl(targetUrl)) return true;
    if (shouldAbort()) return requestUrl(targetUrl);
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
};

const getLogPath = () => {
  return path.join(app.getPath('userData'), 'logs', 'next-runtime.log');
};

const createLogStream = (label) => {
  const logDir = path.join(app.getPath('userData'), 'logs');
  fsSync.mkdirSync(logDir, { recursive: true });
  const logStream = fsSync.createWriteStream(getLogPath(), { flags: 'a' });
  logStream.write(`\n[${new Date().toISOString()}] ${label}\n`);
  return logStream;
};

const findStandaloneServer = () => {
  const candidates = [
    process.env.OPENFMV_STANDALONE_DIR,
    process.env[['RA', 'VEN_STANDALONE_DIR'].join('')],
    path.join(__dirname, '..', '.next', 'standalone'),
    path.join(app.getAppPath(), '.next', 'standalone'),
    path.join(process.resourcesPath || '', 'app', '.next', 'standalone'),
    path.join(process.resourcesPath || '', '.next', 'standalone'),
  ].filter(Boolean);

  for (const standaloneDir of candidates) {
    const serverPath = path.join(standaloneDir, 'server.js');
    if (fsSync.existsSync(serverPath)) {
      return { standaloneDir, serverPath };
    }
  }

  return null;
};

const startStandaloneServer = () => {
  if (process.env.ELECTRON_START_URL || nextProcess) return false;
  const standalone = findStandaloneServer();
  if (!standalone) return false;

  const logStream = createLogStream(`Starting standalone server ${standalone.serverPath}`);
  nextProcess = spawn(process.execPath, [standalone.serverPath], {
    cwd: standalone.standaloneDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      PORT: String(serverPort),
      HOSTNAME: '127.0.0.1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  nextProcess.stdout?.on('data', (chunk) => logStream.write(chunk));
  nextProcess.stderr?.on('data', (chunk) => logStream.write(chunk));
  nextProcess.on('exit', (code, signal) => {
    logStream.write(`\n[${new Date().toISOString()}] Standalone server exited code=${code} signal=${signal}\n`);
    logStream.end();
    nextProcess = null;
  });
  nextProcess.unref();
  return true;
};

const stopNextProcess = () => {
  const proc = nextProcess;
  nextProcess = null;
  if (!proc || !proc.pid) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      return;
    } catch {
      // Fall through to proc.kill()
    }
  }
  try {
    proc.kill();
  } catch {
    // Ignore already-exited process
  }
};

const startDevServer = () => {
  if (!isDev || process.env.ELECTRON_START_URL || nextProcess) return false;
  const logStream = createLogStream('Starting Next dev server');
  const command = 'node';
  const port = String(serverPort);
  const devScriptPath = path.join(__dirname, '..', 'scripts', 'dev.js');
  const args = [devScriptPath, '-p', port];
  logStream.write(`\n[${new Date().toISOString()}] Starting ${command} ${args.join(' ')}\n`);
  nextProcess = spawn(command, args, {
    cwd: path.join(__dirname, '..'),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  nextProcess.stdout?.on('data', (chunk) => logStream.write(chunk));
  nextProcess.stderr?.on('data', (chunk) => logStream.write(chunk));
  nextProcess.on('exit', (code, signal) => {
    logStream.write(`\n[${new Date().toISOString()}] Next dev server exited code=${code} signal=${signal}\n`);
    logStream.end();
    nextProcess = null;
  });
  nextProcess.unref();
  return true;
};

const createWindow = async () => {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    frame: false,
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    backgroundColor: '#09090b',
    show: false,
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.setMenu(null);
  win.removeMenu();
  win.setMenuBarVisibility(false);

  let startedLocalServer = false;
  if (!process.env.ELECTRON_START_URL) {
    serverPort = await findAvailablePort(serverPort);
    if (!isDev || process.env.OPENFMV_USE_STANDALONE === '1' || process.env[['RA', 'VEN_USE_STANDALONE'].join('')] === '1') {
      startedLocalServer = startStandaloneServer();
    } else {
      startedLocalServer = startDevServer();
    }
  }

  const defaultStartUrl = process.env.ELECTRON_START_URL || `http://127.0.0.1:${serverPort}`;
  const isReady = await waitForUrl(defaultStartUrl, 30000, () => startedLocalServer && nextProcess === null);
  if (!isReady) {
    await loadStatusPage(win, 'Unable to start local interface', `The local interface service did not respond. Confirm port ${serverPort} is available. Log: ${getLogPath()}`);
    win.show();
    return;
  }

  await win.loadURL(defaultStartUrl);
  win.show();
  initializeAutoUpdates(win);
};

registerIpcHandler(ipcMain, 'selectDirectory', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
});

registerIpcHandler(ipcMain, 'openProject', async () => {
  const result = await dialog.showOpenDialog({
    filters: [{ name: 'OpenFMV Project', extensions: ['json', 'openfmv'] }],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths[0]) {
    return { status: 'canceled' };
  }
  const projectPath = result.filePaths[0];
  let raw;
  try {
    raw = await fs.readFile(projectPath, 'utf8');
  } catch (error) {
    return {
      status: 'invalid_file',
      message: error instanceof Error ? error.message : 'Failed to read project file',
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      status: 'invalid_file',
      message: error instanceof Error ? error.message : 'Invalid project JSON',
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { status: 'invalid_file', message: 'Invalid project JSON' };
  }
  if (parsed.schemaVersion !== 2) {
    return { status: 'unsupported_version' };
  }
  const project = {
    ...parsed,
    metadata: {
      ...(parsed.metadata && typeof parsed.metadata === 'object' ? parsed.metadata : {}),
      projectDirectory: parsed.metadata?.projectDirectory || path.dirname(projectPath),
      projectPath,
    },
  };
  try {
    return validateIpcResult('openProject', { status: 'ok', project });
  } catch (error) {
    return {
      status: 'invalid_file',
      message: error instanceof Error ? error.message : 'Invalid project file',
    };
  }
});

registerIpcHandler(ipcMain, 'saveProject', async (_event, project, sourceDirectory) => {
  const workspace = await getWorkspaceDir();
  const directoryId = crypto.createHash('sha256').update(project.id).digest('hex');
  const projectDir = project.metadata?.projectDirectory || path.join(workspace, directoryId);
  return saveProjectToDirectory(project, projectDir, sourceDirectory);
});

registerIpcHandler(ipcMain, 'importAsset', async (_event, filePath) => {
  return importAssetAtPath(filePath);
});

registerIpcHandler(ipcMain, 'selectAsset', async () => {
  const result = await dialog.showOpenDialog({
    filters: [
      { name: 'OpenFMV Assets', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'mp4', 'webm', 'mov', 'mkv', 'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'txt', 'md'] },
    ],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return importAssetAtPath(result.filePaths[0]);
});

registerIpcHandler(ipcMain, 'exportGame', async (_event, project, config) => {
  return exportWebGamePackage({
    project,
    config,
  });
});

registerIpcHandler(ipcMain, 'minimizeWindow', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.minimize();
});

registerIpcHandler(ipcMain, 'toggleMaximizeWindow', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  if (win.isMaximized()) {
    win.unmaximize();
    return;
  }
  win.maximize();
});

registerIpcHandler(ipcMain, 'closeWindow', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.close();
});

registerIpcHandler(ipcMain, 'getMediaProvidersConfig', async () => {
  return readMediaProvidersConfig();
});

registerIpcHandler(ipcMain, 'saveMediaProvidersConfig', async (_event, config) => {
  return saveMediaProvidersConfig(config);
});

registerIpcHandler(ipcMain, 'testMediaProvider', async (_event, provider) => {
  return testMediaProvider(provider);
});

registerIpcHandler(ipcMain, 'mediaCliPluginAction', async (_event, request) => {
  return runJimengCliPluginAction(request, {
    openExternal: (url) => shell.openExternal(url),
  });
});

const pendingAiToolRequests = new Map();
let activeAiWebContents = null;

const rejectPendingAiToolRequests = (reason) => {
  for (const [requestId, pending] of pendingAiToolRequests.entries()) {
    clearTimeout(pending.timer);
    pending.resolve({ ok: false, error: reason });
    pendingAiToolRequests.delete(requestId);
  }
};

ipcMain.on(AI_TOOL_RESPONSE_CHANNEL, (_event, payload) => {
  if (!payload || typeof payload.requestId !== 'string') return;
  const pending = pendingAiToolRequests.get(payload.requestId);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingAiToolRequests.delete(payload.requestId);
  pending.resolve(
    payload.result && typeof payload.result === 'object'
      ? payload.result
      : { ok: false, error: 'Invalid renderer tool response' }
  );
});

const aiControlPlane = createAiControlPlane({
  getAssetDir,
  getMediaProvidersConfig: readMediaProvidersConfig,
  getForbiddenPaths: () => [app.getPath('userData')],
  sendEventToRenderer: (event) => {
    if (activeAiWebContents && !activeAiWebContents.isDestroyed()) {
      activeAiWebContents.send(AI_EVENT_CHANNEL, event);
    }
  },
  invokeRendererTool: (request) => new Promise((resolve) => {
    if (!activeAiWebContents || activeAiWebContents.isDestroyed()) {
      resolve({ ok: false, error: 'No active editor renderer connected' });
      return;
    }
    const timer = setTimeout(() => {
      pendingAiToolRequests.delete(request.requestId);
      resolve({ ok: false, error: `AI tool "${request.toolName}" timed out waiting for editor` });
    }, 30000);
    pendingAiToolRequests.set(request.requestId, { resolve, timer });
    activeAiWebContents.send(AI_TOOL_REQUEST_CHANNEL, request);
  }),
});

const detachAiWebContents = () => {
  activeAiWebContents = null;
  rejectPendingAiToolRequests('Editor window closed');
};

registerIpcHandler(ipcMain, 'aiStartSession', async (event, options) => {
  const sender = event?.sender || null;
  if (activeAiWebContents !== sender) {
    rejectPendingAiToolRequests('AI session switched to another window');
    activeAiWebContents = sender;
    if (sender && typeof sender.once === 'function') {
      sender.once('destroyed', () => {
        if (activeAiWebContents === sender) {
          detachAiWebContents();
          void aiControlPlane.stopSession('window_closed').catch(() => {});
        }
      });
    }
  }
  return aiControlPlane.startSession(options);
});

registerIpcHandler(ipcMain, 'aiSendMessage', async (_event, text) => {
  return aiControlPlane.sendMessage(text);
});

registerIpcHandler(ipcMain, 'aiStopSession', async () => {
  rejectPendingAiToolRequests('AI session stopped');
  return aiControlPlane.stopSession('user_stopped');
});

registerIpcHandler(ipcMain, 'aiGetStatus', () => {
  return aiControlPlane.getStatus();
});

registerIpcHandler(ipcMain, 'aiProbeDaemon', async (_event, options) => {
  return probePaseoDaemon(options);
});

registerIpcHandler(ipcMain, 'aiSetProviderEnabled', async (_event, options) => {
  return setPaseoProviderEnabled(options);
});

registerIpcHandler(ipcMain, 'aiProviderAction', async (_event, options) => {
  return runPaseoProviderAction(options);
});

app.whenReady().then(() => {
  registerOpenFmvMediaProtocol(protocol);
  return createWindow();
});

app.on('before-quit', () => {
  stopNextProcess();
});

app.on('window-all-closed', () => {
  detachAiWebContents();
  void aiControlPlane.dispose().catch(() => {});
  stopNextProcess();
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void createWindow();
  }
});
