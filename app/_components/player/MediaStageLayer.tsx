'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useResolvedMediaSrc } from '@/app/_hooks/useResolvedMediaSrc';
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
  if (!colorGrading) return undefined;
  const filters: string[] = [];
  const brightness = Number(colorGrading.brightness) || 0;
  const contrast = Number(colorGrading.contrast) || 0;
  const saturation = Number(colorGrading.saturation) || 0;
  const temperature = Number(colorGrading.temperature) || 0;
  const tint = Number(colorGrading.tint) || 0;
  const blur = Number(colorGrading.blur) || 0;

  if (brightness !== 0) {
    filters.push(`brightness(${Math.max(0, 1 + brightness).toFixed(3)})`);
  }
  if (contrast !== 0) {
    filters.push(`contrast(${Math.max(0, 1 + contrast).toFixed(3)})`);
  }
  if (saturation !== 0) {
    filters.push(`saturate(${Math.max(0, 1 + saturation).toFixed(3)})`);
  }
  if (temperature > 0) {
    filters.push(`sepia(${Math.min(1, temperature * 0.45).toFixed(3)})`);
    filters.push(`saturate(${(1 + temperature * 0.25).toFixed(3)})`);
  } else if (temperature < 0) {
    filters.push(`hue-rotate(${(temperature * 24).toFixed(1)}deg)`);
  }
  if (tint !== 0) {
    filters.push(`hue-rotate(${(tint * 30).toFixed(1)}deg)`);
  }
  if (blur > 0) {
    filters.push(`blur(${Math.max(0, Math.min(50, blur)).toFixed(2)}px)`);
  }

  return filters.length > 0 ? filters.join(' ') : undefined;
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

const getVisualMediaFitClassName = (effect?: VisualMediaEffect | null) => {
  const fit = effect?.fit || 'contain';
  return `h-full w-full ${fit === 'cover' ? 'object-cover' : 'object-contain'}`;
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

const applyMediaPlaybackOptions = (
  element: HTMLMediaElement,
  effect: { playbackRate?: number; preservePitch?: boolean }
) => {
  element.playbackRate = getRuntimeMediaPlaybackRate(effect);
  if ('preservesPitch' in element) {
    element.preservesPitch = effect.preservePitch !== false;
  }
};

const assignVideoRef = (ref: React.Ref<HTMLVideoElement> | undefined, value: HTMLVideoElement | null) => {
  if (!ref) return;
  if (typeof ref === 'function') {
    ref(value);
    return;
  }
  (ref as React.MutableRefObject<HTMLVideoElement | null>).current = value;
};

function RuntimeVisualMediaLayer({
  effect,
  sceneTitle,
  playerRef,
  onAspectRatioReady,
  timelineTime,
  paused,
}: {
  effect: VisualMediaEffect;
  sceneTitle?: string;
  playerRef?: React.Ref<HTMLVideoElement>;
  onAspectRatioReady?: (aspectRatio: number) => void;
  timelineTime: number;
  paused: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageSrc = useResolvedMediaSrc(effect.mediaType === 'image' ? effect.src : undefined);
  const rect = getVisualMediaRect(effect);
  const cssFilter = useMemo(() => buildColorGradingCssFilter(effect.colorGrading), [effect.colorGrading]);
  const freezeFrameTime = effect.mediaType === 'video' && Number.isFinite(Number(effect.freezeFrameTime))
    ? Math.max(0, Number(effect.freezeFrameTime))
    : null;
  const playbackRate = effect.mediaType === 'video' ? getRuntimeMediaPlaybackRate(effect) : 1;
  const sourceStart = effect.mediaType === 'video' ? effect.sourceStart || 0 : 0;
  const timelineStart = effect.timelineStartTime || 0;
  const sourceEnd = effect.mediaType === 'video' ? getMediaSourceEnd(effect) : null;
  const unclampedTargetTime = Math.max(0, sourceStart + Math.max(0, timelineTime - timelineStart) * playbackRate);
  const targetTime = freezeFrameTime ?? (sourceEnd === null ? unclampedTargetTime : Math.min(unclampedTargetTime, sourceEnd));
  const sourceEnded = sourceEnd !== null && targetTime >= sourceEnd;

  const reportNaturalSize = useCallback((width: number, height: number) => {
    const aspectRatio = getNaturalMediaAspectRatio(width, height);
    if (aspectRatio) onAspectRatioReady?.(aspectRatio);
  }, [onAspectRatioReady]);

  const setVideoRef = useCallback((element: HTMLVideoElement | null) => {
    videoRef.current = element;
    assignVideoRef(playerRef, element);
  }, [playerRef]);

  useEffect(() => {
    if (effect.mediaType !== 'video') return;
    const video = videoRef.current;
    if (!video) return;
    applyMediaPlaybackOptions(video, effect);

    const syncTargetTime = () => {
      if (Number.isFinite(targetTime) && Math.abs(video.currentTime - targetTime) > 0.25) {
        video.currentTime = targetTime;
      }
    };

    if (video.readyState >= 1) syncTargetTime();

    if (paused || freezeFrameTime !== null || sourceEnded) {
      video.pause();
    } else {
      void video.play().catch(() => undefined);
    }

    video.addEventListener('loadedmetadata', syncTargetTime, { once: true });
    return () => video.removeEventListener('loadedmetadata', syncTargetTime);
  }, [effect, freezeFrameTime, paused, sourceEnded, targetTime]);

  useEffect(() => {
    if (effect.mediaType !== 'video' || !onAspectRatioReady) return;
    const video = videoRef.current;
    if (!video) return;

    const syncAspectRatio = () => reportNaturalSize(video.videoWidth, video.videoHeight);
    syncAspectRatio();
    video.addEventListener('loadedmetadata', syncAspectRatio);
    video.addEventListener('loadeddata', syncAspectRatio);
    return () => {
      video.removeEventListener('loadedmetadata', syncAspectRatio);
      video.removeEventListener('loadeddata', syncAspectRatio);
    };
  }, [effect.mediaType, effect.src, onAspectRatioReady, reportNaturalSize]);

  return (
    <div
      className="absolute overflow-hidden"
      data-openfmv-visual-media={effect.mediaType}
      style={{
        left: `${rect.x * 100}%`,
        top: `${rect.y * 100}%`,
        width: `${rect.width * 100}%`,
        height: `${rect.height * 100}%`,
        opacity: getClipOpacity(effect),
        transform: `rotate(${getClipRotation(effect)}deg)`,
        transformOrigin: 'center',
      }}
    >
      {effect.mediaType === 'image' ? (
        <img
          src={imageSrc}
          alt={sceneTitle || ''}
          className={getVisualMediaFitClassName(effect)}
          style={cssFilter ? { filter: cssFilter } : undefined}
          onLoad={(event) => reportNaturalSize(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
        />
      ) : (
        <OpenFMVVideo
          src={effect.src}
          playbackId={effect.playbackId}
          poster={effect.poster}
          autoPlay
          muted={effect.muted}
          playsInline
          controls={false}
          className={getVisualMediaFitClassName(effect)}
          style={cssFilter ? { filter: cssFilter } : undefined}
          playerRef={setVideoRef}
        />
      )}
    </div>
  );
}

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

function RuntimeAudioMediaLayer({
  effect,
  timelineTime,
  paused,
}: {
  effect: AudioMediaEffect;
  timelineTime: number;
  paused: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const audioSrc = useResolvedMediaSrc(effect.src);
  const playbackRate = getRuntimeMediaPlaybackRate(effect);
  const sourceStart = effect.sourceStart || 0;
  const timelineStart = effect.timelineStartTime || 0;
  const sourceEnd = getMediaSourceEnd(effect);
  const unclampedTargetTime = Math.max(0, sourceStart + Math.max(0, timelineTime - timelineStart) * playbackRate);
  const targetTime = sourceEnd === null ? unclampedTargetTime : Math.min(unclampedTargetTime, sourceEnd);
  const sourceEnded = sourceEnd !== null && targetTime >= sourceEnd;
  const volume = Math.max(0, Math.min(1, effect.volume ?? 1));

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !audioSrc) return;
    audio.volume = volume;
    applyMediaPlaybackOptions(audio, effect);

    const syncTargetTime = () => {
      if (Number.isFinite(targetTime) && Math.abs(audio.currentTime - targetTime) > 0.25) {
        audio.currentTime = targetTime;
      }
    };

    if (audio.readyState >= 1) syncTargetTime();

    if (paused || sourceEnded) {
      audio.pause();
    } else {
      void audio.play().catch(() => undefined);
    }

    audio.addEventListener('loadedmetadata', syncTargetTime, { once: true });
    return () => audio.removeEventListener('loadedmetadata', syncTargetTime);
  }, [audioSrc, effect, paused, sourceEnded, targetTime, volume]);

  if (effect.muted) return null;

  return <audio ref={audioRef} src={audioSrc} autoPlay className="hidden" data-openfmv-audio-media />;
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
  const stageReferenceVisualMediaEffect = visualMediaEffects[0] ?? null;
  const timelineSyncVideoEffect = visualMediaEffects.filter((effect) => effect.mediaType === 'video').at(-1) ?? null;

  const handleRuntimeStageAspectRatioReady = useCallback((nextAspectRatio: number) => {
    setRuntimeStageAspectRatio((currentAspectRatio) => (
      Math.abs(currentAspectRatio - nextAspectRatio) <= 0.001 ? currentAspectRatio : nextAspectRatio
    ));
  }, []);

  useEffect(() => {
    if (isUsingBakedSegments || stageReferenceVisualMediaEffect) return;
    setRuntimeStageAspectRatio(DEFAULT_RUNTIME_STAGE_ASPECT_RATIO);
  }, [isUsingBakedSegments, stageReferenceVisualMediaEffect]);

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
        ) : visualMediaEffects.length > 0 ? (
          visualMediaEffects.map((effect, index) => (
            <RuntimeVisualMediaLayer
              key={`${nodeId ?? 'node'}-${effect.src}-${effect.timelineStartTime ?? 0}-${index}`}
              effect={effect}
              sceneTitle={sceneTitle}
              onAspectRatioReady={effect === stageReferenceVisualMediaEffect ? handleRuntimeStageAspectRatioReady : undefined}
              playerRef={effect === timelineSyncVideoEffect ? videoRef : undefined}
              timelineTime={timelineTime}
              paused={paused}
            />
          ))
        ) : (
          <div className="h-full w-full bg-[radial-gradient(circle_at_50%_24%,rgba(249,115,22,0.22),transparent_34%),radial-gradient(circle_at_78%_12%,rgba(255,255,255,0.09),transparent_30%),linear-gradient(135deg,#151821,#070a10_62%,#17120f)]" />
        )}
        <div className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-b from-black/62 via-black/18 to-black/88" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-1/2 bg-[radial-gradient(circle_at_50%_100%,rgba(249,115,22,0.15),transparent_45%)]" />
        {children}
      </div>
      {!isUsingBakedSegments && audioMediaEffects.map((effect, index) => (
        <RuntimeAudioMediaLayer
          key={`${nodeId ?? 'node'}-${effect.src}-${effect.timelineStartTime ?? 0}-${effect.sourceStart ?? 0}-${index}`}
          effect={effect}
          timelineTime={timelineTime}
          paused={paused}
        />
      ))}
    </div>
  );
}

export default MediaStageLayer;
