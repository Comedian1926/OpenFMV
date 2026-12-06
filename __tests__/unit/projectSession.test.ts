import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getNodeOutputs, getTimelineClipOutputHandleId } from '@/app/_core/rules/timelineOutputEdges';
import { createButtonClip, createTimelineTrack } from '@/app/_core/schema';
import { createProjectStore, ProjectRepository } from '@/app/_core/store';
import { AppEdge, AppNode, NodeTimeline, OpenFMVProject } from '@/app/_types';

const startNode: AppNode = {
  id: 'start-node',
  type: 'start',
  position: { x: 0, y: 0 },
  data: { type: 'start', label: 'Start' },
};

const storyNode: AppNode = {
  id: 'story',
  type: 'scene',
  position: { x: 300, y: 0 },
  data: { type: 'scene', title: 'Story', bodyText: '' },
};

const createSceneNode = (id: string, x = 300): AppNode => ({
  id,
  type: 'scene',
  position: { x, y: 0 },
  data: { type: 'scene', title: id, bodyText: '' },
});

const buttonTimeline = (): NodeTimeline => ({
  version: 3,
  duration: 10,
  bookmarks: [],
  tracks: [
    createTimelineTrack('interaction', {
      id: 'interaction-track',
      name: 'Interactions',
      clips: [
        createButtonClip({
          id: 'button-1',
          label: 'Choice',
          startTime: 0,
          duration: 4,
          rect: { x: 0.4, y: 0.7, width: 0.2, height: 0.1 },
          pauseOnShow: false,
        }),
      ],
    }),
  ],
});

const project: OpenFMVProject = {
  schemaVersion: 2,
  id: 'project-1',
  title: 'Project',
  graphData: {
    nodes: [startNode, storyNode],
    edges: [],
  },
  assets: [],
  metadata: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('ProjectStore (useProjectStore)', () => {
  let savedProjects: OpenFMVProject[];
  let repository: ProjectRepository;

  beforeEach(() => {
    vi.useRealTimers();
    vi.stubGlobal('crypto', {
      randomUUID: vi.fn(() => 'generated-id'),
    });
    savedProjects = [{ ...project, graphData: { nodes: [...project.graphData.nodes], edges: [] } }];
    repository = {
      getProject: vi.fn((id) => savedProjects.find((item) => item.id === id) ?? null),
      saveProject: vi.fn(async (nextProject) => {
        const exists = savedProjects.some((item) => item.id === nextProject.id);
        savedProjects = exists
          ? savedProjects.map((item) => (item.id === nextProject.id ? nextProject : item))
          : [nextProject, ...savedProjects];
        return nextProject;
      }),
    };
  });

  it('loads a project as a clean session with matching revision counters', async () => {
    const store = createProjectStore(repository);

    await store.getState().loadProject('project-1');

    const state = store.getState();
    expect(state.project?.id).toBe('project-1');
    expect(state.project?.title).toBe('Project');
    expect(state.project?.graphData.nodes).toEqual([startNode, storyNode]);
    expect(state.project?.graphData.edges).toEqual([]);
    expect(state.revision).toBe(0);
    expect(state.savedRevision).toBe(0);
    expect(state.dirty).toBe(false);
    expect(state.status).toBe('ready');
  });

  it('updates a node timeline, prunes invalid output edges, and marks the session dirty', async () => {
    const store = createProjectStore(repository);
    await store.getState().loadProject('project-1');

    store.getState().dispatch({
      type: 'graph.setGraph',
      payload: {
        nodes: store.getState().project!.graphData.nodes,
        edges: [
          {
            id: 'stale-edge',
            source: 'start-node',
            sourceHandle: getTimelineClipOutputHandleId('missing-button'),
            target: 'story',
          },
        ] as AppEdge[],
      },
    });
    store.getState().dispatch({
      type: 'graph.updateNode',
      payload: { nodeId: 'start-node', data: { timeline: buttonTimeline() } },
    });

    const state = store.getState();
    expect(state.dirty).toBe(true);
    expect(state.revision).toBe(2);
    expect(state.project?.graphData.edges).toHaveLength(0);
  });

  it('runs graph commands through dispatch and supports snapshot undo/redo', async () => {
    const store = createProjectStore(repository);
    await store.getState().loadProject('project-1');

    store.getState().dispatch({ type: 'graph.addNode', payload: { node: createSceneNode('next') } });
    store.getState().dispatch({ type: 'graph.updateNode', payload: { nodeId: 'start-node', data: { label: 'Updated Start' } } });
    store.getState().dispatch({ type: 'graph.updateNode', payload: { nodeId: 'start-node', data: { timeline: buttonTimeline() } } });
    store.getState().dispatch({
      type: 'graph.connect',
      payload: {
        source: 'start-node',
        target: 'next',
        sourceHandle: getTimelineClipOutputHandleId('button-1'),
        targetHandle: null,
      },
    });
    store.getState().dispatch({ type: 'graph.removeNodes', payload: { nodeIds: ['next'] } });

    let state = store.getState();
    expect(state.project?.graphData.nodes.find((node) => node.id === 'start-node')?.data).toMatchObject({ label: 'Updated Start' });
    expect(state.project?.graphData.nodes.some((node) => node.id === 'next')).toBe(false);
    expect(state.project?.graphData.edges).toHaveLength(0);
    expect(state.revision).toBe(5);
    expect(state.canUndo()).toBe(true);

    expect(store.getState().undo()).toBe(true);
    state = store.getState();
    expect(state.project?.graphData.nodes.some((node) => node.id === 'next')).toBe(true);
    expect(state.project?.graphData.edges).toHaveLength(1);
    expect(state.canRedo()).toBe(true);

    expect(store.getState().redo()).toBe(true);
    expect(store.getState().project?.graphData.nodes.some((node) => node.id === 'next')).toBe(false);
  });

  it('coalesces continuous drag commands by coalesceKey into a single undo snapshot', async () => {
    const store = createProjectStore(repository);
    await store.getState().loadProject('project-1');

    store.getState().dispatch(
      { type: 'graph.moveNodes', payload: { moves: [{ nodeId: 'story', position: { x: 320, y: 10 } }] } },
      { coalesceKey: 'drag-story' }
    );
    store.getState().dispatch(
      { type: 'graph.moveNodes', payload: { moves: [{ nodeId: 'story', position: { x: 350, y: 20 } }] } },
      { coalesceKey: 'drag-story' }
    );
    store.getState().dispatch(
      { type: 'graph.moveNodes', payload: { moves: [{ nodeId: 'story', position: { x: 400, y: 30 } }] } },
      { coalesceKey: 'drag-story' }
    );

    expect(store.getState().past).toHaveLength(1);
    expect(store.getState().project?.graphData.nodes.find((n) => n.id === 'story')?.position).toEqual({ x: 400, y: 30 });

    store.getState().undo();
    expect(store.getState().project?.graphData.nodes.find((n) => n.id === 'story')?.position).toEqual({ x: 300, y: 0 });
  });

  it('blocks UI edits while readOnlyByAi is true and reverts full AI turn on revertLastAiTurn', async () => {
    const store = createProjectStore(repository);
    await store.getState().loadProject('project-1');

    store.getState().beginAiTurn();
    expect(store.getState().readOnlyByAi).toBe(true);

    const uiAttempt = store.getState().dispatch({ type: 'project.setTitle', payload: { title: 'Blocked UI edit' } });
    expect(uiAttempt.ok).toBe(false);
    expect(store.getState().project?.title).toBe('Project');

    const aiStep1 = store.getState().dispatch(
      { type: 'graph.addNode', payload: { id: 'ai-scene', nodeType: 'scene', title: 'AI Scene', position: { x: 500, y: 0 } } },
      { source: 'ai' }
    );
    const aiStep2 = store.getState().dispatch(
      { type: 'project.setTitle', payload: { title: 'AI Updated Title' } },
      { source: 'ai' }
    );
    expect(aiStep1.ok).toBe(true);
    expect(aiStep2.ok).toBe(true);
    expect(store.getState().project?.title).toBe('AI Updated Title');
    expect(store.getState().project?.graphData.nodes.some((n) => n.id === 'ai-scene')).toBe(true);

    expect(store.getState().revertLastAiTurn()).toBe(true);
    expect(store.getState().readOnlyByAi).toBe(false);
    expect(store.getState().project?.title).toBe('Project');
    expect(store.getState().project?.graphData.nodes.some((n) => n.id === 'ai-scene')).toBe(false);
  });

  it('only allows connections from derived node outputs and replaces same-handle edges', async () => {
    const store = createProjectStore(repository);
    await store.getState().loadProject('project-1');
    store.getState().dispatch({ type: 'graph.addNode', payload: { node: createSceneNode('target-1') } });
    store.getState().dispatch({ type: 'graph.addNode', payload: { node: createSceneNode('target-2', 600) } });
    store.getState().dispatch({ type: 'graph.updateNode', payload: { nodeId: 'start-node', data: { timeline: buttonTimeline() } } });

    const c1 = store.getState().dispatch({
      type: 'graph.connect',
      payload: { source: 'start-node', target: 'target-1', sourceHandle: getTimelineClipOutputHandleId('button-1'), targetHandle: null },
    });
    const c2 = store.getState().dispatch({
      type: 'graph.connect',
      payload: { source: 'start-node', target: 'target-2', sourceHandle: getTimelineClipOutputHandleId('button-1'), targetHandle: null },
    });
    const c3 = store.getState().dispatch({
      type: 'graph.connect',
      payload: { source: 'start-node', target: 'target-2', sourceHandle: 'invalid-output', targetHandle: null },
    });
    const c4 = store.getState().dispatch({
      type: 'graph.connect',
      payload: { source: 'start-node', target: 'start-node', sourceHandle: null, targetHandle: null },
    });

    expect(c1.ok).toBe(true);
    expect(c2.ok).toBe(true);
    expect(c3.ok).toBe(false);
    expect(c4.ok).toBe(false);

    const edges = store.getState().project?.graphData.edges ?? [];
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ sourceHandle: getTimelineClipOutputHandleId('button-1'), target: 'target-2' });
  });

  it('labels timeline button outputs as success and fail while preserving stable handles', () => {
    const timeline = buttonTimeline();
    const clip = timeline.tracks[0].clips[0];
    if (clip.type !== 'button') throw new Error('Expected button clip');
    timeline.tracks[0].clips[0] = {
      ...clip,
      mode: 'qte',
    };
    const nodeWithQte = {
      ...startNode,
      data: {
        ...startNode.data,
        timeline,
      },
    } as AppNode;

    const outputs = getNodeOutputs(nodeWithQte);

    expect(outputs.map((output) => ({ id: output.id, label: output.label }))).toEqual([
      { id: 'node:default', label: 'Default' },
      { id: getTimelineClipOutputHandleId('button-1'), label: 'Choice success' },
      { id: getTimelineClipOutputHandleId('button-1', 'timeout'), label: 'Choice fail' },
    ]);
  });

  it('debounces autosave after dispatch and clears dirty flag after saveNow', async () => {
    vi.useFakeTimers();
    const store = createProjectStore(repository, { autoSaveDelayMs: 1200 });
    await store.getState().loadProject('project-1');

    store.getState().dispatch({ type: 'project.setTitle', payload: { title: 'Autosaved Title' } });
    expect(repository.saveProject).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1200);
    expect(repository.saveProject).toHaveBeenCalledTimes(1);
    expect(store.getState().dirty).toBe(false);
    expect(store.getState().savedRevision).toBe(store.getState().revision);
    vi.useRealTimers();
  });

  it('can save with an explicit project directory and flushes only when dirty', async () => {
    const store = createProjectStore(repository);
    store.getState().setAutoSaveEnabled(false);
    await store.getState().loadProject('project-1');

    await store.getState().flushPendingChanges();
    expect(repository.saveProject).not.toHaveBeenCalled();

    store.getState().dispatch({ type: 'project.setTitle', payload: { title: 'Next title' } });
    const savedProject = await store.getState().saveNow({ projectDirectory: 'D:\\OpenFMV\\Project' });

    expect(savedProject?.metadata.projectDirectory).toBe('D:\\OpenFMV\\Project');
    expect(store.getState().dirty).toBe(false);
  });

  it('keeps the new project active when a delayed save from the previous project finishes', async () => {
    const nextProject = { ...project, id: 'project-2', title: 'Next project' };
    savedProjects.push(nextProject);
    let finishSave!: () => void;
    const write = new Promise<void>((resolve) => { finishSave = resolve; });
    vi.mocked(repository.saveProject).mockImplementationOnce(async (snapshot) => {
      await write;
      return snapshot;
    });
    const store = createProjectStore(repository);
    await store.getState().loadProject(project.id);

    const saving = store.getState().saveNow();
    await store.getState().loadProject(nextProject.id);
    finishSave();
    await saving;

    expect(store.getState().project?.id).toBe(nextProject.id);
  });

  it('autosaves edits made while an earlier save is still writing', async () => {
    vi.useFakeTimers();
    const store = createProjectStore(repository, { autoSaveDelayMs: 10 });
    await store.getState().loadProject(project.id);
    let finishSave!: () => void;
    vi.mocked(repository.saveProject).mockImplementationOnce(async (snapshot) => {
      await new Promise<void>((resolve) => { finishSave = resolve; });
      return snapshot;
    });

    store.getState().dispatch({ type: 'project.setTitle', payload: { title: 'First edit' } });
    await vi.advanceTimersByTimeAsync(10);
    store.getState().dispatch({ type: 'project.setTitle', payload: { title: 'Second edit' } });
    await vi.advanceTimersByTimeAsync(10);
    expect(repository.saveProject).toHaveBeenCalledTimes(1);
    finishSave();
    await vi.advanceTimersByTimeAsync(20);

    expect(repository.saveProject).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Second edit' }));
    expect(store.getState().dirty).toBe(false);
  });

  it('does not reload and discard dirty state when the active project id is requested again', async () => {
    const store = createProjectStore(repository);
    store.getState().setAutoSaveEnabled(false);
    await store.getState().loadProject('project-1');
    store.getState().dispatch({ type: 'project.setTitle', payload: { title: 'Unsaved title' } });

    savedProjects = savedProjects.map((item) => ({ ...item, title: 'Disk title' }));
    await store.getState().loadProject('project-1');

    expect(store.getState().project?.title).toBe('Unsaved title');
    expect(store.getState().dirty).toBe(true);
    expect(repository.getProject).toHaveBeenCalledTimes(1);
  });

  it('returns a detached graph snapshot for preview runtime startup', async () => {
    const store = createProjectStore(repository);
    await store.getState().loadProject('project-1');

    const graph = store.getState().getGraphSnapshot();
    graph.nodes[0].data = { type: 'start', label: 'Mutated preview copy' };

    expect(store.getState().project?.graphData.nodes[0].data).toEqual({ type: 'start', label: 'Start' });
  });
});
