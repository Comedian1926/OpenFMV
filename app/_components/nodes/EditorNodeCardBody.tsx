import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import { Position } from '@xyflow/react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  Film,
  GitBranch,
  Image as ImageIcon,
  Layers,
  ListTree,
  Maximize2,
  Music2,
  Play,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { useInNodePreviewStore } from '@/app/_components/editor/canvas/useInNodePreviewStore';
import { usePlayerSessionStore } from '@/app/_components/player/usePlayerSession';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import { getNodeOutputs } from '@/app/_core/rules';
import {
  AppEdge,
  AppNode,
  ensureNodeTimeline,
  isVisualMediaClip,
  NodeTimeline,
  TimelineInteractionClip,
  TimelineMediaClip,
} from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import { useResolvedMediaSrc } from '../../_hooks/useResolvedMediaSrc';
import OpenFMVVideo from '../video/OpenFMVVideo';
import { CustomHandle } from './CustomHandle';
import InNodeLiveStage from './InNodeLiveStage';
import { useOpenNodeTimeline } from './OpenNodeTimelineButton';

const EMPTY_NODES: AppNode[] = [];
const EMPTY_EDGES: AppEdge[] = [];
const EMPTY_TAKES: NonNullable<NodeTimeline['takes']> = [];

type EditorNodeData = AppNode['data'];
type EditorTranslator = ReturnType<typeof useTranslations<'editor'>>;

interface EditorNodeCardBodyProps {
  nodeId: string;
  data: EditorNodeData;
}

interface EditorNodeOutputRow {
  key: string;
  label: string;
  targetLabel: string;
  handleId?: string | null;
  connectable: boolean;
  unlinked: boolean;
}

const sortByTime = <TClip extends { startTime: number; duration: number }>(clips: TClip[]) => {
  return [...clips].sort((first, second) => first.startTime - second.startTime || second.duration - first.duration);
};

const summarizeNodeTimeline = (sourceTimeline?: NodeTimeline | null) => {
  const timeline = ensureNodeTimeline(sourceTimeline);
  const visibleTracks = timeline.tracks.filter((track) => !track.hidden);
  const mediaClips = sortByTime(
    visibleTracks
      .filter((track) => track.type === 'media')
      .flatMap((track) => track.clips)
      .filter((clip): clip is TimelineMediaClip => clip.type === 'video' || clip.type === 'image' || clip.type === 'audio')
      .filter((clip) => clip.enabled && !clip.hidden)
  );
  const visualMediaClips = mediaClips.filter(isVisualMediaClip);
  const interactionClips = sortByTime(
    visibleTracks
      .filter((track) => track.type === 'interaction')
      .flatMap((track) => track.clips)
      .filter((clip): clip is TimelineInteractionClip => clip.type === 'button')
      .filter((clip) => clip.enabled && !clip.hidden)
  );

  return {
    timeline,
    duration: timeline.duration,
    mediaClips,
    visualMediaClips,
    interactionClips,
    primaryMediaClip: visualMediaClips[0] ?? mediaClips[0] ?? null,
  };
};

const formatSeconds = (value: number) => {
  const safeValue = Math.max(0, Number(value) || 0);
  return Number.isInteger(safeValue) ? String(safeValue) : safeValue.toFixed(1).replace(/\.0$/, '');
};

export const getEditorNodeDurationLabel = (data: EditorNodeData) => {
  if (!data.timeline) return null;
  const timelineDuration = ensureNodeTimeline(data.timeline).duration;
  return timelineDuration > 0 ? `${formatSeconds(timelineDuration)}s` : null;
};

const getNodeDisplayName = (node: AppNode | undefined, t: EditorTranslator) => {
  if (!node) return t('nodePreview.unlinked');
  if (node.data.type === 'start') return node.data.label || t('startNode');
  if (node.data.type === 'end') return node.data.label || t('endNode');
  return node.data.title || t('nodeTypes.story.name');
};

const getSourceTargetLabel = ({
  handleId,
  nodesById,
  sourceEdges,
  t,
}: {
  handleId: string | null;
  nodesById: Map<string, AppNode>;
  sourceEdges: AppEdge[];
  t: EditorTranslator;
}) => {
  const edge = sourceEdges.find((item) => (item.sourceHandle ?? null) === handleId);
  return edge ? getNodeDisplayName(nodesById.get(edge.target), t) : t('nodePreview.unlinked');
};

const getMediaSummary = (mediaClips: TimelineMediaClip[], t: EditorTranslator) => {
  const videoCount = mediaClips.filter((clip) => clip.type === 'video').length;
  const imageCount = mediaClips.filter((clip) => clip.type === 'image').length;
  const audioCount = mediaClips.filter((clip) => clip.type === 'audio').length;
  const parts = [
    videoCount > 0 ? t('nodePreview.videoCount', { count: videoCount }) : null,
    imageCount > 0 ? t('nodePreview.imageCount', { count: imageCount }) : null,
    audioCount > 0 ? t('nodePreview.audioCount', { count: audioCount }) : null,
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(' · ');
  return t('nodePreview.noMedia');
};

const buildOutputRows = ({
  node,
  nodesById,
  sourceEdges,
  t,
}: {
  node: AppNode;
  nodesById: Map<string, AppNode>;
  sourceEdges: AppEdge[];
  t: EditorTranslator;
}) => {
  return getNodeOutputs(node).map((output) => {
    const targetLabel = getSourceTargetLabel({ handleId: output.id, nodesById, sourceEdges, t });
    return {
      key: output.id,
      label: output.kind === 'default' ? t('nodePreview.continue') : output.label,
      targetLabel,
      handleId: output.id,
      connectable: true,
      unlinked: targetLabel === t('nodePreview.unlinked'),
    };
  });
};

const MediaPreview = ({ clip }: { clip: TimelineMediaClip | null }) => {
  const t = useTranslations('editor');
  const resolvedImageSrc = useResolvedMediaSrc(clip?.type === 'image' ? clip.src : undefined);

  if (clip?.type === 'video') {
    return (
      <div className="relative h-full w-full bg-black">
        <OpenFMVVideo src={clip.src} poster={clip.poster} controls={false} muted playsInline preload="metadata" className="h-full w-full object-cover" />
        <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white/80">
          <Film size={11} strokeWidth={ICON_STROKE_WIDTH} />
          {t('nodePreview.video')}
        </div>
      </div>
    );
  }

  if (clip?.type === 'image') {
    return (
      <div className="relative h-full w-full bg-black">
        <img src={resolvedImageSrc} alt={clip.name || t('nodePreview.previewAlt')} className="h-full w-full object-cover" />
        <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white/80">
          <ImageIcon size={11} strokeWidth={ICON_STROKE_WIDTH} />
          {t('nodePreview.image')}
        </div>
      </div>
    );
  }

  if (clip?.type === 'audio') {
    return (
      <div className="grid h-full w-full place-items-center bg-[linear-gradient(180deg,#1f1e1d,#171615)]">
        <div className="flex flex-col items-center gap-2 text-openfmv-sub">
          <Music2 size={22} strokeWidth={ICON_STROKE_WIDTH} className="text-[#d97757]" />
          <span className="text-xs font-medium">{t('nodePreview.audioOnly')}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="grid h-full w-full place-items-center bg-[linear-gradient(135deg,#1e1e1c,#141413)]">
      <div className="flex flex-col items-center gap-2 text-openfmv-muted">
        <ImageIcon size={22} strokeWidth={ICON_STROKE_WIDTH} />
        <span className="text-xs font-medium">{t('nodePreview.noMedia')}</span>
      </div>
    </div>
  );
};

const OutputHandle = ({ row }: { row: EditorNodeOutputRow }) => {
  if (!row.connectable) {
    return <div className="h-3.5 w-3.5 rounded-full border-2 border-white/24 bg-[#1f1e1d] shadow-[0_0_0_3px_rgba(0,0,0,0.22)]" />;
  }

  return (
    <CustomHandle
      type="source"
      position={Position.Right}
      id={row.handleId ?? undefined}
      className={row.unlinked ? '!border-white/35 !bg-[#262523]' : '!border-[#d97757]/75 !bg-[#2b1d18]'}
    />
  );
};

const EditorNodeCardBody = ({ nodeId, data }: EditorNodeCardBodyProps) => {
  const t = useTranslations('editor');
  const {
    nodes,
    edges,
    readOnlyByAi,
    dispatch,
    setTargetNodeIdForAsset,
    setAssetPickerOpen,
  } = useProjectStore(
    useShallow((state) => ({
      nodes: state.project?.graphData.nodes ?? EMPTY_NODES,
      edges: state.project?.graphData.edges ?? EMPTY_EDGES,
      readOnlyByAi: state.readOnlyByAi,
      dispatch: state.dispatch,
      setTargetNodeIdForAsset: state.setTargetNodeIdForAsset,
      setAssetPickerOpen: state.setAssetPickerOpen,
    }))
  );
  const {
    activeNodeId,
    pulsingHandle,
    unlinkedNotice,
    startNodePreview,
    stopNodePreview,
    setAssetPickerMode,
  } = useInNodePreviewStore(
    useShallow((state) => ({
      activeNodeId: state.activeNodeId,
      pulsingHandle: state.pulsingHandle,
      unlinkedNotice: state.unlinkedNotice,
      startNodePreview: state.startNodePreview,
      stopNodePreview: state.stopNodePreview,
      setAssetPickerMode: state.setAssetPickerMode,
    }))
  );

  const [takesOpen, setTakesOpen] = useState(false);
  const takesPopoverRef = useRef<HTMLDivElement | null>(null);

  const isLiveActive = activeNodeId === nodeId;
  const timelineSummary = useMemo(() => summarizeNodeTimeline(data.timeline), [data.timeline]);
  const takes = timelineSummary.timeline.takes ?? EMPTY_TAKES;
  const activeTakeIndex = useMemo(() => {
    if (takes.length === 0) return 0;
    const foundIndex = takes.findIndex((take) => take.id === timelineSummary.timeline.activeTakeId);
    return foundIndex >= 0 ? foundIndex : 0;
  }, [takes, timelineSummary.timeline.activeTakeId]);

  const node = useMemo(() => ({ id: nodeId, type: data.type, position: { x: 0, y: 0 }, data }) as AppNode, [data, nodeId]);
  const nodesById = useMemo(() => new Map(nodes.map((item) => [item.id, item])), [nodes]);
  const sourceEdges = useMemo(() => edges.filter((edge) => edge.source === nodeId), [edges, nodeId]);
  const openNodeTimeline = useOpenNodeTimeline(nodeId);
  const outputRows = buildOutputRows({
    node,
    nodesById,
    sourceEdges,
    t,
  });
  const mediaSummary = getMediaSummary(timelineSummary.mediaClips, t);

  useEffect(() => {
    if (readOnlyByAi && takesOpen) {
      setTakesOpen(false);
    }
  }, [readOnlyByAi, takesOpen]);

  useEffect(() => {
    if (!takesOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (takesPopoverRef.current && !takesPopoverRef.current.contains(event.target as Node)) {
        setTakesOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setTakesOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [takesOpen]);

  const handlePreviewClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (isLiveActive) {
      event.stopPropagation();
      return;
    }
    openNodeTimeline(event);
  }, [isLiveActive, openNodeTimeline]);

  const handlePreviewKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isLiveActive) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    openNodeTimeline(event);
  }, [isLiveActive, openNodeTimeline]);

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

  const handleOpenAddTakePicker = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (readOnlyByAi) return;
    setTakesOpen(false);
    setAssetPickerMode('add-take');
    setTargetNodeIdForAsset(nodeId);
    setAssetPickerOpen(true);
  }, [nodeId, readOnlyByAi, setAssetPickerMode, setAssetPickerOpen, setTargetNodeIdForAsset]);

  const handleSelectTake = useCallback((event: React.MouseEvent, takeId: string) => {
    event.preventDefault();
    event.stopPropagation();
    if (readOnlyByAi) return;
    dispatch({
      type: 'timeline.selectTake',
      payload: { nodeId, takeId },
    });
    setTakesOpen(false);
  }, [dispatch, nodeId, readOnlyByAi]);

  const handleRemoveTake = useCallback((event: React.MouseEvent, takeId: string) => {
    event.preventDefault();
    event.stopPropagation();
    if (readOnlyByAi || takes.length <= 1) return;
    dispatch({
      type: 'timeline.removeTake',
      payload: { nodeId, takeId },
    });
  }, [dispatch, nodeId, readOnlyByAi, takes.length]);

  const showAddTakeHoverPill = takes.length === 0 && timelineSummary.visualMediaClips.length > 0 && !readOnlyByAi;
  const activeUnlinkedNotice = unlinkedNotice?.nodeId === nodeId ? unlinkedNotice : null;

  return (
    <div className="space-y-3 p-3">
      <div className="group/preview relative rounded-[8px] border border-white/[0.07] bg-[#151514]">
        <div
          role={isLiveActive ? undefined : 'button'}
          tabIndex={isLiveActive ? undefined : 0}
          title={isLiveActive ? undefined : t('nodePreview.openInNodes')}
          aria-label={isLiveActive ? undefined : t('nodePreview.openInNodes')}
          className="nodrag nopan relative aspect-video overflow-hidden rounded-t-[8px] outline-none focus-visible:ring-2 focus-visible:ring-[#d97757]/50"
          onClick={handlePreviewClick}
          onKeyDown={handlePreviewKeyDown}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {isLiveActive ? (
            <InNodeLiveStage nodeId={nodeId} />
          ) : (
            <MediaPreview clip={timelineSummary.primaryMediaClip} />
          )}
        </div>

        {(takes.length > 0 || showAddTakeHoverPill) && (
          <div
            ref={takesPopoverRef}
            className="nodrag nopan absolute left-2 top-2 z-30"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            {takes.length > 0 ? (
              <>
                <button
                  type="button"
                  data-testid={`node-takes-pill-${nodeId}`}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setTakesOpen((prev) => !prev);
                  }}
                  title={t('takes.title')}
                  aria-expanded={takesOpen}
                  className="inline-flex h-6 items-center gap-1 rounded-full border border-white/15 bg-black/70 px-2 text-[10px] font-semibold text-white/90 shadow-sm backdrop-blur-md transition hover:border-[#d97757]/70 hover:text-white"
                >
                  <Layers size={10} strokeWidth={ICON_STROKE_WIDTH} className="text-[#d97757]" />
                  <span>{t('takes.badge', { current: activeTakeIndex + 1, total: takes.length })}</span>
                  <ChevronDown size={10} strokeWidth={ICON_STROKE_WIDTH} />
                </button>

                {takesOpen && (
                  <div
                    data-testid={`node-takes-popover-${nodeId}`}
                    className="nodrag nopan absolute left-0 top-7 z-40 w-48 rounded-[10px] border border-white/15 bg-[#1b1a19]/98 p-1.5 text-xs text-white shadow-[0_16px_42px_rgba(0,0,0,0.58)] backdrop-blur-xl"
                  >
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-openfmv-muted">
                      {t('takes.title')}
                    </div>
                    <div className="max-h-36 space-y-0.5 overflow-y-auto">
                      {takes.map((take, index) => {
                        const isActive = index === activeTakeIndex;
                        return (
                          <div
                            key={take.id}
                            className={`flex items-center gap-1 rounded-[7px] px-1.5 py-1 transition ${
                              isActive ? 'bg-[#d97757]/18 text-[#ffd3c2]' : 'text-white/85 hover:bg-white/[0.07]'
                            }`}
                          >
                            <button
                              type="button"
                              data-testid={`node-take-option-${take.id}`}
                              disabled={readOnlyByAi}
                              onClick={(event) => handleSelectTake(event, take.id)}
                              className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-medium"
                            >
                              <span className="grid h-3.5 w-3.5 shrink-0 place-items-center">
                                {isActive && <Check size={11} strokeWidth={ICON_STROKE_WIDTH} className="text-[#d97757]" />}
                              </span>
                              <span className="min-w-0 truncate">
                                {take.name || t('takes.defaultName', { index: index + 1 })}
                              </span>
                            </button>
                            {takes.length > 1 && !readOnlyByAi && (
                              <button
                                type="button"
                                data-testid={`node-take-remove-${take.id}`}
                                title={t('takes.removeTake')}
                                aria-label={t('takes.removeTake')}
                                onClick={(event) => handleRemoveTake(event, take.id)}
                                className="grid h-5 w-5 shrink-0 place-items-center rounded text-white/50 transition hover:bg-red-500/20 hover:text-red-300"
                              >
                                <Trash2 size={10} strokeWidth={ICON_STROKE_WIDTH} />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {!readOnlyByAi && (
                      <div className="mt-1 border-t border-white/[0.08] pt-1">
                        <button
                          type="button"
                          data-testid={`node-takes-add-${nodeId}`}
                          onClick={handleOpenAddTakePicker}
                          className="flex w-full items-center gap-1.5 rounded-[7px] px-2 py-1.5 text-left text-[11px] font-medium text-[#f3b6a0] transition hover:bg-[#d97757]/16"
                        >
                          <Plus size={11} strokeWidth={ICON_STROKE_WIDTH} />
                          <span className="truncate">{t('takes.addTake')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <button
                type="button"
                data-testid={`node-takes-pill-${nodeId}`}
                onClick={handleOpenAddTakePicker}
                title={t('takes.addTake')}
                aria-label={t('takes.addTake')}
                className="inline-flex h-6 items-center gap-1 rounded-full border border-white/15 bg-black/65 px-2 text-[10px] font-medium text-white/80 opacity-0 backdrop-blur-md transition hover:border-[#d97757]/60 hover:text-white focus-visible:opacity-100 group-hover/preview:opacity-100"
              >
                <Plus size={10} strokeWidth={ICON_STROKE_WIDTH} />
                <span>Take</span>
              </button>
            )}
          </div>
        )}

        <div
          className="nodrag nopan absolute right-2 top-2 z-30 flex items-center gap-1"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            data-testid={`node-live-preview-toggle-${nodeId}`}
            disabled={readOnlyByAi}
            onClick={handleToggleLivePreview}
            title={isLiveActive ? t('livePreview.stopInNode') : t('livePreview.playInNode')}
            aria-label={isLiveActive ? t('livePreview.stopInNode') : t('livePreview.playInNode')}
            className={`grid h-6 w-6 place-items-center rounded-full border shadow-sm backdrop-blur-md transition disabled:pointer-events-none disabled:opacity-40 ${
              isLiveActive
                ? 'border-[#d97757]/80 bg-[#d97757] text-[#111110] hover:bg-[#e5896a]'
                : 'border-white/18 bg-black/65 text-white/90 hover:border-[#d97757]/70 hover:bg-black/85 hover:text-white'
            }`}
          >
            {isLiveActive ? (
              <Square size={10} strokeWidth={ICON_STROKE_WIDTH} fill="currentColor" />
            ) : (
              <Play size={10} strokeWidth={ICON_STROKE_WIDTH} fill="currentColor" />
            )}
          </button>

          <button
            type="button"
            data-testid={`node-fullscreen-preview-${nodeId}`}
            onClick={handleFullscreenPreview}
            title={t('livePreview.playFullscreenFromHere')}
            aria-label={t('livePreview.playFullscreenFromHere')}
            className="grid h-6 w-6 place-items-center rounded-full border border-white/18 bg-black/65 text-white/90 shadow-sm backdrop-blur-md transition hover:border-[#d97757]/70 hover:bg-black/85 hover:text-white"
          >
            <Maximize2 size={10} strokeWidth={ICON_STROKE_WIDTH} />
          </button>
        </div>

        <div className="flex h-8 items-center justify-between gap-2 rounded-b-[8px] border-t border-white/[0.07] bg-[#191918] px-2.5">
          <span className="min-w-0 truncate text-[11px] font-medium text-openfmv-sub">{mediaSummary}</span>
          {timelineSummary.interactionClips.length > 0 && (
            <span className="shrink-0 text-[10px] font-semibold text-openfmv-muted">
              {t('nodePreview.interactionCount', { count: timelineSummary.interactionClips.length })}
            </span>
          )}
        </div>
      </div>

      {activeUnlinkedNotice && (
        <div
          data-testid={`node-unlinked-notice-${nodeId}`}
          className="rounded-[7px] border border-[#d97757]/55 bg-[#d97757]/12 px-2.5 py-2 text-[11px] leading-4 text-[#f6c4b1]"
        >
          <div className="flex items-center gap-1.5 font-semibold text-[#ffd6c7]">
            <AlertCircle size={12} strokeWidth={ICON_STROKE_WIDTH} className="shrink-0 text-[#d97757]" />
            <span className="truncate">{t('livePreview.unlinkedTriggered', { label: activeUnlinkedNotice.label })}</span>
          </div>
          <div className="mt-0.5 text-[10px] text-[#f6c4b1]/80">{t('livePreview.dragHandleHint')}</div>
        </div>
      )}

      <div className="border-t border-white/[0.07] pt-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-openfmv-muted">
            <ListTree size={12} strokeWidth={ICON_STROKE_WIDTH} />
            {t('nodePreview.outputs')}
          </div>
          {outputRows.length > 0 && (
            <span className="rounded-[5px] bg-[#262523] px-1.5 py-0.5 text-[10px] font-semibold text-openfmv-sub">{outputRows.length}</span>
          )}
        </div>

        {outputRows.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            {outputRows.map((row) => {
              const isPulsingRow = Boolean(
                pulsingHandle &&
                pulsingHandle.nodeId === nodeId &&
                pulsingHandle.handleId === row.handleId
              );
              return (
                <div
                  key={row.key}
                  data-output-handle-id={row.handleId ?? undefined}
                  data-output-pulsing={isPulsingRow ? 'true' : 'false'}
                  className={`group/output relative flex h-8 items-center gap-2 rounded-[7px] border px-2.5 transition ${
                    isPulsingRow
                      ? 'border-[#d97757] bg-[#d97757]/15 shadow-[0_0_12px_rgba(217,119,87,0.3)]'
                      : 'border-white/[0.07] bg-[#191918] hover:border-white/[0.15] hover:bg-[#262523]'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-openfmv-text">{row.label}</span>
                  <ArrowRight size={12} strokeWidth={ICON_STROKE_WIDTH} className="shrink-0 text-openfmv-muted" />
                  <span className={`max-w-[105px] shrink-0 truncate text-right text-xs font-medium ${row.unlinked ? 'text-openfmv-muted' : 'text-[#d97757]'}`}>
                    {row.targetLabel}
                  </span>
                  <div className="absolute right-[-30px] top-1/2 -translate-y-1/2">
                    <OutputHandle row={row} />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex h-8 items-center gap-2 rounded-[7px] border border-white/[0.07] bg-[#191918] px-2.5 text-xs text-openfmv-muted">
            <GitBranch size={13} strokeWidth={ICON_STROKE_WIDTH} />
            {data.type === 'end' ? t('nodePreview.endState') : t('nodePreview.noOutputs')}
          </div>
        )}
      </div>
    </div>
  );
};

export default EditorNodeCardBody;
