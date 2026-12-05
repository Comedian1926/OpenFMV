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
  OpenFMVAsset,
  OverlayRect,
  TimelineMediaClipType,
  XYPosition,
} from '../schema';
import { DispatchOptions, ProjectStoreState, useProjectStore } from '../store';
import { AiToolCallResult, AiToolName, normalizeAiToolName } from './types';

const MUTATING_AI_TOOLS = new Set<AiToolName>([
  'graph.add_node',
  'graph.update_node',
  'graph.connect',
  'graph.remove_node',
  'timeline.add_media_clip',
  'timeline.split_clip',
  'timeline.add_button',
  'project.import_asset',
]);

const getStoreWriteEpoch = (store: StoreApi<ProjectStoreState>): number => (
  (store.getState() as { writeEpoch?: number }).writeEpoch ?? 0
);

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
  const canonicalToolName = normalizeAiToolName(toolName);
  if (!canonicalToolName) {
    return { ok: false, error: `Unknown AI tool "${toolName}"` };
  }

  const args = isRecord(rawArgs) ? rawArgs : {};
  const state = store.getState();
  const project = state.project;
  if (!project) {
    return { ok: false, error: 'No active project loaded' };
  }

  const currentEpoch = (state as { writeEpoch?: number }).writeEpoch ?? 0;
  let expectedWriteEpoch: number | undefined;
  if (MUTATING_AI_TOOLS.has(canonicalToolName) && args.expectedWriteEpoch !== undefined) {
    const rawExpected = args.expectedWriteEpoch;
    if (typeof rawExpected !== 'number' || !Number.isInteger(rawExpected) || rawExpected < 0) {
      return { ok: false, error: 'expectedWriteEpoch must be a non-negative integer' };
    }
    if (rawExpected !== currentEpoch) {
      return {
        ok: false,
        error: `Write epoch mismatch: expected ${rawExpected}, current is ${currentEpoch}. Re-read graph.get or timeline.get before retrying.`,
      };
    }
    expectedWriteEpoch = rawExpected;
  }

  const aiDispatchOptions: DispatchOptions & { expectedWriteEpoch?: number } = {
    source: 'ai',
    ...(expectedWriteEpoch !== undefined ? { expectedWriteEpoch } : {}),
  };

  switch (canonicalToolName) {
    case 'graph.get': {
      return {
        ok: true,
        data: {
          projectId: project.id,
          title: project.title,
          entryNodeId: project.metadata.entryNodeId ?? null,
          nodes: project.graphData.nodes,
          edges: project.graphData.edges,
          writeEpoch: getStoreWriteEpoch(store),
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
        aiDispatchOptions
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
          writeEpoch: getStoreWriteEpoch(store),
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
        aiDispatchOptions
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
          writeEpoch: getStoreWriteEpoch(store),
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
        aiDispatchOptions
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
          writeEpoch: getStoreWriteEpoch(store),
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
        aiDispatchOptions
      );

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      return {
        ok: true,
        data: {
          removedNodeIds: ids,
          writeEpoch: getStoreWriteEpoch(store),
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
          writeEpoch: getStoreWriteEpoch(store),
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
        aiDispatchOptions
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
          writeEpoch: getStoreWriteEpoch(store),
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
        aiDispatchOptions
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
          writeEpoch: getStoreWriteEpoch(store),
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
        aiDispatchOptions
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
          writeEpoch: getStoreWriteEpoch(store),
        },
      };
    }

    case 'project.list_assets': {
      return {
        ok: true,
        data: {
          assets: project.assets,
          writeEpoch: getStoreWriteEpoch(store),
        },
      };
    }

    case 'project.import_asset': {
      const rawAsset = isRecord(args.asset) ? args.asset : null;
      if (!rawAsset) {
        return {
          ok: false,
          error: 'project.import_asset requires a materialized local asset from the Electron AI session (pass sourcePath inside sandbox or sourceUrl)',
        };
      }
      const assetId = asNonEmptyString(rawAsset.id);
      const assetName = asNonEmptyString(rawAsset.name);
      const assetPath = asNonEmptyString(rawAsset.path);
      const assetRelativePath = asNonEmptyString(rawAsset.relativePath);
      const importedAt = asNonEmptyString(rawAsset.importedAt);
      const assetType = rawAsset.type;

      if (
        !assetId ||
        !assetName ||
        !assetPath ||
        !assetRelativePath ||
        !importedAt ||
        (assetType !== 'image' && assetType !== 'video' && assetType !== 'audio')
      ) {
        return {
          ok: false,
          error: 'Materialized asset payload is missing required fields',
        };
      }

      const normalizedAsset: OpenFMVAsset = {
        id: assetId,
        type: assetType,
        name: assetName,
        path: assetPath,
        relativePath: assetRelativePath,
        importedAt,
        metadata: isRecord(rawAsset.metadata) ? rawAsset.metadata : {},
      };

      const result = state.dispatch(
        {
          type: 'assets.add',
          payload: {
            assets: normalizedAsset,
          },
        },
        aiDispatchOptions
      );

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      return {
        ok: true,
        data: {
          assetId: normalizedAsset.id,
          asset: normalizedAsset,
          writeEpoch: getStoreWriteEpoch(store),
        },
      };
    }
  }
};
