import { create } from 'zustand';

import { BakedNodeManifest, OpenFMVGraph } from '@/app/_types';
import {
  createRuntime,
  RuntimeController,
  RuntimeEvent,
  RuntimeSnapshot,
  RuntimeState,
} from '@/app/_utils/graphRuntime';

export interface RuntimeSessionStartOptions {
  entryNodeId?: string | null;
  initialState?: Partial<RuntimeState>;
  bakedNodes?: Record<string, BakedNodeManifest>;
}

export interface PlayerSessionState {
  isPlaying: boolean;
  currentNodeId: string | null;
  history: string[];
  variables: Record<string, unknown>;
  runtime: RuntimeController | null;
  snapshot: RuntimeSnapshot | null;
  snapshotVersion: number;
  isActive: boolean;
  bakedNodes: Record<string, BakedNodeManifest>;

  start: (graph: OpenFMVGraph, options?: RuntimeSessionStartOptions) => RuntimeSnapshot | null;
  dispatch: (event: RuntimeEvent) => RuntimeSnapshot | null;
  stop: () => void;
  setIsPlaying: (isPlaying: boolean) => void;
  setCurrentNode: (nodeId: string | null) => void;
  addToHistory: (nodeId: string) => void;
  setVariable: (key: string, value: unknown) => void;
  reset: () => void;
}

export type RuntimeSessionState = PlayerSessionState;

const TIMELINE_UPDATE_EPSILON = 0.02;

const cloneGraph = (graph: OpenFMVGraph): OpenFMVGraph => (
  JSON.parse(JSON.stringify(graph)) as OpenFMVGraph
);

const getSnapshotSignature = (snapshot: RuntimeSnapshot | null) => {
  if (!snapshot) return '';
  return JSON.stringify({
    status: snapshot.status,
    currentNodeId: snapshot.currentNodeId,
    history: snapshot.history,
    variables: snapshot.variables,
    timelineTime: snapshot.timelineTime,
    effects: snapshot.effects,
  });
};

const shouldIgnoreRuntimeEvent = (snapshot: RuntimeSnapshot | null, event: RuntimeEvent) => {
  if (event.type !== 'timeline.time.update') return false;
  if (!snapshot) return false;
  return Number.isFinite(event.time) && Math.abs(event.time - snapshot.timelineTime) <= TIMELINE_UPDATE_EPSILON;
};

type SetPlayerSessionState = (
  partial:
    | PlayerSessionState
    | Partial<PlayerSessionState>
    | ((state: PlayerSessionState) => PlayerSessionState | Partial<PlayerSessionState>)
) => void;

export const createPlayerSessionStateCreator = () => (
  set: SetPlayerSessionState,
  get: () => PlayerSessionState
): PlayerSessionState => ({
  isPlaying: false,
  currentNodeId: null,
  history: [],
  variables: {},
  runtime: null,
  snapshot: null,
  snapshotVersion: 0,
  isActive: false,
  bakedNodes: {},

  start: (graph, options = {}) => {
    if (graph.nodes.length === 0) {
      set({
        runtime: null,
        snapshot: null,
        snapshotVersion: 0,
        isActive: false,
        isPlaying: false,
        currentNodeId: null,
        history: [],
        variables: {},
        bakedNodes: {},
      });
      return null;
    }

    const runtime = createRuntime(cloneGraph(graph), {
      entryNodeId: options.entryNodeId,
      initialState: options.initialState,
    });
    const snapshot = runtime.start();
    set({
      runtime,
      snapshot,
      snapshotVersion: 1,
      isActive: true,
      isPlaying: true,
      currentNodeId: snapshot.currentNodeId,
      history: [...snapshot.history],
      variables: { ...snapshot.variables },
      bakedNodes: options.bakedNodes ? { ...options.bakedNodes } : {},
    });
    return snapshot;
  },

  dispatch: (event) => {
    const current = get();
    if (!current.runtime || !current.snapshot) return current.snapshot;
    if (shouldIgnoreRuntimeEvent(current.snapshot, event)) return current.snapshot;

    const nextSnapshot = current.runtime.dispatch(event);
    if (getSnapshotSignature(nextSnapshot) === getSnapshotSignature(current.snapshot)) {
      return current.snapshot;
    }

    set({
      snapshot: nextSnapshot,
      snapshotVersion: current.snapshotVersion + 1,
      isActive: true,
      currentNodeId: nextSnapshot.currentNodeId,
      history: [...nextSnapshot.history],
      variables: { ...nextSnapshot.variables },
    });
    return nextSnapshot;
  },

  stop: () => {
    set({
      runtime: null,
      snapshot: null,
      snapshotVersion: 0,
      isActive: false,
      isPlaying: false,
      bakedNodes: {},
    });
  },

  setIsPlaying: (isPlaying) => set({ isPlaying }),

  setCurrentNode: (nodeId) => set({ currentNodeId: nodeId }),

  addToHistory: (nodeId) => set((state) => ({
    history: [...state.history, nodeId],
  })),

  setVariable: (key, value) => set((state) => ({
    variables: { ...state.variables, [key]: value },
  })),

  reset: () => set({
    isPlaying: false,
    currentNodeId: null,
    history: [],
    variables: {},
    runtime: null,
    snapshot: null,
    snapshotVersion: 0,
    isActive: false,
    bakedNodes: {},
  }),
});

export const createRuntimeSessionStateCreator = createPlayerSessionStateCreator;

export const usePlayerSessionStore = create<PlayerSessionState>()(
  createPlayerSessionStateCreator()
);

export const useRuntimeSessionStore = usePlayerSessionStore;
export const usePlayerStore = usePlayerSessionStore;
