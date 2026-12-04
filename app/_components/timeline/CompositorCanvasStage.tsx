'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  buildCssColorGradingFilter,
  CompositorAudioLayer,
  CompositorFrameLayer,
  CompositorRenderStats,
  createMediaPoolKey,
  DrawSourceLike,
  MediaElementPool,
  OpenReelAudioMixer,
  OpenReelCompositor,
} from '@/app/_core/media-engine';
import { useResolvedMediaSrc } from '@/app/_hooks/useResolvedMediaSrc';
import { isBrowserAssetRef, resolveBrowserAssetRef } from '@/app/_utils/browserAssets';
import { resolveMediaSrc } from '@/app/_utils/mediaSrc';

export interface CompositorCanvasStageProps {
  visualLayers: CompositorFrameLayer[];
  audioLayers?: CompositorAudioLayer[];
  timelineTime: number;
  isPlaying: boolean;
  width?: number;
  height?: number;
  className?: string;
  sceneTitle?: string;
  placeholder?: React.ReactNode;
  onAspectRatioReady?: (aspectRatio: number) => void;
  onPrimaryVideoRef?: (video: HTMLVideoElement | null) => void;
  onStatsUpdate?: (stats: CompositorRenderStats) => void;
}

const MIN_ASPECT_RATIO = 0.25;
const MAX_ASPECT_RATIO = 4;

const clampAspectRatio = (width: number, height: number): number | null => {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return null;
  return Math.max(MIN_ASPECT_RATIO, Math.min(MAX_ASPECT_RATIO, width / height));
};

const FallbackVisualLayer = React.memo(function FallbackVisualLayer({
  layer,
  sceneTitle,
  onNaturalSize,
}: {
  layer: CompositorFrameLayer;
  sceneTitle?: string;
  onNaturalSize?: (width: number, height: number) => void;
}) {
  const resolvedSrc = useResolvedMediaSrc(layer.src);
  const filter = buildCssColorGradingFilter(layer.colorGrading);

  if (layer.type !== 'image' || !resolvedSrc) return null;

  return (
    <div
      data-preview-media-clip={layer.clipId}
      data-openfmv-visual-media={layer.type}
      className="pointer-events-none absolute overflow-hidden"
      style={{
        left: `${layer.rect.x * 100}%`,
        top: `${layer.rect.y * 100}%`,
        width: `${layer.rect.width * 100}%`,
        height: `${layer.rect.height * 100}%`,
        opacity: layer.opacity,
        transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
        transformOrigin: 'center',
      }}
    >
      <img
        src={resolvedSrc}
        alt={sceneTitle || ''}
        draggable={false}
        className={`h-full w-full ${layer.fit === 'cover' ? 'object-cover' : 'object-contain'}`}
        style={filter ? { filter } : undefined}
        onLoad={(event) => onNaturalSize?.(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
      />
    </div>
  );
});

const StageMixedAudioElement = React.memo(function StageMixedAudioElement({
  layer,
  isPlaying,
  audioMixer,
}: {
  layer: CompositorAudioLayer;
  isPlaying: boolean;
  audioMixer: OpenReelAudioMixer;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const resolvedSrc = useResolvedMediaSrc(layer.src);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedSrc) return;

    audioMixer.applyLayer(audio, {
      muted: layer.muted,
      volume: layer.volume,
      playbackRate: layer.playbackRate,
      preservePitch: layer.preservePitch,
      isPlaying: isPlaying && !layer.sourceEnded,
    });

    const syncCurrentTime = () => {
      if (Number.isFinite(layer.targetMediaTime) && Math.abs((audio.currentTime || 0) - layer.targetMediaTime) > 0.22) {
        try {
          audio.currentTime = layer.targetMediaTime;
        } catch {
          // Ignore seek errors prior to metadata
        }
      }
    };

    if (audio.readyState >= 1) syncCurrentTime();

    if (!isPlaying || layer.muted || layer.sourceEnded) {
      audio.pause();
    } else {
      try {
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          void playPromise.catch(() => undefined);
        }
      } catch {
        // Ignore autoplay restrictions
      }
    }

    audio.addEventListener('loadedmetadata', syncCurrentTime, { once: true });
    return () => audio.removeEventListener('loadedmetadata', syncCurrentTime);
  }, [
    audioMixer,
    isPlaying,
    layer.muted,
    layer.playbackRate,
    layer.preservePitch,
    layer.sourceEnded,
    layer.targetMediaTime,
    layer.volume,
    resolvedSrc,
  ]);

  if (!resolvedSrc || layer.muted) return null;
  return <audio ref={audioRef} src={resolvedSrc} preload="auto" className="hidden" data-openfmv-audio-media />;
});

export const CompositorCanvasStage: React.FC<CompositorCanvasStageProps> = ({
  visualLayers,
  audioLayers = [],
  timelineTime,
  isPlaying,
  width = 1280,
  height = 720,
  className = '',
  sceneTitle,
  placeholder,
  onAspectRatioReady,
  onPrimaryVideoRef,
  onStatsUpdate,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorRef = useRef<OpenReelCompositor | null>(null);
  const mediaPoolRef = useRef<MediaElementPool | null>(null);
  const audioMixerRef = useRef<OpenReelAudioMixer | null>(null);

  if (!compositorRef.current) {
    compositorRef.current = new OpenReelCompositor({ width, height });
  }
  if (!mediaPoolRef.current) {
    mediaPoolRef.current = new MediaElementPool();
  }
  if (!audioMixerRef.current) {
    audioMixerRef.current = new OpenReelAudioMixer();
  }

  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [hasCanvasFrame, setHasCanvasFrame] = useState(false);

  const visualLayersRef = useRef(visualLayers);
  visualLayersRef.current = visualLayers;

  const resolvedUrlsRef = useRef(resolvedUrls);
  resolvedUrlsRef.current = resolvedUrls;

  const audioByClipId = useMemo(() => {
    const map = new Map<string, CompositorAudioLayer>();
    for (const layer of audioLayers) {
      map.set(layer.clipId, layer);
    }
    return map;
  }, [audioLayers]);

  const standaloneAudioLayers = useMemo(
    () => audioLayers.filter((layer) => layer.type === 'audio'),
    [audioLayers]
  );

  const uniqueVisualSrcs = useMemo(() => {
    const set = new Set<string>();
    for (const layer of visualLayers) {
      if (layer.src) set.add(layer.src);
    }
    return Array.from(set);
  }, [visualLayers]);

  useEffect(() => {
    let active = true;
    const immediate: Record<string, string> = {};
    const asyncPending: string[] = [];

    for (const src of uniqueVisualSrcs) {
      const syncResolved = resolveMediaSrc(src);
      if (syncResolved) {
        immediate[src] = syncResolved;
      }
      if (isBrowserAssetRef(src)) {
        asyncPending.push(src);
      }
    }

    if (Object.keys(immediate).length > 0) {
      setResolvedUrls((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [key, value] of Object.entries(immediate)) {
          if (next[key] !== value) {
            next[key] = value;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }

    for (const src of asyncPending) {
      void resolveBrowserAssetRef(src).then((value) => {
        if (!active || !value) return;
        setResolvedUrls((prev) => (prev[src] === value ? prev : { ...prev, [src]: value }));
      });
    }

    return () => {
      active = false;
    };
  }, [uniqueVisualSrcs]);

  const reportNaturalSize = useCallback((naturalWidth: number, naturalHeight: number) => {
    if (!onAspectRatioReady) return;
    const ratio = clampAspectRatio(naturalWidth, naturalHeight);
    if (ratio) onAspectRatioReady(ratio);
  }, [onAspectRatioReady]);

  const drawCurrentFrame = useCallback(() => {
    const canvas = canvasRef.current;
    const compositor = compositorRef.current;
    const pool = mediaPoolRef.current;
    if (!canvas || !compositor || !pool) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const layers = visualLayersRef.current;
    const urls = resolvedUrlsRef.current;
    compositor.setDimensions(width, height);

    const stats = compositor.renderFrame(
      ctx,
      layers,
      (layer): DrawSourceLike | null => {
        const resolved = urls[layer.src] ?? resolveMediaSrc(layer.src);
        if (!resolved) return null;
        if (layer.type === 'image') {
          return pool.getImage(layer.clipId, resolved);
        }
        return pool.getVideo(layer.clipId, resolved);
      },
      { width, height }
    );

    if (stats.activeLayerCount > 0) {
      setHasCanvasFrame(true);
    } else if (layers.length === 0) {
      setHasCanvasFrame(false);
    }

    onStatsUpdate?.(stats);
  }, [height, onStatsUpdate, width]);

  useEffect(() => {
    const pool = mediaPoolRef.current;
    const mixer = audioMixerRef.current;
    if (!pool || !mixer) return;

    const activeKeys = new Set<string>();
    let primaryVideo: HTMLVideoElement | null = null;

    visualLayers.forEach((layer, index) => {
      const resolved = resolvedUrls[layer.src] ?? resolveMediaSrc(layer.src);
      if (!resolved) return;
      activeKeys.add(createMediaPoolKey(layer.clipId, resolved));

      if (layer.type === 'image') {
        const img = pool.getOrCreateImage(layer.clipId, resolved, () => {
          if (index === 0 && img) {
            reportNaturalSize(img.naturalWidth, img.naturalHeight);
          }
          drawCurrentFrame();
        });
        if (index === 0 && img && img.complete && img.naturalWidth > 0) {
          reportNaturalSize(img.naturalWidth, img.naturalHeight);
        }
      } else {
        const audioLayer = audioByClipId.get(layer.clipId);
        const video = pool.syncVideo(layer.clipId, resolved, {
          targetTime: layer.targetMediaTime,
          isPlaying,
          playbackRate: layer.playbackRate,
          preservePitch: audioLayer?.preservePitch ?? true,
          muted: audioLayer?.muted ?? true,
          volume: audioLayer?.volume ?? 1,
          isFrozen: layer.freezeFrameTime !== undefined,
          sourceEnded: layer.sourceEnded,
          skipAudioControl: true,
          onFrameReady: () => {
            if (index === 0 && video && video.videoWidth > 0) {
              reportNaturalSize(video.videoWidth, video.videoHeight);
            }
            drawCurrentFrame();
          },
        });
        if (video) {
          primaryVideo = video;
          mixer.applyLayer(video, {
            muted: audioLayer?.muted ?? true,
            volume: audioLayer?.volume ?? 1,
            playbackRate: layer.playbackRate,
            preservePitch: audioLayer?.preservePitch ?? true,
            isPlaying: isPlaying && layer.freezeFrameTime === undefined && !layer.sourceEnded,
          });
          if (index === 0 && video.videoWidth > 0) {
            reportNaturalSize(video.videoWidth, video.videoHeight);
          }
        }
      }
    });

    onPrimaryVideoRef?.(primaryVideo);
    pool.pruneUnused(activeKeys);
    drawCurrentFrame();
  }, [
    audioByClipId,
    drawCurrentFrame,
    isPlaying,
    onPrimaryVideoRef,
    reportNaturalSize,
    resolvedUrls,
    timelineTime,
    visualLayers,
  ]);

  useEffect(() => {
    if (!isPlaying || visualLayers.length === 0) return;

    let rafId: number | null = null;
    const renderLoop = () => {
      drawCurrentFrame();
      rafId = window.requestAnimationFrame(renderLoop);
    };
    rafId = window.requestAnimationFrame(renderLoop);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [drawCurrentFrame, isPlaying, visualLayers.length]);

  useEffect(() => {
    const pool = mediaPoolRef.current;
    const mixer = audioMixerRef.current;
    return () => {
      onPrimaryVideoRef?.(null);
      pool?.dispose();
      void mixer?.dispose();
    };
  }, [onPrimaryVideoRef]);

  return (
    <div
      data-openfmv-compositor-stage="1"
      className={`relative h-full w-full overflow-hidden bg-black ${className}`}
    >
      {visualLayers.length > 0 ? (
        <>
          {!hasCanvasFrame && visualLayers.map((layer, index) => (
            <FallbackVisualLayer
              key={`${layer.clipId}-${index}`}
              layer={layer}
              sceneTitle={sceneTitle}
              onNaturalSize={index === 0 ? reportNaturalSize : undefined}
            />
          ))}
          <canvas
            ref={canvasRef}
            width={width}
            height={height}
            data-openfmv-compositor-canvas="1"
            className="pointer-events-none relative z-[1] block h-full w-full"
          />
        </>
      ) : (
        placeholder ?? null
      )}

      {standaloneAudioLayers.map((layer, index) => (
        <StageMixedAudioElement
          key={`${layer.clipId}-${layer.src}-${index}`}
          layer={layer}
          isPlaying={isPlaying}
          audioMixer={audioMixerRef.current!}
        />
      ))}
    </div>
  );
};

export default React.memo(CompositorCanvasStage);
