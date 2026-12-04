import type { StoreApi } from 'zustand';

import type { SplitTimelineRetainSide } from '../commands/timeline';
import {
  getButtonClickOutputId,
  getButtonTimeoutOutputId,
  NODE_DEFAULT_OUTPUT_ID,
} from '../rules/timelineOutputEdges';
import {
  ButtonMode,
  ButtonQteConfig,
  ButtonStyleConfig,
  createButtonClip,
  createMediaClip,
  createTimelineId,
  ensureNodeTimeline,
  isMediaClipType,
  NodeData,
  NodeType,
  OverlayRect,
  TimelineMediaClipType,
  XYPosition,
} from '../schema';
import { ProjectStoreState, useProjectStore } from '../store';
import { AiToolCallResult, isAiToolName } from './types';

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

const asNonEmptyString = (value: unknown): string | undefined => (
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
);

const asFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
};

const asPosition = (value: unknown): XYPosition | undefined => {
  if (!isRecord(value)) return undefined;
  const x = asFiniteNumber(value.x);
  const y = asFiniteNumber(value.y);
  if (x === undefined || y === undefined) return undefined;
  return { x, y };
};

const asOverlayRect = (value: unknown): OverlayRect | undefined => {
  if (!isRecord(value)) return undefined;
  const x = asFiniteNumber(value.x);
  const y = asFiniteNumber(value.y);
  const width = asFiniteNumber(value.width);
  const height = asFiniteNumber(value.height);
  if (x === undefined || y === undefined || width === undefined || height === undefined) return undefined;
  return { x, y, width, height };
};

const asNodeType = (value: unknown): NodeType | undefined => {
  if (value === 'start' || value === 'scene' || value === 'end') return value;
  return undefined;
};

const asRetainSide = (value: unknown): SplitTimelineRetainSide | undefined => {
  if (value === 'both' || value === 'left' || value === 'right') return value;
  return undefined;
};

const computeDefaultNodePosition = (existingCount: number): XYPosition => ({
  x: 160 + existingCount * 280,
  y: 120 + (existingCount % 3) * 140,
});

export const executeAiToolOnStore = (
  toolName: string,
  rawArgs: Record<string, unknown> = {},
  store: StoreApi<ProjectStoreState> = useProjectStore
): AiToolCallResult => {
  if (!isAiToolName(toolName)) {
    return { ok: false, error: `Unknown AI tool "${toolName}"` };
  }

  const args = isRecord(rawArgs) ? rawArgs : {};
  const state = store.getState();
  const project = state.project;
  if (!project) {
    return { ok: false, error: 'No active project loaded' };
  }

  switch (toolName) {
    case 'graph.get': {
      return {
        ok: true,
        data: {
          projectId: project.id,
          title: project.title,
          entryNodeId: project.metadata.entryNodeId ?? null,
          nodes: project.graphData.nodes,
          edges: project.graphData.edges,
        },
      };
    }

    case 'graph.add_node': {
      const nodeType = asNodeType(args.nodeType ?? args.type) ?? 'scene';
      const nodeId = asNonEmptyString(args.id) ?? createTimelineId();
      const title = typeof args.title === 'string' ? args.title : undefined;
      const label = typeof args.label === 'string' ? args.label : undefined;
      const bodyText = typeof args.bodyText === 'string' ? args.bodyText : undefined;
      const position = asPosition(args.position) ?? computeDefaultNodePosition(project.graphData.nodes.length);

      const result = state.dispatch(
        {
          type: 'graph.addNode',
          payload: {
            id: nodeId,
            nodeType,
            ...(title !== undefined ? { title } : {}),
            ...(label !== undefined ? { label } : {}),
            ...(bodyText !== undefined ? { bodyText } : {}),
            position,
          },
        },
        { source: 'ai' }
      );

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      const createdNode = result.project.graphData.nodes.find((node) => node.id === nodeId) ?? null;
      return {
        ok: true,
        data: {
          nodeId,
          node: createdNode,
        },
      };
    }

    case 'graph.update_node': {
      const nodeId = asNonEmptyString(args.nodeId);
      if (!nodeId) {
        return { ok: false, error: 'nodeId is required' };
      }

      const rawDataPatch = isRecord(args.data) ? { ...args.data } : {};
      if (typeof args.title === 'string') rawDataPatch.title = args.title;
      if (typeof args.label === 'string') rawDataPatch.label = args.label;
      if (typeof args.bodyText === 'string') rawDataPatch.bodyText = args.bodyText;

      const position = asPosition(args.position);
      const hasDataPatch = Object.keys(rawDataPatch).length > 0;
      if (!hasDataPatch && !position) {
        return { ok: false, error: 'At least one update field (title, label, bodyText, data, or position) is required' };
      }

      const result = state.dispatch(
        {
          type: 'graph.updateNode',
          payload: {
            nodeId,
            ...(hasDataPatch ? { data: rawDataPatch as Partial<NodeData> } : {}),
            ...(position ? { position } : {}),
          },
        },
        { source: 'ai' }
      );

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      const updatedNode = result.project.graphData.nodes.find((node) => node.id === nodeId) ?? null;
      return {
        ok: true,
        data: {
          nodeId,
          node: updatedNode,
        },
      };
    }

    case 'graph.connect': {
      const source = asNonEmptyString(args.source);
      const target = asNonEmptyString(args.target);
      if (!source || !target) {
        return { ok: false, error: 'source and target node IDs are required' };
      }

      const sourceHandle = asNonEmptyString(args.sourceHandle) ?? NODE_DEFAULT_OUTPUT_ID;
      const targetHandle = asNonEmptyString(args.targetHandle) ?? null;

      const result = state.dispatch(
        {
          type: 'graph.connect',
          payload: {
            source,
            target,
            sourceHandle,
            targetHandle,
          },
        },
        { source: 'ai' }
      );

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      const edge = result.project.graphData.edges.find(
        (candidate) =>
          candidate.source === source &&
          candidate.target === target &&
          (candidate.sourceHandle ?? null) === sourceHandle
      ) ?? null;

      return {
        ok: true,
        data: {
          edge,
        },
      };
    }

    case 'graph.remove_node': {
      const ids: string[] = [];
      const singleId = asNonEmptyString(args.nodeId);
      if (singleId) ids.push(singleId);
      if (Array.isArray(args.nodeIds)) {
        for (const candidate of args.nodeIds) {
          const parsed = asNonEmptyString(candidate);
          if (parsed && !ids.includes(parsed)) ids.push(parsed);
        }
      }
      if (ids.length === 0) {
        return { ok: false, error: 'nodeId or nodeIds is required' };
      }

      const result = state.dispatch(
        {
          type: 'graph.removeNodes',
          payload: { nodeIds: ids },
        },
        { source: 'ai' }
      );

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      return {
        ok: true,
        data: {
          removedNodeIds: ids,
        },
      };
    }

    case 'timeline.get': {
      const nodeId = asNonEmptyString(args.nodeId);
      if (!nodeId) {
        return { ok: false, error: 'nodeId is required' };
      }
      const node = project.graphData.nodes.find((candidate) => candidate.id === nodeId);
      if (!node) {
        return { ok: false, error: `Node "${nodeId}" not found` };
      }
      return {
        ok: true,
        data: {
          nodeId,
          timeline: ensureNodeTimeline(node.data.timeline),
        },
      };
    }

    case 'timeline.add_media_clip': {
      const nodeId = asNonEmptyString(args.nodeId);
      if (!nodeId) {
        return { ok: false, error: 'nodeId is required' };
      }

      const assetId = asNonEmptyString(args.assetId);
      let resolvedType: TimelineMediaClipType | undefined = isMediaClipType(args.type) ? args.type : undefined;
      let resolvedSrc = asNonEmptyString(args.src);
      let resolvedName = asNonEmptyString(args.name);
      let resolvedDuration = asFiniteNumber(args.duration);

      if (assetId) {
        const asset = project.assets.find((item) => item.id === assetId);
        if (!asset) {
          return { ok: false, error: `Asset "${assetId}" not found` };
        }
        if (!isMediaClipType(asset.type)) {
          return { ok: false, error: `Asset "${assetId}" is of type "${asset.type}" and cannot be added as a media clip` };
        }
        resolvedType = resolvedType ?? asset.type;
        resolvedSrc = resolvedSrc ?? (asset.relativePath || asset.path);
        resolvedName = resolvedName ?? asset.name;
        const assetDuration = asFiniteNumber(asset.metadata?.duration);
        if (resolvedDuration === undefined && assetDuration !== undefined && assetDuration > 0) {
          resolvedDuration = assetDuration;
        }
      }

      if (!resolvedType) {
        return { ok: false, error: 'Media clip type ("video" | "image" | "audio") or a valid assetId is required' };
      }
      if (!resolvedSrc) {
        return { ok: false, error: 'Media clip src or a valid assetId is required' };
      }

      const clip = createMediaClip({
        id: asNonEmptyString(args.id),
        type: resolvedType,
        src: resolvedSrc,
        name: resolvedName,
        assetId,
        startTime: asFiniteNumber(args.startTime) ?? 0,
        duration: resolvedDuration,
        sourceStart: asFiniteNumber(args.sourceStart),
        sourceDuration: asFiniteNumber(args.sourceDuration),
        poster: asNonEmptyString(args.poster),
        muted: typeof args.muted === 'boolean' ? args.muted : undefined,
        volume: asFiniteNumber(args.volume),
        fit: args.fit === 'cover' ? 'cover' : 'contain',
        rect: asOverlayRect(args.rect),
      });

      const trackId = asNonEmptyString(args.trackId);
      const result = state.dispatch(
        {
          type: 'timeline.addClip',
          payload: {
            nodeId,
            clip,
            ...(trackId ? { trackId } : {}),
          },
        },
        { source: 'ai' }
      );

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      return {
        ok: true,
        data: {
          nodeId,
          clipId: clip.id,
          clip,
        },
      };
    }

    case 'timeline.split_clip': {
      const nodeId = asNonEmptyString(args.nodeId);
      const clipId = asNonEmptyString(args.clipId);
      const time = asFiniteNumber(args.time);
      if (!nodeId || !clipId || time === undefined) {
        return { ok: false, error: 'nodeId, clipId, and finite time are required' };
      }

      const result = state.dispatch(
        {
          type: 'timeline.splitClip',
          payload: {
            nodeId,
            clipId,
            time,
            retainSide: asRetainSide(args.retainSide),
          },
        },
        { source: 'ai' }
      );

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      const updatedNode = result.project.graphData.nodes.find((candidate) => candidate.id === nodeId);
      return {
        ok: true,
        data: {
          nodeId,
          clipId,
          time,
          timeline: updatedNode ? ensureNodeTimeline(updatedNode.data.timeline) : null,
        },
      };
    }

    case 'timeline.add_button': {
      const nodeId = asNonEmptyString(args.nodeId);
      if (!nodeId) {
        return { ok: false, error: 'nodeId is required' };
      }
      const targetNode = project.graphData.nodes.find((candidate) => candidate.id === nodeId);
      if (!targetNode) {
        return { ok: false, error: `Node "${nodeId}" not found` };
      }

      const existingTimeline = ensureNodeTimeline(targetNode.data.timeline);
      const mode: ButtonMode = args.mode === 'qte' ? 'qte' : 'normal';
      const label = typeof args.label === 'string' && args.label.trim().length > 0
        ? args.label.trim()
        : (mode === 'qte' ? 'QTE' : 'New choice');
      const clip = createButtonClip({
        id: asNonEmptyString(args.id),
        mode,
        label,
        name: asNonEmptyString(args.name) ?? label,
        startTime: asFiniteNumber(args.startTime) ?? 0,
        duration: asFiniteNumber(args.duration),
        timelineDuration: existingTimeline.duration,
        pauseOnShow: typeof args.pauseOnShow === 'boolean' ? args.pauseOnShow : false,
        rect: asOverlayRect(args.rect),
        qte: mode === 'qte' && isRecord(args.qte) ? (args.qte as unknown as ButtonQteConfig) : undefined,
        style: isRecord(args.style) ? (args.style as unknown as ButtonStyleConfig) : undefined,
      });

      const trackId = asNonEmptyString(args.trackId);
      const result = state.dispatch(
        {
          type: 'timeline.addClip',
          payload: {
            nodeId,
            clip,
            ...(trackId ? { trackId } : {}),
          },
        },
        { source: 'ai' }
      );

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      const clickHandleId = getButtonClickOutputId(clip.id);
      const timeoutHandleId = mode === 'qte' ? getButtonTimeoutOutputId(clip.id) : undefined;

      return {
        ok: true,
        data: {
          nodeId,
          clipId: clip.id,
          clip,
          clickHandleId,
          ...(timeoutHandleId ? { timeoutHandleId } : {}),
        },
      };
    }

    case 'project.list_assets': {
      return {
        ok: true,
        data: {
          assets: project.assets,
        },
      };
    }
  }
};
