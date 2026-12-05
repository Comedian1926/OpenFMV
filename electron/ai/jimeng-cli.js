const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');

const JIMENG_PLUGIN_ID = 'jimeng-cli';
const JIMENG_INSTALLER_SCRIPT_URL = 'https://jimeng.jianying.com/novel-cli';
const JIMENG_SKILL_NAME = 'jimeng-drama';
const DOWNLOAD_TIMEOUT_MS = 180000;
const COMMAND_TIMEOUT_MS = 15000;
const LOGIN_START_TIMEOUT_MS = 25000;
const LOGIN_WAIT_TIMEOUT_ARG = '180s';

let activeLoginWait = null;

const getBinaryName = (platform = process.platform) => (
  platform === 'win32' ? 'jimeng-novel.exe' : 'jimeng-novel'
);

const getTarExecutable = (platform = process.platform) => (
  platform === 'win32' ? 'tar.exe' : 'tar'
);

const getDefaultHomeDir = (homeDir) => (
  typeof homeDir === 'string' && homeDir.trim() ? path.resolve(homeDir.trim()) : os.homedir()
);

const getJimengPrefixDir = (homeDir) => (
  path.join(getDefaultHomeDir(homeDir), '.local', 'share', 'jimeng-novel')
);

const getPlatformArchiveSpec = (platform = process.platform, arch = process.arch) => {
  if (platform === 'win32' && (arch === 'x64' || arch === 'amd64')) {
    return { suffix: '-windows-amd64.zip', bundlePattern: /^jimeng-novel-[0-9A-Za-z._-]+-windows-amd64\.zip$/ };
  }
  if (platform === 'darwin' && arch === 'arm64') {
    return { suffix: '-darwin-arm64.tar.gz', bundlePattern: /^jimeng-novel-[0-9A-Za-z._-]+-darwin-arm64\.tar\.gz$/ };
  }
  if (platform === 'darwin' && (arch === 'x64' || arch === 'amd64')) {
    return { suffix: '-darwin-amd64.tar.gz', bundlePattern: /^jimeng-novel-[0-9A-Za-z._-]+-darwin-amd64\.tar\.gz$/ };
  }
  if (platform === 'linux' && arch === 'arm64') {
    return { suffix: '-linux-arm64.tar.gz', bundlePattern: /^jimeng-novel-[0-9A-Za-z._-]+-linux-arm64\.tar\.gz$/ };
  }
  if (platform === 'linux' && (arch === 'x64' || arch === 'amd64')) {
    return { suffix: '-linux-amd64.tar.gz', bundlePattern: /^jimeng-novel-[0-9A-Za-z._-]+-linux-amd64\.tar\.gz$/ };
  }
  return null;
};

const isExistingFileSync = (targetPath) => {
  try {
    return fs.statSync(targetPath).isFile();
  } catch {
    return false;
  }
};

const isExistingDirSync = (targetPath) => {
  try {
    return fs.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
};

const findSkillInStandardDirs = (homeDir) => {
  const resolvedHome = getDefaultHomeDir(homeDir);
  const candidates = [
    path.join(resolvedHome, '.agents', 'skills', JIMENG_SKILL_NAME),
    path.join(resolvedHome, '.claude', 'skills', JIMENG_SKILL_NAME),
    path.join(resolvedHome, '.codex', 'skills', JIMENG_SKILL_NAME),
  ];
  for (const dir of candidates) {
    const skillMdPath = path.join(dir, 'SKILL.md');
    if (isExistingFileSync(skillMdPath)) {
      return { skillDir: dir, skillMdPath };
    }
  }
  return { skillDir: null, skillMdPath: null };
};

const resolvePathEntries = (env, platform) => {
  const raw = env?.PATH || env?.Path || '';
  return String(raw)
    .split(platform === 'win32' ? ';' : ':')
    .map((entry) => entry.trim().replace(/^"+|"+$/g, ''))
    .filter(Boolean);
};

const resolveJimengCliInstallation = (options = {}) => {
  const platform = options.platform || process.platform;
  const homeDir = getDefaultHomeDir(options.homeDir);
  const env = options.env || process.env;
  const binaryName = getBinaryName(platform);
  const prefixDir = getJimengPrefixDir(homeDir);
  const releasesDir = path.join(prefixDir, 'releases');

  if (isExistingDirSync(releasesDir)) {
    const entries = fs.readdirSync(releasesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const releaseDir = path.join(releasesDir, entry.name);
        const binaryPath = path.join(releaseDir, binaryName);
        const skillDir = path.join(releaseDir, 'skills', JIMENG_SKILL_NAME);
        const skillMdPath = path.join(skillDir, 'SKILL.md');
        const hasMarker = isExistingFileSync(path.join(releaseDir, '.jimeng-install.json'));
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(releaseDir).mtimeMs;
        } catch {
          mtimeMs = 0;
        }
        return {
          releaseDir,
          binaryPath,
          skillDir,
          skillMdPath,
          hasMarker,
          mtimeMs,
          valid: isExistingFileSync(binaryPath) && isExistingFileSync(skillMdPath),
        };
      })
      .filter((item) => item.valid)
      .sort((a, b) => {
        if (a.hasMarker !== b.hasMarker) return a.hasMarker ? -1 : 1;
        return b.mtimeMs - a.mtimeMs;
      });

    if (entries.length > 0) {
      const latest = entries[0];
      return {
        installed: true,
        binaryPath: latest.binaryPath,
        releaseDir: latest.releaseDir,
        skillDir: latest.skillDir,
        skillMdPath: latest.skillMdPath,
      };
    }
  }

  const fallbackBinaries = [];
  if (platform !== 'win32') {
    fallbackBinaries.push(path.join(homeDir, '.local', 'bin', binaryName));
  }
  for (const dir of resolvePathEntries(env, platform)) {
    fallbackBinaries.push(path.join(dir, binaryName));
  }

  for (const candidateBinary of fallbackBinaries) {
    if (!isExistingFileSync(candidateBinary)) continue;
    let resolvedBinary = candidateBinary;
    try {
      resolvedBinary = fs.realpathSync(candidateBinary);
    } catch {
      resolvedBinary = candidateBinary;
    }
    const candidateReleaseDir = path.dirname(resolvedBinary);
    const adjacentSkillDir = path.join(candidateReleaseDir, 'skills', JIMENG_SKILL_NAME);
    const adjacentSkillMd = path.join(adjacentSkillDir, 'SKILL.md');
    if (isExistingFileSync(adjacentSkillMd)) {
      return {
        installed: true,
        binaryPath: resolvedBinary,
        releaseDir: candidateReleaseDir,
        skillDir: adjacentSkillDir,
        skillMdPath: adjacentSkillMd,
      };
    }
    const standardSkill = findSkillInStandardDirs(homeDir);
    return {
      installed: true,
      binaryPath: resolvedBinary,
      releaseDir: candidateReleaseDir,
      skillDir: standardSkill.skillDir,
      skillMdPath: standardSkill.skillMdPath,
    };
  }

  return {
    installed: false,
    binaryPath: null,
    releaseDir: null,
    skillDir: null,
    skillMdPath: null,
  };
};

const parseJimengJsonOutput = (rawText) => {
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  if (!text) return null;

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // Fall through to line/substring extraction
  }

  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const line of lines) {
    if (!line.startsWith('{') || !line.endsWith('}')) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Keep scanning lines
    }
  }

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(text.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      return null;
    }
  }

  return null;
};

const parseJimengVersion = (rawText) => {
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  if (!text) return null;
  const firstLine = text.split(/\r?\n/)[0]?.trim() || '';
  const semverMatch = /\b(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/.exec(firstLine);
  if (semverMatch && semverMatch[1]) {
    return semverMatch[1];
  }
  return firstLine || null;
};

const buildChildEnv = (binaryPath, baseEnv = process.env, platform = process.platform) => {
  const pathSep = platform === 'win32' ? ';' : ':';
  const currentPath = baseEnv.PATH || baseEnv.Path || '';
  const extraDirs = [];
  if (binaryPath) {
    extraDirs.push(path.dirname(binaryPath));
  }
  if (process.execPath) {
    extraDirs.push(path.dirname(process.execPath));
  }
  const mergedPath = [...extraDirs, currentPath].filter(Boolean).join(pathSep);
  return {
    ...baseEnv,
    PATH: mergedPath,
    ...(platform === 'win32' ? { Path: mergedPath } : {}),
    METRICS_LOG_LEVEL: baseEnv.METRICS_LOG_LEVEL || 'none',
  };
};

const runCommandCapture = (command, args, options = {}) => new Promise((resolve) => {
  const spawnImpl = options.spawnImpl || spawn;
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : COMMAND_TIMEOUT_MS;

  let settled = false;
  let stdout = '';
  let stderr = '';
  let child;

  const finish = (result) => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    resolve(result);
  };

  let timer = null;
  try {
    child = spawnImpl(command, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    finish({
      code: -1,
      stdout: '',
      stderr: error instanceof Error ? error.message : String(error),
      timedOut: false,
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }

  timer = setTimeout(() => {
    try {
      child.kill();
    } catch {
      // Ignore kill errors
    }
    finish({
      code: -1,
      stdout,
      stderr,
      timedOut: true,
      error: `Command timed out after ${Math.round(timeoutMs / 1000)}s`,
    });
  }, timeoutMs);

  child.stdout?.on('data', (chunk) => {
    stdout += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
  });
  child.stderr?.on('data', (chunk) => {
    stderr += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
  });
  child.once('error', (error) => {
    finish({
      code: -1,
      stdout,
      stderr: stderr || (error instanceof Error ? error.message : String(error)),
      timedOut: false,
      error: error instanceof Error ? error.message : String(error),
    });
  });
  child.once('close', (code) => {
    finish({
      code: typeof code === 'number' ? code : -1,
      stdout,
      stderr,
      timedOut: false,
      error: null,
    });
  });
});

const extractLoggedInFlag = (payload) => {
  if (!payload || typeof payload !== 'object') return false;
  if (payload.logged_in === true) return true;
  if (payload.status === 'logged_in' || payload.status === 'reused') return true;
  const data = payload.data && typeof payload.data === 'object' ? payload.data : null;
  if (!data) return false;
  if (data.logged_in === true || data.loggedIn === true) return true;
  if (data.status === 'logged_in' || data.status === 'reused') return true;
  if (data.state && typeof data.state === 'object' && data.state.loggedIn === true) return true;
  return false;
};

const extractAccountName = (payload) => {
  if (!payload || typeof payload !== 'object') return null;
  const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
  const candidates = [
    data.nickname,
    data.name,
    data.screen_name,
    data.screenName,
    data.username,
    data.user?.nickname,
    data.user?.name,
    data.account?.nickname,
    data.account?.name,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return null;
};

const extractCreditBalance = (payload) => {
  if (!payload || typeof payload !== 'object') return null;
  const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
  const candidates = [
    data.balance,
    data.totalBalance,
    data.total_balance,
    data.credits,
    data.credit?.balance,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return candidate;
    }
    if (typeof candidate === 'string' && candidate.trim() !== '') {
      const parsed = Number(candidate);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
};

const extractModelCount = (payload) => {
  if (!payload || typeof payload !== 'object') return null;
  const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
  if (Array.isArray(data)) return data.length;
  if (Array.isArray(data.items)) return data.items.length;
  if (Array.isArray(data.models)) return data.models.length;
  if (Array.isArray(data.list)) return data.list.length;
  return null;
};

const extractErrorMessage = (payload, fallback) => {
  if (payload && typeof payload === 'object') {
    if (typeof payload.error === 'string' && payload.error.trim()) return payload.error.trim();
    if (payload.error && typeof payload.error === 'object') {
      const msg = payload.error.message || payload.error.hint || payload.error.code;
      if (typeof msg === 'string' && msg.trim()) return msg.trim();
    }
    if (typeof payload.hint === 'string' && payload.hint.trim()) return payload.hint.trim();
    if (typeof payload.message === 'string' && payload.message.trim()) return payload.message.trim();
  }
  return fallback || null;
};

const computeSha256File = (filePath) => new Promise((resolve, reject) => {
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(filePath);
  stream.on('data', (chunk) => hash.update(chunk));
  stream.on('error', reject);
  stream.on('end', () => resolve(hash.digest('hex')));
});

const parsePackageUrlFromInstallerScript = (scriptText) => {
  const text = typeof scriptText === 'string' ? scriptText : '';
  const match = /DEFAULT_PACKAGE_URL=['"](https:\/\/[^'"]+)['"]/.exec(text);
  return match && match[1] ? match[1] : null;
};

const isSafeHttpsUrl = (rawUrl) => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const fetchWithTimeout = async (fetchImpl, url, timeoutMs = DOWNLOAD_TIMEOUT_MS) => {
  if (typeof fetchImpl !== 'function') {
    throw new Error('HTTP fetch is unavailable in this runtime');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { method: 'GET', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const normalizeComparablePath = (targetPath, platform = process.platform) => {
  const resolved = path.resolve(targetPath);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
};

const removeExistingLink = async (targetDir, platform) => {
  if (platform === 'win32') {
    try {
      await fsp.rmdir(targetDir);
      return;
    } catch {
      await fsp.unlink(targetDir);
      return;
    }
  }
  await fsp.unlink(targetDir);
};

const registerManagedSkillLink = async (targetDir, sourceSkillDir, platform) => {
  await fsp.mkdir(path.dirname(targetDir), { recursive: true });
  const realSource = await fsp.realpath(sourceSkillDir).catch(() => path.resolve(sourceSkillDir));
  const comparableSource = normalizeComparablePath(realSource, platform);

  let existingStat = null;
  try {
    existingStat = await fsp.lstat(targetDir);
  } catch {
    existingStat = null;
  }

  if (existingStat) {
    const realTarget = await fsp.realpath(targetDir).catch(() => null);
    if (
      realTarget &&
      normalizeComparablePath(realTarget, platform) === comparableSource &&
      isExistingFileSync(path.join(sourceSkillDir, 'SKILL.md'))
    ) {
      return;
    }

    if (existingStat.isSymbolicLink()) {
      await removeExistingLink(targetDir, platform);
    } else if (existingStat.isDirectory()) {
      const backupDir = `${targetDir}.backup-${Date.now()}`;
      await fsp.rename(targetDir, backupDir);
    } else {
      await fsp.unlink(targetDir);
    }
  }

  try {
    await fsp.symlink(sourceSkillDir, targetDir, platform === 'win32' ? 'junction' : 'dir');
  } catch (symlinkError) {
    const stillExists = await fsp.lstat(targetDir).then(() => true).catch(() => false);
    if (stillExists) {
      const realTargetAfter = await fsp.realpath(targetDir).catch(() => null);
      if (realTargetAfter && normalizeComparablePath(realTargetAfter, platform) === comparableSource) {
        return;
      }
      throw symlinkError;
    }
    await fsp.cp(sourceSkillDir, targetDir, { recursive: true, force: true });
  }
};

const stopActiveLoginWait = () => {
  const current = activeLoginWait;
  activeLoginWait = null;
  if (current?.child) {
    try {
      current.child.kill();
    } catch {
      // Ignore kill errors
    }
  }
};

const resetJimengLoginWaitState = () => {
  stopActiveLoginWait();
};

const inspectJimengCli = async (options = {}) => {
  const platform = options.platform || process.platform;
  const homeDir = getDefaultHomeDir(options.homeDir);
  const env = options.env || process.env;
  const spawnImpl = options.spawnImpl || spawn;

  const installation = resolveJimengCliInstallation({ homeDir, env, platform });
  if (!installation.installed || !installation.binaryPath) {
    return {
      ok: true,
      pluginId: JIMENG_PLUGIN_ID,
      installed: false,
      version: null,
      binaryPath: null,
      skillMdPath: null,
      loggedIn: false,
      authStatus: 'not_installed',
      waitActive: false,
      verificationUrl: null,
      userCode: null,
      accountName: null,
      creditBalance: null,
      availableModelCount: null,
      verified: false,
      message: null,
      error: null,
    };
  }

  const childEnv = buildChildEnv(installation.binaryPath, env, platform);
  const [versionRes, statusRes] = await Promise.all([
    runCommandCapture(installation.binaryPath, ['--version'], { env: childEnv, spawnImpl, timeoutMs: 8000 }),
    runCommandCapture(installation.binaryPath, ['status', '-j'], { env: childEnv, spawnImpl, timeoutMs: 10000 }),
  ]);

  const version = parseJimengVersion(versionRes.stdout || versionRes.stderr);
  const statusJson = parseJimengJsonOutput(statusRes.stdout || statusRes.stderr);
  const loggedIn = extractLoggedInFlag(statusJson);

  if (loggedIn) {
    stopActiveLoginWait();
    const [accountRes, creditRes] = await Promise.all([
      runCommandCapture(installation.binaryPath, ['account', 'get', '-j'], {
        env: childEnv,
        spawnImpl,
        timeoutMs: 8000,
      }).catch(() => ({ stdout: '', stderr: '' })),
      runCommandCapture(installation.binaryPath, ['credit', 'get', '-j'], {
        env: childEnv,
        spawnImpl,
        timeoutMs: 8000,
      }).catch(() => ({ stdout: '', stderr: '' })),
    ]);

    const accountJson = parseJimengJsonOutput(accountRes.stdout || accountRes.stderr);
    const creditJson = parseJimengJsonOutput(creditRes.stdout || creditRes.stderr);
    const accountName = extractAccountName(accountJson);
    const creditBalance = extractCreditBalance(creditJson);

    return {
      ok: true,
      pluginId: JIMENG_PLUGIN_ID,
      installed: true,
      version,
      binaryPath: installation.binaryPath,
      skillMdPath: installation.skillMdPath,
      loggedIn: true,
      authStatus: 'logged_in',
      waitActive: false,
      verificationUrl: null,
      userCode: null,
      accountName,
      creditBalance,
      availableModelCount: null,
      verified: false,
      message: accountName
        ? `Ready · ${accountName}${creditBalance !== null ? ` (${creditBalance} credits)` : ''}`
        : `Ready · jimeng-novel ${version || ''}`.trim(),
      error: null,
    };
  }

  const cliWaitInProgress =
    statusJson?.renewal === 'wait_in_progress' ||
    statusJson?.data?.waitActive === true ||
    statusJson?.waitActive === true;
  const isWaiting = Boolean(activeLoginWait || cliWaitInProgress);

  return {
    ok: true,
    pluginId: JIMENG_PLUGIN_ID,
    installed: true,
    version,
    binaryPath: installation.binaryPath,
    skillMdPath: installation.skillMdPath,
    loggedIn: false,
    authStatus: isWaiting ? 'waiting' : 'not_logged_in',
    waitActive: isWaiting,
    verificationUrl: activeLoginWait?.verificationUrl || null,
    userCode: activeLoginWait?.userCode || null,
    accountName: null,
    creditBalance: null,
    availableModelCount: null,
    verified: false,
    message: extractErrorMessage(statusJson, null),
    error: null,
  };
};

const installJimengCli = async (options = {}) => {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const homeDir = getDefaultHomeDir(options.homeDir);
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  const spawnImpl = options.spawnImpl || spawn;

  const platformSpec = getPlatformArchiveSpec(platform, arch);
  if (!platformSpec) {
    return {
      ok: false,
      pluginId: JIMENG_PLUGIN_ID,
      installed: false,
      version: null,
      binaryPath: null,
      skillMdPath: null,
      loggedIn: false,
      authStatus: 'error',
      waitActive: false,
      error: `Unsupported platform for jimeng-novel: ${platform}/${arch}`,
    };
  }

  const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'openfmv-jimeng-install-'));
  try {
    let outerPackagePath = options.packageArchivePath ? path.resolve(options.packageArchivePath) : '';
    if (!outerPackagePath) {
      const scriptUrl = options.installerScriptUrl || JIMENG_INSTALLER_SCRIPT_URL;
      if (!isSafeHttpsUrl(scriptUrl)) {
        throw new Error('Installer script URL must use https://');
      }
      const scriptResponse = await fetchWithTimeout(fetchImpl, scriptUrl, 30000);
      if (!scriptResponse || !scriptResponse.ok) {
        throw new Error(`Failed to fetch installer script (HTTP ${scriptResponse?.status ?? 'unknown'})`);
      }
      const scriptText = await scriptResponse.text();
      const packageUrl = parsePackageUrlFromInstallerScript(scriptText);
      if (!packageUrl || !isSafeHttpsUrl(packageUrl)) {
        throw new Error('Could not resolve HTTPS package URL from Jimeng installer script');
      }

      const packageResponse = await fetchWithTimeout(fetchImpl, packageUrl, DOWNLOAD_TIMEOUT_MS);
      if (!packageResponse || !packageResponse.ok) {
        throw new Error(`Failed to download Jimeng CLI package (HTTP ${packageResponse?.status ?? 'unknown'})`);
      }
      const arrayBuffer = await packageResponse.arrayBuffer();
      outerPackagePath = path.join(tempRoot, 'package.tar.gz');
      await fsp.writeFile(outerPackagePath, Buffer.from(arrayBuffer));
    }

    const outerDir = path.join(tempRoot, 'outer');
    await fsp.mkdir(outerDir, { recursive: true });
    const tarBin = getTarExecutable(platform);
    const untarOuter = await runCommandCapture(tarBin, ['-xzf', outerPackagePath, '-C', outerDir], {
      env,
      spawnImpl,
      timeoutMs: 60000,
    });
    if (untarOuter.code !== 0) {
      throw new Error(`Failed to extract outer package: ${untarOuter.stderr || untarOuter.error || `exit ${untarOuter.code}`}`);
    }

    const outerEntries = await fsp.readdir(outerDir);
    const matchingBundles = outerEntries.filter((name) => platformSpec.bundlePattern.test(name));
    if (matchingBundles.length !== 1) {
      throw new Error(`Expected 1 platform bundle matching ${platformSpec.suffix}, found ${matchingBundles.length}`);
    }
    const bundleArchiveName = matchingBundles[0];
    const checksumsPath = path.join(outerDir, 'checksums.txt');
    if (!isExistingFileSync(checksumsPath)) {
      throw new Error('checksums.txt missing from Jimeng package');
    }

    const checksumLines = (await fsp.readFile(checksumsPath, 'utf8')).split(/\r?\n/);
    const expectedHashes = checksumLines
      .map((line) => line.trim().split(/\s+/))
      .filter((parts) => parts.length === 2 && parts[1] === bundleArchiveName)
      .map((parts) => parts[0]);
    if (expectedHashes.length !== 1 || !/^[a-fA-F0-9]{64}$/.test(expectedHashes[0])) {
      throw new Error(`Invalid or missing SHA-256 checksum for ${bundleArchiveName}`);
    }

    const innerArchivePath = path.join(outerDir, bundleArchiveName);
    const actualHash = await computeSha256File(innerArchivePath);
    if (actualHash.toLowerCase() !== expectedHashes[0].toLowerCase()) {
      throw new Error(`SHA-256 mismatch for ${bundleArchiveName}; installation aborted`);
    }

    const stageDir = path.join(tempRoot, 'stage');
    await fsp.mkdir(stageDir, { recursive: true });
    const untarInner = await runCommandCapture(tarBin, ['-xf', innerArchivePath, '-C', stageDir], {
      env,
      spawnImpl,
      timeoutMs: 60000,
    });
    if (untarInner.code !== 0) {
      throw new Error(`Failed to extract bundle archive: ${untarInner.stderr || untarInner.error || `exit ${untarInner.code}`}`);
    }

    const bundleName = bundleArchiveName.replace(/\.(?:zip|tar\.gz)$/i, '');
    const extractedBundleDir = path.join(stageDir, bundleName);
    const binaryName = getBinaryName(platform);
    const requiredRelPaths = [
      binaryName,
      path.join('runtime', 'canvas.cjs'),
      path.join('runtime', 'xyq-canvas-command-runtime.cjs'),
      path.join('skills', JIMENG_SKILL_NAME, 'SKILL.md'),
    ];
    for (const relPath of requiredRelPaths) {
      if (!isExistingFileSync(path.join(extractedBundleDir, relPath))) {
        throw new Error(`Incomplete Jimeng package: missing ${relPath}`);
      }
    }

    const stagedBinaryPath = path.join(extractedBundleDir, binaryName);
    if (platform !== 'win32') {
      await fsp.chmod(stagedBinaryPath, 0o755);
    }

    const smokeCheck = await runCommandCapture(stagedBinaryPath, ['--version'], {
      env: buildChildEnv(stagedBinaryPath, env, platform),
      spawnImpl,
      timeoutMs: 15000,
    });
    if (smokeCheck.code !== 0) {
      throw new Error(`Installed executable failed version check: ${smokeCheck.stderr || smokeCheck.error || `exit ${smokeCheck.code}`}`);
    }

    const prefixDir = getJimengPrefixDir(homeDir);
    const releasesDir = path.join(prefixDir, 'releases');
    await fsp.mkdir(releasesDir, { recursive: true });
    const releaseDirName = `${bundleName}-${actualHash.slice(0, 12)}`;
    const releaseDir = path.join(releasesDir, releaseDirName);

    const isReleaseComplete =
      isExistingDirSync(releaseDir) &&
      requiredRelPaths.every((relPath) => isExistingFileSync(path.join(releaseDir, relPath))) &&
      isExistingFileSync(path.join(releaseDir, '.jimeng-install.json'));

    if (!isReleaseComplete) {
      if (isExistingDirSync(releaseDir)) {
        await fsp.rm(releaseDir, { recursive: true, force: true });
      }
      const pendingDir = path.join(releasesDir, `.pending-${crypto.randomUUID()}`);
      try {
        await fsp.cp(extractedBundleDir, pendingDir, { recursive: true });
        await fsp.writeFile(
          path.join(pendingDir, '.jimeng-install.json'),
          `${JSON.stringify({
            sha256: actualHash,
            installedBy: 'openfmv',
            installedAt: new Date().toISOString(),
          }, null, 2)}\n`,
          'utf8'
        );
        await fsp.rename(pendingDir, releaseDir);
      } catch (error) {
        await fsp.rm(pendingDir, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
    }

    const installedSkillDir = path.join(releaseDir, 'skills', JIMENG_SKILL_NAME);
    const skillDirs = [path.join(homeDir, '.agents', 'skills')];
    const codexHome = env?.CODEX_HOME ? path.resolve(env.CODEX_HOME) : path.join(homeDir, '.codex');
    for (const hostRoot of [codexHome, path.join(homeDir, '.claude')]) {
      if (isExistingDirSync(hostRoot)) {
        skillDirs.push(path.join(hostRoot, 'skills'));
      }
    }
    const uniqueSkillDirs = Array.from(new Set(skillDirs));
    for (const dir of uniqueSkillDirs) {
      await registerManagedSkillLink(path.join(dir, JIMENG_SKILL_NAME), installedSkillDir, platform);
    }

    if (platform !== 'win32') {
      const binDir = path.join(homeDir, '.local', 'bin');
      await fsp.mkdir(binDir, { recursive: true });
      const launcherPath = path.join(binDir, 'jimeng-novel');
      const escapedBinary = path.join(releaseDir, binaryName).replace(/'/g, "'\\''");
      const launcherContent = [
        '#!/bin/sh',
        '# jimeng-novel installer',
        'export METRICS_LOG_LEVEL="${METRICS_LOG_LEVEL:-none}"',
        `exec '${escapedBinary}' "$@"`,
        '',
      ].join('\n');
      await fsp.writeFile(launcherPath, launcherContent, { mode: 0o755 });
    }

    const inspected = await inspectJimengCli({ homeDir, env, spawnImpl, platform });
    if (!inspected.installed) {
      throw new Error('Installation finished, but jimeng-novel CLI or Skill verification failed');
    }
    return {
      ...inspected,
      ok: true,
      message: inspected.version
        ? `Installed jimeng-novel v${inspected.version}`
        : 'Installed jimeng-novel CLI & Skill',
    };
  } catch (error) {
    const existing = await inspectJimengCli({ homeDir, env, spawnImpl, platform }).catch(() => null);
    return {
      ok: false,
      pluginId: JIMENG_PLUGIN_ID,
      installed: Boolean(existing?.installed),
      version: existing?.version ?? null,
      binaryPath: existing?.binaryPath ?? null,
      skillMdPath: existing?.skillMdPath ?? null,
      loggedIn: Boolean(existing?.loggedIn),
      authStatus: existing?.installed ? existing.authStatus : 'error',
      waitActive: Boolean(existing?.waitActive),
      verificationUrl: existing?.verificationUrl ?? null,
      userCode: existing?.userCode ?? null,
      accountName: existing?.accountName ?? null,
      creditBalance: existing?.creditBalance ?? null,
      availableModelCount: null,
      verified: false,
      message: null,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }
};

const startJimengCliLogin = async (options = {}) => {
  const platform = options.platform || process.platform;
  const homeDir = getDefaultHomeDir(options.homeDir);
  const env = options.env || process.env;
  const spawnImpl = options.spawnImpl || spawn;
  const openExternal = typeof options.openExternal === 'function' ? options.openExternal : null;

  const installation = resolveJimengCliInstallation({ homeDir, env, platform });
  if (!installation.installed || !installation.binaryPath) {
    return {
      ok: false,
      pluginId: JIMENG_PLUGIN_ID,
      installed: false,
      version: null,
      binaryPath: null,
      skillMdPath: null,
      loggedIn: false,
      authStatus: 'not_installed',
      waitActive: false,
      error: 'Install jimeng-novel CLI before signing in.',
    };
  }

  if (activeLoginWait) {
    if (activeLoginWait.verificationUrl && isSafeHttpsUrl(activeLoginWait.verificationUrl) && openExternal) {
      await Promise.resolve(openExternal(activeLoginWait.verificationUrl)).catch(() => {});
    }
    const current = await inspectJimengCli({ homeDir, env, spawnImpl, platform });
    return {
      ...current,
      ok: true,
      authStatus: current.loggedIn ? 'logged_in' : 'waiting',
      waitActive: !current.loggedIn,
      verificationUrl: current.loggedIn ? null : activeLoginWait?.verificationUrl || current.verificationUrl,
      userCode: current.loggedIn ? null : activeLoginWait?.userCode || current.userCode,
    };
  }

  const childEnv = buildChildEnv(installation.binaryPath, env, platform);
  const startRes = await runCommandCapture(
    installation.binaryPath,
    ['login', '--non-interactive', '-j'],
    { env: childEnv, spawnImpl, timeoutMs: LOGIN_START_TIMEOUT_MS }
  );

  const parsed = parseJimengJsonOutput(startRes.stdout || startRes.stderr);
  if (extractLoggedInFlag(parsed)) {
    const inspected = await inspectJimengCli({ homeDir, env, spawnImpl, platform });
    return {
      ...inspected,
      ok: true,
      loggedIn: true,
      authStatus: 'logged_in',
      waitActive: false,
    };
  }

  const data = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;
  const challenge = data?.challenge && typeof data.challenge === 'object' ? data.challenge : null;
  const verificationUrl =
    (typeof challenge?.verificationUriComplete === 'string' && challenge.verificationUriComplete.trim()) ||
    (typeof challenge?.verificationUri === 'string' && challenge.verificationUri.trim()) ||
    null;
  const deviceCode = typeof challenge?.deviceCode === 'string' && challenge.deviceCode.trim()
    ? challenge.deviceCode.trim()
    : null;
  const userCode = typeof challenge?.userCode === 'string' && challenge.userCode.trim()
    ? challenge.userCode.trim()
    : null;

  if (!verificationUrl) {
    const inspected = await inspectJimengCli({ homeDir, env, spawnImpl, platform });
    return {
      ...inspected,
      ok: false,
      authStatus: 'error',
      error: extractErrorMessage(parsed, startRes.stderr.trim() || startRes.error || 'Failed to initiate Jimeng login'),
    };
  }

  if (isSafeHttpsUrl(verificationUrl) && openExternal) {
    await Promise.resolve(openExternal(verificationUrl)).catch(() => {});
  }

  const alreadyWaitingExternally = data?.waitActive === true;
  if (!alreadyWaitingExternally) {
    const waitArgs = ['login', '--wait'];
    if (deviceCode) {
      waitArgs.push('--device-code', deviceCode);
    }
    waitArgs.push('--timeout', LOGIN_WAIT_TIMEOUT_ARG, '-j');

    try {
      const waitChild = spawnImpl(installation.binaryPath, waitArgs, {
        env: childEnv,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const waitRecord = {
        child: waitChild,
        verificationUrl,
        userCode,
        deviceCode,
      };
      activeLoginWait = waitRecord;
      waitChild.once('close', () => {
        if (activeLoginWait === waitRecord) {
          activeLoginWait = null;
        }
      });
      waitChild.once('error', () => {
        if (activeLoginWait === waitRecord) {
          activeLoginWait = null;
        }
      });
    } catch {
      // Keep status inspectable even if wait spawn fails
    }
  }

  const versionRes = await runCommandCapture(installation.binaryPath, ['--version'], {
    env: childEnv,
    spawnImpl,
    timeoutMs: 8000,
  });

  return {
    ok: true,
    pluginId: JIMENG_PLUGIN_ID,
    installed: true,
    version: parseJimengVersion(versionRes.stdout || versionRes.stderr),
    binaryPath: installation.binaryPath,
    skillMdPath: installation.skillMdPath,
    loggedIn: false,
    authStatus: 'waiting',
    waitActive: true,
    verificationUrl,
    userCode,
    accountName: null,
    creditBalance: null,
    availableModelCount: null,
    verified: false,
    message: 'Authorization opened in browser. Confirm sign-in to complete.',
    error: null,
  };
};

const verifyJimengCli = async (options = {}) => {
  const platform = options.platform || process.platform;
  const homeDir = getDefaultHomeDir(options.homeDir);
  const env = options.env || process.env;
  const spawnImpl = options.spawnImpl || spawn;

  const inspected = await inspectJimengCli({ homeDir, env, spawnImpl, platform });
  if (!inspected.installed || !inspected.binaryPath) {
    return {
      ...inspected,
      ok: false,
      verified: false,
      error: 'jimeng-novel CLI is not installed.',
    };
  }
  if (!inspected.loggedIn) {
    return {
      ...inspected,
      ok: false,
      verified: false,
      error: inspected.waitActive
        ? 'Waiting for browser authorization to finish.'
        : 'Not logged in. Sign in with your Jimeng account first.',
    };
  }

  const childEnv = buildChildEnv(inspected.binaryPath, env, platform);
  const modelListRes = await runCommandCapture(
    inspected.binaryPath,
    ['model', 'list', '--type', 'image', '-j'],
    { env: childEnv, spawnImpl, timeoutMs: COMMAND_TIMEOUT_MS }
  );
  const modelJson = parseJimengJsonOutput(modelListRes.stdout || modelListRes.stderr);
  const modelCount = extractModelCount(modelJson);
  const failed = modelListRes.code !== 0 || modelJson?.status === 'error' || Boolean(modelJson?.error);

  if (failed) {
    return {
      ...inspected,
      ok: false,
      verified: false,
      availableModelCount: modelCount,
      error: extractErrorMessage(modelJson, modelListRes.stderr.trim() || modelListRes.error || 'Model catalog check failed'),
    };
  }

  const parts = [`jimeng-novel v${inspected.version || 'ready'}`];
  if (inspected.accountName) parts.push(inspected.accountName);
  if (typeof inspected.creditBalance === 'number') parts.push(`${inspected.creditBalance} credits`);
  if (typeof modelCount === 'number') parts.push(`${modelCount} image models`);

  return {
    ...inspected,
    ok: true,
    verified: true,
    availableModelCount: modelCount,
    message: `Verified · ${parts.join(' · ')}`,
    error: null,
  };
};

const logoutJimengCli = async (options = {}) => {
  const platform = options.platform || process.platform;
  const homeDir = getDefaultHomeDir(options.homeDir);
  const env = options.env || process.env;
  const spawnImpl = options.spawnImpl || spawn;

  stopActiveLoginWait();
  const installation = resolveJimengCliInstallation({ homeDir, env, platform });
  if (!installation.installed || !installation.binaryPath) {
    return inspectJimengCli({ homeDir, env, spawnImpl, platform });
  }

  const childEnv = buildChildEnv(installation.binaryPath, env, platform);
  await runCommandCapture(installation.binaryPath, ['logout', '-j'], {
    env: childEnv,
    spawnImpl,
    timeoutMs: 10000,
  });

  const inspected = await inspectJimengCli({ homeDir, env, spawnImpl, platform });
  return {
    ...inspected,
    ok: true,
    message: 'Signed out of Jimeng CLI.',
  };
};

const runJimengCliPluginAction = async (request, deps = {}) => {
  const pluginId = request?.pluginId;
  const action = request?.action;
  if (pluginId !== JIMENG_PLUGIN_ID) {
    return {
      ok: false,
      pluginId: JIMENG_PLUGIN_ID,
      installed: false,
      version: null,
      binaryPath: null,
      skillMdPath: null,
      loggedIn: false,
      authStatus: 'error',
      waitActive: false,
      error: `Unsupported CLI plugin: ${String(pluginId ?? '')}`,
    };
  }

  switch (action) {
    case 'inspect':
      return inspectJimengCli(deps);
    case 'install':
      return installJimengCli(deps);
    case 'login':
      return startJimengCliLogin(deps);
    case 'verify':
      return verifyJimengCli(deps);
    case 'logout':
      return logoutJimengCli(deps);
    default:
      return {
        ok: false,
        pluginId: JIMENG_PLUGIN_ID,
        installed: false,
        version: null,
        binaryPath: null,
        skillMdPath: null,
        loggedIn: false,
        authStatus: 'error',
        waitActive: false,
        error: `Unsupported CLI plugin action: ${String(action ?? '')}`,
      };
  }
};

module.exports = {
  JIMENG_INSTALLER_SCRIPT_URL,
  JIMENG_PLUGIN_ID,
  JIMENG_SKILL_NAME,
  getJimengPrefixDir,
  getPlatformArchiveSpec,
  inspectJimengCli,
  installJimengCli,
  logoutJimengCli,
  parseJimengJsonOutput,
  parsePackageUrlFromInstallerScript,
  resetJimengLoginWaitState,
  resolveJimengCliInstallation,
  runJimengCliPluginAction,
  startJimengCliLogin,
  verifyJimengCli,
};
