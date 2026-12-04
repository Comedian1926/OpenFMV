'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Magnet,
  Maximize2,
  MousePointer2,
  Redo2,
  Scissors,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import EditorAiPanel from '@/app/_components/ai/EditorAiPanel';
import TopBar from '@/app/_components/editor/TopBar';
import {
  ensureNodeTimeline,
  getClipEndTime,
  getFitTimelineZoom,
  importAssetFile,
  TimelineClipboardItem,
  timelineSliderToZoom,
  timelineZoomToSlider,
  useProjectStore,
} from '@/app/_core';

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
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false);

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
    activeTool,
    snapEnabled,
    selectedClipIds,
  } = useTimelineView(
    useShallow((state) => ({
      zoom: state.zoom,
      activeTool: state.activeTool,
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

  const handleSplitAtPlayhead = useCallback(() => {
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

    useProjectStore.getState().dispatch({
      type: 'timeline.splitClips',
      payload: { nodeId: activeNodeId, clipIds: targetIds, time: playheadTime },
    });
  }, [activeNodeId, readOnlyByAi, timeline.tracks]);

  const handleDeleteSelected = useCallback((ripple = false) => {
    if (!activeNodeId || readOnlyByAi) return;
    const currentSelected = useTimelineView.getState().selectedClipIds;
    if (currentSelected.length === 0) return;
    useProjectStore.getState().dispatch({
      type: ripple ? 'timeline.removeClipsRipple' : 'timeline.removeClips',
      payload: { nodeId: activeNodeId, clipIds: currentSelected },
    });
    useTimelineView.getState().clearSelection();
  }, [activeNodeId, readOnlyByAi]);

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
        handleSplitAtPlayhead();
        return;
      }

      if ((event.key === 'Delete' || event.key === 'Backspace') && !mod && !event.altKey) {
        if (useTimelineView.getState().selectedClipIds.length > 0) {
          event.preventDefault();
          handleDeleteSelected(event.shiftKey);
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
  ]);

  if (!activeNode || !activeNodeId) {
    return (
      <main className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#050609] text-white">
        {!hideTopBar && (
          <TopBar
            isAiPanelOpen={isAiPanelOpen}
            onToggleAiPanel={() => setIsAiPanelOpen((value) => !value)}
          />
        )}
        <div className={`flex flex-1 items-center justify-center ${hideTopBar ? '' : 'pt-14'}`}>
          <div className="rounded-xl border border-white/10 bg-[#0d1017] px-6 py-5 text-center">
            <h2 className="text-sm font-semibold text-white">No nodes available</h2>
            <p className="mt-1 text-xs text-openfmv-muted">Create a node in Blueprint Editor to edit its timeline.</p>
          </div>
        </div>
        <EditorAiPanel isOpen={isAiPanelOpen} onClose={() => setIsAiPanelOpen(false)} />
      </main>
    );
  }

  const sliderValue = timelineZoomToSlider(zoom);

  return (
    <main
      data-testid="timeline-workspace"
      className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#050609] text-white"
    >
      {!hideTopBar && (
        <TopBar
          isAiPanelOpen={isAiPanelOpen}
          onToggleAiPanel={() => setIsAiPanelOpen((value) => !value)}
        />
      )}

      <div className={`flex min-h-0 flex-1 flex-col ${hideTopBar ? '' : 'pt-14'}`}>
        <div className="flex min-h-0 flex-1">
          <AssetBin
            nodeId={activeNodeId}
            nodes={nodes}
            assets={assets}
            timeline={timeline}
            readOnly={readOnlyByAi}
          />

          <PreviewStage
            nodeId={activeNodeId}
            timeline={timeline}
            readOnly={readOnlyByAi}
          />

          <ClipInspector
            nodeId={activeNodeId}
            timeline={timeline}
            readOnly={readOnlyByAi}
          />
        </div>

        <section className="flex h-[300px] shrink-0 flex-col border-t border-white/10 bg-[#0a0c12]">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/10 bg-[#0d1017] px-3">
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Select tool"
                title="Select tool"
                onClick={() => useTimelineView.getState().setActiveTool('select')}
                className={`grid h-7 w-7 place-items-center rounded transition ${
                  activeTool === 'select' ? 'bg-openfmv-accent/25 text-openfmv-accent' : 'text-openfmv-sub hover:bg-white/10 hover:text-white'
                }`}
              >
                <MousePointer2 size={14} />
              </button>
              <button
                type="button"
                aria-label="Split tool"
                title="Split tool (click clip to split)"
                onClick={() => useTimelineView.getState().setActiveTool(activeTool === 'split' ? 'select' : 'split')}
                className={`grid h-7 w-7 place-items-center rounded transition ${
                  activeTool === 'split' ? 'bg-openfmv-accent/25 text-openfmv-accent' : 'text-openfmv-sub hover:bg-white/10 hover:text-white'
                }`}
              >
                <Scissors size={14} />
              </button>

              <div className="mx-1 h-4 w-px bg-white/10" />

              <button
                type="button"
                data-testid="toolbar-split"
                disabled={readOnlyByAi}
                onClick={handleSplitAtPlayhead}
                title="Split at playhead (S / Ctrl+B)"
                className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-openfmv-sub transition hover:bg-white/10 hover:text-white disabled:opacity-40"
              >
                <Scissors size={12} />
                Split
              </button>

              <button
                type="button"
                data-testid="toolbar-delete"
                disabled={readOnlyByAi || selectedClipIds.length === 0}
                onClick={() => handleDeleteSelected(false)}
                title="Delete selected clips (Delete)"
                className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-openfmv-sub transition hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-40"
              >
                <Trash2 size={12} />
                Delete
              </button>

              <button
                type="button"
                data-testid="toolbar-bookmark"
                disabled={readOnlyByAi}
                onClick={handleToggleBookmark}
                title="Toggle bookmark at playhead (M)"
                className="grid h-7 w-7 place-items-center rounded text-openfmv-sub transition hover:bg-white/10 hover:text-amber-300 disabled:opacity-40"
              >
                <Bookmark size={13} />
              </button>

              <button
                type="button"
                data-testid="toolbar-snap"
                aria-pressed={snapEnabled}
                onClick={() => useTimelineView.getState().toggleSnap()}
                title="Toggle snapping"
                className={`grid h-7 w-7 place-items-center rounded transition ${
                  snapEnabled ? 'bg-cyan-500/20 text-cyan-300' : 'text-openfmv-muted hover:bg-white/10 hover:text-white'
                }`}
              >
                <Magnet size={13} />
              </button>

              <div className="mx-1 h-4 w-px bg-white/10" />

              <button
                type="button"
                data-testid="toolbar-undo"
                disabled={!canUndo}
                onClick={() => useProjectStore.getState().undo()}
                title="Undo (Ctrl+Z)"
                className="grid h-7 w-7 place-items-center rounded text-openfmv-sub transition hover:bg-white/10 hover:text-white disabled:opacity-35"
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                data-testid="toolbar-redo"
                disabled={!canRedo}
                onClick={() => useProjectStore.getState().redo()}
                title="Redo (Ctrl+Y)"
                className="grid h-7 w-7 place-items-center rounded text-openfmv-sub transition hover:bg-white/10 hover:text-white disabled:opacity-35"
              >
                <Redo2 size={14} />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => useTimelineView.getState().setZoom(zoom * 0.8)}
                className="grid h-7 w-7 place-items-center rounded text-openfmv-sub hover:bg-white/10 hover:text-white"
              >
                <ZoomOut size={13} />
              </button>
              <input
                type="range"
                aria-label="Timeline zoom"
                min={0}
                max={1}
                step={0.02}
                value={sliderValue}
                onChange={(event) => useTimelineView.getState().setZoom(timelineSliderToZoom(Number(event.target.value)))}
                className="w-24 accent-openfmv-accent"
              />
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => useTimelineView.getState().setZoom(zoom * 1.25)}
                className="grid h-7 w-7 place-items-center rounded text-openfmv-sub hover:bg-white/10 hover:text-white"
              >
                <ZoomIn size={13} />
              </button>
              <button
                type="button"
                aria-label="Fit timeline"
                title="Fit timeline"
                onClick={() => {
                  const fitZoom = getFitTimelineZoom({
                    duration: timeline.duration,
                    viewportWidth: typeof window !== 'undefined' ? Math.max(400, window.innerWidth - 260) : 960,
                  });
                  useTimelineView.getState().setZoom(fitZoom);
                }}
                className="grid h-7 w-7 place-items-center rounded text-openfmv-sub hover:bg-white/10 hover:text-white"
              >
                <Maximize2 size={12} />
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 overflow-hidden">
            <TrackHeaders
              nodeId={activeNodeId}
              tracks={timeline.tracks}
              readOnly={readOnlyByAi}
            />
            <TrackArea
              nodeId={activeNodeId}
              timeline={timeline}
              readOnly={readOnlyByAi}
            />
          </div>
        </section>
      </div>
      <EditorAiPanel isOpen={isAiPanelOpen} onClose={() => setIsAiPanelOpen(false)} />
    </main>
  );
};

export default TimelineWorkspace;
