import {
  clampTimelineClipOpacity,
  clampTimelineMediaPlaybackRate,
  getTrackMediaRole,
  isTimelineClipActive,
  isVisualMediaClip,
  NodeTimeline,
  resolveTimelineClipKeyframes,
  TimelineMediaClip,
} from '../schema';

import {
  buildCanvasFilterString,
  getColorGradingOverlayTint,
  isDefaultColorGrading,
} from './colorGrading';
import {
  Canvas2DContextLike,
  CompositorAudioLayer,
  CompositorFrameLayer,
  CompositorMediaRole,
  CompositorRenderStats,
  DrawSourceDimensions,
  DrawSourceLike,
} from './types';

export interface FitGeometry {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

export interface OpenReelCompositorOptions {
  width?: number;
  height?: number;
  backgroundColor?: string;
  frameBudgetMs?: number;
  telemetryWindowSize?: number;
}

export interface RenderFrameOptions {
  width?: number;
  height?: number;
  clear?: boolean;
}

const DEFAULT_STAGE_RECT = { x: 0, y: 0, width: 1, height: 1 };
const MEDIA_CLOCK_EPSILON = 0.001;

export const computeFitGeometry = (
  srcWidth: number,
  srcHeight: number,
  destX: number,
  destY: number,
  destWidth: number,
  destHeight: number,
  fit: 'contain' | 'cover'
): FitGeometry => {
  const safeSrcW = Math.max(1, srcWidth);
  const safeSrcH = Math.max(1, srcHeight);
  const safeDestW = Math.max(1, destWidth);
  const safeDestH = Math.max(1, destHeight);

  const srcAspect = safeSrcW / safeSrcH;
  const destAspect = safeDestW / safeDestH;

  if (fit === 'cover') {
    if (srcAspect > destAspect) {
      const cropW = safeSrcH * destAspect;
      const sx = (safeSrcW - cropW) / 2;
      return {
        sx,
        sy: 0,
        sw: cropW,
        sh: safeSrcH,
        dx: destX,
        dy: destY,
        dw: safeDestW,
        dh: safeDestH,
      };
    }
    const cropH = safeSrcW / destAspect;
    const sy = (safeSrcH - cropH) / 2;
    return {
      sx: 0,
      sy,
      sw: safeSrcW,
      sh: cropH,
      dx: destX,
      dy: destY,
      dw: safeDestW,
      dh: safeDestH,
    };
  }

  if (srcAspect > destAspect) {
    const drawH = safeDestW / srcAspect;
    const dy = destY + (safeDestH - drawH) / 2;
    return {
      sx: 0,
      sy: 0,
      sw: safeSrcW,
      sh: safeSrcH,
      dx: destX,
      dy,
      dw: safeDestW,
      dh: drawH,
    };
  }

  const drawW = safeDestH * srcAspect;
  const dx = destX + (safeDestW - drawW) / 2;
  return {
    sx: 0,
    sy: 0,
    sw: safeSrcW,
    sh: safeSrcH,
    dx,
    dy: destY,
    dw: drawW,
    dh: safeDestH,
  };
};

export const computeClipMediaTime = (
  clip: TimelineMediaClip,
  timelineTime: number
): { targetMediaTime: number; sourceEnded: boolean; isFrozen: boolean } => {
  const playbackRate = clampTimelineMediaPlaybackRate(clip.playbackRate);
  const sourceStart = Math.max(0, Number(clip.sourceStart) || 0);
  const sourceDuration = Number(clip.sourceDuration);
  const sourceEnd = Number.isFinite(sourceDuration) && sourceDuration > 0
    ? sourceStart + sourceDuration
    : null;
  const freezeFrameTime = clip.type === 'video' && Number.isFinite(Number(clip.freezeFrameTime))
    ? Math.max(0, Number(clip.freezeFrameTime))
    : null;

  const unclampedLocal = Math.max(0, sourceStart + Math.max(0, timelineTime - clip.startTime) * playbackRate);
  const targetMediaTime = freezeFrameTime !== null
    ? freezeFrameTime
    : sourceEnd === null
      ? unclampedLocal
      : Math.min(unclampedLocal, sourceEnd);

  const sourceTimelineEnd = sourceEnd !== null
    ? clip.startTime + sourceDuration / playbackRate
    : null;
  const sourceEnded = freezeFrameTime === null &&
    sourceTimelineEnd !== null &&
    timelineTime >= sourceTimelineEnd - MEDIA_CLOCK_EPSILON;

  return {
    targetMediaTime,
    sourceEnded,
    isFrozen: freezeFrameTime !== null,
  };
};

export const resolveTimelineCompositorLayers = (
  timeline: NodeTimeline | null | undefined,
  timelineTime: number
): { visualLayers: CompositorFrameLayer[]; audioLayers: CompositorAudioLayer[] } => {
  if (!timeline || !Array.isArray(timeline.tracks)) {
    return { visualLayers: [], audioLayers: [] };
  }

  const mainVisualLayers: CompositorFrameLayer[] = [];
  const overlayVisualLayers: CompositorFrameLayer[] = [];
  const audioLayers: CompositorAudioLayer[] = [];

  for (const track of timeline.tracks) {
    if (track.hidden || track.type !== 'media') continue;
    const role = getTrackMediaRole(track) ?? 'overlay';

    for (const clip of track.clips) {
      if (clip.type === 'button') continue;
      if (!isTimelineClipActive(clip, timelineTime)) continue;

      const resolved = resolveTimelineClipKeyframes(clip, timelineTime);
      const timing = computeClipMediaTime(resolved, timelineTime);
      const playbackRate = clampTimelineMediaPlaybackRate(resolved.playbackRate);

      if (isVisualMediaClip(resolved)) {
        const mediaRole: CompositorMediaRole = role === 'main' ? 'main' : 'overlay';
        const layer: CompositorFrameLayer = {
          clipId: resolved.id,
          trackId: track.id,
          mediaRole,
          type: resolved.type === 'video' ? 'video' : 'image',
          src: resolved.src,
          poster: resolved.poster,
          rect: resolved.rect ?? DEFAULT_STAGE_RECT,
          fit: resolved.fit === 'cover' ? 'cover' : 'contain',
          opacity: clampTimelineClipOpacity(resolved.opacity),
          rotation: Number.isFinite(Number(resolved.rotation)) ? Number(resolved.rotation) : 0,
          targetMediaTime: timing.targetMediaTime,
          freezeFrameTime: resolved.freezeFrameTime,
          playbackRate,
          sourceEnded: timing.sourceEnded,
          colorGrading: resolved.colorGrading,
          zIndex: 0,
        };

        if (mediaRole === 'main') {
          mainVisualLayers.push(layer);
        } else {
          overlayVisualLayers.push(layer);
        }

        if (resolved.type === 'video') {
          const isMuted = track.muted || resolved.muted || !resolved.sourceAudioEnabled;
          audioLayers.push({
            clipId: resolved.id,
            trackId: track.id,
            type: 'video',
            src: resolved.src,
            muted: isMuted,
            volume: Number.isFinite(Number(resolved.volume)) ? Math.max(0, Math.min(2, Number(resolved.volume))) : 1,
            playbackRate,
            preservePitch: resolved.preservePitch !== false,
            targetMediaTime: timing.targetMediaTime,
            sourceEnded: timing.sourceEnded,
            freezeFrameTime: resolved.freezeFrameTime,
          });
        }
      } else if (resolved.type === 'audio') {
        audioLayers.push({
          clipId: resolved.id,
          trackId: track.id,
          type: 'audio',
          src: resolved.src,
          muted: track.muted || resolved.muted,
          volume: Number.isFinite(Number(resolved.volume)) ? Math.max(0, Math.min(2, Number(resolved.volume))) : 1,
          playbackRate,
          preservePitch: resolved.preservePitch !== false,
          targetMediaTime: timing.targetMediaTime,
          sourceEnded: timing.sourceEnded,
        });
      }
    }
  }

  const visualLayers = [...mainVisualLayers, ...overlayVisualLayers].map((layer, index) => ({
    ...layer,
    zIndex: index,
  }));

  return { visualLayers, audioLayers };
};

const getDrawSourceDimensions = (
  source: DrawSourceLike
): { width: number; height: number; ready: boolean } => {
  const probe = source as DrawSourceDimensions;
  if (typeof probe.readyState === 'number' && probe.readyState < 2) {
    return { width: 0, height: 0, ready: false };
  }
  if (probe.complete === false) {
    return { width: 0, height: 0, ready: false };
  }
  const width = Number(probe.videoWidth || probe.naturalWidth || probe.width || 0);
  const height = Number(probe.videoHeight || probe.naturalHeight || probe.height || 0);
  return {
    width,
    height,
    ready: width > 0 && height > 0,
  };
};

const nowMs = (): number => {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
};

export class OpenReelCompositor {
  private width: number;
  private height: number;
  private readonly backgroundColor: string;
  private readonly frameBudgetMs: number;
  private readonly telemetryWindowSize: number;

  private readonly recentFrameDurations: number[] = [];
  private lastFrameMs = 0;
  private maxFrameMs = 0;
  private frameCount = 0;
  private activeLayerCount = 0;
  private droppedFrames = 0;

  constructor(options: OpenReelCompositorOptions = {}) {
    this.width = options.width ?? 1280;
    this.height = options.height ?? 720;
    this.backgroundColor = options.backgroundColor ?? '#000000';
    this.frameBudgetMs = options.frameBudgetMs ?? 16.67;
    this.telemetryWindowSize = Math.max(10, options.telemetryWindowSize ?? 120);
  }

  setDimensions(width: number, height: number): void {
    if (Number.isFinite(width) && width > 0) this.width = Math.round(width);
    if (Number.isFinite(height) && height > 0) this.height = Math.round(height);
  }

  getDimensions(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  renderTimeline(
    ctx: Canvas2DContextLike,
    timeline: NodeTimeline,
    timelineTime: number,
    resolveSource: (layer: CompositorFrameLayer) => DrawSourceLike | null,
    options?: RenderFrameOptions
  ): CompositorRenderStats {
    const { visualLayers } = resolveTimelineCompositorLayers(timeline, timelineTime);
    return this.renderFrame(ctx, visualLayers, resolveSource, options);
  }

  renderFrame(
    ctx: Canvas2DContextLike,
    layers: CompositorFrameLayer[],
    resolveSource: (layer: CompositorFrameLayer) => DrawSourceLike | null,
    options: RenderFrameOptions = {}
  ): CompositorRenderStats {
    const startMs = nowMs();
    const width = options.width ?? ctx.canvas?.width ?? this.width;
    const height = options.height ?? ctx.canvas?.height ?? this.height;
    const shouldClear = options.clear !== false;

    if (shouldClear) {
      ctx.clearRect(0, 0, width, height);
      if (this.backgroundColor) {
        ctx.fillStyle = this.backgroundColor;
        ctx.fillRect(0, 0, width, height);
      }
    }

    let renderedLayers = 0;

    for (const layer of layers) {
      if (layer.opacity <= 0) continue;
      const source = resolveSource(layer);
      if (!source) continue;

      const dims = getDrawSourceDimensions(source);
      if (!dims.ready) continue;

      const destX = layer.rect.x * width;
      const destY = layer.rect.y * height;
      const destW = layer.rect.width * width;
      const destH = layer.rect.height * height;
      if (destW <= 0 || destH <= 0) continue;

      const geometry = computeFitGeometry(
        dims.width,
        dims.height,
        destX,
        destY,
        destW,
        destH,
        layer.fit
      );

      const hasGrading = !isDefaultColorGrading(layer.colorGrading);
      const filterString = hasGrading ? buildCanvasFilterString(layer.colorGrading) : 'none';
      const overlayTint = hasGrading ? getColorGradingOverlayTint(layer.colorGrading) : { warmCoolFill: null, tintFill: null };

      ctx.save();
      ctx.globalAlpha = clampTimelineClipOpacity(layer.opacity);

      if (layer.rotation !== 0) {
        const centerX = destX + destW / 2;
        const centerY = destY + destH / 2;
        ctx.translate(centerX, centerY);
        ctx.rotate((layer.rotation * Math.PI) / 180);
        ctx.translate(-centerX, -centerY);
      }

      if (typeof ctx.beginPath === 'function' && typeof ctx.rect === 'function' && typeof ctx.clip === 'function') {
        ctx.beginPath();
        ctx.rect(destX, destY, destW, destH);
        ctx.clip();
      }

      ctx.filter = filterString;
      ctx.drawImage(
        source as CanvasImageSource,
        geometry.sx,
        geometry.sy,
        geometry.sw,
        geometry.sh,
        geometry.dx,
        geometry.dy,
        geometry.dw,
        geometry.dh
      );

      ctx.filter = 'none';

      if (overlayTint.warmCoolFill) {
        ctx.globalCompositeOperation = 'soft-light';
        ctx.fillStyle = overlayTint.warmCoolFill;
        ctx.fillRect(geometry.dx, geometry.dy, geometry.dw, geometry.dh);
      }
      if (overlayTint.tintFill) {
        ctx.globalCompositeOperation = 'soft-light';
        ctx.fillStyle = overlayTint.tintFill;
        ctx.fillRect(geometry.dx, geometry.dy, geometry.dw, geometry.dh);
      }

      ctx.restore();
      renderedLayers += 1;
    }

    const elapsedMs = Math.max(0, nowMs() - startMs);
    this.recordFrameTelemetry(elapsedMs, renderedLayers);
    return this.getStats();
  }

  getStats(): CompositorRenderStats {
    const windowLength = this.recentFrameDurations.length;
    const sum = windowLength > 0
      ? this.recentFrameDurations.reduce((acc, value) => acc + value, 0)
      : 0;
    return {
      lastFrameMs: this.lastFrameMs,
      avgFrameMs: windowLength > 0 ? sum / windowLength : 0,
      maxFrameMs: this.maxFrameMs,
      frameCount: this.frameCount,
      activeLayerCount: this.activeLayerCount,
      droppedFrames: this.droppedFrames,
    };
  }

  resetStats(): void {
    this.recentFrameDurations.length = 0;
    this.lastFrameMs = 0;
    this.maxFrameMs = 0;
    this.frameCount = 0;
    this.activeLayerCount = 0;
    this.droppedFrames = 0;
  }

  private recordFrameTelemetry(elapsedMs: number, renderedLayers: number): void {
    this.lastFrameMs = elapsedMs;
    this.maxFrameMs = Math.max(this.maxFrameMs, elapsedMs);
    this.frameCount += 1;
    this.activeLayerCount = renderedLayers;
    if (elapsedMs > this.frameBudgetMs) {
      this.droppedFrames += 1;
    }
    this.recentFrameDurations.push(elapsedMs);
    if (this.recentFrameDurations.length > this.telemetryWindowSize) {
      this.recentFrameDurations.shift();
    }
  }
}
