'use client';

import React, { memo, useCallback } from 'react';
import { useTranslations } from 'next-intl';

import * as ReactFlowModule from '@xyflow/react';
import {
  Copy,
  Film,
  ImagePlus,
  Maximize2,
  Play,
  PlusSquare,
  Square,
  Trash2,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { getAvailableNodePosition } from '@/app/_components/editor/canvas/nodeFactory';
import { useInNodePreviewStore } from '@/app/_components/editor/canvas/useInNodePreviewStore';
import { usePlayerSessionStore } from '@/app/_components/player/usePlayerSession';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import { INTERACTION_TRACK_ID } from '@/app/_core/rules';
import {
  AppNode,
  ButtonChoiceClip,
  clampOverlayRect,
  createButtonClip,
  createTimelineId,
  ensureNodeTimeline,
  getClipEndTime,
  NodeTimeline,
  NodeType,
  OverlayRect,
  roundTimelineTime,
} from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import { useOpenNodeTimeline } from './OpenNodeTimelineButton';

export interface NodeFloatingToolbarProps {
  nodeId: string;
  nodeType: NodeType;
  selected?: boolean;
}

const BUTTON_SLOT_CANDIDATES: OverlayRect[] = [
  { x: 0.14, y: 0.74, width: 0.32, height: 0.11 },
  { x: 0.54, y: 0.74, width: 0.32, height: 0.11 },
  { x: 0.14, y: 0.58, width: 0.32, height: 0.11 },
  { x: 0.54, y: 0.58, width: 0.32, height: 0.11 },
  { x: 0.14, y: 0.42, width: 0.32, height: 0.11 },
  { x: 0.54, y: 0.42, width: 0.32, height: 0.11 },
];

const rectsOverlap = (first: OverlayRect, second: OverlayRect, padding = 0.015) => (
  first.x < second.x + second.width + padding &&
  first.x + first.width + padding > second.x &&
  first.y < second.y + second.height + padding &&
  first.y + first.height + padding > second.y
);

const pickStaggeredButtonRect = (existingButtons: ButtonChoiceClip[]): OverlayRect => {
  const existingRects = existingButtons.map((clip) => clip.rect);
  const openSlot = BUTTON_SLOT_CANDIDATES.find(
    (candidate) => !existingRects.some((rect) => rectsOverlap(candidate, rect))
  );
  if (openSlot) return openSlot;

  const fallbackIndex = existingButtons.length;
  return clampOverlayRect({
    x: 0.12 + (fallbackIndex % 3) * 0.24,
    y: 0.22 + ((fallbackIndex % 4) * 0.14),
    width: 0.3,
    height: 0.11,
  });
};

const cloneTimelineWithFreshIds = (timeline: NodeTimeline): NodeTimeline => {
  const cloned = JSON.parse(JSON.stringify(timeline)) as NodeTimeline;
  const clipIdMap = new Map<string, string>();
  const linkGroupMap = new Map<string, string>();
  const takeIdMap = new Map<string, string>();

  cloned.tracks.forEach((track) => {
    track.clips.forEach((clip) => {
      clipIdMap.set(clip.id, createTimelineId());
      if (clip.linkGroupId && !linkGroupMap.has(clip.linkGroupId)) {
        linkGroupMap.set(clip.linkGroupId, createTimelineId());
      }
    });
  });

  const nextTracks = cloned.tracks.map((track) => ({
    ...track,
    clips: track.clips.map((clip) => {
      const nextClipId = clipIdMap.get(clip.id) ?? createTimelineId();
      const nextKeyframes = (clip.keyframes ?? []).map((keyframe) => ({
        ...keyframe,
        id: createTimelineId(),
      }));
      const nextLinkGroupId = clip.linkGroupId ? linkGroupMap.get(clip.linkGroupId) : undefined;

      if (clip.type === 'audio' && clip.sourceVideoClipId) {
        return {
          ...clip,
          id: nextClipId,
          keyframes: nextKeyframes,
          ...(nextLinkGroupId ? { linkGroupId: nextLinkGroupId } : {}),
          sourceVideoClipId: clipIdMap.get(clip.sourceVideoClipId) ?? clip.sourceVideoClipId,
        };
      }

      return {
        ...clip,
        id: nextClipId,
        keyframes: nextKeyframes,
        ...(nextLinkGroupId ? { linkGroupId: nextLinkGroupId } : {}),
      };
    }),
  }));

  const nextBookmarks = (cloned.bookmarks ?? []).map((bookmark) => ({
    ...bookmark,
    id: createTimelineId(),
  }));

  const nextTakes = cloned.takes?.map((take) => {
    const nextTakeId = createTimelineId();
    takeIdMap.set(take.id, nextTakeId);
    return {
      ...take,
      id: nextTakeId,
    };
  });

  const nextActiveTakeId = cloned.activeTakeId
    ? (takeIdMap.get(cloned.activeTakeId) ?? nextTakes?.[0]?.id)
    : nextTakes?.[0]?.id;

  return {
    ...cloned,
    tracks: nextTracks,
    bookmarks: nextBookmarks,
    ...(nextTakes && nextTakes.length > 0 ? { takes: nextTakes, activeTakeId: nextActiveTakeId } : {}),
  };
};

const NodeFloatingToolbar = ({ nodeId, nodeType, selected = false }: NodeFloatingToolbarProps) => {
  const t = useTranslations('editor');
  const { nodeCount, readOnlyByAi, dispatch, setTargetNodeIdForAsset, setAssetPickerOpen } = useProjectStore(
    useShallow((state) => ({
      nodeCount: state.project?.graphData.nodes.length ?? 0,
      readOnlyByAi: state.readOnlyByAi,
      dispatch: state.dispatch,
      setTargetNodeIdForAsset: state.setTargetNodeIdForAsset,
      setAssetPickerOpen: state.setAssetPickerOpen,
    }))
  );
  const { activeNodeId, startNodePreview, stopNodePreview, setAssetPickerMode } = useInNodePreviewStore(
    useShallow((state) => ({
      activeNodeId: state.activeNodeId,
      startNodePreview: state.startNodePreview,
      stopNodePreview: state.stopNodePreview,
      setAssetPickerMode: state.setAssetPickerMode,
    }))
  );
  const openNodeTimeline = useOpenNodeTimeline(nodeId);
  const isLiveActive = activeNodeId === nodeId;

  const stopEvent = useCallback((event: React.SyntheticEvent) => {
    event.stopPropagation();
  }, []);

  const handleToggleLivePreview = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (readOnlyByAi) return;
    if (isLiveActive) {
      stopNodePreview();
      return;
    }
    const graph = useProjectStore.getState().project?.graphData;
    if (!graph) return;
    startNodePreview(graph, nodeId);
  }, [isLiveActive, nodeId, readOnlyByAi, startNodePreview, stopNodePreview]);

  const handleFullscreenPreview = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    stopNodePreview();
    const graph = useProjectStore.getState().project?.graphData;
    if (!graph || graph.nodes.length === 0) return;
    const playerSession = usePlayerSessionStore.getState();
    playerSession.reset();
    playerSession.start(graph, { entryNodeId: nodeId });
    playerSession.setCurrentNode(nodeId);
    playerSession.setIsPlaying(true);
  }, [nodeId, stopNodePreview]);

  const handleAddInteractionButton = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (readOnlyByAi) return;
    const currentNode = useProjectStore.getState().project?.graphData.nodes.find((item) => item.id === nodeId);
    if (!currentNode) return;

    const timeline = ensureNodeTimeline(currentNode.data.timeline);
    const existingButtons = timeline.tracks
      .filter((track) => track.type === 'interaction')
      .flatMap((track) => track.clips)
      .filter((clip): clip is ButtonChoiceClip => clip.type === 'button');
    const mediaClips = timeline.tracks
      .filter((track) => track.type === 'media')
      .flatMap((track) => track.clips)
      .filter((clip) => clip.type === 'video' || clip.type === 'image' || clip.type === 'audio');

    const mediaEnd = mediaClips.reduce((maxEnd, clip) => Math.max(maxEnd, getClipEndTime(clip)), 0);
    const anchorEnd = mediaEnd > 0 ? mediaEnd : timeline.duration;
    const clipDuration = Math.min(3, Math.max(0.5, roundTimelineTime(anchorEnd)));
    const startTime = Math.max(0, roundTimelineTime(anchorEnd - clipDuration));
    const rect = pickStaggeredButtonRect(existingButtons);
    const label = t('optionName', { index: existingButtons.length + 1 });

    const clip = createButtonClip({
      startTime,
      duration: clipDuration,
      timelineDuration: Math.max(timeline.duration, startTime + clipDuration),
      label,
      name: label,
      mode: 'normal',
      rect,
      pauseOnShow: true,
    });

    dispatch({
      type: 'timeline.addClip',
      payload: {
        nodeId,
        clip,
        trackId: INTERACTION_TRACK_ID,
      },
    });
  }, [dispatch, nodeId, readOnlyByAi, t]);

  const handleReplacePrimaryMedia = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (readOnlyByAi) return;
    setAssetPickerMode('replace-primary-media');
    setTargetNodeIdForAsset(nodeId);
    setAssetPickerOpen(true);
  }, [nodeId, readOnlyByAi, setAssetPickerMode, setAssetPickerOpen, setTargetNodeIdForAsset]);

  const handleDuplicateNode = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (readOnlyByAi) return;
    const currentNodes = useProjectStore.getState().project?.graphData.nodes ?? [];
    const sourceNode = currentNodes.find((item) => item.id === nodeId);
    if (!sourceNode || (sourceNode.type !== 'scene' && sourceNode.type !== 'end')) return;

    const clonedTimeline = sourceNode.data.timeline
      ? cloneTimelineWithFreshIds(ensureNodeTimeline(sourceNode.data.timeline))
      : undefined;
    const copySuffix = t('nodeToolbar.copySuffix');
    const nextPosition = getAvailableNodePosition(
      { x: sourceNode.position.x + 60, y: sourceNode.position.y + 60 },
      currentNodes
    );

    const clonedNode: AppNode = sourceNode.data.type === 'scene'
      ? {
          id: createTimelineId(),
          type: 'scene',
          position: nextPosition,
          data: {
            ...sourceNode.data,
            type: 'scene',
            title: `${sourceNode.data.title || t('nodeTypes.story.name')}${copySuffix}`,
            ...(clonedTimeline ? { timeline: clonedTimeline } : {}),
          },
        }
      : {
          id: createTimelineId(),
          type: 'end',
          position: nextPosition,
          data: {
            ...sourceNode.data,
            type: 'end',
            label: `${sourceNode.data.label || t('endNode')}${copySuffix}`,
            ...(clonedTimeline ? { timeline: clonedTimeline } : {}),
          },
        };

    dispatch({
      type: 'graph.addNode',
      payload: { node: clonedNode },
    });
  }, [dispatch, nodeId, readOnlyByAi, t]);

  const handleDeleteNode = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (readOnlyByAi || nodeCount <= 1) return;
    if (useInNodePreviewStore.getState().activeNodeId === nodeId) {
      stopNodePreview();
    }
    dispatch({
      type: 'graph.removeNodes',
      payload: { nodeIds: [nodeId] },
    });
  }, [dispatch, nodeCount, nodeId, readOnlyByAi, stopNodePreview]);

  const buttonClassName = 'inline-flex h-7 items-center gap-1 rounded-full px-2 text-[11px] font-medium text-white/85 transition hover:bg-white/[0.10] hover:text-white disabled:pointer-events-none disabled:opacity-40';
  const iconButtonClassName = 'grid h-7 w-7 place-items-center rounded-full text-white/80 transition hover:bg-white/[0.10] hover:text-white disabled:pointer-events-none disabled:opacity-40';

  const toolbarContent = (
    <div
      data-testid={`node-floating-toolbar-${nodeId}`}
      className="nodrag nopan inline-flex items-center gap-0.5 rounded-full border border-white/15 bg-[#1b1a19]/95 px-1.5 py-1 text-white shadow-[0_14px_40px_rgba(0,0,0,0.48)] backdrop-blur-xl"
      onPointerDown={stopEvent}
      onClick={stopEvent}
    >
      <button
        type="button"
        data-testid="toolbar-live-preview"
        onClick={handleToggleLivePreview}
        title={isLiveActive ? t('nodeToolbar.stopPreview') : t('nodeToolbar.livePreview')}
        aria-label={isLiveActive ? t('nodeToolbar.stopPreview') : t('nodeToolbar.livePreview')}
        className={`${buttonClassName} ${isLiveActive ? 'bg-[#d97757]/20 text-[#f3b6a0] hover:bg-[#d97757]/30' : ''}`}
      >
        {isLiveActive ? (
          <Square size={11} strokeWidth={ICON_STROKE_WIDTH} fill="currentColor" />
        ) : (
          <Play size={11} strokeWidth={ICON_STROKE_WIDTH} fill="currentColor" />
        )}
        <span className="whitespace-nowrap">
          {isLiveActive ? t('nodeToolbar.stopPreview') : t('nodeToolbar.livePreview')}
        </span>
      </button>

      <button
        type="button"
        data-testid="toolbar-fullscreen-preview"
        onClick={handleFullscreenPreview}
        title={t('nodeToolbar.fullscreenFromHere')}
        aria-label={t('nodeToolbar.fullscreenFromHere')}
        className={iconButtonClassName}
      >
        <Maximize2 size={12} strokeWidth={ICON_STROKE_WIDTH} />
      </button>

      <div className="mx-0.5 h-4 w-px bg-white/10" />

      {(nodeType === 'start' || nodeType === 'scene') && (
        <button
          type="button"
          data-testid="toolbar-add-button"
          onClick={handleAddInteractionButton}
          title={t('nodeToolbar.addInteractionButton')}
          aria-label={t('nodeToolbar.addInteractionButton')}
          className={`${buttonClassName} text-[#f3b6a0] hover:bg-[#d97757]/18 hover:text-[#ffd3c2]`}
        >
          <PlusSquare size={12} strokeWidth={ICON_STROKE_WIDTH} />
          <span className="whitespace-nowrap">{t('nodeToolbar.addInteractionButton')}</span>
        </button>
      )}

      <button
        type="button"
        data-testid="toolbar-replace-media"
        onClick={handleReplacePrimaryMedia}
        title={t('nodeToolbar.replacePrimaryMedia')}
        aria-label={t('nodeToolbar.replacePrimaryMedia')}
        className={iconButtonClassName}
      >
        <ImagePlus size={12} strokeWidth={ICON_STROKE_WIDTH} />
      </button>

      <button
        type="button"
        data-testid="toolbar-open-timeline"
        onClick={openNodeTimeline}
        title={t('nodeToolbar.openTimeline')}
        aria-label={t('nodeToolbar.openTimeline')}
        className={iconButtonClassName}
      >
        <Film size={12} strokeWidth={ICON_STROKE_WIDTH} />
      </button>

      {(nodeType === 'scene' || nodeType === 'end') && (
        <button
          type="button"
          data-testid="toolbar-duplicate-node"
          onClick={handleDuplicateNode}
          title={t('nodeToolbar.duplicateNode')}
          aria-label={t('nodeToolbar.duplicateNode')}
          className={iconButtonClassName}
        >
          <Copy size={12} strokeWidth={ICON_STROKE_WIDTH} />
        </button>
      )}

      <button
        type="button"
        data-testid="toolbar-delete-node"
        disabled={nodeCount <= 1 || readOnlyByAi}
        onClick={handleDeleteNode}
        title={t('nodeToolbar.deleteNode')}
        aria-label={t('nodeToolbar.deleteNode')}
        className={`${iconButtonClassName} text-red-300/85 hover:bg-red-500/18 hover:text-red-200`}
      >
        <Trash2 size={12} strokeWidth={ICON_STROKE_WIDTH} />
      </button>
    </div>
  );

  let NativeNodeToolbar: typeof ReactFlowModule.NodeToolbar | undefined;
  try {
    NativeNodeToolbar = ReactFlowModule.NodeToolbar;
  } catch {
    NativeNodeToolbar = undefined;
  }
  if (NativeNodeToolbar) {
    return (
      <NativeNodeToolbar
        position={ReactFlowModule.Position.Top}
        offset={10}
        isVisible={selected && !readOnlyByAi ? undefined : false}
      >
        {toolbarContent}
      </NativeNodeToolbar>
    );
  }

  return (
    <div
      data-testid="node-floating-toolbar-fallback"
      className={selected && !readOnlyByAi ? 'nodrag nopan mb-2 flex justify-center' : 'hidden'}
    >
      {toolbarContent}
    </div>
  );
};

export default memo(NodeFloatingToolbar);
