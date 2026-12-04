'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  ColorGradingConfig,
  isTimelineClipActive,
  isVisualMediaClip,
  NodeTimeline,
  OverlayRect,
  resolveTimelineClipKeyframes,
  TIMELINE_FRAME_STEP_SECONDS,
  TimelineInteractionClip,
  TimelineMediaClip,
  useProjectStore,
} from '@/app/_core';
import { useResolvedMediaSrc } from '@/app/_hooks/useResolvedMediaSrc';

import InteractionLayer from './InteractionLayer';
import {
  formatTimecode,
  getTimelineMediaElementTime,
  getTimelineMediaPlaybackRate,
  hasTimelineMediaSourceEnded,
  usePlayback,
} from './usePlayback';
import { useTimelineView } from './useTimelineView';

export interface PreviewStageProps {
  nodeId: string;
  timeline: NodeTimeline;
  readOnly?: boolean;
}

type PreviewZoomMode = 'fit' | 'fill' | 'actual';

const buildColorGradingFilter = (grading?: ColorGradingConfig): string | undefined => {
  if (!grading) return undefined;
  const parts: string[] = [];
  if (grading.brightness !== 0) parts.push(`brightness(${(1 + grading.brightness).toFixed(3)})`);
  if (grading.contrast !== 0) parts.push(`contrast(${(1 + grading.contrast).toFixed(3)})`);
  if (grading.saturation !== 0) parts.push(`saturate(${(1 + grading.saturation).toFixed(3)})`);
  if (grading.temperature !== 0) {
    parts.push(`sepia(${Math.min(1, Math.abs(grading.temperature) * 0.4).toFixed(3)})`);
  }
  if (grading.tint !== 0) parts.push(`hue-rotate(${(grading.tint * 45).toFixed(1)}deg)`);
  if (grading.blur > 0) parts.push(`blur(${grading.blur.toFixed(1)}px)`);
  return parts.length > 0 ? parts.join(' ') : undefined;
};

interface StageMediaItemProps {
  clip: TimelineMediaClip;
  trackMuted: boolean;
  timelineTime: number;
  isPlaying: boolean;
}

const StageVisualClip = React.memo(function StageVisualClip({
  clip,
  trackMuted,
  timelineTime,
  isPlaying,
}: StageMediaItemProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const resolvedSrc = useResolvedMediaSrc(clip.src);
  const resolvedPoster = useResolvedMediaSrc(clip.poster);
  const resolved = resolveTimelineClipKeyframes(clip, timelineTime);
  const rect = resolved.rect ?? { x: 0, y: 0, width: 1, height: 1 };
  const targetTime = getTimelineMediaElementTime(resolved, timelineTime);
  const sourceEnded = hasTimelineMediaSourceEnded(resolved, timelineTime);
  const isFrozen = resolved.type === 'video' && Number.isFinite(Number(resolved.freezeFrameTime));
  const isMuted = trackMuted || resolved.muted || !resolved.sourceAudioEnabled;
  const effectiveVolume = Math.max(0, Math.min(1, resolved.volume));
  const playbackRate = getTimelineMediaPlaybackRate(resolved);
  const filter = buildColorGradingFilter(resolved.colorGrading);

  useEffect(() => {
    if (resolved.type !== 'video') return;
    const video = videoRef.current;
    if (!video) return;

    video.muted = isMuted;
    video.volume = effectiveVolume;
    video.playbackRate = playbackRate;
    if ('preservesPitch' in video) {
      (video as HTMLVideoElement & { preservesPitch?: boolean }).preservesPitch = resolved.preservePitch !== false;
    }

    const syncCurrentTime = () => {
      if (Number.isFinite(targetTime) && Math.abs(video.currentTime - targetTime) > 0.2) {
        try {
          video.currentTime = targetTime;
        } catch {
          // Ignore media seek errors before metadata is loaded
        }
      }
    };

    if (video.readyState >= 1) {
      syncCurrentTime();
    }

    if (!isPlaying || isFrozen || sourceEnded) {
      video.pause();
    } else {
      void video.play().catch(() => undefined);
    }

    video.addEventListener('loadedmetadata', syncCurrentTime, { once: true });
    return () => video.removeEventListener('loadedmetadata', syncCurrentTime);
  }, [
    effectiveVolume,
    isFrozen,
    isMuted,
    isPlaying,
    playbackRate,
    resolved.preservePitch,
    resolved.type,
    sourceEnded,
    targetTime,
  ]);

  return (
    <div
      data-preview-media-clip={clip.id}
      className="absolute overflow-hidden"
      style={{
        left: `${rect.x * 100}%`,
        top: `${rect.y * 100}%`,
        width: `${rect.width * 100}%`,
        height: `${rect.height * 100}%`,
        opacity: resolved.opacity,
        transform: resolved.rotation ? `rotate(${resolved.rotation}deg)` : undefined,
        transformOrigin: 'center',
        filter,
      }}
    >
      {resolved.type === 'image' ? (
        resolvedSrc ? (
          <img
            src={resolvedSrc}
            alt={resolved.name || ''}
            draggable={false}
            className={`h-full w-full ${resolved.fit === 'cover' ? 'object-cover' : 'object-contain'}`}
          />
        ) : null
      ) : (
        <video
          ref={videoRef}
          src={resolvedSrc}
          poster={resolvedPoster}
          muted={isMuted}
          playsInline
          preload="auto"
          className={`h-full w-full ${resolved.fit === 'cover' ? 'object-cover' : 'object-contain'}`}
        />
      )}
    </div>
  );
});

const StageAudioClip = React.memo(function StageAudioClip({
  clip,
  trackMuted,
  timelineTime,
  isPlaying,
}: StageMediaItemProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const resolvedSrc = useResolvedMediaSrc(clip.src);
  const resolved = resolveTimelineClipKeyframes(clip, timelineTime);
  const targetTime = getTimelineMediaElementTime(resolved, timelineTime);
  const sourceEnded = hasTimelineMediaSourceEnded(resolved, timelineTime);
  const isMuted = trackMuted || resolved.muted;
  const effectiveVolume = Math.max(0, Math.min(1, resolved.volume));
  const playbackRate = getTimelineMediaPlaybackRate(resolved);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedSrc) return;

    audio.muted = isMuted;
    audio.volume = effectiveVolume;
    audio.playbackRate = playbackRate;
    if ('preservesPitch' in audio) {
      (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = resolved.preservePitch !== false;
    }

    const syncCurrentTime = () => {
      if (Number.isFinite(targetTime) && Math.abs(audio.currentTime - targetTime) > 0.2) {
        try {
          audio.currentTime = targetTime;
        } catch {
          // Ignore seek errors before ready
        }
      }
    };

    if (audio.readyState >= 1) syncCurrentTime();

    if (!isPlaying || isMuted || sourceEnded) {
      audio.pause();
    } else {
      void audio.play().catch(() => undefined);
    }

    audio.addEventListener('loadedmetadata', syncCurrentTime, { once: true });
    return () => audio.removeEventListener('loadedmetadata', syncCurrentTime);
  }, [effectiveVolume, isMuted, isPlaying, playbackRate, resolved.preservePitch, resolvedSrc, sourceEnded, targetTime]);

  if (!resolvedSrc || isMuted) return null;
  return <audio ref={audioRef} src={resolvedSrc} preload="auto" className="hidden" />;
});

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

  const { activeVisualClips, activeAudioClips, visibleInteractionClips } = useMemo(() => {
    const visuals: { clip: TimelineMediaClip; trackMuted: boolean }[] = [];
    const audios: { clip: TimelineMediaClip; trackMuted: boolean }[] = [];
    const interactions: TimelineInteractionClip[] = [];

    for (const track of timeline.tracks) {
      if (track.hidden) continue;
      if (track.type === 'media') {
        for (const clip of track.clips) {
          if (clip.type === 'button') continue;
          if (!isTimelineClipActive(clip, playheadTime)) continue;
          if (isVisualMediaClip(clip)) {
            visuals.push({ clip, trackMuted: track.muted });
          } else if (clip.type === 'audio') {
            audios.push({ clip, trackMuted: track.muted });
          }
        }
      } else if (track.type === 'interaction') {
        for (const clip of track.clips) {
          if (clip.type === 'button') {
            interactions.push(clip);
          }
        }
      }
    }

    return {
      activeVisualClips: visuals,
      activeAudioClips: audios,
      visibleInteractionClips: interactions,
    };
  }, [playheadTime, timeline.tracks]);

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
          {activeVisualClips.length > 0 ? (
            activeVisualClips.map(({ clip, trackMuted }) => (
              <StageVisualClip
                key={clip.id}
                clip={clip}
                trackMuted={trackMuted}
                timelineTime={playheadTime}
                isPlaying={isPlaying}
              />
            ))
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-[radial-gradient(circle_at_50%_30%,rgba(249,115,22,0.12),transparent_48%),linear-gradient(135deg,#0f131b,#07090e)] text-xs text-openfmv-muted">
              No visual media at {formatTimecode(playheadTime)}
            </div>
          )}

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

        {activeAudioClips.map(({ clip, trackMuted }) => (
          <StageAudioClip
            key={clip.id}
            clip={clip}
            trackMuted={trackMuted}
            timelineTime={playheadTime}
            isPlaying={isPlaying}
          />
        ))}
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
