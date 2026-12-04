import { NODE_TIMELINE_VERSION } from '../rules/constants';
import {
  AppNode,
  BakedNodeManifest,
  ButtonChoiceClip,
  clampTimelineMediaPlaybackRate,
  getClipEndTime,
  isMediaClipType,
  isQteButtonClip,
  OpenFMVProject,
  roundTimelineTime,
  TimelineMediaClip,
} from '../schema';

import { OpenReelCompositor, resolveTimelineCompositorLayers } from './compositor';
import { MediaElementPool } from './mediaPool';
import {
  BakedSegmentBlob,
  BakedSegmentRecord,
  BakeSegmentSpec,
  detectMediaEngineCapabilities,
  DrawSourceLike,
  selectPreferredWebmMimeType,
} from './types';

export const SEGMENT_CUT_EPSILON = 0.01;

const getActiveMediaClipsForNode = (node: AppNode): TimelineMediaClip[] => {
  const timeline = node.data?.timeline;
  if (!timeline || timeline.version !== NODE_TIMELINE_VERSION || !Array.isArray(timeline.tracks)) {
    return [];
  }
  const result: TimelineMediaClip[] = [];
  for (const track of timeline.tracks) {
    if (track.hidden || track.type !== 'media') continue;
    for (const clip of track.clips) {
      if (clip.enabled === false || clip.hidden === true) continue;
      if (clip.type === 'button' || !isMediaClipType(clip.type) || !clip.src) continue;
      result.push(clip);
    }
  }
  return result;
};

const getActiveButtonClipsForNode = (node: AppNode): ButtonChoiceClip[] => {
  const timeline = node.data?.timeline;
  if (!timeline || timeline.version !== NODE_TIMELINE_VERSION || !Array.isArray(timeline.tracks)) {
    return [];
  }
  const result: ButtonChoiceClip[] = [];
  for (const track of timeline.tracks) {
    if (track.hidden || track.type !== 'interaction') continue;
    for (const clip of track.clips) {
      if (clip.enabled === false || clip.hidden === true) continue;
      if (clip.type !== 'button') continue;
      result.push(clip);
    }
  }
  return result;
};

const getMediaClipRuntimeEndTime = (clip: TimelineMediaClip): number => {
  const clipEnd = getClipEndTime(clip);
  if (clip.type !== 'video' && clip.type !== 'audio') return clipEnd;
  if (clip.type === 'video' && Number.isFinite(Number(clip.freezeFrameTime))) return clipEnd;
  const sourceDuration = Number(clip.sourceDuration);
  if (!Number.isFinite(sourceDuration) || sourceDuration <= 0) return clipEnd;
  const rate = clampTimelineMediaPlaybackRate(clip.playbackRate);
  return Math.min(clipEnd, clip.startTime + sourceDuration / rate);
};

export const getNodeBakeDuration = (node: AppNode): number => {
  const mediaClips = getActiveMediaClipsForNode(node);
  const buttonClips = getActiveButtonClipsForNode(node);
  if (mediaClips.length === 0 && buttonClips.length === 0) return 0;

  const mediaDuration = mediaClips.reduce(
    (max, clip) => Math.max(max, getMediaClipRuntimeEndTime(clip)),
    0
  );
  const interactionDuration = buttonClips.reduce(
    (max, clip) => Math.max(max, getClipEndTime(clip)),
    0
  );
  return roundTimelineTime(Math.max(mediaDuration, interactionDuration), 0.001);
};

export const computeNodeBakeSegments = (node: AppNode): BakeSegmentSpec[] => {
  const duration = getNodeBakeDuration(node);
  if (duration < SEGMENT_CUT_EPSILON) return [];

  const buttonClips = getActiveButtonClipsForNode(node);
  const rawCuts: number[] = [0, duration];
  const pauseEntries: { time: number; clipId: string }[] = [];

  for (const clip of buttonClips) {
    if (clip.pauseOnShow) {
      const pauseTime = Math.max(0, Math.min(duration, Number(clip.startTime) || 0));
      rawCuts.push(pauseTime);
      pauseEntries.push({ time: pauseTime, clipId: clip.id });
    }
    if (isQteButtonClip(clip)) {
      const qteEnd = Math.max(0, Math.min(duration, getClipEndTime(clip)));
      rawCuts.push(qteEnd);
    }
  }

  rawCuts.sort((a, b) => a - b);

  const dedupedCuts: number[] = [];
  for (const point of rawCuts) {
    if (dedupedCuts.length === 0) {
      dedupedCuts.push(point);
      continue;
    }
    const last = dedupedCuts[dedupedCuts.length - 1];
    if (point - last >= SEGMENT_CUT_EPSILON) {
      dedupedCuts.push(point);
    }
  }

  if (dedupedCuts.length > 0) {
    const last = dedupedCuts[dedupedCuts.length - 1];
    if (duration - last >= SEGMENT_CUT_EPSILON) {
      dedupedCuts.push(duration);
    } else {
      dedupedCuts[dedupedCuts.length - 1] = duration;
    }
  }

  const segments: BakeSegmentSpec[] = [];
  for (let index = 0; index < dedupedCuts.length - 1; index += 1) {
    const startTime = Number(dedupedCuts[index].toFixed(3));
    const endTime = Number(dedupedCuts[index + 1].toFixed(3));
    const segDuration = Number((endTime - startTime).toFixed(3));
    if (segDuration < SEGMENT_CUT_EPSILON) continue;

    const pauseClipIds = pauseEntries
      .filter((entry) => {
        if (Math.abs(entry.time - endTime) <= SEGMENT_CUT_EPSILON) return true;
        if (index === 0 && entry.time <= SEGMENT_CUT_EPSILON && startTime <= SEGMENT_CUT_EPSILON) return true;
        return false;
      })
      .map((entry) => entry.clipId);

    segments.push({
      id: `seg-${segments.length}`,
      startTime,
      endTime,
      duration: segDuration,
      pauseClipIds: Array.from(new Set(pauseClipIds)),
    });
  }

  return segments;
};

export const computeNodeSourceHash = (node: AppNode): string => {
  const payload = JSON.stringify(node.data?.timeline ?? null);
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
};

const bytesToBase64 = (bytes: Uint8Array): string => {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
};

export const blobToDataUrl = async (blob: Blob, fallbackMimeType = 'video/webm'): Promise<string> => {
  const mimeType = blob.type || fallbackMimeType;
  if (typeof blob.arrayBuffer === 'function') {
    const buffer = await blob.arrayBuffer();
    return `data:${mimeType};base64,${bytesToBase64(new Uint8Array(buffer))}`;
  }

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode baked segment blob as data URL'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
};

export interface BakeRecorderLike {
  mimeType?: string;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror?: ((event: unknown) => void) | null;
  start: (timeslice?: number) => void;
  stop: () => void;
}

export interface BakeNodeOptions {
  width?: number;
  height?: number;
  fps?: number;
  videoBitsPerSecond?: number;
  resolveMediaSrc?: (src: string) => string;
  renderSegment?: (
    spec: BakeSegmentSpec,
    context: { node: AppNode; mimeType: string; width: number; height: number; fps: number }
  ) => Promise<BakedSegmentBlob | { blob: Blob; mimeType?: string; dataUrl?: string }>;
  mediaRecorderFactory?: (stream: MediaStream, options: { mimeType: string; videoBitsPerSecond: number }) => BakeRecorderLike;
  onSegmentComplete?: (segment: BakedSegmentBlob, index: number, total: number) => void;
}

export interface BakeNodeResult {
  manifest: BakedNodeManifest;
  blobs: BakedSegmentBlob[];
}

const recordSegmentWithBrowserRecorder = async ({
  node,
  spec,
  width,
  height,
  fps,
  videoBitsPerSecond,
  mimeType,
  resolveMediaSrc,
  mediaRecorderFactory,
}: {
  node: AppNode;
  spec: BakeSegmentSpec;
  width: number;
  height: number;
  fps: number;
  videoBitsPerSecond: number;
  mimeType: string;
  resolveMediaSrc?: (src: string) => string;
  mediaRecorderFactory?: BakeNodeOptions['mediaRecorderFactory'];
}): Promise<BakedSegmentBlob> => {
  const timeline = node.data.timeline;
  if (!timeline) {
    throw new Error(`Node ${node.id} has no v3 timeline to bake`);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to acquire 2D canvas context for segment baking');
  }

  const captureStreamFn = (canvas as HTMLCanvasElement & { captureStream?: (frameRate?: number) => MediaStream }).captureStream;
  if (typeof captureStreamFn !== 'function') {
    throw new Error('HTMLCanvasElement.captureStream is unavailable');
  }

  const stream = captureStreamFn.call(canvas, fps);
  const recorder: BakeRecorderLike = mediaRecorderFactory
    ? mediaRecorderFactory(stream, { mimeType, videoBitsPerSecond })
    : (new MediaRecorder(stream, { mimeType, videoBitsPerSecond }) as unknown as BakeRecorderLike);

  const chunks: Blob[] = [];
  const recordingDone = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunks.push(event.data);
      }
    };
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: recorder.mimeType || mimeType }));
    };
    recorder.onerror = (error) => {
      reject(error instanceof Error ? error : new Error('MediaRecorder error while baking segment'));
    };
  });

  const compositor = new OpenReelCompositor({ width, height });
  const pool = new MediaElementPool();
  const totalFrames = Math.max(1, Math.ceil(spec.duration * fps));
  const frameStepSec = 1 / fps;

  recorder.start();

  try {
    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex += 1) {
      const timelineTime = Math.min(spec.endTime, spec.startTime + frameIndex * frameStepSec);
      const { visualLayers } = resolveTimelineCompositorLayers(timeline, timelineTime);

      const resolveSource = (layer: (typeof visualLayers)[number]): DrawSourceLike | null => {
        const resolvedUrl = resolveMediaSrc ? resolveMediaSrc(layer.src) : layer.src;
        if (layer.type === 'image') {
          return pool.getOrCreateImage(layer.clipId, resolvedUrl);
        }
        return pool.syncVideo(layer.clipId, resolvedUrl, {
          targetTime: layer.targetMediaTime,
          isPlaying: false,
          playbackRate: layer.playbackRate,
          preservePitch: true,
          muted: true,
          volume: 0,
          isFrozen: layer.freezeFrameTime !== undefined,
          sourceEnded: layer.sourceEnded,
        });
      };

      compositor.renderFrame(ctx, visualLayers, resolveSource, { width, height });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } finally {
    recorder.stop();
    pool.dispose();
    if (typeof stream.getTracks === 'function') {
      stream.getTracks().forEach((track) => track.stop());
    }
  }

  const blob = await recordingDone;
  const resolvedMime = blob.type || mimeType;
  const dataUrl = await blobToDataUrl(blob, resolvedMime);

  return {
    spec,
    mimeType: resolvedMime,
    blob,
    dataUrl,
    byteLength: blob.size,
  };
};

export const bakeNodeSegmentsToWebm = async (
  node: AppNode,
  options: BakeNodeOptions = {}
): Promise<BakeNodeResult | null> => {
  const specs = computeNodeBakeSegments(node);
  if (specs.length === 0) return null;

  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const fps = options.fps ?? 30;
  const videoBitsPerSecond = options.videoBitsPerSecond ?? 4_000_000;

  const capabilities = detectMediaEngineCapabilities();
  const canUseNativeRecorder = capabilities.canvas2d && capabilities.captureStream && capabilities.mediaRecorder;

  if (!options.renderSegment && !options.mediaRecorderFactory && !canUseNativeRecorder) {
    return null;
  }

  const mimeType = selectPreferredWebmMimeType() ?? 'video/webm';
  const blobs: BakedSegmentBlob[] = [];
  const manifestSegments: BakedSegmentRecord[] = [];

  for (let index = 0; index < specs.length; index += 1) {
    const spec = specs[index];
    let bakedBlob: BakedSegmentBlob;

    if (options.renderSegment) {
      const raw = await options.renderSegment(spec, { node, mimeType, width, height, fps });
      if ('spec' in raw && 'dataUrl' in raw && 'byteLength' in raw) {
        bakedBlob = raw;
      } else {
        const resolvedMime = raw.mimeType || raw.blob.type || mimeType;
        const dataUrl = raw.dataUrl ?? await blobToDataUrl(raw.blob, resolvedMime);
        bakedBlob = {
          spec,
          mimeType: resolvedMime,
          blob: raw.blob,
          dataUrl,
          byteLength: raw.blob.size,
        };
      }
    } else {
      bakedBlob = await recordSegmentWithBrowserRecorder({
        node,
        spec,
        width,
        height,
        fps,
        videoBitsPerSecond,
        mimeType,
        resolveMediaSrc: options.resolveMediaSrc,
        mediaRecorderFactory: options.mediaRecorderFactory,
      });
    }

    blobs.push(bakedBlob);
    manifestSegments.push({
      id: spec.id,
      startTime: spec.startTime,
      endTime: spec.endTime,
      videoPath: bakedBlob.dataUrl,
      src: bakedBlob.dataUrl,
      ...(spec.pauseClipIds.length > 0 ? { pauseClipIds: spec.pauseClipIds } : {}),
    });
    options.onSegmentComplete?.(bakedBlob, index, specs.length);
  }

  const duration = getNodeBakeDuration(node);
  const manifest: BakedNodeManifest = {
    nodeId: node.id,
    sourceHash: computeNodeSourceHash(node),
    duration,
    segments: manifestSegments,
    bakedAt: new Date().toISOString(),
  };

  return { manifest, blobs };
};

export interface PrepareBakedExportOptions extends BakeNodeOptions {
  reuseExisting?: boolean;
  onProgress?: (progress: { completed: number; total: number; nodeId: string }) => void;
}

export interface PrepareBakedExportResult {
  project: OpenFMVProject;
  bakedNodeCount: number;
  skippedNodeIds: string[];
}

export const prepareBakedExportProject = async (
  project: OpenFMVProject,
  options: PrepareBakedExportOptions = {}
): Promise<PrepareBakedExportResult> => {
  const existingBakedNodes = project.metadata?.bakedNodes ?? {};
  const nextBakedNodes: Record<string, BakedNodeManifest> = { ...existingBakedNodes };
  const skippedNodeIds: string[] = [];
  let bakedNodeCount = 0;

  const nodes = project.graphData?.nodes ?? [];
  const total = nodes.length;

  for (let index = 0; index < total; index += 1) {
    const node = nodes[index];
    const specs = computeNodeBakeSegments(node);
    const sourceHash = computeNodeSourceHash(node);
    const existing = existingBakedNodes[node.id];

    if (options.reuseExisting !== false && existing && existing.sourceHash === sourceHash && existing.segments.length > 0) {
      bakedNodeCount += 1;
      options.onProgress?.({ completed: index + 1, total, nodeId: node.id });
      continue;
    }

    if (specs.length === 0) {
      skippedNodeIds.push(node.id);
      options.onProgress?.({ completed: index + 1, total, nodeId: node.id });
      continue;
    }

    const result = await bakeNodeSegmentsToWebm(node, options);
    if (result) {
      nextBakedNodes[node.id] = result.manifest;
      bakedNodeCount += 1;
    } else {
      skippedNodeIds.push(node.id);
    }

    options.onProgress?.({ completed: index + 1, total, nodeId: node.id });
  }

  const nextProject: OpenFMVProject = {
    ...project,
    metadata: {
      ...project.metadata,
      ...(Object.keys(nextBakedNodes).length > 0 ? { bakedNodes: nextBakedNodes } : {}),
    },
  };

  return {
    project: nextProject,
    bakedNodeCount,
    skippedNodeIds,
  };
};
