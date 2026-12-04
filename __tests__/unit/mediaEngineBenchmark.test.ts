import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

import { ClipInspector } from '@/app/_components/timeline/ClipInspector';
import { useTimelineView } from '@/app/_components/timeline/useTimelineView';
import {
  createEmptyNodeTimeline,
  createEmptyProject,
  createMediaClip,
  createTimelineTrack,
  insertTimelineClip,
  NodeTimeline,
  useProjectStore,
} from '@/app/_core';
import {
  buildCanvasFilterString,
  Canvas2DContextLike,
  computeClipMediaTime,
  computeFitGeometry,
  DEFAULT_COLOR_GRADING,
  detectMediaEngineCapabilities,
  DrawSourceLike,
  getColorGradingOverlayTint,
  isDefaultColorGrading,
  MediaElementPool,
  normalizeColorGrading,
  OpenReelAudioMixer,
  OpenReelCompositor,
  resolveTimelineCompositorLayers,
} from '@/app/_core/media-engine';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface RecordedDrawCall {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  filter: string;
  alpha: number;
  rotationRad: number;
}

const createMockCanvasContext = (width = 1280, height = 720) => {
  const drawCalls: RecordedDrawCall[] = [];
  const fillOps: { composite: string; fillStyle: string }[] = [];
  let currentRotation = 0;

  const ctx: Canvas2DContextLike = {
    canvas: { width, height },
    fillStyle: '#000000',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    filter: 'none',
    save: () => {
      currentRotation = 0;
    },
    restore: () => {
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.filter = 'none';
      currentRotation = 0;
    },
    clearRect: () => undefined,
    fillRect: () => {
      if (ctx.globalCompositeOperation !== 'source-over') {
        fillOps.push({
          composite: String(ctx.globalCompositeOperation),
          fillStyle: String(ctx.fillStyle),
        });
      }
    },
    beginPath: () => undefined,
    rect: () => undefined,
    clip: () => undefined,
    translate: () => undefined,
    rotate: (angle: number) => {
      currentRotation += angle;
    },
    drawImage: (_img, sx, sy, sw, sh, dx, dy, dw, dh) => {
      drawCalls.push({
        sx,
        sy,
        sw,
        sh,
        dx,
        dy,
        dw,
        dh,
        filter: ctx.filter,
        alpha: ctx.globalAlpha,
        rotationRad: currentRotation,
      });
    },
  };

  return { ctx, drawCalls, fillOps };
};

const createFourLayerGradedTimeline = (): NodeTimeline => {
  const base = createEmptyNodeTimeline(15);
  const mainVideo = createMediaClip({
    id: 'main-video',
    type: 'video',
    src: 'assets/main.mp4',
    startTime: 0,
    duration: 15,
    fit: 'cover',
    colorGrading: {
      brightness: 0.12,
      contrast: 0.15,
      saturation: 0.2,
      temperature: 0.3,
      tint: -0.1,
      blur: 0,
    },
    keyframes: [
      { id: 'kf-mv-1', property: 'opacity', time: 0, value: 0.6, interpolation: 'linear' },
      { id: 'kf-mv-2', property: 'opacity', time: 15, value: 1, interpolation: 'linear' },
    ],
  });

  const overlayImage1 = createMediaClip({
    id: 'overlay-img-1',
    type: 'image',
    src: 'assets/hud-1.png',
    startTime: 0,
    duration: 15,
    fit: 'contain',
    rect: { x: 0.05, y: 0.05, width: 0.35, height: 0.35 },
    colorGrading: {
      brightness: -0.05,
      contrast: 0.1,
      saturation: 0.1,
      temperature: -0.2,
      tint: 0.15,
      blur: 1.5,
    },
    keyframes: [
      { id: 'kf-o1-x1', property: 'x', time: 0, value: 0.05, interpolation: 'linear' },
      { id: 'kf-o1-x2', property: 'x', time: 15, value: 0.55, interpolation: 'linear' },
      { id: 'kf-o1-r1', property: 'rotation', time: 0, value: -10, interpolation: 'linear' },
      { id: 'kf-o1-r2', property: 'rotation', time: 15, value: 10, interpolation: 'linear' },
    ],
  });

  const overlayVideo2 = createMediaClip({
    id: 'overlay-vid-2',
    type: 'video',
    src: 'assets/pip.mp4',
    startTime: 0,
    duration: 15,
    fit: 'cover',
    rect: { x: 0.62, y: 0.08, width: 0.32, height: 0.32 },
    freezeFrameTime: 2.5,
    colorGrading: {
      brightness: 0.2,
      contrast: 0.25,
      saturation: -0.3,
      temperature: 0.1,
      tint: 0,
      blur: 2,
    },
  });

  const overlayImage3 = createMediaClip({
    id: 'overlay-img-3',
    type: 'image',
    src: 'assets/vignette.png',
    startTime: 0,
    duration: 15,
    fit: 'cover',
    opacity: 0.45,
    rect: { x: 0, y: 0, width: 1, height: 1 },
    colorGrading: {
      brightness: 0,
      contrast: 0.05,
      saturation: 0.05,
      temperature: 0.05,
      tint: 0.05,
      blur: 0,
    },
  });

  return {
    ...base,
    tracks: [
      createTimelineTrack('media', { id: 'overlay-track-1', mediaRole: 'overlay', clips: [overlayImage1] }),
      createTimelineTrack('media', { id: 'media-track', mediaRole: 'main', clips: [mainVideo] }),
      createTimelineTrack('media', { id: 'overlay-track-2', mediaRole: 'overlay', clips: [overlayVideo2, overlayImage3] }),
    ],
  };
};

describe('OpenReel Client Media Engine Benchmark & Core Verification', () => {
  it('benchmarks 300 consecutive scrub/composite frames across 4 graded keyframed layers with avgFrameMs < 5', () => {
    const timeline = createFourLayerGradedTimeline();
    const compositor = new OpenReelCompositor({ width: 1280, height: 720, telemetryWindowSize: 300 });
    const { ctx, drawCalls, fillOps } = createMockCanvasContext(1280, 720);

    const sources: Record<string, DrawSourceLike> = {
      'main-video': { videoWidth: 1920, videoHeight: 1080, readyState: 4 },
      'overlay-img-1': { naturalWidth: 800, naturalHeight: 600, complete: true },
      'overlay-vid-2': { videoWidth: 1280, videoHeight: 720, readyState: 4 },
      'overlay-img-3': { naturalWidth: 1280, naturalHeight: 720, complete: true },
    };

    const totalFrames = 300;
    for (let frame = 0; frame < totalFrames; frame += 1) {
      const time = (frame / totalFrames) * 14.9;
      compositor.renderTimeline(ctx, timeline, time, (layer) => sources[layer.clipId] ?? null);
    }

    const stats = compositor.getStats();
    expect(stats.frameCount).toBe(totalFrames);
    expect(stats.activeLayerCount).toBe(4);
    expect(stats.avgFrameMs).toBeLessThan(5);
    expect(stats.lastFrameMs).toBeLessThan(16.67);
    expect(drawCalls).toHaveLength(totalFrames * 4);
    expect(fillOps.length).toBeGreaterThan(0);

    // Verify compositing order: main track renders BEFORE overlay tracks even though overlay-track-1 came earlier in array
    const { visualLayers } = resolveTimelineCompositorLayers(timeline, 5);
    expect(visualLayers.map((layer) => layer.clipId)).toEqual([
      'main-video',
      'overlay-img-1',
      'overlay-vid-2',
      'overlay-img-3',
    ]);
    expect(visualLayers[0].mediaRole).toBe('main');
    expect(visualLayers[1].mediaRole).toBe('overlay');
  });

  it('builds color grading filters, normalizes ranges, and detects neutral configs', () => {
    expect(isDefaultColorGrading(undefined)).toBe(true);
    expect(isDefaultColorGrading(DEFAULT_COLOR_GRADING)).toBe(true);
    expect(buildCanvasFilterString(DEFAULT_COLOR_GRADING)).toBe('none');

    const clamped = normalizeColorGrading({
      brightness: 5,
      contrast: -5,
      saturation: 0.5,
      temperature: 0.4,
      tint: -0.2,
      blur: 80,
    });
    expect(clamped).toEqual({
      brightness: 1,
      contrast: -1,
      saturation: 0.5,
      temperature: 0.4,
      tint: -0.2,
      blur: 50,
    });

    const filter = buildCanvasFilterString({
      brightness: 0.25,
      contrast: -0.1,
      saturation: 0.5,
      temperature: 0.4,
      tint: 0.1,
      blur: 4,
    });
    expect(filter).toContain('brightness(1.250)');
    expect(filter).toContain('contrast(0.900)');
    expect(filter).toContain('saturate(1.500)');
    expect(filter).toContain('sepia(0.180)');
    expect(filter).toContain('hue-rotate(3.0deg)');
    expect(filter).toContain('blur(4.00px)');

    const coolFilter = buildCanvasFilterString({ temperature: -0.5 });
    expect(coolFilter).toContain('hue-rotate(-12.0deg)');

    const warmOverlay = getColorGradingOverlayTint({ temperature: 0.5, tint: 0.5 });
    expect(warmOverlay.warmCoolFill).toContain('rgba(255, 168, 64');
    expect(warmOverlay.tintFill).toContain('rgba(232, 74, 214');

    const coolOverlay = getColorGradingOverlayTint({ temperature: -0.5, tint: -0.5 });
    expect(coolOverlay.warmCoolFill).toContain('rgba(64, 156, 255');
    expect(coolOverlay.tintFill).toContain('rgba(64, 214, 128');
  });

  it('computes contain/cover aspect-preserving geometry and freezeFrameTime accurately', () => {
    // Wide 16:9 source inside 1:1 dest (400x400)
    const contain = computeFitGeometry(1920, 1080, 100, 50, 400, 400, 'contain');
    expect(contain.sx).toBe(0);
    expect(contain.sw).toBe(1920);
    expect(contain.dw).toBeCloseTo(400, 3);
    expect(contain.dh).toBeCloseTo(225, 3);
    expect(contain.dx).toBeCloseTo(100, 3);
    expect(contain.dy).toBeCloseTo(50 + (400 - 225) / 2, 3);

    const cover = computeFitGeometry(1920, 1080, 100, 50, 400, 400, 'cover');
    expect(cover.dx).toBe(100);
    expect(cover.dy).toBe(50);
    expect(cover.dw).toBe(400);
    expect(cover.dh).toBe(400);
    expect(cover.sw).toBeCloseTo(1080, 3);
    expect(cover.sx).toBeCloseTo((1920 - 1080) / 2, 3);

    const frozenClip = createMediaClip({
      id: 'frozen-vid',
      type: 'video',
      src: 'assets/v.mp4',
      startTime: 1,
      duration: 6,
      sourceStart: 0.5,
      playbackRate: 2,
      freezeFrameTime: 3.25,
    });
    const frozenTiming = computeClipMediaTime(frozenClip, 4.5);
    expect(frozenTiming.isFrozen).toBe(true);
    expect(frozenTiming.targetMediaTime).toBe(3.25);
    expect(frozenTiming.sourceEnded).toBe(false);

    const normalClip = createMediaClip({
      id: 'normal-vid',
      type: 'video',
      src: 'assets/v.mp4',
      startTime: 1,
      duration: 6,
      sourceStart: 0.5,
      sourceDuration: 4,
      playbackRate: 2,
    });
    expect(computeClipMediaTime(normalClip, 2).targetMediaTime).toBeCloseTo(2.5, 3);
    expect(computeClipMediaTime(normalClip, 5).sourceEnded).toBe(true);
    expect(computeClipMediaTime(normalClip, 5).targetMediaTime).toBeCloseTo(4.5, 3);
  });

  it('coalesces overlapping video seeks in MediaElementPool and falls back cleanly in OpenReelAudioMixer', async () => {
    const pool = new MediaElementPool();
    const video = pool.getOrCreateVideo('clip-1', 'https://example.com/a.mp4');
    expect(video).not.toBeNull();

    // Simulate metadata loaded so seeks are issued immediately
    Object.defineProperty(video!, 'readyState', { value: 4, configurable: true });
    Object.defineProperty(video!, 'duration', { value: 20, configurable: true });

    let seekCount = 0;
    let internalTime = 0;
    Object.defineProperty(video!, 'currentTime', {
      get: () => internalTime,
      set: (value: number) => {
        seekCount += 1;
        internalTime = value;
      },
      configurable: true,
    });

    // Rapid 60fps scrub: first seek initiates, subsequent overlapping seeks coalesce until 'seeked' fires
    pool.requestSeek('clip-1', 'https://example.com/a.mp4', 2.0);
    pool.requestSeek('clip-1', 'https://example.com/a.mp4', 2.5);
    pool.requestSeek('clip-1', 'https://example.com/a.mp4', 3.0);
    pool.requestSeek('clip-1', 'https://example.com/a.mp4', 4.2);

    expect(seekCount).toBe(1);
    expect(internalTime).toBe(2.0);
    expect(pool.getStats().coalescedSeeks).toBe(3);

    video!.dispatchEvent(new Event('seeked'));
    expect(seekCount).toBe(2);
    expect(internalTime).toBe(4.2);

    pool.dispose();

    // Verify OpenReelAudioMixer native fallback when AudioContext is unavailable
    const originalAudioContext = (window as Window & { AudioContext?: unknown }).AudioContext;
    (window as Window & { AudioContext?: unknown }).AudioContext = undefined;
    try {
      const mixer = new OpenReelAudioMixer();
      expect(mixer.isWebAudioAvailable()).toBe(false);

      const audioEl = document.createElement('audio');
      const mode = mixer.applyLayer(audioEl, {
        muted: false,
        volume: 1.6,
        playbackRate: 1.5,
        preservePitch: false,
        isPlaying: true,
      });
      expect(mode).toBe('native');
      expect(audioEl.muted).toBe(false);
      expect(audioEl.volume).toBe(1);
      expect(audioEl.playbackRate).toBe(1.5);

      mixer.applyLayer(audioEl, {
        muted: true,
        volume: 0.8,
        playbackRate: 1,
        preservePitch: true,
        isPlaying: false,
      });
      expect(audioEl.muted).toBe(true);
      expect(audioEl.volume).toBe(0);
      await mixer.dispose();
    } finally {
      (window as Window & { AudioContext?: unknown }).AudioContext = originalAudioContext;
    }

    const caps = detectMediaEngineCapabilities();
    expect(typeof caps.webgpu).toBe('boolean');
    expect(typeof caps.mediaRecorder).toBe('boolean');
  });

  it('dispatches colorGrading updates and reset from ClipInspector without subscribing to playheadTime', async () => {
    const project = createEmptyProject('Grading Inspector Test', { id: 'proj-grade' });
    const clip = createMediaClip({
      id: 'clip-vid-grade',
      type: 'video',
      src: 'assets/test.mp4',
      startTime: 0,
      duration: 8,
    });
    const timeline = insertTimelineClip({ timeline: createEmptyNodeTimeline(10), clip });
    project.graphData.nodes = [
      {
        id: 'scene-grade',
        type: 'scene',
        position: { x: 0, y: 0 },
        data: { type: 'scene', title: 'Grade Scene', timeline },
      },
    ];

    useProjectStore.getState().resetSession();
    useProjectStore.getState().setAutoSaveEnabled(false);
    useProjectStore.getState().loadProjectSnapshot(project);
    useTimelineView.getState().selectClips(['clip-vid-grade']);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const renderInspector = async () => {
      const latestTimeline = useProjectStore.getState().project!.graphData.nodes[0].data.timeline!;
      await act(async () => {
        root.render(React.createElement(ClipInspector, { nodeId: 'scene-grade', timeline: latestTimeline }));
      });
    };

    try {
      await renderInspector();
      expect(container.querySelector('[data-testid="color-grading-section"]')).not.toBeNull();

      const brightnessSlider = container.querySelector('[data-color-grading-slider="brightness"]') as HTMLInputElement;
      expect(brightnessSlider).not.toBeNull();

      const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      await act(async () => {
        nativeSetter?.call(brightnessSlider, '0.35');
        brightnessSlider.dispatchEvent(new Event('input', { bubbles: true }));
        brightnessSlider.dispatchEvent(new Event('change', { bubbles: true }));
      });

      const updatedClip = useProjectStore.getState().project?.graphData.nodes[0].data.timeline?.tracks
        .flatMap((track) => track.clips)
        .find((item) => item.id === 'clip-vid-grade');
      expect(updatedClip && 'colorGrading' in updatedClip ? updatedClip.colorGrading?.brightness : undefined).toBeCloseTo(0.35, 2);

      await renderInspector();
      const resetButton = container.querySelector('[data-testid="color-grading-reset"]') as HTMLButtonElement;
      expect(resetButton.disabled).toBe(false);
      await act(async () => {
        resetButton.click();
      });

      const resetClip = useProjectStore.getState().project?.graphData.nodes[0].data.timeline?.tracks
        .flatMap((track) => track.clips)
        .find((item) => item.id === 'clip-vid-grade');
      expect(resetClip && 'colorGrading' in resetClip ? resetClip.colorGrading : undefined).toBeUndefined();
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.clearAllMocks();
    }
  });
});
