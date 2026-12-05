'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import {
  AlignLeft,
  AlignRight,
  Bookmark,
  ChevronsRight,
  Copy,
  Eye,
  EyeOff,
  GitBranch,
  Layers,
  Link2,
  Magnet,
  Maximize2,
  Music2,
  Redo2,
  Scissors,
  Snowflake,
  Trash2,
  Undo2,
  Unlink2,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import AgentWorkspaceAura from '@/app/_components/ai/AgentWorkspaceAura';
import AssetPicker from '@/app/_components/editor/AssetPicker';
import { PickerAsset } from '@/app/_components/editor/canvas/assetBinding';
import TopBar from '@/app/_components/editor/TopBar';
import PlayerOverlay from '@/app/_components/player/PlayerOverlay';
import {
  canTimelineClipHaveAudio,
  canToggleTimelineSourceAudio,
  ensureNodeTimeline,
  findTimelineClip,
  getClipEndTime,
  getFitTimelineZoom,
  importAssetFile,
  isTimelineSourceAudioSeparated,
  SplitTimelineRetainSide,
  TimelineClipboardItem,
  TimelineMediaClipType,
  timelineSliderToZoom,
  timelineZoomToSlider,
  useProjectStore,
} from '@/app/_core';
import { getLocalizedPath } from '@/app/_utils/localePaths';

import AssetBin, { createMediaClipFromTimelineAsset, getMediaFilesFromClipboardData } from './AssetBin';
import ClipInspector from './ClipInspector';
import PreviewStage from './PreviewStage';
import TrackArea from './TrackArea';
import TrackHeaders from './TrackHeaders';
import { usePlayback, usePlaybackTicker } from './usePlayback';
import { useTimelineView } from './useTimelineView';

export interface TimelineWorkspaceProps {
  hideTopBar?: boolean;
  initialProjectId?: string | null;
  initialNodeId?: string | null;
}

interface MediaClipRequest {
  nodeId: string;
  trackId: string;
  startTime: number;
}

const isTextEditingTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  const tagName = target.tagName.toLowerCase();
  return target.isContentEditable || tagName === 'input' || tagName === 'textarea' || tagName === 'select';
};

export const TimelineWorkspace: React.FC<TimelineWorkspaceProps> = ({
  hideTopBar = false,
  initialProjectId,
  initialNodeId,
}) => {
  const locale = useLocale();
  const t = useTranslations('nodeTimeline');
  const assetsT = useTranslations('assets');
  const [rippleEnabled, setRippleEnabled] = useState(false);
  const [assetRequest, setAssetRequest] = useState<MediaClipRequest | null>(null);
  const trackHeadersScrollRef = useRef<HTMLDivElement>(null);
  const trackAreaScrollRef = useRef<HTMLDivElement>(null);
  const syncingScrollRef = useRef(false);

  const {
    project,
    selectedNodeId,
    readOnlyByAi,
    canUndo,
    canRedo,
  } = useProjectStore(
    useShallow((state) => ({
      project: state.project,
      selectedNodeId: state.selectedNodeId,
      readOnlyByAi: state.readOnlyByAi,
      canUndo: state.past.length > 0 && !state.readOnlyByAi,
      canRedo: state.future.length > 0 && !state.readOnlyByAi,
    }))
  );

  const {
    zoom,
    snapEnabled,
    selectedClipIds,
  } = useTimelineView(
    useShallow((state) => ({
      zoom: state.zoom,
      snapEnabled: state.snapEnabled,
      selectedClipIds: state.selectedClipIds,
    }))
  );

  useEffect(() => {
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const projectId = initialProjectId ?? params?.get('id') ?? null;
    const nodeIdFromQuery = initialNodeId ?? params?.get('nodeId') ?? null;

    const store = useProjectStore.getState();
    if (projectId) {
      if (store.project?.id !== projectId) {
        void store.loadProject(projectId);
      }
    } else if (!store.project) {
      void store.loadProject(null);
    }

    if (nodeIdFromQuery) {
      store.setSelectedNodeId(nodeIdFromQuery);
    }
  }, [initialNodeId, initialProjectId]);

  const nodes = useMemo(() => project?.graphData.nodes ?? [], [project?.graphData.nodes]);
  const edges = useMemo(() => project?.graphData.edges ?? [], [project?.graphData.edges]);
  const assets = useMemo(() => project?.assets ?? [], [project?.assets]);

  const activeNode = useMemo(() => {
    if (nodes.length === 0) return null;
    if (selectedNodeId) {
      const matched = nodes.find((node) => node.id === selectedNodeId);
      if (matched) return matched;
    }
    return nodes.find((node) => node.type === 'scene') ?? nodes[0];
  }, [nodes, selectedNodeId]);

  useEffect(() => {
    if (activeNode && selectedNodeId !== activeNode.id) {
      useProjectStore.getState().setSelectedNodeId(activeNode.id);
    }
  }, [activeNode, selectedNodeId]);

  const activeNodeId = activeNode?.id ?? null;
  const timeline = useMemo(
    () => ensureNodeTimeline(activeNode?.data.timeline),
    [activeNode?.data.timeline]
  );

  useEffect(() => {
    usePlayback.getState().setDuration(timeline.duration);
  }, [timeline.duration]);

  usePlaybackTicker(timeline);

  const selectedClipRefs = useMemo(() => {
    return selectedClipIds
      .map((clipId) => findTimelineClip(timeline, clipId))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [selectedClipIds, timeline]);

  const editableSelectedRefs = useMemo(
    () => selectedClipRefs.filter((ref) => !ref.track.locked),
    [selectedClipRefs]
  );
  const editableSelectedIds = useMemo(
    () => editableSelectedRefs.map((ref) => ref.clip.id),
    [editableSelectedRefs]
  );
  const primaryClipRef = selectedClipRefs[0] ?? null;
  const primaryClip = primaryClipRef?.clip ?? null;

  const hasLinkedEditableClip = editableSelectedRefs.some((ref) => Boolean(ref.clip.linkGroupId));
  const canToggleClipLink = !readOnlyByAi && (hasLinkedEditableClip || editableSelectedIds.length >= 2);
  const hasHiddenEditableClip = editableSelectedRefs.some((ref) => ref.clip.hidden);
  const audibleEditableIds = editableSelectedRefs
    .filter((ref) => canTimelineClipHaveAudio(ref.clip))
    .map((ref) => ref.clip.id);
  const hasMutedEditableClip = editableSelectedRefs.some(
    (ref) => canTimelineClipHaveAudio(ref.clip) && ref.clip.muted
  );
  const canToggleSourceAudio = !readOnlyByAi
    && Boolean(primaryClipRef && !primaryClipRef.track.locked && canToggleTimelineSourceAudio(primaryClip));
  const isSourceAudioSeparated = Boolean(primaryClip && isTimelineSourceAudioSeparated(primaryClip));
  const canFreezePrimary = !readOnlyByAi
    && Boolean(primaryClipRef && !primaryClipRef.track.locked && primaryClip?.type === 'video');

  const handleSplitAtPlayhead = useCallback((retainSide: SplitTimelineRetainSide = 'both') => {
    if (!activeNodeId || readOnlyByAi) return;
    const playheadTime = usePlayback.getState().playheadTime;
    const currentSelected = useTimelineView.getState().selectedClipIds;

    let targetIds = currentSelected;
    if (targetIds.length === 0) {
      targetIds = timeline.tracks
        .filter((track) => !track.locked)
        .flatMap((track) => track.clips)
        .filter((clip) => playheadTime > clip.startTime && playheadTime < getClipEndTime(clip))
        .map((clip) => clip.id);
    }

    if (targetIds.length === 0) return;

    if (retainSide === 'both') {
      useProjectStore.getState().dispatch({
        type: 'timeline.splitClips',
        payload: { nodeId: activeNodeId, clipIds: targetIds, time: playheadTime },
      });
      return;
    }

    for (const clipId of targetIds) {
      useProjectStore.getState().dispatch({
        type: 'timeline.splitClip',
        payload: { nodeId: activeNodeId, clipId, time: playheadTime, retainSide },
      });
    }
  }, [activeNodeId, readOnlyByAi, timeline.tracks]);

  const handleDeleteSelected = useCallback((ripple = rippleEnabled) => {
    if (!activeNodeId || readOnlyByAi) return;
    const currentSelected = useTimelineView.getState().selectedClipIds;
    if (currentSelected.length === 0) return;
    useProjectStore.getState().dispatch({
      type: ripple ? 'timeline.removeClipsRipple' : 'timeline.removeClips',
      payload: { nodeId: activeNodeId, clipIds: currentSelected },
    });
    useTimelineView.getState().clearSelection();
  }, [activeNodeId, readOnlyByAi, rippleEnabled]);

  const handleDuplicateSelected = useCallback(() => {
    if (!activeNodeId || readOnlyByAi) return;
    if (editableSelectedIds.length === 0) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.duplicateClips',
      payload: { nodeId: activeNodeId, clipIds: editableSelectedIds },
    });
  }, [activeNodeId, editableSelectedIds, readOnlyByAi]);

  const handleToggleLinkSelected = useCallback(() => {
    if (!activeNodeId || readOnlyByAi || !canToggleClipLink) return;
    useProjectStore.getState().dispatch({
      type: hasLinkedEditableClip ? 'timeline.unlinkClips' : 'timeline.linkClips',
      payload: { nodeId: activeNodeId, clipIds: editableSelectedIds },
    });
  }, [activeNodeId, canToggleClipLink, editableSelectedIds, hasLinkedEditableClip, readOnlyByAi]);

  const handleToggleHiddenSelected = useCallback(() => {
    if (!activeNodeId || readOnlyByAi || editableSelectedIds.length === 0) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.setClipsHidden',
      payload: { nodeId: activeNodeId, clipIds: editableSelectedIds, hidden: !hasHiddenEditableClip },
    });
  }, [activeNodeId, editableSelectedIds, hasHiddenEditableClip, readOnlyByAi]);

  const handleToggleMutedSelected = useCallback(() => {
    if (!activeNodeId || readOnlyByAi || audibleEditableIds.length === 0) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.setClipsMuted',
      payload: { nodeId: activeNodeId, clipIds: audibleEditableIds, muted: !hasMutedEditableClip },
    });
  }, [activeNodeId, audibleEditableIds, hasMutedEditableClip, readOnlyByAi]);

  const handleToggleSourceAudio = useCallback(() => {
    if (!activeNodeId || !primaryClip || !canToggleSourceAudio) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.toggleSourceAudioSeparation',
      payload: { nodeId: activeNodeId, clipId: primaryClip.id },
    });
  }, [activeNodeId, canToggleSourceAudio, primaryClip]);

  const handleFreezePrimary = useCallback(() => {
    if (!activeNodeId || !primaryClip || !canFreezePrimary) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.freezeVideoFrame',
      payload: {
        nodeId: activeNodeId,
        clipId: primaryClip.id,
        time: usePlayback.getState().playheadTime,
      },
    });
  }, [activeNodeId, canFreezePrimary, primaryClip]);

  const handleToggleBookmark = useCallback(() => {
    if (!activeNodeId || readOnlyByAi) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.toggleBookmark',
      payload: { nodeId: activeNodeId, time: usePlayback.getState().playheadTime },
    });
  }, [activeNodeId, readOnlyByAi]);

  const handleCopySelected = useCallback(() => {
    const currentSelected = new Set(useTimelineView.getState().selectedClipIds);
    if (currentSelected.size === 0) return;

    const items: TimelineClipboardItem[] = [];
    for (const track of timeline.tracks) {
      for (const clip of track.clips) {
        if (currentSelected.has(clip.id)) {
          items.push({ clip: JSON.parse(JSON.stringify(clip)), trackId: track.id });
        }
      }
    }
    if (items.length > 0) {
      useTimelineView.getState().setClipboard(items);
    }
  }, [timeline.tracks]);

  const handlePasteClipboard = useCallback(() => {
    if (!activeNodeId || readOnlyByAi) return;
    const clipboard = useTimelineView.getState().clipboard;
    if (clipboard.length === 0) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.pasteClips',
      payload: {
        nodeId: activeNodeId,
        items: clipboard,
        startTime: usePlayback.getState().playheadTime,
      },
    });
  }, [activeNodeId, readOnlyByAi]);

  const handleRequestMediaClip = useCallback((trackId: string, startTime?: number) => {
    if (!activeNodeId || readOnlyByAi) return;
    setAssetRequest({
      nodeId: activeNodeId,
      trackId,
      startTime: startTime ?? usePlayback.getState().playheadTime,
    });
  }, [activeNodeId, readOnlyByAi]);

  const handleAssetPickerSelect = useCallback((asset: PickerAsset) => {
    if (!assetRequest || readOnlyByAi) {
      setAssetRequest(null);
      return;
    }
    if (asset.type !== 'image' && asset.type !== 'video' && asset.type !== 'audio') {
      alert(assetsT('audioCannotBind'));
      setAssetRequest(null);
      return;
    }
    const clip = createMediaClipFromTimelineAsset({
      type: asset.type as TimelineMediaClipType,
      src: asset.url,
      name: asset.prompt || asset.url,
      assetId: asset.id,
      startTime: assetRequest.startTime,
      metadata: asset.metadata,
    });
    useProjectStore.getState().dispatch({
      type: 'timeline.addClip',
      payload: {
        nodeId: assetRequest.nodeId,
        clip,
        trackId: assetRequest.trackId,
      },
    });
    useTimelineView.getState().selectClips([clip.id]);
    setAssetRequest(null);
  }, [assetRequest, assetsT, readOnlyByAi]);

  const handleTrackAreaElementChange = useCallback((element: HTMLDivElement | null) => {
    trackAreaScrollRef.current = element;
  }, []);

  const handleTrackHeadersScroll = useCallback((scrollTop: number) => {
    if (syncingScrollRef.current) return;
    syncingScrollRef.current = true;
    if (trackAreaScrollRef.current) {
      trackAreaScrollRef.current.scrollTop = scrollTop;
    }
    syncingScrollRef.current = false;
  }, []);

  const handleTrackAreaVerticalScroll = useCallback((scrollTop: number) => {
    if (syncingScrollRef.current) return;
    syncingScrollRef.current = true;
    if (trackHeadersScrollRef.current) {
      trackHeadersScrollRef.current.scrollTop = scrollTop;
    }
    syncingScrollRef.current = false;
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isTextEditingTarget(event.target)) return;

      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;

      if (event.code === 'Space' && !mod && !event.altKey) {
        event.preventDefault();
        usePlayback.getState().togglePlay();
        return;
      }

      if (useProjectStore.getState().readOnlyByAi) return;

      if (mod && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          useProjectStore.getState().redo();
        } else {
          useProjectStore.getState().undo();
        }
        return;
      }

      if (mod && key === 'y') {
        event.preventDefault();
        useProjectStore.getState().redo();
        return;
      }

      if (mod && key === 'c') {
        if (useTimelineView.getState().selectedClipIds.length > 0) {
          event.preventDefault();
          handleCopySelected();
        }
        return;
      }

      if (mod && key === 'v') {
        if (useTimelineView.getState().clipboard.length > 0) {
          event.preventDefault();
          handlePasteClipboard();
        }
        return;
      }

      if ((mod && key === 'b') || (!mod && !event.altKey && !event.shiftKey && key === 's')) {
        event.preventDefault();
        handleSplitAtPlayhead('both');
        return;
      }

      if ((event.key === 'Delete' || event.key === 'Backspace') && !mod && !event.altKey) {
        if (useTimelineView.getState().selectedClipIds.length > 0) {
          event.preventDefault();
          handleDeleteSelected(event.shiftKey || rippleEnabled);
        }
        return;
      }

      if (!mod && !event.altKey && !event.shiftKey && key === 'm') {
        event.preventDefault();
        handleToggleBookmark();
      }
    };

    const handlePasteFiles = (event: ClipboardEvent) => {
      if (!activeNodeId || useProjectStore.getState().readOnlyByAi) return;
      if (isTextEditingTarget(event.target)) return;
      const files = getMediaFilesFromClipboardData(event.clipboardData);
      if (files.length === 0) return;

      event.preventDefault();
      void (async () => {
        try {
          let cursorTime = usePlayback.getState().playheadTime;
          for (const file of files) {
            const asset = await importAssetFile(file);
            useProjectStore.getState().dispatch({
              type: 'assets.add',
              payload: { assets: asset },
            });
            if (asset.type === 'video' || asset.type === 'image' || asset.type === 'audio') {
              const clip = createMediaClipFromTimelineAsset({
                type: asset.type,
                src: asset.relativePath || asset.path,
                name: asset.name,
                assetId: asset.id,
                startTime: cursorTime,
                metadata: asset.metadata,
              });
              useProjectStore.getState().dispatch({
                type: 'timeline.addClip',
                payload: { nodeId: activeNodeId, clip },
              });
              cursorTime += clip.duration;
            }
          }
        } catch (error) {
          console.error('Failed to paste media files:', error);
        }
      })();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('paste', handlePasteFiles);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('paste', handlePasteFiles);
    };
  }, [
    activeNodeId,
    handleCopySelected,
    handleDeleteSelected,
    handlePasteClipboard,
    handleSplitAtPlayhead,
    handleToggleBookmark,
    rippleEnabled,
  ]);

  const blueprintHref = getLocalizedPath(
    locale,
    project?.id ? `/editor?id=${encodeURIComponent(project.id)}` : '/editor'
  );

  if (!activeNode || !activeNodeId) {
    return (
      <main
        data-testid="timeline-workspace"
        className="relative h-full w-full overflow-hidden bg-[#141413] text-white"
      >
        {!hideTopBar && <TopBar />}
        {!hideTopBar && <AgentWorkspaceAura />}
        <div className="flex h-full items-center justify-center p-8 text-white">
          <div className="max-w-sm text-center">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-openfmv-card border border-white/[0.08] bg-white/[0.06] text-openfmv-muted">
              <Layers size={26} strokeWidth={1.75} />
            </div>
            <h2 className="mt-5 text-xl font-semibold">{t('empty.noNodesTitle')}</h2>
            <p className="mt-2 text-sm leading-6 text-openfmv-muted">{t('empty.noNodesDescription')}</p>
            <Link
              href={blueprintHref}
              className="mt-5 inline-flex h-openfmv-control items-center gap-2 rounded-openfmv-control bg-white/[0.10] px-4 text-sm font-semibold text-white transition hover:bg-white/[0.15]"
            >
              <GitBranch size={15} strokeWidth={1.75} />
              {t('empty.blueprint')}
            </Link>
          </div>
        </div>
        <PlayerOverlay />
      </main>
    );
  }

  const activeNodeTitle = activeNode.data.type === 'scene'
    ? (activeNode.data.title || t('fallback.story'))
    : activeNode.type === 'start'
      ? (activeNode.data.title || activeNode.data.label || t('fallback.start'))
      : activeNode.type === 'end'
        ? (activeNode.data.title || activeNode.data.label || t('fallback.end'))
        : (activeNode.data.title || activeNode.data.label || activeNode.type);

  const sliderValue = timelineZoomToSlider(zoom);

  const toolbarActions: Array<{
    key: string;
    testId?: string;
    icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
    label: string;
    onClick: () => void;
    disabled?: boolean;
    active?: boolean;
  }> = [
    {
      key: 'undo',
      testId: 'toolbar-undo',
      icon: Undo2,
      label: t('timeline.toolbar.undo'),
      onClick: () => useProjectStore.getState().undo(),
      disabled: !canUndo,
    },
    {
      key: 'redo',
      testId: 'toolbar-redo',
      icon: Redo2,
      label: t('timeline.toolbar.redo'),
      onClick: () => useProjectStore.getState().redo(),
      disabled: !canRedo,
    },
    {
      key: 'split',
      testId: 'toolbar-split',
      icon: Scissors,
      label: t('timeline.toolbar.split'),
      onClick: () => handleSplitAtPlayhead('both'),
      disabled: readOnlyByAi,
    },
    {
      key: 'splitLeft',
      icon: AlignLeft,
      label: t('timeline.toolbar.splitLeft'),
      onClick: () => handleSplitAtPlayhead('right'),
      disabled: readOnlyByAi || editableSelectedIds.length === 0,
    },
    {
      key: 'splitRight',
      icon: AlignRight,
      label: t('timeline.toolbar.splitRight'),
      onClick: () => handleSplitAtPlayhead('left'),
      disabled: readOnlyByAi || editableSelectedIds.length === 0,
    },
    {
      key: 'sourceAudio',
      icon: Music2,
      label: isSourceAudioSeparated ? t('timeline.toolbar.recoverAudio') : t('timeline.toolbar.extractAudio'),
      onClick: handleToggleSourceAudio,
      disabled: !canToggleSourceAudio,
      active: isSourceAudioSeparated,
    },
    {
      key: 'link',
      icon: hasLinkedEditableClip ? Unlink2 : Link2,
      label: hasLinkedEditableClip ? t('timeline.toolbar.unlink') : t('timeline.toolbar.link'),
      onClick: handleToggleLinkSelected,
      disabled: !canToggleClipLink,
      active: hasLinkedEditableClip,
    },
    {
      key: 'visibility',
      icon: hasHiddenEditableClip ? Eye : EyeOff,
      label: hasHiddenEditableClip ? t('timeline.toolbar.showClips') : t('timeline.toolbar.hideClips'),
      onClick: handleToggleHiddenSelected,
      disabled: readOnlyByAi || editableSelectedIds.length === 0,
      active: hasHiddenEditableClip,
    },
    {
      key: 'mute',
      icon: hasMutedEditableClip ? Volume2 : VolumeX,
      label: hasMutedEditableClip ? t('timeline.toolbar.unmuteClips') : t('timeline.toolbar.muteClips'),
      onClick: handleToggleMutedSelected,
      disabled: readOnlyByAi || audibleEditableIds.length === 0,
      active: hasMutedEditableClip,
    },
    {
      key: 'duplicate',
      icon: Copy,
      label: t('timeline.toolbar.duplicate'),
      onClick: handleDuplicateSelected,
      disabled: readOnlyByAi || editableSelectedIds.length === 0,
    },
    {
      key: 'freeze',
      icon: Snowflake,
      label: t('timeline.toolbar.freeze'),
      onClick: handleFreezePrimary,
      disabled: !canFreezePrimary,
    },
    {
      key: 'delete',
      testId: 'toolbar-delete',
      icon: Trash2,
      label: t('actions.delete'),
      onClick: () => handleDeleteSelected(rippleEnabled),
      disabled: readOnlyByAi || selectedClipIds.length === 0,
    },
    {
      key: 'bookmark',
      testId: 'toolbar-bookmark',
      icon: Bookmark,
      label: t('timeline.toolbar.marker'),
      onClick: handleToggleBookmark,
      disabled: readOnlyByAi,
    },
  ];

  return (
    <main
      data-testid="timeline-workspace"
      className="relative h-full w-full overflow-hidden bg-[#141413] text-white"
    >
      {!hideTopBar && <TopBar />}
      {!hideTopBar && <AgentWorkspaceAura />}

      <div className={`flex h-full min-h-0 flex-col gap-[0.18rem] text-white ${hideTopBar ? 'pt-2' : 'pt-[58px]'}`}>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(220px,250px)_minmax(420px,1fr)_minmax(210px,250px)] gap-[0.19rem] px-3 min-[1180px]:grid-cols-[minmax(250px,330px)_minmax(520px,1fr)_minmax(230px,330px)] min-[1440px]:grid-cols-[minmax(320px,460px)_minmax(640px,1fr)_minmax(320px,400px)]">
          <AssetBin
            nodeId={activeNodeId}
            nodes={nodes}
            assets={assets}
            timeline={timeline}
            projectTitle={project?.title}
            readOnly={readOnlyByAi}
          />

          <PreviewStage
            nodeId={activeNodeId}
            timeline={timeline}
            nodeTitle={activeNodeTitle}
            readOnly={readOnlyByAi}
          />

          <ClipInspector
            nodeId={activeNodeId}
            timeline={timeline}
            nodes={nodes}
            edges={edges}
            readOnly={readOnlyByAi}
          />
        </div>

        <section className="mx-3 mb-3 h-[34vh] min-h-[260px] shrink-0 overflow-hidden rounded-openfmv-tool border border-white/[0.08] bg-[#191918] shadow-[0_18px_56px_rgba(0,0,0,0.26)]">
          <div className="relative flex h-openfmv-control items-center justify-between border-b border-white/[0.08] bg-[#1f1e1d] px-3">
            <div className="flex items-center gap-1 text-openfmv-sub">
              {toolbarActions.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-testid={item.testId}
                    disabled={item.disabled}
                    onClick={item.onClick}
                    title={item.label}
                    aria-label={item.label}
                    className={`grid h-openfmv-tool w-openfmv-tool place-items-center rounded-openfmv-tool transition hover:bg-white/[0.07] hover:text-white disabled:opacity-35 ${
                      item.active ? 'bg-[#d97757]/18 text-[#eb9f85]' : ''
                    }`}
                  >
                    <Icon size={15} strokeWidth={1.75} />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1 text-openfmv-sub">
              <button
                type="button"
                aria-pressed={rippleEnabled}
                onClick={() => setRippleEnabled((value) => !value)}
                title={rippleEnabled ? t('timeline.toolbar.disableRipple') : t('timeline.toolbar.enableRipple')}
                aria-label={rippleEnabled ? t('timeline.toolbar.disableRipple') : t('timeline.toolbar.enableRipple')}
                className={`grid h-openfmv-tool w-openfmv-tool place-items-center rounded-openfmv-tool transition hover:bg-white/[0.07] ${
                  rippleEnabled ? 'text-[#eb9f85]' : 'text-openfmv-muted'
                }`}
              >
                <ChevronsRight size={15} strokeWidth={1.75} />
              </button>

              <button
                type="button"
                data-testid="toolbar-snap"
                aria-pressed={snapEnabled}
                onClick={() => useTimelineView.getState().toggleSnap()}
                title={snapEnabled ? t('timeline.toolbar.disableSnap') : t('timeline.toolbar.enableSnap')}
                aria-label={snapEnabled ? t('timeline.toolbar.disableSnap') : t('timeline.toolbar.enableSnap')}
                className={`grid h-openfmv-tool w-openfmv-tool place-items-center rounded-openfmv-tool transition hover:bg-white/[0.07] ${
                  snapEnabled ? 'text-[#eb9f85]' : 'text-openfmv-muted'
                }`}
              >
                <Magnet size={15} strokeWidth={1.75} />
              </button>

              <button
                type="button"
                onClick={() => useTimelineView.getState().setZoom(zoom * 0.8)}
                title={t('timeline.zoomOut')}
                aria-label={t('timeline.zoomOut')}
                className="grid h-openfmv-tool w-openfmv-tool place-items-center rounded-openfmv-tool transition hover:bg-white/[0.08] hover:text-white"
              >
                <ZoomOut size={15} strokeWidth={1.75} />
              </button>

              <div className="relative h-8 w-24">
                <div className="pointer-events-none absolute left-0 right-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-[#d97757]" style={{ width: `${sliderValue * 100}%` }} />
                </div>
                <input
                  type="range"
                  min={0}
                  max={1000}
                  step={1}
                  value={Math.round(sliderValue * 1000)}
                  onChange={(event) => useTimelineView.getState().setZoom(timelineSliderToZoom(Number(event.target.value) / 1000))}
                  title={t('timeline.zoom')}
                  aria-label={t('timeline.zoom')}
                  className="absolute inset-0 h-8 w-full cursor-pointer appearance-none bg-transparent outline-none [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-white/60 [&::-moz-range-thumb]:bg-[#eb9f85] [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-transparent [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-transparent [&::-webkit-slider-thumb]:mt-[-5px] [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-white/60 [&::-webkit-slider-thumb]:bg-[#eb9f85]"
                />
              </div>

              <button
                type="button"
                onClick={() => useTimelineView.getState().setZoom(zoom * 1.25)}
                title={t('timeline.zoomIn')}
                aria-label={t('timeline.zoomIn')}
                className="grid h-openfmv-tool w-openfmv-tool place-items-center rounded-openfmv-tool transition hover:bg-white/[0.08] hover:text-white"
              >
                <ZoomIn size={15} strokeWidth={1.75} />
              </button>

              <button
                type="button"
                onClick={() => {
                  const viewportWidth = trackAreaScrollRef.current?.clientWidth
                    ?? (typeof window !== 'undefined' ? Math.max(400, window.innerWidth - 160) : 960);
                  const fitZoom = getFitTimelineZoom({
                    duration: timeline.duration,
                    viewportWidth,
                  });
                  useTimelineView.getState().setZoom(fitZoom);
                }}
                title={t('timeline.zoomFit')}
                aria-label={t('timeline.zoomFit')}
                className="grid h-openfmv-tool w-openfmv-tool place-items-center rounded-openfmv-tool transition hover:bg-white/[0.08] hover:text-white"
              >
                <Maximize2 size={15} strokeWidth={1.75} />
              </button>
            </div>
          </div>

          <div className="grid h-[calc(100%-40px)] grid-cols-[112px_minmax(0,1fr)]">
            <TrackHeaders
              nodeId={activeNodeId}
              tracks={timeline.tracks}
              readOnly={readOnlyByAi}
              scrollRef={trackHeadersScrollRef}
              onScroll={handleTrackHeadersScroll}
            />
            <TrackArea
              nodeId={activeNodeId}
              timeline={timeline}
              readOnly={readOnlyByAi}
              rippleEnabled={rippleEnabled}
              onScrollElementChange={handleTrackAreaElementChange}
              onVerticalScroll={handleTrackAreaVerticalScroll}
              onRequestMediaClip={handleRequestMediaClip}
            />
          </div>
        </section>
      </div>

      <AssetPicker
        isOpen={Boolean(assetRequest)}
        onClose={() => setAssetRequest(null)}
        onSelect={handleAssetPickerSelect}
        allowAudio
      />
      <PlayerOverlay />
    </main>
  );
};

export default TimelineWorkspace;
