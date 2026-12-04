'use client';

import React, { useCallback, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import {
  NodeTimeline,
  OverlayRect,
  TIMELINE_FRAME_STEP_SECONDS,
  TimelineInteractionClip,
  useProjectStore,
} from '@/app/_core';
import { resolveTimelineCompositorLayers } from '@/app/_core/media-engine';

import CompositorCanvasStage from './CompositorCanvasStage';
import InteractionLayer from './InteractionLayer';
import { formatTimecode, usePlayback } from './usePlayback';
import { useTimelineView } from './useTimelineView';

export interface PreviewStageProps {
  nodeId: string;
  timeline: NodeTimeline;
  readOnly?: boolean;
}

type PreviewZoomMode = 'fit' | 'fill' | 'actual';

export const PreviewStage: React.FC<PreviewStageProps> = ({ nodeId, timeline, readOnly = false }) => {
  const { playheadTime, isPlaying, duration, loop } = usePlayback(
    useShallow((state) => ({
      playheadTime: state.playheadTime,
      isPlaying: state.isPlaying,
      duration: state.duration,
      loop: state.loop,
    }))
  );
  const selectedClipIds = useTimelineView((state) => state.selectedClipIds);
  const [zoomMode, setZoomMode] = useState<PreviewZoomMode>('fit');

  const { visualLayers, audioLayers, visibleInteractionClips } = useMemo(() => {
    const resolved = resolveTimelineCompositorLayers(timeline, playheadTime);
    const interactions: TimelineInteractionClip[] = [];

    for (const track of timeline.tracks) {
      if (track.hidden || track.type !== 'interaction') continue;
      for (const clip of track.clips) {
        if (clip.type === 'button') {
          interactions.push(clip);
        }
      }
    }

    return {
      visualLayers: resolved.visualLayers,
      audioLayers: resolved.audioLayers,
      visibleInteractionClips: interactions,
    };
  }, [playheadTime, timeline]);

  const handleSelectClip = useCallback((clipId: string, additive?: boolean) => {
    useTimelineView.getState().selectClips([clipId], additive);
  }, []);

  const handleCommitClipRect = useCallback((clipId: string, rect: OverlayRect) => {
    if (readOnly) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.updateClipRect',
      payload: { nodeId, clipId, rect },
    });
  }, [nodeId, readOnly]);

  const stageScaleClass = zoomMode === 'fill'
    ? 'h-full w-full'
    : zoomMode === 'actual'
      ? 'h-[360px] w-[640px]'
      : 'aspect-video max-h-full max-w-full w-full';

  return (
    <section
      data-testid="timeline-preview-stage"
      className="flex h-full min-h-0 flex-1 flex-col bg-[#080a0f]"
    >
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4">
        <div
          className={`relative overflow-hidden rounded-lg border border-white/10 bg-black shadow-[0_18px_50px_rgba(0,0,0,0.6)] ${stageScaleClass}`}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) {
              useTimelineView.getState().clearSelection();
            }
          }}
        >
          <CompositorCanvasStage
            visualLayers={visualLayers}
            audioLayers={audioLayers}
            timelineTime={playheadTime}
            isPlaying={isPlaying}
            placeholder={
              <div className="flex h-full w-full items-center justify-center bg-[radial-gradient(circle_at_50%_30%,rgba(249,115,22,0.12),transparent_48%),linear-gradient(135deg,#0f131b,#07090e)] text-xs text-openfmv-muted">
                No visual media at {formatTimecode(playheadTime)}
              </div>
            }
          />

          <InteractionLayer
            clips={visibleInteractionClips}
            timelineTime={playheadTime}
            mode="edit"
            paused={!isPlaying}
            selectedClipIds={selectedClipIds}
            onSelectClip={handleSelectClip}
            onCommitClipRect={handleCommitClipRect}
          />
        </div>
      </div>

      <div className="flex h-11 shrink-0 items-center justify-between border-t border-white/10 bg-[#0d1017] px-4">
        <div className="flex items-center gap-1 font-mono text-xs text-openfmv-sub">
          <span data-testid="preview-timecode" className="text-white">
            {formatTimecode(playheadTime)}
          </span>
          <span className="text-openfmv-muted">/</span>
          <span className="text-openfmv-muted">{formatTimecode(duration)}</span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Skip to start"
            title="Skip to start"
            onClick={() => usePlayback.getState().seek(0)}
            className="grid h-7 w-7 place-items-center rounded text-openfmv-sub transition hover:bg-white/10 hover:text-white"
          >
            <SkipBack size={14} />
          </button>
          <button
            type="button"
            aria-label="Previous frame"
            title="Previous frame"
            onClick={() => usePlayback.getState().seek(playheadTime - TIMELINE_FRAME_STEP_SECONDS)}
            className="grid h-7 w-7 place-items-center rounded text-openfmv-sub transition hover:bg-white/10 hover:text-white"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? 'Pause' : 'Play'}
            title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            onClick={() => usePlayback.getState().togglePlay()}
            className="grid h-8 w-8 place-items-center rounded-full bg-openfmv-accent text-white transition hover:bg-openfmv-accent-hover"
          >
            {isPlaying ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" className="ml-0.5" />}
          </button>
          <button
            type="button"
            aria-label="Next frame"
            title="Next frame"
            onClick={() => usePlayback.getState().seek(playheadTime + TIMELINE_FRAME_STEP_SECONDS)}
            className="grid h-7 w-7 place-items-center rounded text-openfmv-sub transition hover:bg-white/10 hover:text-white"
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            aria-label="Skip to end"
            title="Skip to end"
            onClick={() => usePlayback.getState().seek(duration)}
            className="grid h-7 w-7 place-items-center rounded text-openfmv-sub transition hover:bg-white/10 hover:text-white"
          >
            <SkipForward size={14} />
          </button>
          <button
            type="button"
            aria-label="Toggle loop"
            title="Loop playback"
            aria-pressed={loop}
            onClick={() => usePlayback.getState().setLoop(!loop)}
            className={`ml-1 grid h-7 w-7 place-items-center rounded transition ${loop ? 'bg-openfmv-accent/20 text-openfmv-accent' : 'text-openfmv-sub hover:bg-white/10 hover:text-white'}`}
          >
            <Repeat size={13} />
          </button>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] p-0.5 text-[11px]">
          {(['fit', 'fill', 'actual'] as const).map((modeOption) => (
            <button
              key={modeOption}
              type="button"
              onClick={() => setZoomMode(modeOption)}
              className={`rounded px-2 py-0.5 font-medium transition ${zoomMode === modeOption ? 'bg-white/15 text-white' : 'text-openfmv-muted hover:text-white'}`}
            >
              {modeOption === 'actual' ? '100%' : modeOption === 'fit' ? 'Fit' : 'Fill'}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};

export default React.memo(PreviewStage);
