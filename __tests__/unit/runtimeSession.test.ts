import { create } from 'zustand';
import { describe, expect, it } from 'vitest';

import {
  createRuntimeSessionStateCreator,
  RuntimeSessionState,
} from '@/app/_components/player/usePlayerSession';
import { createButtonClip, createTimelineTrack } from '@/app/_core/schema';
import { AppNode, BakedNodeManifest, OpenFMVGraph } from '@/app/_types';

const timelineNode: AppNode = {
  id: 'start-node',
  type: 'start',
  position: { x: 0, y: 0 },
  data: {
    type: 'start',
    label: 'Start',
    timeline: {
      version: 3,
      duration: 4,
      bookmarks: [],
      tracks: [
        createTimelineTrack('interaction', {
          id: 'interaction-track',
          name: 'Interactions',
          clips: [
            createButtonClip({
              id: 'button-1',
              label: 'Continue',
              startTime: 0,
              duration: 2,
              rect: { x: 0.4, y: 0.7, width: 0.2, height: 0.1 },
              pauseOnShow: false,
            }),
          ],
        }),
      ],
    },
  },
};

const graph: OpenFMVGraph = {
  nodes: [timelineNode],
  edges: [],
};

const createTestStore = () => create<RuntimeSessionState>()(createRuntimeSessionStateCreator());

describe('RuntimeSession', () => {
  it('starts runtime from a detached v3 graph snapshot and stores optional bakedNodes', () => {
    const store = createTestStore();
    const mutableGraph: OpenFMVGraph = JSON.parse(JSON.stringify(graph));
    const bakedManifest: BakedNodeManifest = {
      nodeId: 'start-node',
      sourceHash: 'hash-1',
      duration: 4,
      bakedAt: '2026-01-01T00:00:00.000Z',
      segments: [{ id: 'seg-0', startTime: 0, endTime: 4, videoPath: 'assets/seg-0.webm' }],
    };

    store.getState().start(mutableGraph, {
      entryNodeId: 'start-node',
      bakedNodes: { 'start-node': bakedManifest },
    });
    mutableGraph.nodes[0].data = { type: 'start', label: 'Mutated after preview start' };
    store.getState().dispatch({ type: 'restart' });

    expect(store.getState().isPlaying).toBe(true);
    expect(store.getState().currentNodeId).toBe('start-node');
    expect(store.getState().bakedNodes['start-node']).toEqual(bakedManifest);
    expect(store.getState().snapshot?.currentNode?.data).toEqual(timelineNode.data);
  });

  it('does not publish snapshot updates for redundant timeline time events', () => {
    const store = createTestStore();
    store.getState().start(graph, { entryNodeId: 'start-node' });
    const firstSnapshot = store.getState().snapshot;

    const redundantSnapshot = store.getState().dispatch({ type: 'timeline.time.update', time: 0.01 });

    expect(redundantSnapshot).toBe(firstSnapshot);
    expect(store.getState().snapshot).toBe(firstSnapshot);
    expect(store.getState().snapshotVersion).toBe(1);
  });

  it('does not publish snapshot updates for runtime no-op events', () => {
    const store = createTestStore();
    store.getState().start(graph, { entryNodeId: 'start-node' });
    const firstSnapshot = store.getState().snapshot;

    const nextSnapshot = store.getState().dispatch({ type: 'timeline.clip.triggered', clipId: 'button-1' });

    expect(nextSnapshot).toBe(firstSnapshot);
    expect(store.getState().snapshot).toBe(firstSnapshot);
    expect(store.getState().snapshotVersion).toBe(1);
  });

  it('clears runtime state on stop', () => {
    const store = createTestStore();
    store.getState().start(graph, { entryNodeId: 'start-node' });
    store.getState().stop();

    expect(store.getState().runtime).toBeNull();
    expect(store.getState().snapshot).toBeNull();
    expect(store.getState().isActive).toBe(false);
    expect(store.getState().isPlaying).toBe(false);
  });
});
