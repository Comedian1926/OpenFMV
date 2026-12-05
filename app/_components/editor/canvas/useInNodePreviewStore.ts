import { create } from 'zustand';

import { getTimelineClipOutputHandleId, NODE_DEFAULT_OUTPUT_ID } from '@/app/_core/rules';
import type { OpenFMVGraph } from '@/app/_core/schema';
import {
  createRuntime,
  RuntimeController,
  RuntimeEvent,
  RuntimeSnapshot,
} from '@/app/_utils/graphRuntime';

export type AssetPickerMode = 'default' | 'replace-primary-media' | 'add-take';

export interface PulsingHandleState {
  nodeId: string;
  handleId: string;
}

export interface UnlinkedNoticeState {
  nodeId: string;
  label: string;
  handleId: string;
}

export interface TriggerBranchParams {
  graph: OpenFMVGraph;
  nodeId: string;
  clipId: string;
  kind: 'click' | 'timeout';
  optionLabel: string;
}

export interface TriggerDefaultRelayParams {
  graph: OpenFMVGraph;
  nodeId: string;
  targetNodeId: string;
}

export interface InNodePreviewState {
  activeNodeId: string | null;
  runtime: RuntimeController | null;
  snapshot: RuntimeSnapshot | null;
  isClockPaused: boolean;
  pulsingEdgeIds: string[];
  pulsingHandle: PulsingHandleState | null;
  unlinkedNotice: UnlinkedNoticeState | null;
  pendingFocusNodeId: string | null;
  assetPickerMode: AssetPickerMode;

  startNodePreview: (graph: OpenFMVGraph, nodeId: string) => RuntimeSnapshot | null;
  syncGraphPreview: (graph: OpenFMVGraph, nodeId: string) => RuntimeSnapshot | null;
  stopNodePreview: () => void;
  dispatchPreviewEvent: (event: RuntimeEvent) => RuntimeSnapshot | null;
  setClockPaused: (paused: boolean) => void;
  triggerBranchFromNode: (params: TriggerBranchParams) => void;
  triggerDefaultRelay: (params: TriggerDefaultRelayParams) => void;
  consumePendingFocusNode: () => void;
  setAssetPickerMode: (mode: AssetPickerMode) => void;
}

const PULSE_DURATION_MS = 1400;

const cloneGraph = (graph: OpenFMVGraph): OpenFMVGraph => (
  JSON.parse(JSON.stringify(graph)) as OpenFMVGraph
);

let pulseEdgeTimer: ReturnType<typeof setTimeout> | null = null;
let pulseHandleTimer: ReturnType<typeof setTimeout> | null = null;

const clearPulseTimers = () => {
  if (pulseEdgeTimer !== null) {
    clearTimeout(pulseEdgeTimer);
    pulseEdgeTimer = null;
  }
  if (pulseHandleTimer !== null) {
    clearTimeout(pulseHandleTimer);
    pulseHandleTimer = null;
  }
};

export const useInNodePreviewStore = create<InNodePreviewState>()((set, get) => {
  const scheduleHandlePulseClear = () => {
    if (pulseHandleTimer !== null) clearTimeout(pulseHandleTimer);
    pulseHandleTimer = setTimeout(() => {
      pulseHandleTimer = null;
      set({ pulsingHandle: null });
    }, PULSE_DURATION_MS);
  };

  const scheduleEdgePulseClear = () => {
    if (pulseEdgeTimer !== null) clearTimeout(pulseEdgeTimer);
    pulseEdgeTimer = setTimeout(() => {
      pulseEdgeTimer = null;
      set({ pulsingEdgeIds: [] });
    }, PULSE_DURATION_MS);
  };

  return {
    activeNodeId: null,
    runtime: null,
    snapshot: null,
    isClockPaused: false,
    pulsingEdgeIds: [],
    pulsingHandle: null,
    unlinkedNotice: null,
    pendingFocusNodeId: null,
    assetPickerMode: 'default',

    startNodePreview: (graph, nodeId) => {
      if (!graph.nodes.some((node) => node.id === nodeId)) {
        get().stopNodePreview();
        return null;
      }

      clearPulseTimers();
      const runtime = createRuntime(cloneGraph(graph), { entryNodeId: nodeId });
      const snapshot = runtime.start();
      set({
        activeNodeId: nodeId,
        runtime,
        snapshot,
        isClockPaused: false,
        pulsingEdgeIds: [],
        pulsingHandle: null,
        unlinkedNotice: null,
        pendingFocusNodeId: null,
      });
      return snapshot;
    },

    syncGraphPreview: (graph, nodeId) => {
      const current = get();
      if (current.activeNodeId !== nodeId) return current.snapshot;
      if (!graph.nodes.some((node) => node.id === nodeId)) {
        current.stopNodePreview();
        return null;
      }

      const previousTime = current.snapshot?.timelineTime ?? 0;
      const runtime = createRuntime(cloneGraph(graph), {
        entryNodeId: nodeId,
        initialState: {
          currentNodeId: nodeId,
          timelineTime: previousTime,
        },
      });
      const snapshot = runtime.getSnapshot();
      set({
        runtime,
        snapshot,
      });
      return snapshot;
    },

    stopNodePreview: () => {
      clearPulseTimers();
      set({
        activeNodeId: null,
        runtime: null,
        snapshot: null,
        isClockPaused: false,
        pulsingEdgeIds: [],
        pulsingHandle: null,
        unlinkedNotice: null,
        pendingFocusNodeId: null,
      });
    },

    dispatchPreviewEvent: (event) => {
      const current = get();
      if (!current.runtime || !current.snapshot) return current.snapshot;

      const nextSnapshot = current.runtime.dispatch(event);
      const nextNodeId = nextSnapshot.currentNodeId;
      const didChangeNode = Boolean(nextNodeId && nextNodeId !== current.activeNodeId);

      set({
        snapshot: nextSnapshot,
        ...(didChangeNode
          ? {
              activeNodeId: nextNodeId,
              isClockPaused: false,
              unlinkedNotice: null,
            }
          : {}),
      });
      return nextSnapshot;
    },

    setClockPaused: (paused) => set({ isClockPaused: paused }),

    triggerBranchFromNode: ({ graph, nodeId, clipId, kind, optionLabel }) => {
      const handleId = getTimelineClipOutputHandleId(clipId, kind);
      set({ pulsingHandle: { nodeId, handleId } });
      scheduleHandlePulseClear();

      const outgoingEdge = graph.edges.find(
        (edge) => edge.source === nodeId && (edge.sourceHandle ?? null) === handleId
      );
      const targetNode = outgoingEdge
        ? graph.nodes.find((node) => node.id === outgoingEdge.target)
        : null;

      if (!outgoingEdge || !targetNode) {
        set({
          isClockPaused: true,
          unlinkedNotice: {
            nodeId,
            label: optionLabel,
            handleId,
          },
        });
        return;
      }

      set({
        pulsingEdgeIds: [outgoingEdge.id],
        unlinkedNotice: null,
      });
      scheduleEdgePulseClear();

      let runtime = get().runtime;
      if (!runtime) {
        runtime = createRuntime(cloneGraph(graph), { entryNodeId: nodeId });
        runtime.start();
      }

      const event: RuntimeEvent = kind === 'timeout'
        ? { type: 'timeline.clip.timeout', clipId, nodeId }
        : { type: 'timeline.clip.triggered', clipId, nodeId };

      let nextSnapshot = runtime.dispatch(event);
      if (nextSnapshot.currentNodeId !== targetNode.id) {
        nextSnapshot = runtime.dispatch({ type: 'navigate', nodeId: targetNode.id });
      }
      if (nextSnapshot.currentNodeId !== targetNode.id) {
        runtime = createRuntime(cloneGraph(graph), { entryNodeId: targetNode.id });
        nextSnapshot = runtime.start();
      }

      set({
        runtime,
        snapshot: nextSnapshot,
        activeNodeId: targetNode.id,
        isClockPaused: false,
        unlinkedNotice: null,
        pendingFocusNodeId: targetNode.id,
      });
    },

    triggerDefaultRelay: ({ graph, nodeId, targetNodeId }) => {
      const targetNode = graph.nodes.find((node) => node.id === targetNodeId);
      if (!targetNode) return;

      const defaultEdge = graph.edges.find(
        (edge) =>
          edge.source === nodeId &&
          (edge.sourceHandle ?? NODE_DEFAULT_OUTPUT_ID) === NODE_DEFAULT_OUTPUT_ID &&
          edge.target === targetNodeId
      ) ?? graph.edges.find((edge) => edge.source === nodeId && edge.target === targetNodeId);

      const handleId = defaultEdge?.sourceHandle ?? NODE_DEFAULT_OUTPUT_ID;
      set({ pulsingHandle: { nodeId, handleId } });
      scheduleHandlePulseClear();

      if (defaultEdge) {
        set({ pulsingEdgeIds: [defaultEdge.id] });
        scheduleEdgePulseClear();
      }

      let runtime = get().runtime;
      let nextSnapshot: RuntimeSnapshot;
      if (runtime) {
        nextSnapshot = runtime.dispatch({ type: 'navigate', nodeId: targetNodeId });
        if (nextSnapshot.currentNodeId !== targetNodeId) {
          runtime = createRuntime(cloneGraph(graph), { entryNodeId: targetNodeId });
          nextSnapshot = runtime.start();
        }
      } else {
        runtime = createRuntime(cloneGraph(graph), { entryNodeId: targetNodeId });
        nextSnapshot = runtime.start();
      }

      set({
        runtime,
        snapshot: nextSnapshot,
        activeNodeId: targetNodeId,
        isClockPaused: false,
        unlinkedNotice: null,
        pendingFocusNodeId: targetNodeId,
      });
    },

    consumePendingFocusNode: () => set({ pendingFocusNodeId: null }),

    setAssetPickerMode: (mode) => set({ assetPickerMode: mode }),
  };
});
