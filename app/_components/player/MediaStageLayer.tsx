'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import CompositorCanvasStage from '@/app/_components/timeline/CompositorCanvasStage';
import {
  buildCssColorGradingFilter,
  CompositorAudioLayer,
  CompositorFrameLayer,
} from '@/app/_core/media-engine';
import { BakedNodeManifest, BakedNodeSegment, ColorGradingConfig, OverlayRect } from '@/app/_types';
import { RuntimeEffect } from '@/app/_utils/graphRuntime';

import OpenFMVVideo from '../video/OpenFMVVideo';
import { getRuntimeMediaPlaybackRate } from './timelineClock';

export type PlayMediaEffect = Extract<RuntimeEffect, { type: 'playMedia' }>;
export type VisualMediaEffect = Extract<PlayMediaEffect, { mediaType: 'video' | 'image' }>;
export type AudioMediaEffect = Extract<PlayMediaEffect, { mediaType: 'audio' }>;

export interface BakedSegmentWithSource extends BakedNodeSegment {
  src?: string;
}

export interface MediaStageLayerProps {
  nodeId?: string | null;
  sceneTitle?: string;
  visualMediaEffects: VisualMediaEffect[];
  audioMediaEffects: AudioMediaEffect[];
  timelineTime: number;
  paused: boolean;
  bakedManifest?: BakedNodeManifest | null;
  videoRef?: React.Ref<HTMLVideoElement>;
  children?: React.ReactNode;
}

const DEFAULT_RUNTIME_STAGE_ASPECT_RATIO = 16 / 9;
const MIN_RUNTIME_STAGE_ASPECT_RATIO = 1 / 4;
const MAX_RUNTIME_STAGE_ASPECT_RATIO = 4;

const getNaturalMediaAspectRatio = (width: number, height: number) => {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return null;
  return Math.max(MIN_RUNTIME_STAGE_ASPECT_RATIO, Math.min(MAX_RUNTIME_STAGE_ASPECT_RATIO, width / height));
};

export const getRuntimeStageStyle = (aspectRatio: number): React.CSSProperties => ({
  aspectRatio,
  width: `min(100vw, calc(100vh * ${aspectRatio}))`,
});

export const buildColorGradingCssFilter = (colorGrading?: ColorGradingConfig | null): string | undefined => {
  return buildCssColorGradingFilter(colorGrading);
};

export const getBakedSegmentSrc = (segment?: BakedSegmentWithSource | null): string => {
  if (!segment) return '';
  if (typeof segment.videoPath === 'string' && segment.videoPath.trim()) return segment.videoPath;
  if (typeof segment.src === 'string' && segment.src.trim()) return segment.src;
  return '';
};

export const findActiveBakedSegment = (
  manifest: BakedNodeManifest | null | undefined,
  timelineTime: number
): BakedSegmentWithSource | null => {
  const segments = Array.isArray(manifest?.segments) ? (manifest.segments as BakedSegmentWithSource[]) : [];
  if (segments.length === 0) return null;

  const sorted = [...segments].sort((a, b) => (Number(a.startTime) || 0) - (Number(b.startTime) || 0));
  const time = Number.isFinite(timelineTime) ? Math.max(0, timelineTime) : 0;

  const exact = sorted.find((segment) => time >= segment.startTime && time < segment.endTime);
  if (exact) return exact;
  if (time < sorted[0].startTime) return sorted[0];
  return sorted[sorted.length - 1];
};

const getVisualMediaRect = (effect?: VisualMediaEffect | null): OverlayRect => {
  return effect?.rect || { x: 0, y: 0, width: 1, height: 1 };
};

const getClipOpacity = (clip?: { opacity?: number } | null) => {
  const opacity = Number(clip?.opacity);
  return Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
};

const getClipRotation = (clip?: { rotation?: number } | null) => {
  const rotation = Number(clip?.rotation);
  return Number.isFinite(rotation) ? rotation : 0;
};

const getMediaSourceEnd = (effect?: { sourceStart?: number; sourceDuration?: number } | null) => {
  const sourceDuration = Number(effect?.sourceDuration);
  if (!Number.isFinite(sourceDuration) || sourceDuration <= 0) return null;
  return Math.max(0, Number(effect?.sourceStart) || 0) + sourceDuration;
};

const assignVideoRef = (ref: React.Ref<HTMLVideoElement> | undefined, value: HTMLVideoElement | null) => {
  if (!ref) return;
  if (typeof ref === 'function') {
    ref(value);
    return;
  }
  (ref as React.MutableRefObject<HTMLVideoElement | null>).current = value;
};

function BakedSegmentVideoLayer({
  segment,
  timelineTime,
  paused,
  playerRef,
  onAspectRatioReady,
}: {
  segment: BakedSegmentWithSource;
  timelineTime: number;
  paused: boolean;
  playerRef?: React.Ref<HTMLVideoElement>;
  onAspectRatioReady?: (aspectRatio: number) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const src = getBakedSegmentSrc(segment);
  const segmentDuration = Math.max(0, (Number(segment.endTime) || 0) - (Number(segment.startTime) || 0));
  const localTime = Math.max(0, Math.min(segmentDuration, timelineTime - (Number(segment.startTime) || 0)));
  const segmentEnded = segmentDuration > 0 && localTime >= segmentDuration;

  const setVideoRef = useCallback((element: HTMLVideoElement | null) => {
    videoRef.current = element;
    assignVideoRef(playerRef, element);
  }, [playerRef]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const syncTargetTime = () => {
      if (Number.isFinite(localTime) && Math.abs(video.currentTime - localTime) > 0.25) {
        video.currentTime = localTime;
      }
    };

    if (video.readyState >= 1) syncTargetTime();
    if (paused || segmentEnded) {
      video.pause();
    } else {
      void video.play().catch(() => undefined);
    }

    video.addEventListener('loadedmetadata', syncTargetTime, { once: true });
    return () => video.removeEventListener('loadedmetadata', syncTargetTime);
  }, [localTime, paused, segmentEnded, src]);

  useEffect(() => {
    if (!onAspectRatioReady) return;
    const video = videoRef.current;
    if (!video) return;

    const syncAspectRatio = () => {
      const aspectRatio = getNaturalMediaAspectRatio(video.videoWidth, video.videoHeight);
      if (aspectRatio) onAspectRatioReady(aspectRatio);
    };
    syncAspectRatio();
    video.addEventListener('loadedmetadata', syncAspectRatio);
    video.addEventListener('loadeddata', syncAspectRatio);
    return () => {
      video.removeEventListener('loadedmetadata', syncAspectRatio);
      video.removeEventListener('loadeddata', syncAspectRatio);
    };
  }, [onAspectRatioReady, src]);

  return (
    <div className="absolute inset-0 overflow-hidden" data-openfmv-baked-segment={segment.id}>
      <OpenFMVVideo
        src={src}
        autoPlay
        playsInline
        controls={false}
        className="h-full w-full object-contain"
        playerRef={setVideoRef}
      />
    </div>
  );
}

export function MediaStageLayer({
  nodeId,
  sceneTitle,
  visualMediaEffects,
  audioMediaEffects,
  timelineTime,
  paused,
  bakedManifest,
  videoRef,
  children,
}: MediaStageLayerProps) {
  const [runtimeStageAspectRatio, setRuntimeStageAspectRatio] = useState(DEFAULT_RUNTIME_STAGE_ASPECT_RATIO);
  const runtimeStageStyle = useMemo(() => getRuntimeStageStyle(runtimeStageAspectRatio), [runtimeStageAspectRatio]);

  const activeBakedSegment = useMemo(
    () => findActiveBakedSegment(bakedManifest, timelineTime),
    [bakedManifest, timelineTime]
  );
  const isUsingBakedSegments = Boolean(activeBakedSegment && getBakedSegmentSrc(activeBakedSegment));

  const { visualLayers, audioLayers } = useMemo(() => {
    const visuals: CompositorFrameLayer[] = [];
    const audios: CompositorAudioLayer[] = [];

    visualMediaEffects.forEach((effect, index) => {
      const clipId = `${nodeId ?? 'node'}-visual-${index}-${effect.timelineStartTime ?? 0}`;
      const playbackRate = effect.mediaType === 'video' ? getRuntimeMediaPlaybackRate(effect) : 1;
      const sourceStart = effect.mediaType === 'video' ? effect.sourceStart || 0 : 0;
      const timelineStart = effect.timelineStartTime || 0;
      const sourceEnd = effect.mediaType === 'video' ? getMediaSourceEnd(effect) : null;
      const freezeFrameTime = effect.mediaType === 'video' && Number.isFinite(Number(effect.freezeFrameTime))
        ? Math.max(0, Number(effect.freezeFrameTime))
        : undefined;
      const unclampedTarget = Math.max(0, sourceStart + Math.max(0, timelineTime - timelineStart) * playbackRate);
      const targetMediaTime = freezeFrameTime !== undefined
        ? freezeFrameTime
        : sourceEnd === null
          ? unclampedTarget
          : Math.min(unclampedTarget, sourceEnd);
      const sourceEnded = freezeFrameTime === undefined && sourceEnd !== null && targetMediaTime >= sourceEnd;

      visuals.push({
        clipId,
        trackId: index === 0 ? 'media-main' : `media-overlay-${index}`,
        mediaRole: index === 0 ? 'main' : 'overlay',
        type: effect.mediaType,
        src: effect.src,
        poster: effect.mediaType === 'video' ? effect.poster : undefined,
        rect: getVisualMediaRect(effect),
        fit: effect.fit === 'cover' ? 'cover' : 'contain',
        opacity: getClipOpacity(effect),
        rotation: getClipRotation(effect),
        targetMediaTime,
        freezeFrameTime,
        playbackRate,
        sourceEnded,
        colorGrading: effect.colorGrading,
        zIndex: index,
      });

      if (effect.mediaType === 'video') {
        audios.push({
          clipId,
          trackId: index === 0 ? 'media-main' : `media-overlay-${index}`,
          type: 'video',
          src: effect.src,
          muted: effect.muted === true,
          volume: 1,
          playbackRate,
          preservePitch: effect.preservePitch !== false,
          targetMediaTime,
          sourceEnded,
          freezeFrameTime,
        });
      }
    });

    audioMediaEffects.forEach((effect, index) => {
      const playbackRate = getRuntimeMediaPlaybackRate(effect);
      const sourceStart = effect.sourceStart || 0;
      const timelineStart = effect.timelineStartTime || 0;
      const sourceEnd = getMediaSourceEnd(effect);
      const unclampedTarget = Math.max(0, sourceStart + Math.max(0, timelineTime - timelineStart) * playbackRate);
      const targetMediaTime = sourceEnd === null ? unclampedTarget : Math.min(unclampedTarget, sourceEnd);
      const sourceEnded = sourceEnd !== null && targetMediaTime >= sourceEnd;

      audios.push({
        clipId: `${nodeId ?? 'node'}-audio-${index}-${effect.timelineStartTime ?? 0}`,
        trackId: `audio-${index}`,
        type: 'audio',
        src: effect.src,
        muted: effect.muted === true,
        volume: Number.isFinite(Number(effect.volume)) ? Math.max(0, Math.min(2, Number(effect.volume))) : 1,
        playbackRate,
        preservePitch: effect.preservePitch !== false,
        targetMediaTime,
        sourceEnded,
      });
    });

    return { visualLayers: visuals, audioLayers: audios };
  }, [audioMediaEffects, nodeId, timelineTime, visualMediaEffects]);

  const handleRuntimeStageAspectRatioReady = useCallback((nextAspectRatio: number) => {
    setRuntimeStageAspectRatio((currentAspectRatio) => (
      Math.abs(currentAspectRatio - nextAspectRatio) <= 0.001 ? currentAspectRatio : nextAspectRatio
    ));
  }, []);

  const handlePrimaryVideoRef = useCallback((video: HTMLVideoElement | null) => {
    assignVideoRef(videoRef, video);
  }, [videoRef]);

  useEffect(() => {
    if (isUsingBakedSegments || visualMediaEffects.length > 0) return;
    setRuntimeStageAspectRatio(DEFAULT_RUNTIME_STAGE_ASPECT_RATIO);
  }, [isUsingBakedSegments, visualMediaEffects.length]);

  return (
    <div className="absolute inset-0 grid place-items-center bg-black">
      <div
        className="relative max-h-screen max-w-screen overflow-hidden bg-black"
        data-openfmv-runtime-stage
        style={runtimeStageStyle}
      >
        {isUsingBakedSegments && activeBakedSegment ? (
          <BakedSegmentVideoLayer
            key={`${nodeId ?? 'node'}-baked-${activeBakedSegment.id}`}
            segment={activeBakedSegment}
            timelineTime={timelineTime}
            paused={paused}
            playerRef={videoRef}
            onAspectRatioReady={handleRuntimeStageAspectRatioReady}
          />
        ) : (
          <CompositorCanvasStage
            visualLayers={visualLayers}
            audioLayers={audioLayers}
            timelineTime={timelineTime}
            isPlaying={!paused}
            sceneTitle={sceneTitle}
            onAspectRatioReady={handleRuntimeStageAspectRatioReady}
            onPrimaryVideoRef={handlePrimaryVideoRef}
            placeholder={
              <div className="h-full w-full bg-[radial-gradient(circle_at_50%_24%,rgba(249,115,22,0.22),transparent_34%),radial-gradient(circle_at_78%_12%,rgba(255,255,255,0.09),transparent_30%),linear-gradient(135deg,#151821,#070a10_62%,#17120f)]" />
            }
          />
        )}
        <div className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-b from-black/62 via-black/18 to-black/88" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-1/2 bg-[radial-gradient(circle_at_50%_100%,rgba(249,115,22,0.15),transparent_45%)]" />
        {children}
      </div>
    </div>
  );
}

export default MediaStageLayer;
