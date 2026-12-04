import http from 'http';
import os from 'os';
import path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AI_TOOL_NAMES, executeAiToolOnStore } from '@/app/_core/ai';
import { createEmptyProject, getInteractionTimelineClips, getMediaTimelineClips } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';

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

  it('handles initialize, notifications/initialized, and lists the exact 10 OpenFMV tools', async () => {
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
    expect(tools).toHaveLength(10);
    expect(tools.map((tool) => tool.name)).toEqual([...AI_TOOL_NAMES]);
    expect(OPENFMV_MCP_TOOLS).toHaveLength(10);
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
      ).rejects.toThrow(/Cannot reach local Paseo daemon/);
    } finally {
      cleanupSandboxDirectory(sandboxDir);
    }
  });

  it('enforces at most 1 active AI session and rotates MCP bearer token per session', async () => {
    expect(openfmvBridgeMethods).toContain('aiStartSession');
    expect(openfmvBridgeMethods).toContain('aiSendMessage');
    expect(openfmvBridgeMethods).toContain('aiStopSession');
    expect(openfmvBridgeMethods).toContain('aiGetStatus');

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
});
