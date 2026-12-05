'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  ChevronLeft,
  ChevronRight,
  Film,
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
import { usePlayback } from './usePlayback';
import { useTimelineView } from './useTimelineView';

export interface PreviewStageProps {
  nodeId: string;
  timeline: NodeTimeline;
  nodeTitle?: string;
  readOnly?: boolean;
}

const DEFAULT_PREVIEW_ASPECT_RATIO = 16 / 9;

const TRANSPORT_LABELS: Record<string, {
  skipStart: string;
  prevFrame: string;
  nextFrame: string;
  skipEnd: string;
  loop: string;
}> = {
  'zh-CN': {
    skipStart: '跳到开头',
    prevFrame: '上一帧',
    nextFrame: '下一帧',
    skipEnd: '跳到结尾',
    loop: '循环播放',
  },
  ja: {
    skipStart: '先頭へ移動',
    prevFrame: '前のフレーム',
    nextFrame: '次のフレーム',
    skipEnd: '末尾へ移動',
    loop: 'ループ再生',
  },
  ko: {
    skipStart: '처음으로 이동',
    prevFrame: '이전 프레임',
    nextFrame: '다음 프레임',
    skipEnd: '끝으로 이동',
    loop: '반복 재생',
  },
  en: {
    skipStart: 'Skip to start',
    prevFrame: 'Previous frame',
    nextFrame: 'Next frame',
    skipEnd: 'Skip to end',
    loop: 'Loop playback',
  },
};

const getFittedPreviewFrameSize = ({
  aspectRatio,
  viewportHeight,
  viewportWidth,
}: {
  aspectRatio: number;
  viewportHeight: number;
  viewportWidth: number;
}) => {
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return null;
  }

  const heightFromWidth = viewportWidth / aspectRatio;
  if (heightFromWidth <= viewportHeight) {
    return { width: viewportWidth, height: heightFromWidth };
  }

  return { width: viewportHeight * aspectRatio, height: viewportHeight };
};

export const PreviewStage: React.FC<PreviewStageProps> = ({
  nodeId,
  timeline,
  nodeTitle,
  readOnly = false,
}) => {
  const locale = useLocale();
  const t = useTranslations('nodeTimeline');
  const transportLabels = TRANSPORT_LABELS[locale] ?? TRANSPORT_LABELS.en;
  const previewViewportRef = useRef<HTMLDivElement>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number } | null>(null);

  const { playheadTime, isPlaying, duration, loop } = usePlayback(
    useShallow((state) => ({
      playheadTime: state.playheadTime,
      isPlaying: state.isPlaying,
      duration: state.duration,
      loop: state.loop,
    }))
  );
  const selectedClipIds = useTimelineView((state) => state.selectedClipIds);

  useEffect(() => {
    const viewport = previewViewportRef.current;
    if (!viewport) return;

    const updateSize = () => {
      const rect = viewport.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    };

    updateSize();
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        setViewportSize({ width, height });
      }
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  const previewFrameSize = useMemo(() => {
    if (!viewportSize) return null;
    return getFittedPreviewFrameSize({
      aspectRatio: DEFAULT_PREVIEW_ASPECT_RATIO,
      viewportWidth: viewportSize.width,
      viewportHeight: viewportSize.height,
    });
  }, [viewportSize]);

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

  return (
    <section
      data-testid="timeline-preview-stage"
      className="min-h-0 overflow-hidden rounded-openfmv-tool border border-white/[0.08] bg-[#18181b] shadow-[0_18px_56px_rgba(0,0,0,0.30)]"
    >
      <div className="flex size-full min-h-0 min-w-0 flex-col">
        <div className="flex min-h-0 min-w-0 flex-1 p-2 pb-0">
          <div
            ref={previewViewportRef}
            className="relative flex size-full min-h-0 min-w-0 items-center justify-center overflow-visible"
          >
            <div
              data-node-preview-frame
              className="relative shrink-0 overflow-visible border border-white/15 bg-black shadow-[0_18px_52px_rgba(0,0,0,0.22)]"
              style={previewFrameSize ? {
                width: previewFrameSize.width,
                height: previewFrameSize.height,
              } : {
                aspectRatio: DEFAULT_PREVIEW_ASPECT_RATIO,
                maxHeight: '100%',
                maxWidth: '100%',
                width: '100%',
              }}
              onPointerDown={(event) => {
                if (event.target === event.currentTarget) {
                  useTimelineView.getState().clearSelection();
                }
              }}
            >
              <div className="absolute inset-0 overflow-hidden">
                <CompositorCanvasStage
                  visualLayers={visualLayers}
                  audioLayers={audioLayers}
                  timelineTime={playheadTime}
                  isPlaying={isPlaying}
                  placeholder={
                    <div className="grid h-full w-full place-items-center bg-[linear-gradient(135deg,#141418,#0a0a0c_62%,#121318)]">
                      <div className="text-center">
                        <Film size={32} strokeWidth={1.75} className="mx-auto text-openfmv-muted" />
                        <div className="mt-3 text-sm font-semibold text-openfmv-sub">
                          {t('preview.noVisualMedia')}
                        </div>
                      </div>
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
          </div>
        </div>

        <div className="grid h-openfmv-control shrink-0 grid-cols-[1fr_auto_1fr] items-center px-3">
          <div className="flex min-w-0 items-center font-mono text-xs">
            <span data-testid="preview-timecode" className="text-white">
              {playheadTime.toFixed(2)}
            </span>
            <span className="px-2 text-openfmv-muted">/</span>
            <span className="text-openfmv-muted">{duration.toFixed(2)}s</span>
          </div>

          <button
            type="button"
            onClick={() => usePlayback.getState().togglePlay()}
            aria-label={isPlaying ? t('actions.pause') : t('actions.play')}
            title={isPlaying ? t('actions.pause') : t('actions.play')}
            className={`grid h-openfmv-tool w-openfmv-tool place-items-center rounded-openfmv-pill transition hover:bg-white/[0.12] hover:text-white ${
              isPlaying ? 'bg-[#d97757]/20 text-[#eb9f85]' : 'text-openfmv-sub'
            }`}
          >
            {isPlaying ? (
              <Pause size={14} strokeWidth={1.75} fill="currentColor" />
            ) : (
              <Play size={14} strokeWidth={1.75} fill="currentColor" />
            )}
          </button>

          <div className="flex min-w-0 items-center justify-end gap-0.5 text-openfmv-sub">
            {nodeTitle && (
              <span className="mr-1.5 hidden min-w-0 truncate text-xs font-semibold text-openfmv-muted xl:inline">
                {nodeTitle}
              </span>
            )}
            <button
              type="button"
              aria-label={transportLabels.skipStart}
              title={transportLabels.skipStart}
              onClick={() => usePlayback.getState().seek(0)}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-white/[0.08] hover:text-white"
            >
              <SkipBack size={14} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label={transportLabels.prevFrame}
              title={transportLabels.prevFrame}
              onClick={() => usePlayback.getState().seek(playheadTime - TIMELINE_FRAME_STEP_SECONDS)}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-white/[0.08] hover:text-white"
            >
              <ChevronLeft size={14} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label={transportLabels.nextFrame}
              title={transportLabels.nextFrame}
              onClick={() => usePlayback.getState().seek(playheadTime + TIMELINE_FRAME_STEP_SECONDS)}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-white/[0.08] hover:text-white"
            >
              <ChevronRight size={14} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label={transportLabels.skipEnd}
              title={transportLabels.skipEnd}
              onClick={() => usePlayback.getState().seek(duration)}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-white/[0.08] hover:text-white"
            >
              <SkipForward size={14} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label={transportLabels.loop}
              title={transportLabels.loop}
              aria-pressed={loop}
              onClick={() => usePlayback.getState().setLoop(!loop)}
              className={`grid h-7 w-7 shrink-0 place-items-center rounded-openfmv-tool transition hover:bg-white/[0.08] ${
                loop ? 'bg-[#d97757]/20 text-[#eb9f85]' : 'text-openfmv-muted hover:text-white'
              }`}
            >
              <Repeat size={14} strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};

export default React.memo(PreviewStage);
