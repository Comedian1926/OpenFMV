import { describe, expect, it } from 'vitest';

import {
  addTimelineTake,
  executeCommand,
  removeTimelineTake,
  replaceTimelinePrimaryMedia,
  selectTimelineTake,
} from '@/app/_core/commands';
import {
  DEFAULT_INTERACTION_CLIP_DURATION,
  INTERACTION_TRACK_ID,
  MEDIA_TRACK_ID,
} from '@/app/_core/rules/constants';
import { getTimelineClipOutputHandleId } from '@/app/_core/rules/timelineOutputEdges';
import {
  createButtonClip,
  createEmptyProject,
  createMediaClip,
  createTimelineTake,
  ensureNodeTimeline,
  normalizeTimelineTake,
  timelineTakeSchema,
} from '@/app/_core/schema';
import { createProjectStore, ProjectRepository } from '@/app/_core/store';
import { AppNode, OpenFMVProject, TimelineMediaClip } from '@/app/_types';

const createProjectWithSceneAndBranches = (): {
  project: OpenFMVProject;
  sceneId: string;
  targetAId: string;
  targetBId: string;
  buttonId: string;
  qteId: string;
} => {
  const base = createEmptyProject('Takes Test Project');
  const sceneId = 'scene-1';
  const targetAId = 'scene-a';
  const targetBId = 'scene-b';

  const primaryClip = createMediaClip({
    id: 'clip-primary',
    type: 'video',
    src: '/assets/take1.mp4',
    name: 'Opening Shot',
    assetId: 'asset-1',
    poster: '/assets/take1.jpg',
    duration: 12,
    sourceStart: 1,
    sourceDuration: 15,
    muted: false,
    volume: 0.9,
    playbackRate: 1,
    fit: 'cover',
    colorGrading: {
      brightness: 0.1,
      contrast: 0.2,
      saturation: 0,
      temperature: 0.15,
      tint: 0,
      blur: 0,
    },
  });

  const choiceButton = createButtonClip({
    id: 'btn-choice',
    label: 'Open door',
    startTime: 6,
    duration: 4,
    pauseOnShow: true,
    mode: 'normal',
  });

  const qteButton = createButtonClip({
    id: 'btn-qte',
    label: 'Dodge',
    startTime: 2,
    duration: 3,
    mode: 'qte',
    qte: {
      input: 'space',
      clickCount: 3,
      prompt: 'Press Space!',
      keyLabel: 'Space',
      showCountdown: true,
      showCueLabel: true,
    },
  });

  const sceneNode: AppNode = {
    id: sceneId,
    type: 'scene',
    position: { x: 400, y: 100 },
    data: {
      type: 'scene',
      title: 'Scene 1',
      timeline: {
        version: 3,
        duration: 12,
        tracks: [
          {
            id: MEDIA_TRACK_ID,
            type: 'media',
            name: 'Media',
            mediaRole: 'main',
            locked: false,
            hidden: false,
            muted: false,
            collapsed: false,
            clips: [primaryClip],
          },
          {
            id: INTERACTION_TRACK_ID,
            type: 'interaction',
            name: 'Interaction',
            locked: false,
            hidden: false,
            muted: false,
            collapsed: false,
            clips: [qteButton, choiceButton],
          },
        ],
        bookmarks: [],
      },
    },
  };

  const targetA: AppNode = {
    id: targetAId,
    type: 'scene',
    position: { x: 800, y: 40 },
    data: { type: 'scene', title: 'Branch A' },
  };
  const targetB: AppNode = {
    id: targetBId,
    type: 'end',
    position: { x: 800, y: 260 },
    data: { type: 'end', label: 'Ending B' },
  };

  const project: OpenFMVProject = {
    ...base,
    graphData: {
      nodes: [...base.graphData.nodes, sceneNode, targetA, targetB],
      edges: [
        {
          id: 'edge-choice',
          source: sceneId,
          target: targetAId,
          sourceHandle: getTimelineClipOutputHandleId('btn-choice', 'click'),
        },
        {
          id: 'edge-qte-timeout',
          source: sceneId,
          target: targetBId,
          sourceHandle: getTimelineClipOutputHandleId('btn-qte', 'timeout'),
        },
      ],
    },
  };

  return {
    project,
    sceneId,
    targetAId,
    targetBId,
    buttonId: 'btn-choice',
    qteId: 'btn-qte',
  };
};

const getPrimaryClip = (project: OpenFMVProject, nodeId: string): TimelineMediaClip | undefined => {
  const node = project.graphData.nodes.find((item) => item.id === nodeId);
  const mediaTrack = node?.data.timeline?.tracks.find((track) => track.id === MEDIA_TRACK_ID);
  return mediaTrack?.clips.find((clip): clip is TimelineMediaClip => clip.type === 'video' || clip.type === 'image');
};

describe('TimelineTake schema & normalization', () => {
  it('creates, validates, and normalizes TimelineTake entries and ensures activeTakeId', () => {
    const take = createTimelineTake({
      src: '/assets/alt.mp4',
      mediaType: 'video',
      name: 'Alt Angle',
      duration: 8.5,
      volume: 1.5,
      playbackRate: 1.25,
      fit: 'cover',
    });

    expect(timelineTakeSchema.safeParse(take).success).toBe(true);
    expect(normalizeTimelineTake({ src: '', mediaType: 'video' })).toBeNull();
    expect(normalizeTimelineTake({ src: '/x.mp3', mediaType: 'audio' })).toBeNull();

    const ensured = ensureNodeTimeline({
      takes: [take],
      activeTakeId: 'missing-id',
    });

    expect(ensured.takes).toHaveLength(1);
    expect(ensured.activeTakeId).toBe(take.id);

    const emptyEnsured = ensureNodeTimeline({ takes: [], activeTakeId: 'dangling' });
    expect(emptyEnsured.takes).toBeUndefined();
    expect(emptyEnsured.activeTakeId).toBeUndefined();
  });
});

describe('Timeline takes & primary media commands', () => {
  it('auto-seeds Take 1 from existing clip on addTake, switches media, and preserves interactions and edges', () => {
    const { project, sceneId, buttonId, qteId } = createProjectWithSceneAndBranches();

    const res = executeCommand(project, {
      type: 'timeline.addTake',
      payload: {
        nodeId: sceneId,
        take: {
          id: 'take-2',
          src: '/assets/take2.mp4',
          mediaType: 'video',
          duration: 18,
          assetId: 'asset-2',
        },
      },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const scene = res.project.graphData.nodes.find((node) => node.id === sceneId);
    const timeline = scene?.data.timeline;
    expect(timeline?.takes).toHaveLength(2);
    expect(timeline?.takes?.[0].src).toBe('/assets/take1.mp4');
    expect(timeline?.takes?.[0].name).toBe('Opening Shot');
    expect(timeline?.takes?.[1].id).toBe('take-2');
    expect(timeline?.takes?.[1].name).toBe('Take 2');
    expect(timeline?.activeTakeId).toBe('take-2');
    expect(timeline?.duration).toBe(18);

    const primaryClip = getPrimaryClip(res.project, sceneId);
    expect(primaryClip?.src).toBe('/assets/take2.mp4');
    expect(primaryClip?.assetId).toBe('asset-2');
    expect(primaryClip?.colorGrading).toBeUndefined();

    const interactionTrack = timeline?.tracks.find((track) => track.id === INTERACTION_TRACK_ID);
    expect(interactionTrack?.clips.map((clip) => clip.id)).toEqual([qteId, buttonId]);
    expect(res.project.graphData.edges.map((edge) => edge.id)).toEqual(['edge-choice', 'edge-qte-timeout']);
  });

  it('supports addTake with activate: false without replacing the current primary visual clip', () => {
    const { project, sceneId } = createProjectWithSceneAndBranches();

    const res = executeCommand(project, {
      type: 'timeline.addTake',
      payload: {
        nodeId: sceneId,
        take: { id: 'take-2', src: '/assets/take2.png', mediaType: 'image', duration: 5 },
        activate: false,
      },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const scene = res.project.graphData.nodes.find((node) => node.id === sceneId);
    const timeline = scene?.data.timeline;
    expect(timeline?.takes).toHaveLength(2);
    expect(timeline?.activeTakeId).toBe(timeline?.takes?.[0].id);
    expect(getPrimaryClip(res.project, sceneId)?.src).toBe('/assets/take1.mp4');
  });

  it('syncs outgoing take edits on selectTake, never clips interaction clips, and errors on missing takeId', () => {
    const { project, sceneId } = createProjectWithSceneAndBranches();

    const added = executeCommand(project, {
      type: 'timeline.addTake',
      payload: {
        nodeId: sceneId,
        take: { id: 'take-2', src: '/assets/take2.mp4', mediaType: 'video', duration: 6 },
      },
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    const sceneAfterAdd = added.project.graphData.nodes.find((node) => node.id === sceneId);
    const take1Id = sceneAfterAdd?.data.timeline?.takes?.[0].id as string;
    // Choice button ends at 10s (6 + 4), so shorter 6s Take 2 must NOT shrink duration below 10s
    expect(sceneAfterAdd?.data.timeline?.duration).toBe(10);

    // Edit Take 2 primary clip color grading & mute
    const edited = executeCommand(added.project, {
      type: 'timeline.updateClip',
      payload: {
        nodeId: sceneId,
        clipId: 'clip-primary',
        patch: {
          muted: true,
          volume: 0.4,
          colorGrading: { brightness: -0.3, contrast: 0.1, saturation: 0.2, temperature: 0, tint: 0, blur: 2 },
        },
      },
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;

    // Missing take returns error
    const missing = executeCommand(edited.project, {
      type: 'timeline.selectTake',
      payload: { nodeId: sceneId, takeId: 'non-existent' },
    });
    expect(missing.ok).toBe(false);

    // Switch back to Take 1
    const backToTake1 = executeCommand(edited.project, {
      type: 'timeline.selectTake',
      payload: { nodeId: sceneId, takeId: take1Id },
    });
    expect(backToTake1.ok).toBe(true);
    if (!backToTake1.ok) return;

    const timeline1 = backToTake1.project.graphData.nodes.find((node) => node.id === sceneId)?.data.timeline;
    expect(timeline1?.activeTakeId).toBe(take1Id);
    expect(timeline1?.duration).toBe(12);
    expect(timeline1?.takes?.[1].muted).toBe(true);
    expect(timeline1?.takes?.[1].volume).toBe(0.4);
    expect(timeline1?.takes?.[1].colorGrading?.brightness).toBe(-0.3);

    const restoredTake1Clip = getPrimaryClip(backToTake1.project, sceneId);
    expect(restoredTake1Clip?.src).toBe('/assets/take1.mp4');
    expect(restoredTake1Clip?.muted).toBe(false);
    expect(restoredTake1Clip?.colorGrading?.brightness).toBe(0.1);

    // Switch again to Take 2 -> synced edits restored
    const backToTake2 = executeCommand(backToTake1.project, {
      type: 'timeline.selectTake',
      payload: { nodeId: sceneId, takeId: 'take-2' },
    });
    expect(backToTake2.ok).toBe(true);
    if (!backToTake2.ok) return;

    const restoredTake2Clip = getPrimaryClip(backToTake2.project, sceneId);
    expect(restoredTake2Clip?.src).toBe('/assets/take2.mp4');
    expect(restoredTake2Clip?.muted).toBe(true);
    expect(restoredTake2Clip?.volume).toBe(0.4);
    expect(restoredTake2Clip?.colorGrading?.brightness).toBe(-0.3);
    expect(backToTake2.project.graphData.edges.map((edge) => edge.id)).toEqual(['edge-choice', 'edge-qte-timeout']);
  });

  it('removes takes cleanly, activates remaining[0] when active take is removed, and clears takes when empty', () => {
    const { project, sceneId } = createProjectWithSceneAndBranches();

    const added = executeCommand(project, {
      type: 'timeline.addTake',
      payload: {
        nodeId: sceneId,
        take: { id: 'take-2', src: '/assets/take2.mp4', mediaType: 'video', duration: 9 },
      },
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    const take1Id = added.project.graphData.nodes.find((n) => n.id === sceneId)?.data.timeline?.takes?.[0].id as string;

    // Remove active take (take-2) -> activates remaining[0] (take1) and syncs primary clip
    const afterRemoveActive = executeCommand(added.project, {
      type: 'timeline.removeTake',
      payload: { nodeId: sceneId, takeId: 'take-2' },
    });
    expect(afterRemoveActive.ok).toBe(true);
    if (!afterRemoveActive.ok) return;

    const timelineAfterFirst = afterRemoveActive.project.graphData.nodes.find((n) => n.id === sceneId)?.data.timeline;
    expect(timelineAfterFirst?.takes).toHaveLength(1);
    expect(timelineAfterFirst?.activeTakeId).toBe(take1Id);
    expect(getPrimaryClip(afterRemoveActive.project, sceneId)?.src).toBe('/assets/take1.mp4');

    // Remove last take -> clears takes & activeTakeId
    const afterRemoveLast = executeCommand(afterRemoveActive.project, {
      type: 'timeline.removeTake',
      payload: { nodeId: sceneId, takeId: take1Id },
    });
    expect(afterRemoveLast.ok).toBe(true);
    if (!afterRemoveLast.ok) return;

    const timelineEmpty = afterRemoveLast.project.graphData.nodes.find((n) => n.id === sceneId)?.data.timeline;
    expect(timelineEmpty?.takes).toBeUndefined();
    expect(timelineEmpty?.activeTakeId).toBeUndefined();
  });

  it('replacePrimaryMedia updates existing clip or inserts at 0, syncs activeTake, and preserves edges', () => {
    const { project, sceneId, targetAId } = createProjectWithSceneAndBranches();

    const withTakes = executeCommand(project, {
      type: 'timeline.addTake',
      payload: {
        nodeId: sceneId,
        take: { id: 'take-2', src: '/assets/take2.mp4', mediaType: 'video', duration: 8 },
      },
    });
    expect(withTakes.ok).toBe(true);
    if (!withTakes.ok) return;

    const replaced = executeCommand(withTakes.project, {
      type: 'timeline.replacePrimaryMedia',
      payload: {
        nodeId: sceneId,
        src: '/assets/replacement.jpg',
        mediaType: 'image',
        name: 'Still Frame',
        assetId: 'asset-still',
        duration: 14,
      },
    });
    expect(replaced.ok).toBe(true);
    if (!replaced.ok) return;

    const primaryClip = getPrimaryClip(replaced.project, sceneId);
    expect(primaryClip?.type).toBe('image');
    expect(primaryClip?.src).toBe('/assets/replacement.jpg');
    expect(primaryClip?.name).toBe('Still Frame');
    expect(primaryClip?.assetId).toBe('asset-still');
    expect(primaryClip?.duration).toBe(14);

    const activeTake = replaced.project.graphData.nodes
      .find((n) => n.id === sceneId)
      ?.data.timeline?.takes?.find((t) => t.id === 'take-2');
    expect(activeTake?.src).toBe('/assets/replacement.jpg');
    expect(activeTake?.mediaType).toBe('image');
    expect(activeTake?.assetId).toBe('asset-still');
    expect(replaced.project.graphData.edges.map((edge) => edge.id)).toEqual(['edge-choice', 'edge-qte-timeout']);

    // Also inserts at startTime 0 on a node with no media clip yet
    const inserted = executeCommand(replaced.project, {
      type: 'timeline.replacePrimaryMedia',
      payload: {
        nodeId: targetAId,
        src: '/assets/fresh.mp4',
        mediaType: 'video',
        duration: 3,
      },
    });
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;

    const insertedClip = getPrimaryClip(inserted.project, targetAId);
    expect(insertedClip?.startTime).toBe(0);
    expect(insertedClip?.src).toBe('/assets/fresh.mp4');
    const insertedTimeline = inserted.project.graphData.nodes.find((n) => n.id === targetAId)?.data.timeline;
    expect(insertedTimeline?.duration).toBe(DEFAULT_INTERACTION_CLIP_DURATION);
  });

  it('pure helpers addTimelineTake, selectTimelineTake, removeTimelineTake, replaceTimelinePrimaryMedia work standalone', () => {
    let timeline = addTimelineTake({
      timeline: null,
      take: { id: 't1', src: '/a.mp4', mediaType: 'video', duration: 7 },
    });
    expect(timeline.takes?.map((t) => t.id)).toEqual(['t1']);
    expect(timeline.activeTakeId).toBe('t1');

    timeline = addTimelineTake({
      timeline,
      take: { id: 't2', src: '/b.png', mediaType: 'image', duration: 5 },
    });
    expect(timeline.activeTakeId).toBe('t2');

    timeline = selectTimelineTake({ timeline, takeId: 't1' });
    expect(timeline.activeTakeId).toBe('t1');

    timeline = replaceTimelinePrimaryMedia({
      timeline,
      src: '/c.mp4',
      mediaType: 'video',
      duration: 9,
    });
    expect(timeline.takes?.[0].src).toBe('/c.mp4');

    timeline = removeTimelineTake({ timeline, takeId: 't1' });
    expect(timeline.activeTakeId).toBe('t2');
    expect(timeline.takes).toHaveLength(1);
  });
});

describe('Store writeEpoch lock', () => {
  it('increments writeEpoch on mutations, undo, redo, revertLastAiTurn, loadProject, loadProjectSnapshot and resets on resetSession', async () => {
    const initialProject = createEmptyProject('Epoch Project');
    const repo: ProjectRepository = {
      getProject: async () => initialProject,
      saveProject: async (project) => project,
    };
    const store = createProjectStore(repo, { autoSaveDelayMs: 60_000 });
    store.getState().setAutoSaveEnabled(false);

    expect(store.getState().writeEpoch).toBe(0);

    await store.getState().loadProject(initialProject.id);
    expect(store.getState().writeEpoch).toBe(1);

    const epochBeforeAdd = store.getState().writeEpoch;
    const addRes = store.getState().dispatch(
      {
        type: 'graph.addNode',
        payload: {
          id: 'scene-epoch-1',
          nodeType: 'scene',
          position: { x: 200, y: 120 },
          title: 'Scene Epoch 1',
        },
      },
      { expectedWriteEpoch: epochBeforeAdd }
    );
    expect(addRes.ok).toBe(true);
    expect(store.getState().writeEpoch).toBe(2);

    // Stale writeEpoch must be rejected with exact error message
    const staleRes = store.getState().dispatch(
      {
        type: 'graph.addNode',
        payload: {
          id: 'scene-epoch-stale',
          nodeType: 'scene',
          position: { x: 300, y: 120 },
          title: 'Stale Scene',
        },
      },
      { expectedWriteEpoch: epochBeforeAdd }
    );
    expect(staleRes.ok).toBe(false);
    if (!staleRes.ok) {
      expect(staleRes.error).toBe('Write epoch mismatch: expected 1, current is 2');
    }
    expect(store.getState().writeEpoch).toBe(2);
    expect(store.getState().project?.graphData.nodes.some((n) => n.id === 'scene-epoch-stale')).toBe(false);

    // undo & redo increment writeEpoch
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().writeEpoch).toBe(3);

    expect(store.getState().redo()).toBe(true);
    expect(store.getState().writeEpoch).toBe(4);

    // AI turn + revertLastAiTurn increments writeEpoch
    store.getState().beginAiTurn();
    const aiRes = store.getState().dispatch(
      {
        type: 'graph.addNode',
        payload: {
          id: 'scene-ai',
          nodeType: 'scene',
          position: { x: 420, y: 120 },
          title: 'AI Scene',
        },
      },
      { source: 'ai', expectedWriteEpoch: 4 }
    );
    expect(aiRes.ok).toBe(true);
    expect(store.getState().writeEpoch).toBe(5);

    expect(store.getState().revertLastAiTurn()).toBe(true);
    expect(store.getState().writeEpoch).toBe(6);

    // loadProjectSnapshot increments writeEpoch
    store.getState().loadProjectSnapshot(createEmptyProject('Snapshot Project'));
    expect(store.getState().writeEpoch).toBe(7);

    // resetSession resets writeEpoch to 0
    store.getState().resetSession();
    expect(store.getState().writeEpoch).toBe(0);
  });
});
