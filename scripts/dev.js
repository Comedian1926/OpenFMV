const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const lockPath = path.join(root, '.openfmv-dev-server.json');
const nextDevLockPath = path.join(root, '.next', 'dev', 'lock');

const killProcessTree = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      return;
    } catch {
      // Fall through to process.kill
    }
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // Ignore already-exited process
  }
};

const cleanupPreviousDevServer = () => {
  try {
    if (fs.existsSync(lockPath)) {
      const existing = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      if (existing && Number.isInteger(existing.pid)) {
        killProcessTree(existing.pid);
      }
      fs.rmSync(lockPath, { force: true });
    }
  } catch {
    try {
      fs.rmSync(lockPath, { force: true });
    } catch {
      // Ignore cleanup errors
    }
  }

  try {
    if (fs.existsSync(nextDevLockPath)) {
      fs.rmSync(nextDevLockPath, { force: true });
    }
  } catch {
    // Ignore if lockfile is held by another active process
  }
};

const sanitizePath = (value) => {
  return String(value || '')
    .split(path.delimiter)
    .filter((entry) => entry && !/Start Menu/i.test(entry))
    .join(path.delimiter);
};

cleanupPreviousDevServer();

const writeLock = (child) => {
  fs.writeFileSync(lockPath, JSON.stringify({
    pid: child.pid,
    cwd: root,
    startedAt: new Date().toISOString(),
  }, null, 2));
};

const removeLock = () => {
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (lock.pid === child.pid) fs.rmSync(lockPath, { force: true });
  } catch {
    fs.rmSync(lockPath, { force: true });
  }
};

const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    PATH: sanitizePath(process.env.PATH),
    Path: sanitizePath(process.env.Path),
  },
  windowsHide: true,
});

writeLock(child);

child.on('exit', (code, signal) => {
  removeLock();
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code || 0);
});

process.on('exit', removeLock);
process.on('SIGINT', () => killProcessTree(child.pid));
process.on('SIGTERM', () => killProcessTree(child.pid));
