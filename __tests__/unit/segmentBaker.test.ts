import { describe, expect, it, vi } from 'vitest';

import {
  AppNode,
  createButtonClip,
  createEmptyNodeTimeline,
  createEmptyProject,
  createMediaClip,
  insertTimelineClip,
} from '@/app/_core';
import {
  bakeNodeSegmentsToWebm,
  computeNodeBakeSegments,
  prepareBakedExportProject,
} from '@/app/_core/media-engine';

const createSceneNode = (id: string, timeline?: AppNode['data']['timeline']): AppNode => ({
  id,
  type: 'scene',
  position: { x: 0, y: 0 },
  data: {
    type: 'scene',
    title: `Scene ${id}`,
    timeline,
  },
});

describe('SegmentBaker cut-point computation and WebM baking pipeline', () => {
  it('returns a single contiguous segment for a single video without interaction cut points', () => {
    const timeline = insertTimelineClip({
      timeline: createEmptyNodeTimeline(12),
      clip: createMediaClip({
        id: 'vid-1',
        type: 'video',
        src: 'assets/intro.mp4',
        startTime: 0,
        duration: 10,
      }),
    });
    const node = createSceneNode('node-single', timeline);

    const segments = computeNodeBakeSegments(node);
    expect(segments).toEqual([
      {
        id: 'seg-0',
        startTime: 0,
        endTime: 10,
        duration: 10,
        pauseClipIds: [],
      },
    ]);
  });

  it('cuts contiguous segments at every active pauseOnShow button startTime', () => {
    let timeline = insertTimelineClip({
      timeline: createEmptyNodeTimeline(12),
      clip: createMediaClip({
        id: 'vid-main',
        type: 'video',
        src: 'assets/scene.mp4',
        startTime: 0,
        duration: 12,
      }),
    });
    timeline = insertTimelineClip({
      timeline,
      clip: createButtonClip({
        id: 'btn-pause-1',
        label: 'First Choice',
        startTime: 3,
        duration: 2,
        pauseOnShow: true,
      }),
    });
    timeline = insertTimelineClip({
      timeline,
      clip: createButtonClip({
        id: 'btn-no-pause',
        label: 'Ambient Button',
        startTime: 6,
        duration: 2,
        pauseOnShow: false,
      }),
    });
    timeline = insertTimelineClip({
      timeline,
      clip: createButtonClip({
        id: 'btn-pause-2',
        label: 'Second Choice',
        startTime: 8.5,
        duration: 2,
        pauseOnShow: true,
      }),
    });

    const node = createSceneNode('node-multi-pause', timeline);
    const segments = computeNodeBakeSegments(node);

    expect(segments).toEqual([
      { id: 'seg-0', startTime: 0, endTime: 3, duration: 3, pauseClipIds: ['btn-pause-1'] },
      { id: 'seg-1', startTime: 3, endTime: 8.5, duration: 5.5, pauseClipIds: ['btn-pause-2'] },
      { id: 'seg-2', startTime: 8.5, endTime: 12, duration: 3.5, pauseClipIds: [] },
    ]);
  });

  it('cuts at both QTE pauseOnShow start and QTE window end timestamps', () => {
    let timeline = insertTimelineClip({
      timeline: createEmptyNodeTimeline(10),
      clip: createMediaClip({
        id: 'vid-action',
        type: 'video',
        src: 'assets/action.mp4',
        startTime: 0,
        duration: 10,
      }),
    });
    timeline = insertTimelineClip({
      timeline,
      clip: createButtonClip({
        id: 'qte-dodge',
        mode: 'qte',
        label: 'Dodge',
        startTime: 2,
        duration: 2.5,
        pauseOnShow: true,
        qte: { input: 'space', keyLabel: 'Space' },
      }),
    });
    timeline = insertTimelineClip({
      timeline,
      clip: createButtonClip({
        id: 'qte-mash',
        mode: 'qte',
        label: 'Mash',
        startTime: 6,
        duration: 2,
        pauseOnShow: false,
        qte: { input: 'click', clickCount: 3 },
      }),
    });

    const node = createSceneNode('node-qte', timeline);
    const segments = computeNodeBakeSegments(node);

    expect(segments).toEqual([
      { id: 'seg-0', startTime: 0, endTime: 2, duration: 2, pauseClipIds: ['qte-dodge'] },
      { id: 'seg-1', startTime: 2, endTime: 4.5, duration: 2.5, pauseClipIds: [] },
      { id: 'seg-2', startTime: 4.5, endTime: 8, duration: 3.5, pauseClipIds: [] },
      { id: 'seg-3', startTime: 8, endTime: 10, duration: 2, pauseClipIds: [] },
    ]);
  });

  it('deduplicates cut points within 0.01s epsilon and returns empty array for empty nodes', () => {
    let timeline = insertTimelineClip({
      timeline: createEmptyNodeTimeline(8),
      clip: createMediaClip({
        id: 'vid-dedupe',
        type: 'video',
        src: 'assets/dedupe.mp4',
        startTime: 0,
        duration: 8,
      }),
    });
    timeline = insertTimelineClip({
      timeline,
      clip: createButtonClip({
        id: 'btn-a',
        label: 'A',
        startTime: 4.0,
        duration: 2,
        pauseOnShow: true,
      }),
    });
    timeline = insertTimelineClip({
      timeline,
      clip: createButtonClip({
        id: 'btn-b',
        label: 'B',
        startTime: 4.005,
        duration: 2,
        pauseOnShow: true,
      }),
    });

    const segments = computeNodeBakeSegments(createSceneNode('node-dedupe', timeline));
    expect(segments).toHaveLength(2);
    expect(segments[0].endTime).toBe(4);
    expect(segments[0].pauseClipIds).toEqual(['btn-a', 'btn-b']);
    expect(segments[1].startTime).toBe(4);
    expect(segments[1].endTime).toBe(8);

    expect(computeNodeBakeSegments(createSceneNode('node-no-timeline'))).toEqual([]);
    expect(computeNodeBakeSegments(createSceneNode('node-empty-timeline', createEmptyNodeTimeline(10)))).toEqual([]);
  });

  it('prepares baked export project with mocked segment recorder and skips gracefully when unavailable', async () => {
    const project = createEmptyProject('Bake Export Test', { id: 'proj-bake' });
    let timeline = insertTimelineClip({
      timeline: createEmptyNodeTimeline(8),
      clip: createMediaClip({
        id: 'vid-1',
        type: 'video',
        src: 'assets/clip.mp4',
        startTime: 0,
        duration: 8,
      }),
    });
    timeline = insertTimelineClip({
      timeline,
      clip: createButtonClip({
        id: 'choice-1',
        label: 'Go Left',
        startTime: 4,
        duration: 2,
        pauseOnShow: true,
      }),
    });

    const sceneNode = createSceneNode('scene-1', timeline);
    const emptyNode = createSceneNode('end-1');
    project.graphData.nodes = [sceneNode, emptyNode];

    // Without custom recorder in happy-dom (no captureStream/MediaRecorder), gracefully skips
    const skippedResult = await bakeNodeSegmentsToWebm(sceneNode);
    expect(skippedResult).toBeNull();

    const renderSegment = vi.fn(async (spec) => ({
      blob: new Blob([`webm:${spec.id}:${spec.startTime}-${spec.endTime}`], { type: 'video/webm' }),
      mimeType: 'video/webm',
    }));
    const onProgress = vi.fn();

    const prepared = await prepareBakedExportProject(project, {
      renderSegment,
      onProgress,
    });

    expect(renderSegment).toHaveBeenCalledTimes(2);
    expect(onProgress).toHaveBeenCalledTimes(2);
    expect(prepared.bakedNodeCount).toBe(1);
    expect(prepared.skippedNodeIds).toEqual(['end-1']);

    const manifest = prepared.project.metadata.bakedNodes?.['scene-1'];
    expect(manifest).toBeDefined();
    expect(manifest?.segments).toHaveLength(2);
    expect(manifest?.segments[0].id).toBe('seg-0');
    expect(manifest?.segments[0].pauseClipIds).toEqual(['choice-1']);
    expect(manifest?.segments[0].videoPath).toMatch(/^data:video\/webm;base64,/);
    expect((manifest?.segments[0] as { src?: string }).src).toBe(manifest?.segments[0].videoPath);

    // Calling again with reuseExisting reuses cached manifest without re-recording
    renderSegment.mockClear();
    const reused = await prepareBakedExportProject(prepared.project, {
      renderSegment,
      reuseExisting: true,
    });
    expect(renderSegment).not.toHaveBeenCalled();
    expect(reused.bakedNodeCount).toBe(1);
  });
});
