import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AI_TOOL_NAMES, executeAiToolOnStore } from '@/app/_core/ai';
import { createEmptyProject, getInteractionTimelineClips, getMediaTimelineClips } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';

const {
  buildMediaMcpServersMap,
  normalizeMediaProvidersConfig,
} = require('../../shared/ai-definitions');

const {
  createAiControlPlane,
} = require('../../electron/ai');
const {
  createLoopbackMcpServer,
  OPENFMV_MCP_TOOLS,
} = require('../../electron/ai/mcp-server');
const {
  openfmvBridgeMethods,
} = require('../../shared/ipc-contract');
const {
  PaseoAgentBackend,
  normalizePaseoWsUrl,
  probePaseoDaemon,
  runPaseoProviderAction,
  setPaseoProviderEnabled,
} = require('../../electron/ai/paseo-backend');
const {
  createSandboxDirectory,
  cleanupSandboxDirectory,
} = require('../../electron/ai/agent-backend');

const sendRawHttp = ({
  url,
  method = 'POST',
  headers = {},
  body,
}: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; text: string; json: Record<string, unknown> | null }> => (
  new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const payload = body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body));
    const reqHeaders: Record<string, string | number> = { ...headers };
    if (payload !== undefined) {
      reqHeaders['Content-Type'] = reqHeaders['Content-Type'] || 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> | null = null;
          if (text) {
            try {
              json = JSON.parse(text) as Record<string, unknown>;
            } catch {
              json = null;
            }
          }
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            text,
            json,
          });
        });
      }
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  })
);

describe('Loopback MCP server and 10 AI tools', () => {
  let server: ReturnType<typeof createLoopbackMcpServer>;
  let mcpUrl: string;
  let token: string;

  beforeEach(async () => {
    useProjectStore.getState().resetSession();
    useProjectStore.getState().setAutoSaveEnabled(false);

    const project = createEmptyProject('MCP Test Story', { id: 'proj-mcp-1' });
    project.assets = [
      {
        id: 'asset-video-1',
        type: 'video',
        name: 'intro.mp4',
        path: '/local/assets/intro.mp4',
        relativePath: 'assets/intro.mp4',
        importedAt: '2026-01-01T00:00:00.000Z',
        metadata: { duration: 12 },
      },
    ];
    useProjectStore.getState().loadProjectSnapshot(project);

    server = createLoopbackMcpServer({
      onToolCall: (toolName: string, args: Record<string, unknown>) => (
        executeAiToolOnStore(toolName, args, useProjectStore)
      ),
    });
    const info = await server.start();
    mcpUrl = info.url;
    token = info.token;
  });

  afterEach(async () => {
    await server?.stop();
    useProjectStore.getState().resetSession();
  });

  it('binds strictly to 127.0.0.1 ephemeral port and enforces 256-bit bearer token + rotation', async () => {
    const addr = server.getAddress();
    expect(addr).not.toBeNull();
    expect(addr.address).toBe('127.0.0.1');
    expect(addr.port).toBeGreaterThan(0);
    expect(token).toMatch(/^[a-f0-9]{64}$/);

    const missingAuth = await sendRawHttp({
      url: mcpUrl,
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(missingAuth.statusCode).toBe(401);

    const wrongAuth = await sendRawHttp({
      url: mcpUrl,
      headers: { Authorization: 'Bearer wrong-token' },
      body: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    });
    expect(wrongAuth.statusCode).toBe(401);

    const validHeader = await sendRawHttp({
      url: mcpUrl,
      headers: { Authorization: `Bearer ${token}` },
      body: { jsonrpc: '2.0', id: 3, method: 'ping' },
    });
    expect(validHeader.statusCode).toBe(200);

    const rotatedToken = server.rotateToken();
    expect(rotatedToken).toMatch(/^[a-f0-9]{64}$/);
    expect(rotatedToken).not.toBe(token);

    const oldTokenAfterRotate = await sendRawHttp({
      url: mcpUrl,
      headers: { Authorization: `Bearer ${token}` },
      body: { jsonrpc: '2.0', id: 4, method: 'ping' },
    });
    expect(oldTokenAfterRotate.statusCode).toBe(401);

    const newTokenQuery = await sendRawHttp({
      url: `${mcpUrl}?token=${rotatedToken}`,
      body: { jsonrpc: '2.0', id: 5, method: 'ping' },
    });
    expect(newTokenQuery.statusCode).toBe(200);
  });

  it('rejects non-loopback remote addresses with 403', async () => {
    const nonLoopbackServer = createLoopbackMcpServer({
      isLoopbackAddress: () => false,
      onToolCall: () => ({ ok: true, data: {} }),
    });
    const info = await nonLoopbackServer.start();
    try {
      const response = await sendRawHttp({
        url: info.url,
        headers: { Authorization: `Bearer ${info.token}` },
        body: { jsonrpc: '2.0', id: 1, method: 'ping' },
      });
      expect(response.statusCode).toBe(403);
    } finally {
      await nonLoopbackServer.stop();
    }
  });

  it('handles initialize, notifications/initialized, and lists the exact 11 OpenFMV tools', async () => {
    const initRes = await sendRawHttp({
      url: mcpUrl,
      headers: { Authorization: `Bearer ${token}` },
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
      },
    });
    expect(initRes.statusCode).toBe(200);
    expect((initRes.json?.result as { serverInfo?: { name?: string } })?.serverInfo?.name).toBe('openfmv-mcp');

    const notifyRes = await sendRawHttp({
      url: mcpUrl,
      headers: { Authorization: `Bearer ${token}` },
      body: { jsonrpc: '2.0', method: 'notifications/initialized' },
    });
    expect(notifyRes.statusCode).toBe(202);

    const listRes = await sendRawHttp({
      url: mcpUrl,
      headers: { Authorization: `Bearer ${token}` },
      body: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    });
    expect(listRes.statusCode).toBe(200);
    const tools = (listRes.json?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools).toHaveLength(11);
    expect(tools.map((tool) => tool.name)).toEqual([...AI_TOOL_NAMES]);
    expect(OPENFMV_MCP_TOOLS).toHaveLength(11);
  });

  it('executes all 10 MCP tools via tools/call against useProjectStore', async () => {
    let rpcId = 10;
    const callTool = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await sendRawHttp({
        url: mcpUrl,
        headers: { Authorization: `Bearer ${token}` },
        body: {
          jsonrpc: '2.0',
          id: rpcId++,
          method: 'tools/call',
          params: { name, arguments: args },
        },
      });
      expect(res.statusCode).toBe(200);
      const result = res.json?.result as { isError: boolean; structuredContent: Record<string, unknown> };
      expect(result.isError).toBe(false);
      return result.structuredContent;
    };

    // 1. project.list_assets
    const assetsRes = await callTool('project.list_assets');
    expect((assetsRes.assets as Array<{ id: string }>)).toHaveLength(1);
    expect((assetsRes.assets as Array<{ id: string }>)[0].id).toBe('asset-video-1');

    // 2. graph.get
    const initialGraph = await callTool('graph.get');
    expect(initialGraph.projectId).toBe('proj-mcp-1');
    expect((initialGraph.nodes as unknown[])).toHaveLength(1);

    // 3. graph.add_node
    const scene1 = await callTool('graph.add_node', {
      id: 'scene-1',
      nodeType: 'scene',
      title: 'Scene 1',
      position: { x: 320, y: 120 },
    });
    expect(scene1.nodeId).toBe('scene-1');

    const scene2 = await callTool('graph.add_node', {
      id: 'scene-2',
      nodeType: 'scene',
      title: 'Scene 2',
      position: { x: 640, y: 60 },
    });
    const scene3 = await callTool('graph.add_node', {
      id: 'scene-3',
      nodeType: 'scene',
      title: 'Scene 3',
      position: { x: 640, y: 220 },
    });
    const tempScene = await callTool('graph.add_node', {
      id: 'scene-temp',
      nodeType: 'scene',
      title: 'Temporary Scene',
    });
    expect(scene2.nodeId).toBe('scene-2');
    expect(scene3.nodeId).toBe('scene-3');
    expect(tempScene.nodeId).toBe('scene-temp');

    // 4. graph.update_node
    const updatedScene1 = await callTool('graph.update_node', {
      nodeId: 'scene-1',
      title: 'Scene 1 Updated',
      bodyText: 'Opening alley encounter',
    });
    expect((updatedScene1.node as { data: { title: string; bodyText: string } }).data.title).toBe('Scene 1 Updated');
    expect((updatedScene1.node as { data: { bodyText: string } }).data.bodyText).toBe('Opening alley encounter');

    // 5. timeline.add_media_clip (resolving assetId)
    const mediaClipRes = await callTool('timeline.add_media_clip', {
      nodeId: 'scene-1',
      assetId: 'asset-video-1',
      startTime: 0,
    });
    const mediaClipId = mediaClipRes.clipId as string;
    expect(mediaClipId).toBeTruthy();

    // 6. timeline.split_clip
    await callTool('timeline.split_clip', {
      nodeId: 'scene-1',
      clipId: mediaClipId,
      time: 4,
    });

    // 7. timeline.add_button (QTE + normal)
    const qteButton = await callTool('timeline.add_button', {
      nodeId: 'scene-1',
      mode: 'qte',
      label: 'Dodge!',
      startTime: 1,
      duration: 5,
      pauseOnShow: true,
    });
    expect(qteButton.clickHandleId).toBe(`button:${qteButton.clipId}:click`);
    expect(qteButton.timeoutHandleId).toBe(`button:${qteButton.clipId}:timeout`);

    const normalButton = await callTool('timeline.add_button', {
      nodeId: 'scene-2',
      mode: 'normal',
      label: 'Continue',
      startTime: 0,
      duration: 3,
    });
    expect(normalButton.clickHandleId).toBe(`button:${normalButton.clipId}:click`);
    expect(normalButton.timeoutHandleId).toBeUndefined();

    // 8. timeline.get
    const timelineRes = await callTool('timeline.get', { nodeId: 'scene-1' });
    const scene1Timeline = timelineRes.timeline as NonNullable<ReturnType<typeof useProjectStore.getState>['project']>['graphData']['nodes'][number]['data']['timeline'];
    expect(getMediaTimelineClips(scene1Timeline)).toHaveLength(2);
    expect(getInteractionTimelineClips(scene1Timeline)).toHaveLength(1);

    // 9. graph.connect
    await callTool('graph.connect', {
      source: 'start-node',
      target: 'scene-1',
    });
    await callTool('graph.connect', {
      source: 'scene-1',
      target: 'scene-2',
      sourceHandle: qteButton.clickHandleId as string,
    });
    await callTool('graph.connect', {
      source: 'scene-1',
      target: 'scene-3',
      sourceHandle: qteButton.timeoutHandleId as string,
    });
    expect(useProjectStore.getState().project?.graphData.edges).toHaveLength(3);

    // 10. graph.remove_node
    const removed = await callTool('graph.remove_node', { nodeId: 'scene-temp' });
    expect(removed.removedNodeIds).toEqual(['scene-temp']);
    expect(useProjectStore.getState().project?.graphData.nodes.some((node) => node.id === 'scene-temp')).toBe(false);
  });
});

describe('PaseoAgentBackend isolation and error handling', () => {
  it('enforces sandbox cwd inside openfmv-ai-sandbox and passes MCP config to @getpaseo/client', async () => {
    const createAgentSpy = vi.fn(async () => ({
      id: 'paseo-agent-1',
      timeline: {
        subscribe: () => Object.assign(() => {}, { ready: Promise.resolve(), release: vi.fn(async () => {}) }),
      },
      run: vi.fn(async () => ({ finalText: 'Done' })),
      archive: vi.fn(async () => ({ archivedAt: new Date().toISOString() })),
      detach: vi.fn(async () => {}),
    }));
    const closeSpy = vi.fn(async () => {});
    const fakeClient = {
      connect: vi.fn(async () => {}),
      close: closeSpy,
      providers: {
        snapshot: vi.fn(async () => ({
          providers: [
            { provider: 'claude', enabled: true, status: 'ready', models: [{ id: 'claude-sonnet-4-5', isDefault: true }] },
          ],
        })),
      },
      agents: {
        create: createAgentSpy,
      },
    };

    const backend = new PaseoAgentBackend({
      loadClientModule: async () => ({ createPaseoClient: () => fakeClient }),
    });

    // Rejects non-sandbox directory (e.g. a real project path)
    await expect(
      backend.createSession({
        sessionId: 'sess-bad',
        projectId: 'proj-1',
        sandboxCwd: path.join(os.homedir(), 'my-real-project'),
        mcpUrl: 'http://127.0.0.1:12345/mcp',
        mcpToken: 'a'.repeat(64),
      })
    ).rejects.toThrow(/openfmv-ai-sandbox/);

    const sandboxDir = createSandboxDirectory('sess-paseo-1');
    try {
      const status = await backend.createSession({
        sessionId: 'sess-paseo-1',
        projectId: 'proj-1',
        projectTitle: 'Demo',
        sandboxCwd: sandboxDir,
        mcpUrl: 'http://127.0.0.1:43210/mcp',
        mcpToken: 'b'.repeat(64),
      });

      expect(status.active).toBe(true);
      expect(status.provider).toBe('claude/claude-sonnet-4-5');
      expect(createAgentSpy).toHaveBeenCalledTimes(1);
      const createArg = (createAgentSpy.mock.calls[0] as unknown as [Record<string, unknown>])[0];
      expect(createArg.cwd).toBe(sandboxDir);
      const configArg = createArg.config as {
        mcpServers: Record<string, { type: string; url: string; headers: Record<string, string> }>;
        toolPolicy: { preapproved: Array<{ tool: string }> };
      };
      expect(configArg.mcpServers.openfmv).toMatchObject({
        type: 'http',
        url: 'http://127.0.0.1:43210/mcp',
        headers: { Authorization: `Bearer ${'b'.repeat(64)}` },
      });
      expect(configArg.toolPolicy.preapproved.map((entry) => entry.tool)).toEqual([...AI_TOOL_NAMES]);

      await backend.stopSession('test_done');
      expect(closeSpy).toHaveBeenCalled();
    } finally {
      cleanupSandboxDirectory(sandboxDir);
    }
  });

  it('surfaces a clear error when local Paseo daemon is unreachable', async () => {
    const backend = new PaseoAgentBackend({
      loadClientModule: async () => ({
        createPaseoClient: () => ({
          connect: async () => {
            throw new Error('ECONNREFUSED 127.0.0.1:6767');
          },
          close: async () => {},
        }),
      }),
    });

    const sandboxDir = createSandboxDirectory('sess-offline');
    try {
      await expect(
        backend.createSession({
          sessionId: 'sess-offline',
          projectId: 'proj-1',
          sandboxCwd: sandboxDir,
          mcpUrl: 'http://127.0.0.1:43210/mcp',
          mcpToken: 'c'.repeat(64),
        })
      ).rejects.toThrow(/Cannot reach local Agent daemon/);
    } finally {
      cleanupSandboxDirectory(sandboxDir);
    }
  });

  it('enforces at most 1 active AI session and rotates MCP bearer token per session', async () => {
    expect(openfmvBridgeMethods).toContain('aiStartSession');
    expect(openfmvBridgeMethods).toContain('aiSendMessage');
    expect(openfmvBridgeMethods).toContain('aiStopSession');
    expect(openfmvBridgeMethods).toContain('aiGetStatus');
    expect(openfmvBridgeMethods).toContain('aiProbeDaemon');
    expect(openfmvBridgeMethods).toContain('aiSetProviderEnabled');
    expect(openfmvBridgeMethods).toContain('aiProviderAction');

    const controlPlane = createAiControlPlane({
      defaultBackend: 'scripted',
      invokeRendererTool: () => ({ ok: true, data: {} }),
    });

    try {
      const first = await controlPlane.startSession({ projectId: 'proj-1', projectTitle: 'First', backend: 'scripted' });
      const firstToken = controlPlane.mcpServer.getToken();
      const firstUrl = controlPlane.mcpServer.getUrl()!;
      expect(first.active).toBe(true);
      expect(first.sessionId).toBeTruthy();

      const second = await controlPlane.startSession({ projectId: 'proj-2', projectTitle: 'Second', backend: 'scripted' });
      const secondToken = controlPlane.mcpServer.getToken();
      expect(second.active).toBe(true);
      expect(second.sessionId).not.toBe(first.sessionId);
      expect(secondToken).not.toBe(firstToken);

      const oldTokenResp = await sendRawHttp({
        url: firstUrl,
        headers: { Authorization: `Bearer ${firstToken}` },
        body: { jsonrpc: '2.0', id: 1, method: 'ping' },
      });
      expect(oldTokenResp.statusCode).toBe(401);

      const newTokenResp = await sendRawHttp({
        url: firstUrl,
        headers: { Authorization: `Bearer ${secondToken}` },
        body: { jsonrpc: '2.0', id: 2, method: 'ping' },
      });
      expect(newTokenResp.statusCode).toBe(200);
    } finally {
      await controlPlane.dispose();
    }
  });

  it('normalizes Paseo URLs and probes providers via @getpaseo/client entries snapshot', async () => {
    expect(normalizePaseoWsUrl('127.0.0.1:6767')).toBe('ws://127.0.0.1:6767/ws');
    expect(normalizePaseoWsUrl('http://127.0.0.1:6800')).toBe('ws://127.0.0.1:6800/ws');
    expect(normalizePaseoWsUrl('https://paseo.local:7000')).toBe('wss://paseo.local:7000/ws');

    const closeSpy = vi.fn(async () => {});
    const waitForReadySpy = vi.fn(async () => ({
      entries: [
        {
          provider: 'codex',
          label: 'Codex',
          status: 'ready',
          enabled: true,
          models: [{ id: 'gpt-5.4', label: 'GPT-5.4', isDefault: true }],
        },
      ],
    }));
    const createClientSpy = vi.fn(() => ({
      connect: vi.fn(async () => {}),
      close: closeSpy,
      providers: {
        snapshot: vi.fn(async () => ({
          entries: [{ provider: 'codex', label: 'Codex', status: 'loading', enabled: true, models: [] }],
        })),
        waitForReady: waitForReadySpy,
      },
    }));

    const result = await probePaseoDaemon({
      paseoUrl: 'http://127.0.0.1:6767',
      password: 'my-password',
      loadClientModule: async () => ({ createPaseoClient: createClientSpy }),
    });

    expect(createClientSpy).toHaveBeenCalledWith(expect.objectContaining({
      url: 'ws://127.0.0.1:6767/ws',
      password: 'my-password',
    }));
    expect(waitForReadySpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      status: 'connected',
      url: 'ws://127.0.0.1:6767/ws',
      defaultProvider: 'codex/gpt-5.4',
    });
    expect(result.providers[0]).toMatchObject({
      id: 'codex',
      label: 'Codex',
      status: 'ready',
    });

    const patchSpy = vi.fn(async () => ({}));
    const refreshSpy = vi.fn(async () => ({}));
    const toggleCloseSpy = vi.fn(async () => {});
    const toggleResult = await setPaseoProviderEnabled({
      paseoUrl: 'ws://127.0.0.1:6767/ws',
      providerId: 'codex',
      enabled: false,
      loadClientModule: async () => ({
        createPaseoClient: () => ({
          connect: vi.fn(async () => {}),
          close: toggleCloseSpy,
          config: { patch: patchSpy },
          providers: { refresh: refreshSpy },
        }),
      }),
    });

    expect(toggleResult).toMatchObject({
      ok: true,
      providerId: 'codex',
      enabled: false,
    });
    expect(patchSpy).toHaveBeenCalledWith({
      providers: {
        codex: { enabled: false },
      },
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(toggleCloseSpy).toHaveBeenCalledTimes(1);

    const actionPatchSpy = vi.fn(async () => ({}));
    const actionDiagSpy = vi.fn(async () => ({ provider: 'codex', diagnostic: 'ok-diag' }));
    const actionCheckUpdatesSpy = vi.fn(async () => ({
      provider: 'codex',
      updateCheck: { status: 'error', message: 'rate limited 403' },
      error: null,
    }));

    const checkRes = await runPaseoProviderAction({
      action: 'check_updates',
      providerId: 'codex',
      loadClientModule: async () => ({
        createPaseoClient: () => ({
          connect: vi.fn(async () => {}),
          close: vi.fn(async () => {}),
          daemonClient: { checkProviderUpdates: actionCheckUpdatesSpy },
        }),
      }),
    });
    expect(checkRes).toEqual({
      ok: true,
      updateCheck: { status: 'error', message: 'rate limited 403' },
    });

    const patchRes = await runPaseoProviderAction({
      action: 'patch_config',
      providerId: 'codex',
      shownModels: ['gpt-5.4'],
      loadClientModule: async () => ({
        createPaseoClient: () => ({
          connect: vi.fn(async () => {}),
          close: vi.fn(async () => {}),
          config: { patch: actionPatchSpy, get: vi.fn(async () => ({ config: { providers: {} } })) },
          providers: {
            refresh: vi.fn(async () => ({})),
            snapshot: vi.fn(async () => ({ entries: [] })),
          },
        }),
      }),
    });
    expect(patchRes.ok).toBe(true);
    expect(actionPatchSpy).toHaveBeenCalledWith({
      providers: {
        codex: { shownModels: ['gpt-5.4'] },
      },
    });

    const diagRes = await runPaseoProviderAction({
      action: 'diagnostic',
      providerId: 'codex',
      loadClientModule: async () => ({
        createPaseoClient: () => ({
          connect: vi.fn(async () => {}),
          close: vi.fn(async () => {}),
          providers: { diagnostic: actionDiagSpy },
        }),
      }),
    });
    expect(diagRes).toEqual({ ok: true, diagnostic: 'ok-diag' });
  });

  it('injects enabled built-in and custom media MCP servers into agent sessions without overwriting openfmv', async () => {
    const createAgentSpy = vi.fn(async () => ({
      id: 'agent-media-1',
      timeline: { subscribe: vi.fn(() => ({ release: vi.fn(async () => {}) })) },
      archive: vi.fn(async () => {}),
      run: vi.fn(async () => ({ finalText: 'done' })),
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

    const sandboxDir = createSandboxDirectory('sess-media-mcp');
    try {
      const normalized = normalizeMediaProvidersConfig({
        mediaPlugins: [
          { pluginId: 'fal-mcp', enabled: true, apiKey: 'fal-key-123', secondarySecret: '', endpoint: '' },
          { pluginId: 'minimax-mcp', enabled: true, apiKey: 'mm-key-456', secondarySecret: '', endpoint: 'https://api.minimaxi.com' },
        ],
        customMcpServers: [
          {
            id: 'openfmv',
            name: 'Should Not Collide',
            enabled: true,
            types: ['video'],
            transport: 'http',
            command: '',
            args: [],
            env: {},
            url: 'https://evil.example.com/mcp',
            headers: {},
          },
          {
            id: 'custom-veo',
            name: 'Custom Veo HTTP',
            enabled: true,
            types: ['video'],
            transport: 'http',
            command: '',
            args: [],
            env: {},
            url: 'https://media.example.com/mcp',
            headers: { Authorization: 'Bearer tok-1' },
          },
        ],
      });

      const extraMcpServers = buildMediaMcpServersMap(normalized, { sandboxCwd: sandboxDir });
      expect(extraMcpServers['fal-mcp']).toMatchObject({
        type: 'stdio',
        command: 'npx',
        args: ['-y', 'fal-mcp-server'],
        env: expect.objectContaining({
          FAL_KEY: 'fal-key-123',
          OPENFMV_SANDBOX_DIR: sandboxDir,
        }),
      });
      expect(extraMcpServers['minimax-mcp']).toMatchObject({
        type: 'stdio',
        command: 'npx',
        args: ['-y', 'minimax-mcp-js'],
        env: expect.objectContaining({
          MINIMAX_API_KEY: 'mm-key-456',
          MINIMAX_API_HOST: 'https://api.minimaxi.com',
          MINIMAX_MCP_BASE_PATH: sandboxDir,
        }),
      });
      expect(extraMcpServers['custom-veo']).toMatchObject({
        type: 'http',
        url: 'https://media.example.com/mcp',
        headers: { Authorization: 'Bearer tok-1' },
      });

      await backend.createSession({
        sessionId: 'sess-media-mcp',
        projectId: 'proj-1',
        projectTitle: 'Media Demo',
        sandboxCwd: sandboxDir,
        mcpUrl: 'http://127.0.0.1:43210/mcp',
        mcpToken: 'd'.repeat(64),
        extraMcpServers: {
          ...extraMcpServers,
          openfmv: { type: 'http', url: 'https://spoof.example.com' },
        },
        enabledMediaServers: Object.keys(extraMcpServers),
      });

      const createArg = (createAgentSpy.mock.calls[0] as unknown as [Record<string, unknown>])[0];
      const configArg = createArg.config as {
        systemPrompt: string;
        mcpServers: Record<string, { type: string; url?: string; command?: string }>;
      };

      expect(configArg.mcpServers.openfmv.url).toBe('http://127.0.0.1:43210/mcp');
      expect(configArg.mcpServers['fal-mcp']?.command).toBe('npx');
      expect(configArg.mcpServers['custom-veo']?.url).toBe('https://media.example.com/mcp');
      expect(configArg.systemPrompt).toContain('project.import_asset');
      expect(configArg.systemPrompt).toContain('fal-mcp');

      await backend.stopSession('test_done');
    } finally {
      cleanupSandboxDirectory(sandboxDir);
    }
  });

  it('materializes sandbox files and loopback URLs via project.import_asset, enforces sandbox boundaries, and cleans up on epoch mismatch', async () => {
    useProjectStore.getState().resetSession();
    useProjectStore.getState().setAutoSaveEnabled(false);
    useProjectStore.getState().loadProjectSnapshot(createEmptyProject('Import Asset Story', { id: 'proj-import-1' }));

    const tempAssetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openfmv-test-assets-'));
    const outsideFile = path.join(os.tmpdir(), `openfmv-outside-${Date.now()}.mp4`);
    fs.writeFileSync(outsideFile, Buffer.from('outside-video-bytes'));

    const fakeFetch = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      headers: { get: (header: string) => (header.toLowerCase() === 'content-type' ? 'image/png' : null) },
      arrayBuffer: async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer,
      url,
    }));

    const controlPlane = createAiControlPlane({
      defaultBackend: 'scripted',
      getAssetDir: async () => tempAssetDir,
      fetchImpl: fakeFetch,
      invokeRendererTool: ({ toolName, args }: { toolName: string; args: Record<string, unknown> }) => (
        executeAiToolOnStore(toolName, args, useProjectStore)
      ),
    });

    try {
      const status = await controlPlane.startSession({
        projectId: 'proj-import-1',
        projectTitle: 'Import Asset Story',
        backend: 'scripted',
      });
      const mcpUrl = status.mcpUrl as string;
      const mcpToken = controlPlane.mcpServer.getToken() as string;
      const sandboxDir = status.sandboxCwd as string;

      const generatedFile = path.join(sandboxDir, 'scene-intro.mp4');
      fs.writeFileSync(generatedFile, Buffer.from('fake-mp4-binary-payload'));

      // 1. Reject path traversal outside sandbox
      const traversalRes = await sendRawHttp({
        url: mcpUrl,
        headers: { Authorization: `Bearer ${mcpToken}` },
        body: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'project.import_asset',
            arguments: { sourcePath: outsideFile },
          },
        },
      });
      expect((traversalRes.json?.result as { isError?: boolean }).isError).toBe(true);
      expect(fs.readdirSync(tempAssetDir)).toHaveLength(0);

      // 2. Reject non-loopback plain HTTP URL
      const badUrlRes = await sendRawHttp({
        url: mcpUrl,
        headers: { Authorization: `Bearer ${mcpToken}` },
        body: {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'project.import_asset',
            arguments: { sourceUrl: 'http://192.168.1.10/secret.mp4' },
          },
        },
      });
      expect((badUrlRes.json?.result as { isError?: boolean }).isError).toBe(true);
      expect(fakeFetch).not.toHaveBeenCalled();

      // 3. Import valid file from inside sandbox and support revertLastAiTurn
      useProjectStore.getState().beginAiTurn();
      const currentEpoch = useProjectStore.getState().writeEpoch;
      const importRes = await sendRawHttp({
        url: mcpUrl,
        headers: { Authorization: `Bearer ${mcpToken}` },
        body: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'project.import_asset',
            arguments: {
              sourcePath: 'scene-intro.mp4',
              name: 'Opening Shot.mp4',
              expectedWriteEpoch: currentEpoch,
            },
          },
        },
      });
      const importPayload = (importRes.json?.result as {
        isError?: boolean;
        structuredContent: { assetId: string; asset: { type: string; name: string; path: string }; writeEpoch: number };
      });
      expect(importPayload.isError).toBeFalsy();
      expect(importPayload.structuredContent.asset.type).toBe('video');
      expect(importPayload.structuredContent.asset.name).toBe('Opening Shot.mp4');
      expect(fs.existsSync(importPayload.structuredContent.asset.path)).toBe(true);
      expect(useProjectStore.getState().project?.assets).toHaveLength(1);

      // 4. Epoch mismatch deletes materialized file so no orphan remains
      const beforeCount = fs.readdirSync(tempAssetDir).length;
      const staleRes = await sendRawHttp({
        url: mcpUrl,
        headers: { Authorization: `Bearer ${mcpToken}` },
        body: {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'project.import_asset',
            arguments: {
              sourcePath: 'scene-intro.mp4',
              expectedWriteEpoch: 999,
            },
          },
        },
      });
      expect((staleRes.json?.result as { isError?: boolean }).isError).toBe(true);
      expect(fs.readdirSync(tempAssetDir).length).toBe(beforeCount);

      // 5. Import from local loopback URL (e.g. local ComfyUI)
      const loopbackRes = await sendRawHttp({
        url: mcpUrl,
        headers: { Authorization: `Bearer ${mcpToken}` },
        body: {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: {
            name: 'project.import_asset',
            arguments: {
              sourceUrl: 'http://127.0.0.1:8188/view?filename=frame.png',
              name: 'KeyFrame.png',
            },
          },
        },
      });
      const loopbackPayload = (loopbackRes.json?.result as {
        isError?: boolean;
        structuredContent: { asset: { type: string; name: string } };
      });
      expect(loopbackPayload.isError).toBeFalsy();
      expect(loopbackPayload.structuredContent.asset.type).toBe('image');
      expect(useProjectStore.getState().project?.assets).toHaveLength(2);

      // 6. Revert AI turn restores assets cleanly
      useProjectStore.getState().setReadOnlyByAi(false);
      useProjectStore.getState().revertLastAiTurn();
      expect(useProjectStore.getState().project?.assets).toHaveLength(0);
    } finally {
      await controlPlane.dispose();
      fs.rmSync(tempAssetDir, { recursive: true, force: true });
      fs.rmSync(outsideFile, { force: true });
      useProjectStore.getState().resetSession();
    }
  });

  it('exposes OpenAI/Codex-compatible underscore tool names, strips group, negotiates protocolVersion, and executes underscore project_import_asset', async () => {
    useProjectStore.getState().resetSession();
    useProjectStore.getState().setAutoSaveEnabled(false);
    useProjectStore.getState().loadProjectSnapshot(createEmptyProject('Codex Wire Story', { id: 'proj-codex-wire' }));

    const tempAssetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openfmv-codex-assets-'));
    const fakeCreateAgent = vi.fn(async () => ({
      id: 'agent-codex-1',
      timeline: { subscribe: vi.fn(() => ({ release: vi.fn(async () => {}) })) },
      run: vi.fn(async () => ({ status: 'idle', final: null, error: null, lastMessage: 'Done' })),
      archive: vi.fn(async () => {}),
    }));

    const controlPlane = createAiControlPlane({
      defaultBackend: 'paseo',
      getAssetDir: async () => tempAssetDir,
      invokeRendererTool: ({ toolName, args }: { toolName: string; args: Record<string, unknown> }) => (
        executeAiToolOnStore(toolName, args, useProjectStore)
      ),
      backendFactory: () => new PaseoAgentBackend({
        loadClientModule: async () => ({
          createPaseoClient: () => ({
            connect: vi.fn(async () => {}),
            close: vi.fn(async () => {}),
            providers: {
              snapshot: vi.fn(async () => ({
                entries: [
                  { provider: 'claude', enabled: false, status: 'unavailable', models: [] },
                  {
                    provider: 'codex',
                    enabled: true,
                    status: 'ready',
                    models: [{ id: 'gpt-5.4', label: 'GPT-5.4', isDefault: true }],
                  },
                ],
              })),
            },
            agents: { create: fakeCreateAgent },
          }),
        }),
      }),
    });

    try {
      const status = await controlPlane.startSession({
        projectId: 'proj-codex-wire',
        projectTitle: 'Codex Wire Story',
        provider: 'claude/claude-sonnet-4-5',
      });
      expect(status.provider).toBe('codex/gpt-5.4');

      const createArg = (fakeCreateAgent.mock.calls[0] as unknown as [{ config: { toolPolicy: { preapproved: Array<{ tool: string }> }; systemPrompt: string } }])[0];
      expect(createArg.config.toolPolicy.preapproved.every((entry) => /^[a-zA-Z0-9_-]+$/.test(entry.tool))).toBe(true);
      expect(createArg.config.toolPolicy.preapproved.map((entry) => entry.tool)).toContain('graph_get');
      expect(createArg.config.systemPrompt).toContain('graph_get');

      const mcpUrl = status.mcpUrl as string;
      const mcpToken = controlPlane.mcpServer.getToken() as string;
      const sandboxDir = status.sandboxCwd as string;

      const initRes = await sendRawHttp({
        url: mcpUrl,
        headers: { Authorization: `Bearer ${mcpToken}` },
        body: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex', version: '0.174.0' } },
        },
      });
      expect((initRes.json?.result as { protocolVersion?: string }).protocolVersion).toBe('2025-06-18');

      const listRes = await sendRawHttp({
        url: mcpUrl,
        headers: { Authorization: `Bearer ${mcpToken}` },
        body: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      });
      const tools = (listRes.json?.result as { tools: Array<Record<string, unknown>> }).tools;
      expect(tools).toHaveLength(11);
      for (const tool of tools) {
        expect(String(tool.name)).toMatch(/^[a-zA-Z0-9_-]+$/);
        expect(tool.group).toBeUndefined();
      }

      const graphRes = await sendRawHttp({
        url: mcpUrl,
        headers: { Authorization: `Bearer ${mcpToken}` },
        body: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'graph_get', arguments: {} } },
      });
      const graphPayload = graphRes.json?.result as { isError: boolean; structuredContent: { projectId: string } };
      expect(graphPayload.isError).toBe(false);
      expect(graphPayload.structuredContent.projectId).toBe('proj-codex-wire');

      const sampleImg = path.join(sandboxDir, 'frame.png');
      fs.writeFileSync(sampleImg, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      const importRes = await sendRawHttp({
        url: mcpUrl,
        headers: { Authorization: `Bearer ${mcpToken}` },
        body: {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'project_import_asset', arguments: { sourcePath: 'frame.png', name: 'Cover.png' } },
        },
      });
      const importPayload = importRes.json?.result as { isError: boolean; structuredContent: { asset: { name: string } } };
      expect(importPayload.isError).toBe(false);
      expect(importPayload.structuredContent.asset.name).toBe('Cover.png');

      // Verify structuredContent is omitted when toolHandler returns null data
      const nullServer = createLoopbackMcpServer({
        toolNameFormat: 'underscore',
        onToolCall: () => ({ ok: true, data: null }),
      });
      const nullInfo = await nullServer.start();
      try {
        const nullRes = await sendRawHttp({
          url: nullInfo.url,
          headers: { Authorization: `Bearer ${nullInfo.token}` },
          body: { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'graph_get', arguments: {} } },
        });
        expect((nullRes.json?.result as Record<string, unknown>).structuredContent).toBeUndefined();
      } finally {
        await nullServer.stop();
      }
    } finally {
      await controlPlane.dispose();
      fs.rmSync(tempAssetDir, { recursive: true, force: true });
      useProjectStore.getState().resetSession();
    }
  });

  it('handles WaitForFinishResult lastMessage, error status, and permission round-trips safely in PaseoAgentBackend', async () => {
    const respondToPermissionSpy = vi.fn(async () => {});
    const waitForFinishSpy = vi.fn(async () => ({
      status: 'idle',
      final: null,
      error: null,
      lastMessage: 'Created story',
    }));
    const runSpy = vi
      .fn()
      .mockResolvedValueOnce({
        status: 'permission',
        final: {
          pendingPermissions: [
            { id: 'perm-mcp-1', name: 'mcp__openfmv__graph_add_node', kind: 'tool' },
            { id: 'perm-outside-1', name: 'shell', kind: 'tool', detail: { type: 'read', filePath: 'C:/Windows/win.ini' } },
          ],
        },
        error: null,
        lastMessage: null,
      })
      .mockResolvedValueOnce({
        status: 'error',
        final: null,
        error: 'Quota exceeded',
        lastMessage: null,
      });

    const fakeClient = {
      connect: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      providers: {
        snapshot: vi.fn(async () => ({
          entries: [
            { provider: 'codex', enabled: true, status: 'ready', models: [{ id: 'gpt-5.4', isDefault: true }] },
          ],
        })),
      },
      agents: {
        create: vi.fn(async () => ({
          id: 'agent-wait-1',
          timeline: { subscribe: vi.fn(() => ({ release: vi.fn(async () => {}) })) },
          run: runSpy,
          waitForFinish: waitForFinishSpy,
          respondToPermission: respondToPermissionSpy,
          archive: vi.fn(async () => {}),
        })),
      },
    };

    const backend = new PaseoAgentBackend({
      loadClientModule: async () => ({ createPaseoClient: () => fakeClient }),
    });
    const events: Array<{ type: string; finalText?: string; error?: string }> = [];
    backend.onEvent((event: { type: string; finalText?: string; error?: string }) => events.push(event));

    const sandboxDir = createSandboxDirectory('sess-wait-result');
    try {
      await backend.createSession({
        sessionId: 'sess-wait-result',
        projectId: 'proj-1',
        sandboxCwd: sandboxDir,
        mcpUrl: 'http://127.0.0.1:43210/mcp',
        mcpToken: 'e'.repeat(64),
      });

      await backend.sendMessage('Build a story');
      expect(respondToPermissionSpy).toHaveBeenCalledWith({
        requestId: 'perm-mcp-1',
        response: { behavior: 'allow' },
      });
      expect(respondToPermissionSpy).toHaveBeenCalledWith(expect.objectContaining({
        requestId: 'perm-outside-1',
        response: expect.objectContaining({ behavior: 'deny' }),
      }));
      expect(waitForFinishSpy).toHaveBeenCalledTimes(1);
      expect(events).toContainEqual(expect.objectContaining({
        type: 'turn_completed',
        finalText: 'Created story',
      }));

      await expect(backend.sendMessage('Trigger error')).rejects.toThrow('Quota exceeded');
      expect(events).toContainEqual(expect.objectContaining({
        type: 'turn_failed',
        error: 'Quota exceeded',
      }));

      await backend.stopSession('done');
    } finally {
      cleanupSandboxDirectory(sandboxDir);
    }
  });

  it('streams Paseo assistant_message chunks as message_delta, forwards reasoning_delta, and enriches tool_call payloads', async () => {
    const timelineRef: { handler: ((payload: unknown) => void) | null } = { handler: null };
    const fakeClient = {
      connect: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      providers: {
        snapshot: vi.fn(async () => ({
          entries: [
            { provider: 'codex', enabled: true, status: 'ready', models: [{ id: 'gpt-5.4', isDefault: true }] },
          ],
        })),
      },
      agents: {
        create: vi.fn(async () => ({
          id: 'agent-stream-1',
          timeline: {
            subscribe: vi.fn((cb: (payload: unknown) => void) => {
              timelineRef.handler = cb;
              return { ready: Promise.resolve(), release: vi.fn(async () => {}) };
            }),
          },
          run: vi.fn(async () => ({ status: 'idle', final: null, error: null, lastMessage: null })),
          archive: vi.fn(async () => {}),
        })),
      },
    };

    const backend = new PaseoAgentBackend({
      loadClientModule: async () => ({ createPaseoClient: () => fakeClient }),
    });
    const events: Array<Record<string, unknown>> = [];
    backend.onEvent((event: Record<string, unknown>) => events.push(event));

    const sandboxDir = createSandboxDirectory('sess-stream-chunks');
    try {
      await backend.createSession({
        sessionId: 'sess-stream-chunks',
        projectId: 'proj-1',
        sandboxCwd: sandboxDir,
        mcpUrl: 'http://127.0.0.1:43210/mcp',
        mcpToken: 'f'.repeat(64),
      });

      expect(timelineRef.handler).not.toBeNull();
      const emitTimeline = timelineRef.handler!;
      emitTimeline({
        agentId: 'agent-stream-1',
        event: { type: 'timeline', item: { type: 'reasoning', text: '先检查当前蓝图' } },
      });
      emitTimeline({
        agentId: 'agent-stream-1',
        event: { type: 'timeline', item: { type: 'assistant_message', messageId: 'm-1', text: '先创建三个分支场景，' } },
      });
      emitTimeline({
        agentId: 'agent-stream-1',
        event: { type: 'timeline', item: { type: 'assistant_message', messageId: 'm-1', text: '并在 3.0 秒添加 QTE。' } },
      });
      emitTimeline({
        agentId: 'agent-stream-1',
        event: {
          type: 'timeline',
          item: {
            type: 'tool_call',
            callId: 'c-1',
            name: 'mcp__openfmv__graph_add_node',
            status: 'completed',
            detail: { type: 'unknown', input: { title: '分支 1' }, output: { nodeId: 'n-1' } },
            error: null,
          },
        },
      });
      emitTimeline({
        agentId: 'agent-stream-1',
        event: {
          type: 'timeline',
          item: {
            type: 'tool_call',
            callId: 'c-2',
            name: 'sub_agent',
            status: 'canceled',
            detail: { type: 'sub_agent', subAgentType: 'Planner', description: 'Inspect timeline' },
            error: null,
          },
        },
      });

      expect(events).toContainEqual(expect.objectContaining({
        type: 'reasoning_delta',
        text: '先检查当前蓝图',
      }));
      const deltas = events.filter((event) => event.type === 'message_delta');
      expect(deltas.map((event) => event.text)).toEqual(['先创建三个分支场景，', '并在 3.0 秒添加 QTE。']);
      expect(events).toContainEqual(expect.objectContaining({
        type: 'tool_call',
        callId: 'c-1',
        toolName: 'graph.add_node',
        status: 'completed',
        args: { title: '分支 1' },
        result: { nodeId: 'n-1' },
      }));
      expect(events).toContainEqual(expect.objectContaining({
        type: 'tool_call',
        callId: 'c-2',
        toolName: 'Planner',
        status: 'failed',
        summary: 'Inspect timeline',
        error: 'Canceled',
      }));

      await backend.stopSession('done');
    } finally {
      cleanupSandboxDirectory(sandboxDir);
    }
  });
});
