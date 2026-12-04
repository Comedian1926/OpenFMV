import { BakedNodeSegment, ColorGradingConfig, OverlayRect } from '../schema';

export type CompositorMediaRole = 'main' | 'overlay';

export interface CompositorFrameLayer {
  clipId: string;
  trackId: string;
  mediaRole: CompositorMediaRole;
  type: 'video' | 'image';
  src: string;
  poster?: string;
  rect: OverlayRect;
  fit: 'contain' | 'cover';
  opacity: number;
  rotation: number;
  targetMediaTime: number;
  freezeFrameTime?: number;
  playbackRate: number;
  sourceEnded: boolean;
  colorGrading?: ColorGradingConfig;
  zIndex: number;
}

export interface CompositorAudioLayer {
  clipId: string;
  trackId: string;
  type: 'video' | 'audio';
  src: string;
  muted: boolean;
  volume: number;
  playbackRate: number;
  preservePitch: boolean;
  targetMediaTime: number;
  sourceEnded: boolean;
  freezeFrameTime?: number;
}

export interface CompositorRenderStats {
  lastFrameMs: number;
  avgFrameMs: number;
  maxFrameMs: number;
  frameCount: number;
  activeLayerCount: number;
  droppedFrames: number;
}

export interface BakeSegmentSpec {
  id: string;
  startTime: number;
  endTime: number;
  duration: number;
  pauseClipIds: string[];
}

export interface BakedSegmentBlob {
  spec: BakeSegmentSpec;
  mimeType: string;
  blob: Blob;
  dataUrl: string;
  byteLength: number;
}

export interface BakedSegmentRecord extends BakedNodeSegment {
  src?: string;
}

export interface MediaEngineCapabilities {
  webgpu: boolean;
  webCodecs: boolean;
  offscreenCanvas: boolean;
  canvas2d: boolean;
  mediaRecorder: boolean;
  captureStream: boolean;
  audioContext: boolean;
  preferredWebmMimeType: string | null;
}

export interface DrawSourceDimensions {
  width?: number;
  height?: number;
  videoWidth?: number;
  videoHeight?: number;
  naturalWidth?: number;
  naturalHeight?: number;
  readyState?: number;
  complete?: boolean;
}

export type DrawSourceLike = CanvasImageSource | DrawSourceDimensions;

export interface Canvas2DContextLike {
  canvas?: { width: number; height: number };
  fillStyle: string | CanvasGradient | CanvasPattern;
  globalAlpha: number;
  globalCompositeOperation: GlobalCompositeOperation | string;
  filter: string;
  save: () => void;
  restore: () => void;
  clearRect: (x: number, y: number, w: number, h: number) => void;
  fillRect: (x: number, y: number, w: number, h: number) => void;
  beginPath?: () => void;
  rect?: (x: number, y: number, w: number, h: number) => void;
  clip?: () => void;
  translate: (x: number, y: number) => void;
  rotate: (angle: number) => void;
  drawImage: (
    image: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ) => void;
}

export const PREFERRED_WEBM_MIME_TYPES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
] as const;

export const selectPreferredWebmMimeType = (): string | null => {
  if (typeof MediaRecorder === 'undefined') return null;
  if (typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'video/webm';
  }
  for (const candidate of PREFERRED_WEBM_MIME_TYPES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Continue trying fallback codecs
    }
  }
  return null;
};

export const detectMediaEngineCapabilities = (): MediaEngineCapabilities => {
  const hasNavigator = typeof navigator !== 'undefined';
  const hasWindow = typeof window !== 'undefined';
  const hasDocument = typeof document !== 'undefined';

  const webgpu = Boolean(hasNavigator && 'gpu' in navigator);
  const webCodecs = typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';
  const offscreenCanvas = typeof OffscreenCanvas !== 'undefined';

  let canvas2d = false;
  let captureStream = false;
  if (hasDocument) {
    try {
      const probe = document.createElement('canvas');
      canvas2d = Boolean(probe.getContext && probe.getContext('2d'));
      captureStream = typeof (probe as HTMLCanvasElement & { captureStream?: unknown }).captureStream === 'function';
    } catch {
      canvas2d = false;
      captureStream = false;
    }
  } else if (offscreenCanvas) {
    canvas2d = true;
  }

  const mediaRecorder = typeof MediaRecorder !== 'undefined';
  const audioContext = Boolean(
    hasWindow &&
    (typeof window.AudioContext === 'function' ||
      typeof (window as Window & { webkitAudioContext?: unknown }).webkitAudioContext === 'function')
  );

  return {
    webgpu,
    webCodecs,
    offscreenCanvas,
    canvas2d,
    mediaRecorder,
    captureStream,
    audioContext,
    preferredWebmMimeType: mediaRecorder ? selectPreferredWebmMimeType() : null,
  };
};
