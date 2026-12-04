import http from 'http';
import { mkdtemp, readFile, stat, writeFile } from 'fs/promises';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import { join } from 'path';
import { Script } from 'vm';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { executeAiToolOnStore } from '@/app/_core/ai';
import { computeNodeBakeSegments, prepareBakedExportProject } from '@/app/_core/media-engine';
import { NODE_DEFAULT_OUTPUT_ID } from '@/app/_core/rules/timelineOutputEdges';
import {
  createButtonClip,
  createEmptyProject,
  createMediaClip,
  getInteractionTimelineClips,
  getMediaTimelineClips,
  parseOpenFMVProject,
  UNSUPPORTED_PROJECT_VERSION_MESSAGE,
  UnsupportedProjectVersionError,
} from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import { createRuntime } from '@/app/_utils/graphRuntime';

const require = createRequire(import.meta.url);
const { createLoopbackMcpServer } = require('../../electron/ai/mcp-server');
const { exportWebGamePackage } = require('../../electron/exporter');

const postMcpRpc = (
  url: string,
  token: string,
  payload: Record<string, unknown>
): Promise<{ statusCode: number; json: Record<string, unknown> }> => (
  new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const body = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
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
            json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
          });
        });
      }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  })
);

describe('Full OpenFMV v2 rewrite end-to-end smoke journey (Steps 1-7)', () => {
  let mcpServer: ReturnType<typeof createLoopbackMcpServer> | null = null;

  beforeEach(() => {
    useProjectStore.getState().resetSession();
    useProjectStore.getState().setAutoSaveEnabled(false);
  });

  afterEach(async () => {
    if (mcpServer) {
      await mcpServer.stop();
      mcpServer = null;
    }
    useProjectStore.getState().resetSession();
  });

  it('exercises schemaVersion 2 guard, Blueprint dispatch + undo/redo, v3 timeline + colorGrading + keyframes, Paseo MCP AI turn + readOnlyByAi + revert, runtime playtest, and baked WebM export', async () => {
    const legacyV1Project = {
      schemaVersion: 1,
      id: 'legacy-v1',
      title: 'Old Project',
      graphData: { nodes: [], edges: [] },
      assets: [],
      metadata: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    expect(() => parseOpenFMVProject(legacyV1Project)).toThrow(UnsupportedProjectVersionError);
    expect(() => parseOpenFMVProject(legacyV1Project)).toThrow(UNSUPPORTED_PROJECT_VERSION_MESSAGE);

    const project = createEmptyProject('Smoke Journey');
    expect(project.schemaVersion).toBe(2);
    useProjectStore.getState().loadProjectSnapshot(project);

    const startNode = useProjectStore.getState().project!.graphData.nodes[0];
    expect(startNode).toBeDefined();

    const addScene1 = useProjectStore.getState().dispatch({
      type: 'graph.addNode',
      payload: {
        id: 'scene-1',
        nodeType: 'scene',
        title: 'Scene 1',
        position: { x: 320, y: 80 },
      },
    });
    expect(addScene1.ok).toBe(true);

    const addEndA = useProjectStore.getState().dispatch({
      type: 'graph.addNode',
      payload: {
        id: 'end-a',
        nodeType: 'end',
        title: 'Ending A',
        position: { x: 640, y: 0 },
      },
    });
    expect(addEndA.ok).toBe(true);

    const addEndB = useProjectStore.getState().dispatch({
      type: 'graph.addNode',
      payload: {
        id: 'end-b',
        nodeType: 'end',
        title: 'Ending B',
        position: { x: 640, y: 180 },
      },
    });
    expect(addEndB.ok).toBe(true);

    const edgesBeforeConnect = useProjectStore.getState().project!.graphData.edges.length;
    const connectStart = useProjectStore.getState().dispatch({
      type: 'graph.connect',
      payload: {
        source: startNode.id,
        target: 'scene-1',
        sourceHandle: NODE_DEFAULT_OUTPUT_ID,
      },
    });
    expect(connectStart.ok).toBe(true);
    const edgesAfterConnect = useProjectStore.getState().project!.graphData.edges.length;
    expect(edgesAfterConnect).toBe(edgesBeforeConnect + 1);

    expect(useProjectStore.getState().canUndo()).toBe(true);
    useProjectStore.getState().undo();
    expect(useProjectStore.getState().project!.graphData.edges).toHaveLength(edgesBeforeConnect);
    expect(useProjectStore.getState().canRedo()).toBe(true);
    useProjectStore.getState().redo();
    expect(useProjectStore.getState().project!.graphData.edges).toHaveLength(edgesAfterConnect);

    const workDir = await mkdtemp(join(tmpdir(), 'openfmv-full-smoke-'));
    const sourceImagePath = join(workDir, 'hero.png');
    await writeFile(sourceImagePath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const mediaClip = createMediaClip({
      id: 'hero-bg',
      type: 'image',
      src: sourceImagePath,
      name: 'Hero Backdrop',
      startTime: 0,
      duration: 8,
      colorGrading: {
        brightness: 0.15,
        contrast: 0.2,
        saturation: 0.1,
        temperature: 0.25,
        tint: -0.05,
        blur: 1.5,
      },
    });

    const addMediaResult = useProjectStore.getState().dispatch({
      type: 'timeline.addClip',
      payload: {
        nodeId: 'scene-1',
        clip: mediaClip,
      },
    });
    expect(addMediaResult.ok).toBe(true);

    const addKeyframeResult = useProjectStore.getState().dispatch({
      type: 'timeline.upsertKeyframe',
      payload: {
        nodeId: 'scene-1',
        clipId: 'hero-bg',
        property: 'opacity',
        time: 2,
        value: 0.85,
        interpolation: 'linear',
      },
    });
    expect(addKeyframeResult.ok).toBe(true);

    const pauseButton = createButtonClip({
      id: 'btn-door',
      mode: 'normal',
      label: 'Open Door',
      startTime: 2,
      duration: 3,
      pauseOnShow: true,
    });
    const qteButton = createButtonClip({
      id: 'btn-dodge',
      mode: 'qte',
      label: 'Dodge!',
      startTime: 4,
      duration: 3,
      pauseOnShow: false,
      qte: {
        input: 'space',
        keyLabel: 'Space',
        clickCount: 1,
        showCountdown: true,
        showCueLabel: true,
      },
    });

    expect(
      useProjectStore.getState().dispatch({
        type: 'timeline.addClip',
        payload: { nodeId: 'scene-1', clip: pauseButton },
      }).ok
    ).toBe(true);
    expect(
      useProjectStore.getState().dispatch({
        type: 'timeline.addClip',
        payload: { nodeId: 'scene-1', clip: qteButton },
      }).ok
    ).toBe(true);

    expect(
      useProjectStore.getState().dispatch({
        type: 'graph.connect',
        payload: {
          source: 'scene-1',
          target: 'end-a',
          sourceHandle: 'button:btn-door:click',
        },
      }).ok
    ).toBe(true);
    expect(
      useProjectStore.getState().dispatch({
        type: 'graph.connect',
        payload: {
          source: 'scene-1',
          target: 'end-a',
          sourceHandle: 'button:btn-dodge:click',
        },
      }).ok
    ).toBe(true);
    expect(
      useProjectStore.getState().dispatch({
        type: 'graph.connect',
        payload: {
          source: 'scene-1',
          target: 'end-b',
          sourceHandle: 'button:btn-dodge:timeout',
        },
      }).ok
    ).toBe(true);

    const preAiNodeCount = useProjectStore.getState().project!.graphData.nodes.length;
    const preAiInteractionCount = getInteractionTimelineClips(
      useProjectStore.getState().project!.graphData.nodes.find((n) => n.id === 'scene-1')!.data.timeline!
    ).length;

    mcpServer = createLoopbackMcpServer({
      onToolCall: (name: string, args: Record<string, unknown>) => executeAiToolOnStore(name, args, useProjectStore),
    });
    const started = await mcpServer.start();
    expect(started.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);

    useProjectStore.getState().beginAiTurn();
    useProjectStore.getState().setReadOnlyByAi(true);

    const blockedUserEdit = useProjectStore.getState().dispatch({
      type: 'project.setTitle',
      payload: { title: 'Blocked While AI Runs' },
    });
    expect(blockedUserEdit.ok).toBe(false);

    for (let index = 1; index <= 3; index += 1) {
      const res = await postMcpRpc(started.url, started.token, {
        jsonrpc: '2.0',
        id: index,
        method: 'tools/call',
        params: {
          name: 'graph.add_node',
          arguments: {
            id: `ai-branch-${index}`,
            nodeType: 'scene',
            title: `AI Branch ${index}`,
          },
        },
      });
      expect(res.statusCode).toBe(200);
      expect((res.json.result as { isError?: boolean })?.isError).toBe(false);
    }

    const aiQteRes = await postMcpRpc(started.url, started.token, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'timeline.add_button',
        arguments: {
          nodeId: 'scene-1',
          id: 'ai-qte-5s',
          mode: 'qte',
          label: 'AI 5s QTE',
          startTime: 1,
          duration: 5,
          qte: { input: 'space', keyLabel: 'Space' },
        },
      },
    });
    expect(aiQteRes.statusCode).toBe(200);
    expect((aiQteRes.json.result as { isError?: boolean })?.isError).toBe(false);

    useProjectStore.getState().setReadOnlyByAi(false);

    expect(useProjectStore.getState().project!.graphData.nodes).toHaveLength(preAiNodeCount + 3);
    const scene1AfterAi = useProjectStore.getState().project!.graphData.nodes.find((n) => n.id === 'scene-1')!;
    expect(getInteractionTimelineClips(scene1AfterAi.data.timeline!)).toHaveLength(preAiInteractionCount + 1);

    expect(useProjectStore.getState().revertLastAiTurn()).toBe(true);
    expect(useProjectStore.getState().project!.graphData.nodes).toHaveLength(preAiNodeCount);
    const scene1AfterRevert = useProjectStore.getState().project!.graphData.nodes.find((n) => n.id === 'scene-1')!;
    expect(getInteractionTimelineClips(scene1AfterRevert.data.timeline!)).toHaveLength(preAiInteractionCount);
    expect(getMediaTimelineClips(scene1AfterRevert.data.timeline!)[0].colorGrading?.brightness).toBe(0.15);

    const graphSnapshot = useProjectStore.getState().getGraphSnapshot();
    const clickRuntime = createRuntime(graphSnapshot, { entryNodeId: startNode.id });
    let clickSnap = clickRuntime.start();
    const continueEffect = clickSnap.effects.find((effect) => effect.type === 'showContinue');
    expect(continueEffect && continueEffect.type === 'showContinue' ? continueEffect.targetNodeId : null).toBe('scene-1');
    clickSnap = clickRuntime.dispatch({ type: 'continue' });
    expect(clickSnap.currentNodeId).toBe('scene-1');
    clickSnap = clickRuntime.dispatch({ type: 'timeline.time.update', time: 2.2, nodeId: 'scene-1' });
    clickSnap = clickRuntime.dispatch({ type: 'timeline.clip.triggered', clipId: 'btn-door', nodeId: 'scene-1' });
    expect(clickSnap.currentNodeId).toBe('end-a');

    const timeoutRuntime = createRuntime(graphSnapshot, { entryNodeId: 'scene-1' });
    timeoutRuntime.start();
    timeoutRuntime.dispatch({ type: 'timeline.time.update', time: 4.5, nodeId: 'scene-1' });
    const timeoutSnap = timeoutRuntime.dispatch({ type: 'timeline.clip.timeout', clipId: 'btn-dodge', nodeId: 'scene-1' });
    expect(timeoutSnap.currentNodeId).toBe('end-b');

    const autoNavGraph = {
      ...graphSnapshot,
      edges: [
        ...graphSnapshot.edges,
        { id: 'scene1-default-end-b', source: 'scene-1', sourceHandle: NODE_DEFAULT_OUTPUT_ID, target: 'end-b' },
      ],
    };
    const autoNavRuntime = createRuntime(autoNavGraph, { entryNodeId: 'scene-1' });
    autoNavRuntime.start();
    const endOfTimelineSnap = autoNavRuntime.dispatch({ type: 'timeline.time.update', time: 8, nodeId: 'scene-1' });
    expect(endOfTimelineSnap.effects).toContainEqual(expect.objectContaining({ type: 'autoNavigate', targetNodeId: 'end-b' }));

    const bakeSpecs = computeNodeBakeSegments(scene1AfterRevert);
    expect(bakeSpecs.map((spec) => [spec.startTime, spec.endTime])).toEqual([
      [0, 2],
      [2, 7],
      [7, 8],
    ]);

    const fakeWebmBytes = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]);
    const fakeWebmDataUrl = `data:video/webm;base64,${fakeWebmBytes.toString('base64')}`;

    const prepared = await prepareBakedExportProject(useProjectStore.getState().project!, {
      renderSegment: async (spec) => ({
        blob: new Blob([fakeWebmBytes], { type: 'video/webm' }),
        mimeType: 'video/webm',
        dataUrl: fakeWebmDataUrl,
        spec,
        byteLength: fakeWebmBytes.byteLength,
      }),
    });

    expect(prepared.bakedNodeCount).toBe(1);
    expect(prepared.project.metadata.bakedNodes?.['scene-1']?.segments).toHaveLength(3);

    const exportOutDir = join(workDir, 'exported-game');
    const exported = await exportWebGamePackage({
      project: prepared.project,
      config: {
        gameTitle: 'Smoke Journey',
        outputDirectory: exportOutDir,
        locale: 'zh-CN',
        entryNodeId: startNode.id,
        windowMode: 'windowed',
        resolution: { width: 1280, height: 720 },
        includeDebugOverlay: false,
      },
    });

    const indexHtml = await readFile(join(exported.outputDirectory, 'index.html'), 'utf8');
    const playerScript = indexHtml.split('<script>').at(-1)?.split('</script>')[0] || '';
    expect(() => new Script(playerScript)).not.toThrow();
    expect(indexHtml).toContain('Smoke Journey');

    const gameJson = JSON.parse(await readFile(join(exported.outputDirectory, 'game.json'), 'utf8')) as {
      schemaVersion: number;
      metadata?: {
        bakedNodes?: Record<string, { segments: Array<{ id: string; src?: string; videoPath?: string }> }>;
      };
    };
    expect(gameJson.schemaVersion).toBe(2);
    const bakedSegments = gameJson.metadata?.bakedNodes?.['scene-1']?.segments ?? [];
    expect(bakedSegments).toHaveLength(3);
    for (const seg of bakedSegments) {
      const segPath = seg.src || seg.videoPath || '';
      expect(segPath).toMatch(/^assets\/baked-scene-1-.*\.webm$/);
      const segStat = await stat(join(exported.outputDirectory, segPath));
      expect(segStat.size).toBe(fakeWebmBytes.byteLength);
    }
  });
});
