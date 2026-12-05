import http from 'http';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  AI_TOOL_NAMES,
  AI_TOOL_TIERS,
  AiSessionEvent,
  AiToolName,
  executeAiToolOnStore,
} from '@/app/_core/ai';
import {
  getButtonClickOutputId,
  getButtonTimeoutOutputId,
  NODE_DEFAULT_OUTPUT_ID,
} from '@/app/_core/rules';
import {
  createEmptyProject,
  getInteractionTimelineClips,
} from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';

const {
  OPENFMV_AI_TOOL_NAMES,
  OPENFMV_DIRECTOR_SKILL_CONTRACT,
  OPENFMV_MCP_TOOL_GROUPS,
  OPENFMV_MCP_TOOLS,
  buildOpenFMVDirectorSkillPrompt,
  createAiControlPlane,
  createLoopbackMcpServer,
  getOpenFMVMcpToolsByGroup,
} = require('../../electron/ai');
const { buildOpenFMVSystemPrompt } = require('../../electron/ai/agent-backend');

const sendJsonRpc = (
  url: string,
  token: string,
  body: Record<string, unknown>
): Promise<{ statusCode: number; json: Record<string, unknown> | null }> => (
  new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          Authorization: `Bearer ${token}`,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            statusCode: res.statusCode ?? 0,
            json: text ? (JSON.parse(text) as Record<string, unknown>) : null,
          });
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  })
);

describe('AI Director skill, 3-tier MCP tool grouping, and writeEpoch optimistic concurrency', () => {
  beforeEach(() => {
    useProjectStore.getState().resetSession();
    useProjectStore.getState().setAutoSaveEnabled(false);

    const project = createEmptyProject('Director Story', { id: 'proj-director-1' });
    project.assets = [
      {
        id: 'asset-v1',
        type: 'video',
        name: 'opening.mp4',
        path: '/local/assets/opening.mp4',
        relativePath: 'assets/opening.mp4',
        importedAt: '2026-01-01T00:00:00.000Z',
        metadata: { duration: 10 },
      },
    ];
    useProjectStore.getState().loadProjectSnapshot(project);
  });

  afterEach(() => {
    useProjectStore.getState().resetSession();
  });

  it('preserves the exact 11 canonical tools and exposes 3-tier metadata, annotations, and expectedWriteEpoch schemas', () => {
    const expectedOrder: AiToolName[] = [
      'graph.get',
      'graph.add_node',
      'graph.update_node',
      'graph.connect',
      'graph.remove_node',
      'timeline.get',
      'timeline.add_media_clip',
      'timeline.split_clip',
      'timeline.add_button',
      'project.list_assets',
      'project.import_asset',
    ];

    expect([...AI_TOOL_NAMES]).toEqual(expectedOrder);
    expect([...OPENFMV_AI_TOOL_NAMES]).toEqual(expectedOrder);
    expect(OPENFMV_MCP_TOOLS.map((tool: { name: string }) => tool.name)).toEqual(expectedOrder);

    expect(AI_TOOL_TIERS).toEqual({
      'graph.get': 'inspection_validation',
      'graph.add_node': 'graph_structure',
      'graph.update_node': 'graph_structure',
      'graph.connect': 'graph_structure',
      'graph.remove_node': 'graph_structure',
      'timeline.get': 'inspection_validation',
      'timeline.add_media_clip': 'timeline_interaction',
      'timeline.split_clip': 'timeline_interaction',
      'timeline.add_button': 'timeline_interaction',
      'project.list_assets': 'inspection_validation',
      'project.import_asset': 'timeline_interaction',
    });

    expect(OPENFMV_MCP_TOOL_GROUPS).toHaveLength(3);
    const groupMap = new Map<string, { id: string; title: string; description: string; tools: string[] }>(
      (OPENFMV_MCP_TOOL_GROUPS as Array<{ id: string; title: string; description: string; tools: string[] }>).map((group) => [
        group.id,
        group,
      ])
    );
    expect(groupMap.get('inspection_validation')?.tools).toEqual([
      'graph.get',
      'timeline.get',
      'project.list_assets',
    ]);
    expect(groupMap.get('graph_structure')?.tools).toEqual([
      'graph.add_node',
      'graph.update_node',
      'graph.connect',
      'graph.remove_node',
    ]);
    expect(groupMap.get('timeline_interaction')?.tools).toEqual([
      'timeline.add_media_clip',
      'timeline.split_clip',
      'timeline.add_button',
      'project.import_asset',
    ]);

    const mutatingSet = new Set([
      'graph.add_node',
      'graph.update_node',
      'graph.connect',
      'graph.remove_node',
      'timeline.add_media_clip',
      'timeline.split_clip',
      'timeline.add_button',
      'project.import_asset',
    ]);

    for (const tool of OPENFMV_MCP_TOOLS as Array<{
      name: AiToolName;
      group: string;
      description: string;
      annotations: {
        readOnlyHint: boolean;
        idempotentHint: boolean;
        destructiveHint: boolean;
        openWorldHint: boolean;
      };
      inputSchema: { properties: Record<string, { type: string; minimum?: number }> };
    }>) {
      expect(tool.group).toBe(AI_TOOL_TIERS[tool.name]);
      expect(tool.annotations.openWorldHint).toBe(false);

      if (tool.group === 'graph_structure') {
        expect(tool.description.startsWith('[Tier 1 · Graph Structure]')).toBe(true);
      } else if (tool.group === 'timeline_interaction') {
        expect(tool.description.startsWith('[Tier 2 · Timeline & Custom Buttons]')).toBe(true);
      } else {
        expect(tool.description.startsWith('[Tier 3 · Inspection & Validation]')).toBe(true);
      }

      if (mutatingSet.has(tool.name)) {
        expect(tool.annotations.readOnlyHint).toBe(false);
        expect(tool.inputSchema.properties.expectedWriteEpoch).toMatchObject({
          type: 'integer',
          minimum: 0,
        });
      } else {
        expect(tool.annotations.readOnlyHint).toBe(true);
        expect(tool.annotations.idempotentHint).toBe(true);
        expect(tool.annotations.destructiveHint).toBe(false);
        expect(tool.inputSchema.properties.expectedWriteEpoch).toBeUndefined();
      }
    }

    expect(
      getOpenFMVMcpToolsByGroup(['inspection_validation']).map((tool: { name: string }) => tool.name)
    ).toEqual(['graph.get', 'timeline.get', 'project.list_assets']);
    expect(
      getOpenFMVMcpToolsByGroup(['graph_structure', 'timeline_interaction']).map((tool: { name: string }) => tool.name)
    ).toEqual([
      'graph.add_node',
      'graph.update_node',
      'graph.connect',
      'graph.remove_node',
      'timeline.add_media_clip',
      'timeline.split_clip',
      'timeline.add_button',
      'project.import_asset',
    ]);
    expect(getOpenFMVMcpToolsByGroup(undefined)).toHaveLength(11);
  });

  it('filters MCP tools/list via enabledGroups while defaulting to all 11 tools', async () => {
    const filteredServer = createLoopbackMcpServer({
      enabledGroups: ['inspection_validation', 'timeline_interaction'],
      onToolCall: (toolName: string, args: Record<string, unknown>) => (
        executeAiToolOnStore(toolName, args, useProjectStore)
      ),
    });
    const info = await filteredServer.start();
    try {
      const res = await sendJsonRpc(info.url, info.token, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
      });
      expect(res.statusCode).toBe(200);
      const tools = (res.json?.result as { tools: Array<{ name: string }> }).tools;
      expect(tools.map((tool) => tool.name)).toEqual([
        'graph.get',
        'timeline.get',
        'timeline.add_media_clip',
        'timeline.split_clip',
        'timeline.add_button',
        'project.list_assets',
        'project.import_asset',
      ]);
    } finally {
      await filteredServer.stop();
    }
  });

  it('integrates the interactive FMV director skill into the system prompt', () => {
    expect(OPENFMV_DIRECTOR_SKILL_CONTRACT.layout.columnStepX).toBe(380);
    expect(OPENFMV_DIRECTOR_SKILL_CONTRACT.layout.branchRowStepY).toBe(260);

    const skillPrompt = buildOpenFMVDirectorSkillPrompt('Midnight Case');
    const systemPrompt = buildOpenFMVSystemPrompt('Midnight Case');

    expect(systemPrompt).toContain(skillPrompt);
    expect(systemPrompt).toContain('Midnight Case');
    expect(systemPrompt).toContain('node:default');
    expect(systemPrompt).toContain('pauseOnShow');
    expect(systemPrompt).toContain('button:<id>:click');
    expect(systemPrompt).toContain('button:<id>:timeout');
    expect(systemPrompt).toContain('2.5~4s');
    expect(systemPrompt).toContain('+380');
    expect(systemPrompt).toContain('260');
    expect(systemPrompt).toContain('inspection_validation');
    expect(systemPrompt).toContain('graph_structure');
    expect(systemPrompt).toContain('timeline_interaction');
    expect(systemPrompt).toContain('expectedWriteEpoch');
    expect(systemPrompt).toContain('writeEpoch');
  });

  it('returns writeEpoch on all 10 tools and rejects stale or invalid expectedWriteEpoch retries without duplicating nodes or buttons', () => {
    const graphGet = executeAiToolOnStore('graph.get', {}, useProjectStore);
    expect(graphGet.ok).toBe(true);
    const epoch0 = (graphGet as { ok: true; data: { writeEpoch: number } }).data.writeEpoch;
    expect(Number.isInteger(epoch0)).toBe(true);

    const assetsRes = executeAiToolOnStore('project.list_assets', {}, useProjectStore);
    expect(assetsRes.ok).toBe(true);
    expect((assetsRes as { ok: true; data: { writeEpoch: number } }).data.writeEpoch).toBe(epoch0);

    const invalidEpochRes = executeAiToolOnStore(
      'graph.add_node',
      { id: 'scene-bad-epoch', nodeType: 'scene', expectedWriteEpoch: -1 },
      useProjectStore
    );
    expect(invalidEpochRes).toEqual({
      ok: false,
      error: 'expectedWriteEpoch must be a non-negative integer',
    });

    const floatEpochRes = executeAiToolOnStore(
      'graph.add_node',
      { id: 'scene-float-epoch', nodeType: 'scene', expectedWriteEpoch: 1.5 },
      useProjectStore
    );
    expect(floatEpochRes).toEqual({
      ok: false,
      error: 'expectedWriteEpoch must be a non-negative integer',
    });

    const addScene1 = executeAiToolOnStore(
      'graph.add_node',
      { id: 'scene-1', nodeType: 'scene', title: 'Scene 1', expectedWriteEpoch: epoch0 },
      useProjectStore
    );
    expect(addScene1.ok).toBe(true);
    const epoch1 = (addScene1 as { ok: true; data: { writeEpoch: number } }).data.writeEpoch;
    expect(epoch1).toBe(epoch0 + 1);

    const staleAddNodeRetry = executeAiToolOnStore(
      'graph.add_node',
      { nodeType: 'scene', title: 'Scene 1 Duplicate', expectedWriteEpoch: epoch0 },
      useProjectStore
    );
    expect(staleAddNodeRetry.ok).toBe(false);
    if (!staleAddNodeRetry.ok) {
      expect(staleAddNodeRetry.error).toContain(`Write epoch mismatch: expected ${epoch0}, current is ${epoch1}`);
    }
    expect(useProjectStore.getState().project?.graphData.nodes.filter((n) => n.type === 'scene')).toHaveLength(1);

    const addScene2 = executeAiToolOnStore(
      'graph.add_node',
      { id: 'scene-2', nodeType: 'scene', title: 'Scene 2', expectedWriteEpoch: epoch1 },
      useProjectStore
    );
    expect(addScene2.ok).toBe(true);
    const epoch2 = (addScene2 as { ok: true; data: { writeEpoch: number } }).data.writeEpoch;
    expect(epoch2).toBe(epoch1 + 1);

    const updateScene1 = executeAiToolOnStore(
      'graph.update_node',
      { nodeId: 'scene-1', title: 'Scene 1 Revised', expectedWriteEpoch: epoch2 },
      useProjectStore
    );
    expect(updateScene1.ok).toBe(true);
    const epoch3 = (updateScene1 as { ok: true; data: { writeEpoch: number } }).data.writeEpoch;
    expect(epoch3).toBe(epoch2 + 1);

    const addMedia = executeAiToolOnStore(
      'timeline.add_media_clip',
      { nodeId: 'scene-1', assetId: 'asset-v1', startTime: 0, expectedWriteEpoch: epoch3 },
      useProjectStore
    );
    expect(addMedia.ok).toBe(true);
    const mediaData = (addMedia as { ok: true; data: { clipId: string; writeEpoch: number } }).data;
    const epoch4 = mediaData.writeEpoch;
    expect(epoch4).toBe(epoch3 + 1);

    const splitMedia = executeAiToolOnStore(
      'timeline.split_clip',
      { nodeId: 'scene-1', clipId: mediaData.clipId, time: 4, expectedWriteEpoch: epoch4 },
      useProjectStore
    );
    expect(splitMedia.ok).toBe(true);
    const epoch5 = (splitMedia as { ok: true; data: { writeEpoch: number } }).data.writeEpoch;
    expect(epoch5).toBe(epoch4 + 1);

    const addButton = executeAiToolOnStore(
      'timeline.add_button',
      {
        nodeId: 'scene-1',
        mode: 'normal',
        label: 'Inspect Door',
        startTime: 2,
        duration: 3,
        pauseOnShow: true,
        expectedWriteEpoch: epoch5,
      },
      useProjectStore
    );
    expect(addButton.ok).toBe(true);
    const buttonData = (addButton as { ok: true; data: { clickHandleId: string; writeEpoch: number } }).data;
    const epoch6 = buttonData.writeEpoch;
    expect(epoch6).toBe(epoch5 + 1);

    const staleButtonRetry = executeAiToolOnStore(
      'timeline.add_button',
      {
        nodeId: 'scene-1',
        mode: 'normal',
        label: 'Inspect Door',
        startTime: 2,
        duration: 3,
        pauseOnShow: true,
        expectedWriteEpoch: epoch5,
      },
      useProjectStore
    );
    expect(staleButtonRetry.ok).toBe(false);
    if (!staleButtonRetry.ok) {
      expect(staleButtonRetry.error).toContain(`Write epoch mismatch: expected ${epoch5}, current is ${epoch6}`);
    }

    const timelineGet = executeAiToolOnStore('timeline.get', { nodeId: 'scene-1' }, useProjectStore);
    expect(timelineGet.ok).toBe(true);
    const timelineData = (timelineGet as {
      ok: true;
      data: { timeline: NonNullable<ReturnType<typeof useProjectStore.getState>['project']>['graphData']['nodes'][number]['data']['timeline']; writeEpoch: number };
    }).data;
    expect(timelineData.writeEpoch).toBe(epoch6);
    expect(getInteractionTimelineClips(timelineData.timeline)).toHaveLength(1);

    const connectRes = executeAiToolOnStore(
      'graph.connect',
      {
        source: 'scene-1',
        target: 'scene-2',
        sourceHandle: buttonData.clickHandleId,
        expectedWriteEpoch: epoch6,
      },
      useProjectStore
    );
    expect(connectRes.ok).toBe(true);
    const epoch7 = (connectRes as { ok: true; data: { writeEpoch: number } }).data.writeEpoch;
    expect(epoch7).toBe(epoch6 + 1);

    const removeRes = executeAiToolOnStore(
      'graph.remove_node',
      { nodeId: 'scene-2', expectedWriteEpoch: epoch7 },
      useProjectStore
    );
    expect(removeRes.ok).toBe(true);
    const epoch8 = (removeRes as { ok: true; data: { writeEpoch: number } }).data.writeEpoch;
    expect(epoch8).toBe(epoch7 + 1);
  });

  it('generates a complete playable FMV storyboard graph via ScriptedAgentBackend chaining expectedWriteEpoch across every mutation', async () => {
    const events: AiSessionEvent[] = [];
    const controlPlane = createAiControlPlane({
      defaultBackend: 'scripted',
      sendEventToRenderer: (event: AiSessionEvent) => {
        events.push(event);
      },
      invokeRendererTool: ({ toolName, args }: { toolName: string; args: Record<string, unknown> }) => (
        executeAiToolOnStore(toolName, args, useProjectStore)
      ),
    });

    try {
      await controlPlane.startSession({
        projectId: 'proj-director-1',
        projectTitle: 'Director Story',
        backend: 'scripted',
      });

      const sendRes = await controlPlane.sendMessage('请根据故事大纲生成一段完整互动影游分镜：雨夜追踪、抉择对峙与天台突围');
      expect(sendRes).toEqual({ ok: true });

      const completedToolCalls = events.filter(
        (event): event is Extract<AiSessionEvent, { type: 'tool_call' }> => (
          event.type === 'tool_call' && event.status === 'completed'
        )
      );
      expect(completedToolCalls.length).toBeGreaterThanOrEqual(15);
      expect(completedToolCalls[0].toolName).toBe('graph.get');
      expect(completedToolCalls[completedToolCalls.length - 1].toolName).toBe('graph.get');

      const mutatingCalls = completedToolCalls.filter((event) => event.toolName !== 'graph.get');
      let previousExpected = -1;
      for (const call of mutatingCalls) {
        const expectedEpoch = call.args?.expectedWriteEpoch;
        expect(typeof expectedEpoch).toBe('number');
        expect(expectedEpoch as number).toBeGreaterThan(previousExpected);
        previousExpected = expectedEpoch as number;
      }

      const project = useProjectStore.getState().project!;
      const startNodes = project.graphData.nodes.filter((node) => node.type === 'start');
      const sceneNodes = project.graphData.nodes.filter((node) => node.type === 'scene');
      const endNodes = project.graphData.nodes.filter((node) => node.type === 'end');

      expect(startNodes).toHaveLength(1);
      expect(sceneNodes).toHaveLength(4);
      expect(endNodes).toHaveLength(2);

      const decisionNode = sceneNodes.find(
        (node) => getInteractionTimelineClips(node.data.timeline).filter((clip) => clip.mode === 'normal').length === 2
      );
      expect(decisionNode).toBeDefined();

      const decisionButtons = getInteractionTimelineClips(decisionNode!.data.timeline);
      expect(decisionButtons).toHaveLength(2);
      expect(decisionButtons.every((btn) => btn.mode === 'normal' && btn.pauseOnShow === true)).toBe(true);
      expect(decisionButtons[0].startTime).not.toBe(decisionButtons[1].startTime);
      expect(decisionButtons[0].rect.x + decisionButtons[0].rect.width).toBeLessThanOrEqual(decisionButtons[1].rect.x);

      for (const btn of decisionButtons) {
        const clickHandle = getButtonClickOutputId(btn.id);
        expect(
          project.graphData.edges.some(
            (edge) => edge.source === decisionNode!.id && edge.sourceHandle === clickHandle
          )
        ).toBe(true);
      }

      const qteNode = sceneNodes.find(
        (node) => getInteractionTimelineClips(node.data.timeline).some((clip) => clip.mode === 'qte')
      );
      expect(qteNode).toBeDefined();

      const qteButton = getInteractionTimelineClips(qteNode!.data.timeline)[0];
      expect(qteButton.mode).toBe('qte');
      expect(qteButton.duration).toBeGreaterThanOrEqual(2.5);
      expect(qteButton.duration).toBeLessThanOrEqual(4);
      expect(qteButton.qte?.showCountdown).toBe(true);
      expect(qteButton.qte?.showCueLabel).toBe(true);

      const qteClickHandle = getButtonClickOutputId(qteButton.id);
      const qteTimeoutHandle = getButtonTimeoutOutputId(qteButton.id);
      const qteClickEdge = project.graphData.edges.find(
        (edge) => edge.source === qteNode!.id && edge.sourceHandle === qteClickHandle
      );
      const qteTimeoutEdge = project.graphData.edges.find(
        (edge) => edge.source === qteNode!.id && edge.sourceHandle === qteTimeoutHandle
      );
      expect(qteClickEdge).toBeDefined();
      expect(qteTimeoutEdge).toBeDefined();

      const startEdge = project.graphData.edges.find(
        (edge) => edge.source === startNodes[0].id && edge.sourceHandle === NODE_DEFAULT_OUTPUT_ID
      );
      expect(startEdge).toBeDefined();
    } finally {
      await controlPlane.dispose();
    }
  });
});
