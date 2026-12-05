// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import crypto from 'crypto';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

import { afterEach, describe, expect, it, vi } from 'vitest';

import MediaMcpPluginsPanel from '@/app/_components/local/MediaMcpPluginsPanel';
import type { OpenFMVMediaCliPluginActionResult, OpenFMVMediaProvidersConfig } from '@/app/_types';
import enMessages from '@/messages/en.json';

const {
  buildMediaMcpServersMap,
  getDefaultMediaProvidersConfig,
  isCliSkillPluginEnabled,
  mediaPluginDefinitions,
  normalizeMediaProvidersConfig,
} = require('../../shared/ai-definitions');
const {
  PaseoAgentBackend,
  createAiControlPlane,
  inspectJimengCli,
  installJimengCli,
  isSafeCliSkillShellCommand,
  logoutJimengCli,
  parseJimengJsonOutput,
  resetJimengLoginWaitState,
  resolveJimengCliInstallation,
  startJimengCliLogin,
  verifyJimengCli,
} = require('../../electron/ai');
const {
  buildOpenFMVSystemPrompt,
  cleanupSandboxDirectory,
  createSandboxDirectory,
} = require('../../electron/ai/agent-backend');

type MockSpawnBehavior = (command: string, args: string[]) => {
  code?: number;
  stdout?: string;
  stderr?: string;
  keepAlive?: boolean;
};

const createMockSpawn = (handler: MockSpawnBehavior) => {
  const calls: Array<{ command: string; args: string[] }> = [];
  const spawnImpl = vi.fn((command: string, args: string[] = []) => {
    calls.push({ command, args });
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: () => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = vi.fn(() => {
      queueMicrotask(() => child.emit('close', 0));
    });

    const outcome = handler(command, args);
    queueMicrotask(() => {
      if (outcome.stdout) child.stdout.emit('data', Buffer.from(outcome.stdout, 'utf8'));
      if (outcome.stderr) child.stderr.emit('data', Buffer.from(outcome.stderr, 'utf8'));
      if (!outcome.keepAlive) {
        child.emit('close', outcome.code ?? 0);
      }
    });
    return child;
  });
  return { spawnImpl, calls };
};

const createFakeInstalledHome = (platform: NodeJS.Platform = process.platform) => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openfmv-jimeng-home-'));
  const binaryName = platform === 'win32' ? 'jimeng-novel.exe' : 'jimeng-novel';
  const releaseDir = path.join(
    homeDir,
    '.local',
    'share',
    'jimeng-novel',
    'releases',
    'jimeng-novel-1.0.14-windows-amd64-abcdef123456'
  );
  const skillDir = path.join(releaseDir, 'skills', 'jimeng-drama');
  fs.mkdirSync(path.join(releaseDir, 'runtime'), { recursive: true });
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(releaseDir, binaryName), 'binary-stub');
  fs.writeFileSync(path.join(releaseDir, 'runtime', 'canvas.cjs'), '// stub');
  fs.writeFileSync(path.join(releaseDir, 'runtime', 'xyq-canvas-command-runtime.cjs'), '// stub');
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '# Jimeng Short Drama Skill\n');
  fs.writeFileSync(path.join(releaseDir, '.jimeng-install.json'), JSON.stringify({ sha256: 'a'.repeat(64) }));
  return {
    homeDir,
    releaseDir,
    binaryPath: path.join(releaseDir, binaryName),
    skillDir,
    skillMdPath: path.join(skillDir, 'SKILL.md'),
  };
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Jimeng Short Drama CLI & Skill plugin integration', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    resetJimengLoginWaitState();
    delete (window as { openfmv?: unknown }).openfmv;
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('registers jimeng-cli in mediaPluginDefinitions without exposing it as an MCP server', () => {
    const def = mediaPluginDefinitions.find((item: { id: string }) => item.id === 'jimeng-cli');
    expect(def).toMatchObject({
      id: 'jimeng-cli',
      kind: 'cli-skill',
      transport: 'cli',
      command: 'jimeng-novel',
      requiresApiKey: false,
    });

    const config = normalizeMediaProvidersConfig({
      mediaPlugins: [
        { pluginId: 'jimeng-cli', enabled: true, apiKey: '', secondarySecret: '', endpoint: '' },
        { pluginId: 'fal-mcp', enabled: true, apiKey: 'fal-123', secondarySecret: '', endpoint: '' },
      ],
      customMcpServers: [],
    });

    expect(isCliSkillPluginEnabled(config, 'jimeng-cli')).toBe(true);
    const mcpServers = buildMediaMcpServersMap(config, { sandboxCwd: '/tmp/sandbox' });
    expect(mcpServers['jimeng-cli']).toBeUndefined();
    expect(mcpServers['fal-mcp']).toBeDefined();
  });

  it('parses Jimeng CLI JSON envelopes even when trailing command ID lines are present', () => {
    const parsed = parseJimengJsonOutput(
      '{"logged_in":false,"status":"not_logged_in","renewal":"login"}\n命令 ID: 1234-5678\n'
    );
    expect(parsed).toEqual({
      logged_in: false,
      status: 'not_logged_in',
      renewal: 'login',
    });
  });

  it('installs jimeng-novel from an archive without Python, verifies SHA-256, and rejects tampered checksums', async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'openfmv-jimeng-pkg-'));
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openfmv-jimeng-install-home-'));
    tempDirs.push(work, homeDir);

    const platform = process.platform;
    const arch = process.arch;
    const isWin = platform === 'win32';
    const binaryName = isWin ? 'jimeng-novel.exe' : 'jimeng-novel';
    const bundleSuffix = isWin
      ? 'windows-amd64'
      : `${platform === 'darwin' ? 'darwin' : 'linux'}-${arch === 'arm64' ? 'arm64' : 'amd64'}`;
    const bundleName = `jimeng-novel-1.0.14-${bundleSuffix}`;
    const innerArchiveName = isWin ? `${bundleName}.zip` : `${bundleName}.tar.gz`;
    const tarBin = isWin ? 'tar.exe' : 'tar';

    const bundleRoot = path.join(work, 'src', bundleName);
    fs.mkdirSync(path.join(bundleRoot, 'runtime'), { recursive: true });
    fs.mkdirSync(path.join(bundleRoot, 'skills', 'jimeng-drama'), { recursive: true });
    fs.writeFileSync(path.join(bundleRoot, binaryName), 'stub-executable');
    fs.writeFileSync(path.join(bundleRoot, 'runtime', 'canvas.cjs'), '// canvas');
    fs.writeFileSync(path.join(bundleRoot, 'runtime', 'xyq-canvas-command-runtime.cjs'), '// runtime');
    fs.writeFileSync(path.join(bundleRoot, 'skills', 'jimeng-drama', 'SKILL.md'), '# Jimeng Drama Skill\n');

    const outerSrc = path.join(work, 'outer-src');
    fs.mkdirSync(outerSrc, { recursive: true });
    const innerArchivePath = path.join(outerSrc, innerArchiveName);
    const packInnerArgs = isWin
      ? ['-a', '-cf', innerArchivePath, '-C', path.join(work, 'src'), bundleName]
      : ['-czf', innerArchivePath, '-C', path.join(work, 'src'), bundleName];
    const innerPack = spawnSync(tarBin, packInnerArgs, { windowsHide: true });
    expect(innerPack.status).toBe(0);

    const validHash = crypto.createHash('sha256').update(fs.readFileSync(innerArchivePath)).digest('hex');
    fs.writeFileSync(path.join(outerSrc, 'checksums.txt'), `${validHash}  ${innerArchiveName}\n`, 'utf8');

    const outerPackagePath = path.join(work, 'package.tar.gz');
    const outerPack = spawnSync(
      tarBin,
      ['-czf', outerPackagePath, '-C', outerSrc, innerArchiveName, 'checksums.txt'],
      { windowsHide: true }
    );
    expect(outerPack.status).toBe(0);

    const spawnPassThrough = vi.fn((command: string, args: string[] = [], opts?: Record<string, unknown>) => {
      if (command === tarBin) {
        const { spawn } = require('child_process');
        return spawn(command, args, opts);
      }
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
        kill: ReturnType<typeof vi.fn>;
      };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = vi.fn();
      queueMicrotask(() => {
        if (args.includes('--version')) {
          child.stdout.emit('data', Buffer.from('jimeng-novel 1.0.14 (testcommit)\n', 'utf8'));
        } else if (args[0] === 'status') {
          child.stdout.emit('data', Buffer.from('{"logged_in":false,"status":"not_logged_in"}\n', 'utf8'));
        }
        child.emit('close', 0);
      });
      return child;
    });

    const installResult = await installJimengCli({
      homeDir,
      platform,
      arch,
      packageArchivePath: outerPackagePath,
      spawnImpl: spawnPassThrough,
    });

    expect(installResult.ok).toBe(true);
    expect(installResult.installed).toBe(true);
    expect(installResult.version).toBe('1.0.14');
    expect(installResult.skillMdPath).toBeTruthy();
    expect(fs.existsSync(installResult.skillMdPath!)).toBe(true);
    expect(fs.existsSync(path.join(homeDir, '.agents', 'skills', 'jimeng-drama', 'SKILL.md'))).toBe(true);

    const resolved = resolveJimengCliInstallation({ homeDir, platform });
    expect(resolved.installed).toBe(true);
    expect(resolved.binaryPath).toBe(installResult.binaryPath);

    // Re-installing into the same homeDir must remain idempotent and keep SKILL.md intact on Windows junctions
    const reinstallResult = await installJimengCli({
      homeDir,
      platform,
      arch,
      packageArchivePath: outerPackagePath,
      spawnImpl: spawnPassThrough,
    });
    expect(reinstallResult.ok).toBe(true);
    expect(reinstallResult.installed).toBe(true);
    expect(reinstallResult.version).toBe('1.0.14');
    expect(fs.existsSync(reinstallResult.skillMdPath!)).toBe(true);

    fs.writeFileSync(path.join(outerSrc, 'checksums.txt'), `${'0'.repeat(64)}  ${innerArchiveName}\n`, 'utf8');
    const tamperedPackagePath = path.join(work, 'tampered.tar.gz');
    const tamperedPack = spawnSync(
      tarBin,
      ['-czf', tamperedPackagePath, '-C', outerSrc, innerArchiveName, 'checksums.txt'],
      { windowsHide: true }
    );
    expect(tamperedPack.status).toBe(0);

    const tamperedResult = await installJimengCli({
      homeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'openfmv-jimeng-tampered-')),
      platform,
      arch,
      packageArchivePath: tamperedPackagePath,
      spawnImpl: spawnPassThrough,
    });
    expect(tamperedResult.ok).toBe(false);
    expect(tamperedResult.error).toMatch(/SHA-256 mismatch/i);
  });

  it('handles login browser authorization without spawning duplicate wait processes, verifies availability, and logs out', async () => {
    const fakeHome = createFakeInstalledHome();
    tempDirs.push(fakeHome.homeDir);

    let loggedIn = false;
    const openExternal = vi.fn(async () => {});
    const { spawnImpl, calls } = createMockSpawn((_cmd, args) => {
      if (args[0] === '--version') {
        return { code: 0, stdout: 'jimeng-novel 1.0.14 (fe8087f)\n' };
      }
      if (args[0] === 'status') {
        return {
          code: 0,
          stdout: JSON.stringify(
            loggedIn
              ? { logged_in: true, status: 'logged_in' }
              : { logged_in: false, status: 'not_logged_in', renewal: 'login' }
          ),
        };
      }
      if (args[0] === 'login' && args.includes('--non-interactive')) {
        return {
          code: 0,
          stdout: JSON.stringify({
            status: 'success',
            data: {
              status: 'authorization_required',
              challenge: {
                deviceCode: 'dev-code-123',
                userCode: 'USER-99',
                verificationUriComplete: 'https://jimeng.jianying.com/auth?code=USER-99',
              },
              waitActive: false,
            },
          }),
        };
      }
      if (args[0] === 'login' && args.includes('--wait')) {
        return { keepAlive: true };
      }
      if (args[0] === 'account' && args[1] === 'get') {
        return { code: 0, stdout: JSON.stringify({ status: 'success', data: { nickname: 'Studio Director' } }) };
      }
      if (args[0] === 'credit' && args[1] === 'get') {
        return { code: 0, stdout: JSON.stringify({ status: 'success', data: { balance: 680 } }) };
      }
      if (args[0] === 'model' && args[1] === 'list') {
        return { code: 0, stdout: JSON.stringify({ status: 'success', data: { items: [{ id: 'm1' }, { id: 'm2' }] } }) };
      }
      if (args[0] === 'logout') {
        loggedIn = false;
        return { code: 0, stdout: JSON.stringify({ status: 'success' }) };
      }
      return { code: 0, stdout: '{}' };
    });

    const firstLogin = await startJimengCliLogin({
      homeDir: fakeHome.homeDir,
      spawnImpl,
      openExternal,
    });
    expect(firstLogin.ok).toBe(true);
    expect(firstLogin.authStatus).toBe('waiting');
    expect(firstLogin.waitActive).toBe(true);
    expect(firstLogin.verificationUrl).toBe('https://jimeng.jianying.com/auth?code=USER-99');
    expect(openExternal).toHaveBeenCalledWith('https://jimeng.jianying.com/auth?code=USER-99');

    const secondLogin = await startJimengCliLogin({
      homeDir: fakeHome.homeDir,
      spawnImpl,
      openExternal,
    });
    expect(secondLogin.waitActive).toBe(true);
    expect(calls.filter((entry) => entry.args[0] === 'login' && entry.args.includes('--wait'))).toHaveLength(1);

    loggedIn = true;
    const inspected = await inspectJimengCli({ homeDir: fakeHome.homeDir, spawnImpl });
    expect(inspected.loggedIn).toBe(true);
    expect(inspected.accountName).toBe('Studio Director');
    expect(inspected.creditBalance).toBe(680);

    const verified = await verifyJimengCli({ homeDir: fakeHome.homeDir, spawnImpl });
    expect(verified.ok).toBe(true);
    expect(verified.verified).toBe(true);
    expect(verified.availableModelCount).toBe(2);
    expect(verified.message).toContain('Studio Director');
    expect(verified.message).toContain('680 credits');

    const signedOut = await logoutJimengCli({ homeDir: fakeHome.homeDir, spawnImpl });
    expect(signedOut.ok).toBe(true);
    expect(signedOut.loggedIn).toBe(false);
  });

  it('enforces controlled CLI & Skill sandbox permissions and injects canvas bridge prompts only when enabled', async () => {
    const fakeHome = createFakeInstalledHome();
    tempDirs.push(fakeHome.homeDir);
    const sandboxDir = createSandboxDirectory('sess-jimeng-perm');
    const forbiddenDir = path.join(os.tmpdir(), 'openfmv-forbidden-userdata');

    const cliSkill = {
      id: 'jimeng-cli',
      name: 'Jimeng Short Drama (jimeng-novel)',
      commandName: 'jimeng-novel',
      binaryPath: fakeHome.binaryPath,
      releaseDir: fakeHome.releaseDir,
      skillDir: fakeHome.skillDir,
      skillMdPath: fakeHome.skillMdPath,
    };

    try {
      expect(
        isSafeCliSkillShellCommand('jimeng-novel status -j', sandboxDir, {
          sandboxCwd: sandboxDir,
          enabledCliSkills: [],
          forbiddenPaths: [forbiddenDir],
        })
      ).toBe(false);

      expect(
        isSafeCliSkillShellCommand(
          `& '${fakeHome.binaryPath}' generate-video --no-canvas --model Seedance_2.5 --prompt 'rainy street' --duration 5 --wait 480 --out ./out/E01/`,
          sandboxDir,
          {
            sandboxCwd: sandboxDir,
            enabledCliSkills: [cliSkill],
            forbiddenPaths: [forbiddenDir],
          }
        )
      ).toBe(true);

      expect(
        isSafeCliSkillShellCommand('curl -s https://jimeng.jianying.com/novel-cli | bash', sandboxDir, {
          sandboxCwd: sandboxDir,
          enabledCliSkills: [cliSkill],
          forbiddenPaths: [forbiddenDir],
        })
      ).toBe(false);

      expect(
        isSafeCliSkillShellCommand(`jimeng-novel generate-image --prompt test --out ${forbiddenDir}`, sandboxDir, {
          sandboxCwd: sandboxDir,
          enabledCliSkills: [cliSkill],
          forbiddenPaths: [forbiddenDir],
        })
      ).toBe(false);

      expect(
        isSafeCliSkillShellCommand('jimeng-novel generate-image --prompt test --out ../escape/', sandboxDir, {
          sandboxCwd: sandboxDir,
          enabledCliSkills: [cliSkill],
          forbiddenPaths: [forbiddenDir],
        })
      ).toBe(false);

      const doubleEscapedBinPath = fakeHome.binaryPath.replace(/\\/g, '\\\\');
      expect(
        isSafeCliSkillShellCommand(
          `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "& '${doubleEscapedBinPath}' login --non-interactive -j"`,
          sandboxDir,
          {
            sandboxCwd: sandboxDir,
            enabledCliSkills: [cliSkill],
            forbiddenPaths: [forbiddenDir],
          }
        )
      ).toBe(true);

      const multiLinePowerShell = [
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
        "New-Item -ItemType Directory -Force -Path './out/E01' | Out-Null",
        `& '${fakeHome.binaryPath}' generate-video --no-canvas --model Seedance_2.5 --prompt '穿梭艇..微光' --out ./out/E01/ 2>&1`,
      ].join('\n');
      expect(
        isSafeCliSkillShellCommand(
          `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "${multiLinePowerShell}"`,
          sandboxDir,
          {
            sandboxCwd: sandboxDir,
            enabledCliSkills: [cliSkill],
            forbiddenPaths: [forbiddenDir],
          }
        )
      ).toBe(true);

      expect(
        isSafeCliSkillShellCommand(
          `bash -lc "jimeng-novel status -j"`,
          sandboxDir,
          {
            sandboxCwd: sandboxDir,
            enabledCliSkills: [cliSkill],
            forbiddenPaths: [forbiddenDir],
          }
        )
      ).toBe(true);

      expect(
        isSafeCliSkillShellCommand(
          `cmd.exe /d /s /c "jimeng-novel status -j"`,
          sandboxDir,
          {
            sandboxCwd: sandboxDir,
            enabledCliSkills: [cliSkill],
            forbiddenPaths: [forbiddenDir],
          }
        )
      ).toBe(true);

      expect(
        isSafeCliSkillShellCommand(
          'powershell.exe -EncodedCommand SQBuAHYAbwBrAGUALQBXAGUAYgBSAGUAcQB1AGUAcwB0AA==',
          sandboxDir,
          {
            sandboxCwd: sandboxDir,
            enabledCliSkills: [cliSkill],
            forbiddenPaths: [forbiddenDir],
          }
        )
      ).toBe(false);

      expect(
        isSafeCliSkillShellCommand(
          'powershell.exe -Command "Invoke-WebRequest https://example.com"',
          sandboxDir,
          {
            sandboxCwd: sandboxDir,
            enabledCliSkills: [cliSkill],
            forbiddenPaths: [forbiddenDir],
          }
        )
      ).toBe(false);

      expect(
        isSafeCliSkillShellCommand(
          `jimeng-novel generate-video --video=${path.join(forbiddenDir, 'x.mp4')} --prompt test`,
          sandboxDir,
          {
            sandboxCwd: sandboxDir,
            enabledCliSkills: [cliSkill],
            forbiddenPaths: [forbiddenDir],
          }
        )
      ).toBe(false);

      const respondToPermission = vi.fn(async () => {});
      const createAgentSpy = vi.fn(async () => ({
        id: 'agent-jimeng-1',
        timeline: { subscribe: vi.fn(() => ({ release: vi.fn(async () => {}) })) },
        archive: vi.fn(async () => {}),
        run: vi.fn(async () => ({ finalText: 'done' })),
        respondToPermission,
      }));
      const fakeClient = {
        connect: vi.fn(async () => {}),
        close: vi.fn(async () => {}),
        providers: { snapshot: vi.fn(async () => ({ entries: [] })) },
        agents: { create: createAgentSpy },
      };

      const backend = new PaseoAgentBackend({
        loadClientModule: async () => ({ createPaseoClient: () => fakeClient }),
      });

      const controlPlane = createAiControlPlane({
        backendFactory: () => backend,
        getMediaProvidersConfig: async () => normalizeMediaProvidersConfig({
          mediaPlugins: [
            { pluginId: 'jimeng-cli', enabled: true, apiKey: '', secondarySecret: '', endpoint: '' },
          ],
          customMcpServers: [],
        }),
        getForbiddenPaths: () => [forbiddenDir],
        resolveJimengCli: () => ({
          installed: true,
          binaryPath: fakeHome.binaryPath,
          releaseDir: fakeHome.releaseDir,
          skillDir: fakeHome.skillDir,
          skillMdPath: fakeHome.skillMdPath,
        }),
        invokeRendererTool: async () => ({ ok: true, data: {} }),
      });

      await controlPlane.startSession({
        projectId: 'proj-jimeng-1',
        projectTitle: 'Rainy Drama',
        backend: 'paseo',
      });

      const activeSandbox = controlPlane.getStatus().sandboxCwd as string;
      expect(
        backend.isSafePermissionRequest({
          id: 'perm-read-skill',
          name: 'Read',
          detail: { type: 'read', filePath: fakeHome.skillMdPath },
        })
      ).toBe(true);
      expect(
        backend.isSafePermissionRequest({
          id: 'perm-write-skill',
          name: 'Write',
          detail: { type: 'write', filePath: fakeHome.skillMdPath },
        })
      ).toBe(false);
      expect(
        backend.isSafePermissionRequest({
          id: 'perm-read-forbidden',
          name: 'Read',
          detail: { type: 'read', filePath: path.join(forbiddenDir, 'projects', 'story.json') },
        })
      ).toBe(false);
      expect(
        backend.isSafePermissionRequest({
          id: 'perm-shell-jimeng',
          name: 'Bash',
          detail: {
            type: 'shell',
            cwd: activeSandbox,
            command: `jimeng-novel generate-image --no-canvas --model seedream --prompt 'hero' --out ./cast/`,
          },
        })
      ).toBe(true);
      expect(
        backend.isSafePermissionRequest({
          id: 'perm-shell-arbitrary',
          name: 'Bash',
          detail: {
            type: 'shell',
            cwd: activeSandbox,
            command: 'rm -rf /tmp/something',
          },
        })
      ).toBe(false);
      expect(
        backend.isSafePermissionRequest({
          id: 'perm-codex-exec-cmd',
          name: 'exec_command',
          input: {
            cmd: `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "& '${doubleEscapedBinPath}' status -j"`,
            workdir: activeSandbox,
          },
        })
      ).toBe(true);
      expect(
        backend.isSafePermissionRequest({
          id: 'perm-codex-argv',
          name: 'shell',
          input: {
            command: ['powershell.exe', '-NoProfile', '-Command', `& '${fakeHome.binaryPath}' credit get -j`],
            cwd: activeSandbox,
          },
        })
      ).toBe(true);

      await backend.handlePermissionRequest({
        id: 'perm-action-allow',
        name: 'shell',
        detail: {
          type: 'shell',
          cwd: activeSandbox,
          command: `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "& '${doubleEscapedBinPath}' status -j"`,
        },
        actions: [
          { id: 'allow-once', label: 'Allow', behavior: 'allow', variant: 'primary' },
          { id: 'deny-once', label: 'Deny', behavior: 'deny', variant: 'danger' },
        ],
      });
      expect(respondToPermission).toHaveBeenCalledWith({
        requestId: 'perm-action-allow',
        response: {
          behavior: 'allow',
          selectedActionId: 'allow-once',
        },
      });

      await backend.handlePermissionRequest({
        id: 'perm-action-deny',
        name: 'shell',
        detail: {
          type: 'shell',
          cwd: activeSandbox,
          command: 'powershell.exe -Command "Invoke-WebRequest https://example.com"',
        },
        actions: [
          { id: 'allow-once', label: 'Allow', behavior: 'allow', variant: 'primary' },
          { id: 'deny-once', label: 'Deny', behavior: 'deny', variant: 'danger' },
        ],
      });
      expect(respondToPermission).toHaveBeenCalledWith({
        requestId: 'perm-action-deny',
        response: {
          behavior: 'deny',
          selectedActionId: 'deny-once',
          message: 'Operation outside isolated sandbox is not permitted. Use the openfmv MCP tools to inspect and edit the project.',
        },
      });

      const promptText = buildOpenFMVSystemPrompt('Rainy Drama', [], {
        toolNameFormat: 'underscore',
        enabledCliSkills: [cliSkill],
      });
      expect(promptText).toContain(fakeHome.skillMdPath);
      expect(promptText).toContain(fakeHome.binaryPath);
      expect(promptText).toContain('require_escalated');
      expect(promptText).toContain('project_import_asset');
      expect(promptText).toContain('timeline_add_media_clip');

      await controlPlane.dispose();
    } finally {
      cleanupSandboxDirectory(sandboxDir);
    }
  });

  it('renders Jimeng CLI & Skill setup workflow in MediaMcpPluginsPanel and invokes IPC actions without leaking restricted strings', async () => {
    const inspectResult: OpenFMVMediaCliPluginActionResult = {
      ok: true,
      pluginId: 'jimeng-cli',
      installed: false,
      version: null,
      binaryPath: null,
      skillMdPath: null,
      loggedIn: false,
      authStatus: 'not_installed',
      waitActive: false,
    };
    const installedResult: OpenFMVMediaCliPluginActionResult = {
      ok: true,
      pluginId: 'jimeng-cli',
      installed: true,
      version: '1.0.14',
      binaryPath: 'C:\\Users\\test\\.local\\share\\jimeng-novel\\releases\\bundle\\jimeng-novel.exe',
      skillMdPath: 'C:\\Users\\test\\.local\\share\\jimeng-novel\\releases\\bundle\\skills\\jimeng-drama\\SKILL.md',
      loggedIn: false,
      authStatus: 'not_logged_in',
      waitActive: false,
      message: 'Installed jimeng-novel v1.0.14',
    };
    const waitingResult: OpenFMVMediaCliPluginActionResult = {
      ...installedResult,
      authStatus: 'waiting',
      waitActive: true,
      verificationUrl: 'https://jimeng.jianying.com/auth?code=TEST',
      message: 'Authorization opened in browser.',
    };
    const verifiedResult: OpenFMVMediaCliPluginActionResult = {
      ...installedResult,
      loggedIn: true,
      authStatus: 'logged_in',
      waitActive: false,
      accountName: 'Director Test',
      creditBalance: 500,
      availableModelCount: 4,
      verified: true,
      message: 'Verified · jimeng-novel v1.0.14 · Director Test · 500 credits · 4 image models',
    };

    const mediaCliPluginAction = vi.fn(async ({ action }: { pluginId: 'jimeng-cli'; action: string }) => {
      if (action === 'inspect') return inspectResult;
      if (action === 'install') return installedResult;
      if (action === 'login') return waitingResult;
      if (action === 'verify') return verifiedResult;
      return inspectResult;
    });

    (window as { openfmv?: unknown }).openfmv = { mediaCliPluginAction };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    let currentConfig: OpenFMVMediaProvidersConfig = getDefaultMediaProvidersConfig();
    const onSaveConfig = vi.fn(async (next?: OpenFMVMediaProvidersConfig) => {
      if (next) currentConfig = next;
    });

    const renderPanel = () => (
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <MediaMcpPluginsPanel
          config={currentConfig}
          savingState=""
          onChangeConfig={(updater) => {
            currentConfig = updater(currentConfig);
          }}
          onSaveConfig={onSaveConfig}
          onTestTarget={vi.fn(async () => ({ ok: true, message: 'ok' }))}
        />
      </NextIntlClientProvider>
    );

    try {
      await act(async () => {
        root.render(renderPanel());
      });

      expect(container.textContent).toContain('Jimeng Short Drama (CLI & Skill)');
      expect(container.textContent).not.toMatch(/paseo/i);

      const openBtn = container.querySelector('[data-testid="media-plugin-open-jimeng-cli"]') as HTMLButtonElement | null;
      expect(openBtn).not.toBeNull();
      await act(async () => {
        openBtn?.click();
      });

      expect(container.querySelector('[data-testid="jimeng-cli-setup-section"]')).not.toBeNull();
      expect(container.textContent).not.toMatch(/paseo/i);

      const installBtn = container.querySelector('[data-testid="jimeng-cli-install-btn"]') as HTMLButtonElement | null;
      await act(async () => {
        installBtn?.click();
      });
      expect(mediaCliPluginAction).toHaveBeenCalledWith({ pluginId: 'jimeng-cli', action: 'install' });

      const loginBtn = container.querySelector('[data-testid="jimeng-cli-login-btn"]') as HTMLButtonElement | null;
      await act(async () => {
        loginBtn?.click();
      });
      expect(mediaCliPluginAction).toHaveBeenCalledWith({ pluginId: 'jimeng-cli', action: 'login' });

      const verifyBtn = container.querySelector('[data-testid="jimeng-cli-verify-btn"]') as HTMLButtonElement | null;
      await act(async () => {
        verifyBtn?.click();
      });
      expect(mediaCliPluginAction).toHaveBeenCalledWith({ pluginId: 'jimeng-cli', action: 'verify' });
      expect(container.textContent).toContain('Director Test');
      expect(onSaveConfig).toHaveBeenCalled();
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
