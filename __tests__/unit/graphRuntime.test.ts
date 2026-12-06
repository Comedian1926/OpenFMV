import { describe, expect, it } from 'vitest';

import { createButtonClip, createMediaClip, createTimelineTake, createTimelineTrack } from '@/app/_core/schema';
import { AppEdge, AppNode, OpenFMVGraph } from '@/app/_types';
import {
  buildNodeEffects,
  createRuntime,
  getEntryNodeId,
  getNodeText,
  getNodeTitle,
  getTimelineClipEndTime,
  getTimelineClipOutputHandleId,
  resolveNextNodeId,
  resolveOutputTargetNodeId,
  resolveTimelineClipKeyframes,
} from '@/app/_utils/graphRuntime';

const node = (id: string, type: AppNode['type'], data: AppNode['data']): AppNode => ({
  id,
  type,
  position: { x: 0, y: 0 },
  data,
});

const startNode = node('start', 'start', { type: 'start', label: 'Start' });
const storyNode = node('story', 'scene', { type: 'scene', title: 'Story', bodyText: 'Scene text' });
const endNode = node('end', 'end', { type: 'end', label: 'Finished' });

const timelineNode = node('timeline', 'scene', {
  type: 'scene',
  title: 'Timeline',
  bodyText: '',
  timeline: {
    version: 3,
    duration: 4,
    bookmarks: [],
    tracks: [
      createTimelineTrack('interaction', {
        id: 'interaction-track',
        name: 'Interaction',
        clips: [
          createButtonClip({
            id: 'button-1',
            label: 'Open door',
            startTime: 0,
            duration: 4,
            rect: { x: 0.35, y: 0.7, width: 0.3, height: 0.1 },
            pauseOnShow: false,
          }),
        ],
      }),
    ],
  },
});

describe('graphRuntime', () => {
  it('resolves the preferred entry node when it exists', () => {
    const graph: OpenFMVGraph = { nodes: [startNode, storyNode], edges: [] };

    expect(getEntryNodeId(graph, 'story')).toBe('story');
  });

  it('falls back to the start node and then first node', () => {
    expect(getEntryNodeId({ nodes: [startNode, storyNode], edges: [] })).toBe('start');
    expect(getEntryNodeId({ nodes: [storyNode], edges: [] })).toBe('story');
    expect(getEntryNodeId({ nodes: [], edges: [] })).toBeNull();
  });

  it('normalizes node display text and title for runtime UI', () => {
    expect(getNodeTitle(startNode)).toBe('Start');
    expect(getNodeTitle(storyNode)).toBe('Story');
    expect(getNodeText(storyNode)).toBe('Scene text');
  });

  it('routes default continuation only through node:default', () => {
    const edges = [
      { id: 'invalid-old-edge', source: 'story', sourceHandle: 'old-handle', target: 'end' },
      { id: 'default-edge', source: 'story', sourceHandle: 'node:default', target: 'start' },
    ] as AppEdge[];

    expect(resolveNextNodeId(storyNode, edges)).toBe('start');
    expect(resolveNextNodeId(storyNode, edges, { handleId: 'old-handle' })).toBe('end');
    expect(resolveNextNodeId(storyNode, [{ id: 'old', source: 'story', target: 'end' }] as AppEdge[])).toBeNull();
  });

  it('resolves timeline button outputs through graph edges', () => {
    const outputId = getTimelineClipOutputHandleId('button-1');
    const edges = [
      { id: 'button-edge', source: 'timeline', sourceHandle: outputId, target: 'end' },
    ] as AppEdge[];

    expect(outputId).toBe('button:button-1:click');
    expect(resolveOutputTargetNodeId(timelineNode, edges, outputId)).toBe('end');
    expect(resolveOutputTargetNodeId(timelineNode, edges, getTimelineClipOutputHandleId('missing'))).toBeNull();
  });

  it('runs default graph playback through node:default', () => {
    const graph: OpenFMVGraph = {
      nodes: [startNode, storyNode, endNode],
      edges: [
        { id: 'start-edge', source: 'start', sourceHandle: 'node:default', target: 'story' },
        { id: 'finish-edge', source: 'story', sourceHandle: 'node:default', target: 'end' },
      ] as AppEdge[],
    };
    const runtime = createRuntime(graph, { entryNodeId: 'start' });

    const start = runtime.start();
    expect(start.currentNodeId).toBe('start');
    expect(start.effects).toContainEqual(expect.objectContaining({ type: 'showContinue', targetNodeId: 'story' }));

    const story = runtime.dispatch({ type: 'continue' });
    expect(story.currentNodeId).toBe('story');
    expect(story.history).toEqual(['start', 'story']);

    const finished = runtime.dispatch({ type: 'continue' });
    expect(finished.currentNodeId).toBe('end');
    expect(finished.effects).toContainEqual(expect.objectContaining({ type: 'showRestart' }));
  });

  it('runs timeline button playback through button output edges', () => {
    const graph: OpenFMVGraph = {
      nodes: [timelineNode, endNode],
      edges: [
        {
          id: 'button-edge',
          source: 'timeline',
          sourceHandle: getTimelineClipOutputHandleId('button-1'),
          target: 'end',
        },
      ] as AppEdge[],
    };
    const runtime = createRuntime(graph, { entryNodeId: 'timeline' });

    const start = runtime.start();
    expect(start.effects).toContainEqual(expect.objectContaining({ type: 'timelineOverlay' }));

    const finished = runtime.dispatch({ type: 'timeline.clip.triggered', clipId: 'button-1' });
    expect(finished.currentNodeId).toBe('end');
    expect(finished.history).toEqual(['timeline', 'end']);
  });

  it('ignores stale timeline events from a previous node after navigation', () => {
    const startWithTimeline = node('timeline-start', 'start', {
      type: 'start',
      label: 'Start',
      timeline: {
        version: 3,
        duration: 8,
        bookmarks: [],
        tracks: [],
      },
    });
    const graph: OpenFMVGraph = {
      nodes: [startWithTimeline, storyNode],
      edges: [
        { id: 'to-story', source: 'timeline-start', sourceHandle: 'node:default', target: 'story' },
      ] as AppEdge[],
    };
    const runtime = createRuntime(graph, { entryNodeId: 'timeline-start' });

    runtime.start();
    const story = runtime.dispatch({ type: 'navigate', nodeId: 'story' });
    expect(story.currentNodeId).toBe('story');

    const staleUpdate = runtime.dispatch({ type: 'timeline.time.update', nodeId: 'timeline-start', time: 7 });
    expect(staleUpdate.currentNodeId).toBe('story');
    expect(staleUpdate.timelineTime).toBe(0);

    const staleContinue = runtime.dispatch({ type: 'timeline.clip.triggered', nodeId: 'timeline-start', clipId: 'button-1' });
    expect(staleContinue.currentNodeId).toBe('story');
    expect(staleContinue.timelineTime).toBe(0);
  });

  it('passes colorGrading on visual playMedia effects and honors hold keyframe interpolation', () => {
    const colorGrading = { brightness: 0.2, contrast: 0.1, saturation: -0.1, temperature: 0.05, tint: 0, blur: 2 };
    const gradedVideo = createMediaClip({
      id: 'graded-vid',
      type: 'video',
      src: 'assets/graded.mp4',
      startTime: 0,
      duration: 6,
      colorGrading,
      keyframes: [
        { id: 'kf-1', property: 'opacity', time: 0, value: 0.2, interpolation: 'hold' },
        { id: 'kf-2', property: 'opacity', time: 6, value: 0.9, interpolation: 'linear' },
      ],
    });
    const gradedImage = createMediaClip({
      id: 'graded-img',
      type: 'image',
      src: 'assets/graded.png',
      startTime: 0,
      duration: 6,
      colorGrading,
    });
    const gradedNode = node('graded', 'scene', {
      type: 'scene',
      title: 'Graded',
      bodyText: '',
      timeline: {
        version: 3,
        duration: 6,
        bookmarks: [],
        takes: [createTimelineTake({ id: 'detached', src: 'assets/alternate.mp4', mediaType: 'video' })],
        activeTakeId: 'detached',
        takeClipId: null,
        tracks: [
          createTimelineTrack('media', { id: 'media-track-main', mediaRole: 'main', clips: [gradedVideo] }),
          createTimelineTrack('media', { id: 'media-track-overlay', mediaRole: 'overlay', clips: [gradedImage] }),
        ],
      },
    });

    const effects = buildNodeEffects(gradedNode, [], 3);
    expect(effects).not.toContainEqual(expect.objectContaining({ src: 'assets/alternate.mp4' }));
    expect(effects).toContainEqual(expect.objectContaining({
      type: 'playMedia',
      mediaType: 'video',
      src: 'assets/graded.mp4',
      opacity: 0.2,
      colorGrading,
    }));
    expect(effects).toContainEqual(expect.objectContaining({
      type: 'playMedia',
      mediaType: 'image',
      src: 'assets/graded.png',
      colorGrading,
    }));
    expect(resolveTimelineClipKeyframes(gradedVideo, 3).opacity).toBe(0.2);
  });

  it('does not fall back to legacy endTime on clips', () => {
    const legacyShapedClip = {
      ...createMediaClip({ type: 'image', src: 'assets/a.png', startTime: 2, duration: 0 }),
      duration: 0,
      endTime: 10,
    };

    expect(getTimelineClipEndTime(legacyShapedClip)).toBeCloseTo(2.1, 3);
  });
});
