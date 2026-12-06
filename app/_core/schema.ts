import { z } from 'zod';

import { normalizeButtonStyleConfig } from './rules/buttonStyle';
import {
  DEFAULT_INTERACTION_CLIP_DURATION,
  DEFAULT_MEDIA_CLIP_DURATION,
  DEFAULT_NODE_TIMELINE_DURATION,
  INTERACTION_TRACK_ID,
  MEDIA_TRACK_ID,
  MIN_TIMELINE_CLIP_DURATION,
  NODE_TIMELINE_VERSION,
  OPENFMV_PROJECT_SCHEMA_VERSION,
} from './rules/constants';

export const UNSUPPORTED_PROJECT_VERSION_MESSAGE = '此项目由旧版本创建，不再支持';

export class UnsupportedProjectVersionError extends Error {
  readonly code = 'UNSUPPORTED_PROJECT_VERSION' as const;

  constructor(message = UNSUPPORTED_PROJECT_VERSION_MESSAGE) {
    super(message);
    this.name = 'UnsupportedProjectVersionError';
  }
}

export type NodeType = 'start' | 'scene' | 'end';

export interface XYPosition {
  x: number;
  y: number;
}

export interface OverlayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ColorGradingConfig {
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
  tint: number;
  blur: number;
}

export type TimelineTrackType = 'media' | 'interaction';
export type TimelineMediaClipType = 'video' | 'image' | 'audio';
export type TimelineInteractionClipType = 'button';
export type TimelineClipType = TimelineMediaClipType | TimelineInteractionClipType;
export type TimelineKeyframeProperty = 'opacity' | 'rotation' | 'x' | 'y' | 'width' | 'height' | 'volume';
export type TimelineKeyframeInterpolation = 'linear' | 'hold';
export type ButtonMode = 'normal' | 'qte';
export type ButtonQteInput = 'click' | 'space';
export type ButtonStylePreset = 'solid' | 'outline' | 'glass' | 'ghost';
export type ButtonStyleShape = 'rounded' | 'pill' | 'square' | 'oval' | 'diamond' | 'hexagon';
export type ButtonStyleShadow = 'none' | 'soft' | 'strong';
export type ButtonStyleBackgroundFit = 'cover' | 'contain' | 'stretch';

export interface TimelineClipKeyframe {
  id: string;
  property: TimelineKeyframeProperty;
  time: number;
  value: number;
  interpolation: TimelineKeyframeInterpolation;
}

export interface TimelineBookmark {
  id: string;
  time: number;
  label?: string;
  color?: string;
}

export interface BaseTimelineClip {
  id: string;
  type: TimelineClipType;
  startTime: number;
  duration: number;
  sourceStart?: number;
  sourceDuration?: number;
  name?: string;
  enabled: boolean;
  hidden: boolean;
  opacity: number;
  rotation: number;
  linkGroupId?: string;
  keyframes: TimelineClipKeyframe[];
}

export interface TimelineMediaClip extends BaseTimelineClip {
  type: TimelineMediaClipType;
  src: string;
  assetId?: string;
  poster?: string;
  playbackId?: string;
  muted: boolean;
  volume: number;
  playbackRate: number;
  preservePitch: boolean;
  freezeFrameTime?: number;
  fit: 'contain' | 'cover';
  rect?: OverlayRect;
  sourceAudioEnabled: boolean;
  sourceVideoClipId?: string;
  colorGrading?: ColorGradingConfig;
}

export interface ButtonQteConfig {
  input: ButtonQteInput;
  prompt?: string;
  clickCount?: number;
  keyLabel?: string;
  showCountdown?: boolean;
  showCueLabel?: boolean;
}

export interface ButtonStyleConfig {
  preset?: ButtonStylePreset;
  shape?: ButtonStyleShape;
  fillColor?: string;
  textColor?: string;
  borderColor?: string;
  fillOpacity?: number;
  borderOpacity?: number;
  borderWidth?: number;
  shadow?: ButtonStyleShadow;
  backgroundImageAssetId?: string | undefined;
  backgroundImageSrc?: string | undefined;
  backgroundImageFit?: ButtonStyleBackgroundFit | undefined;
}

export interface ButtonChoiceClip extends BaseTimelineClip {
  type: 'button';
  mode: ButtonMode;
  label: string;
  rect: OverlayRect;
  pauseOnShow: boolean;
  qte?: ButtonQteConfig;
  style?: ButtonStyleConfig;
}

export type TimelineInteractionClip = ButtonChoiceClip;
export type TimelineClip = TimelineMediaClip | TimelineInteractionClip;

export interface TimelineTrack {
  id: string;
  type: TimelineTrackType;
  name: string;
  mediaRole?: 'main' | 'overlay' | 'audio';
  locked: boolean;
  hidden: boolean;
  muted: boolean;
  collapsed: boolean;
  clips: TimelineClip[];
}

export interface TimelineTake {
  id: string;
  name: string;
  src: string;
  mediaType: 'video' | 'image';
  assetId?: string;
  poster?: string;
  duration?: number;
  sourceStart?: number;
  sourceDuration?: number;
  muted?: boolean;
  volume?: number;
  playbackRate?: number;
  fit?: 'contain' | 'cover';
  colorGrading?: ColorGradingConfig;
}

export interface NodeTimeline {
  version: 3;
  duration: number;
  tracks: TimelineTrack[];
  bookmarks: TimelineBookmark[];
  takes?: TimelineTake[];
  activeTakeId?: string;
  takeClipId?: string | null;
}

export type NodeData =
  | { type: 'start'; label?: string; title?: string; bodyText?: string; timeline?: NodeTimeline }
  | { type: 'scene'; title: string; bodyText?: string; timeline?: NodeTimeline }
  | { type: 'end'; label?: string; title?: string; bodyText?: string; timeline?: NodeTimeline };

export interface AppNode {
  id: string;
  type: NodeType;
  position: XYPosition;
  data: NodeData;
  hidden?: boolean;
  selected?: boolean;
  dragging?: boolean;
  draggable?: boolean;
  selectable?: boolean;
  connectable?: boolean;
  deletable?: boolean;
  width?: number;
  height?: number;
  measured?: { width?: number; height?: number };
  zIndex?: number;
  parentId?: string;
}

export interface AppEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  type?: string;
  animated?: boolean;
  hidden?: boolean;
  deletable?: boolean;
  selectable?: boolean;
  selected?: boolean;
  data?: Record<string, unknown>;
}

export interface OpenFMVGraph {
  nodes: AppNode[];
  edges: AppEdge[];
}

export interface OpenFMVAsset {
  id: string;
  type: 'image' | 'video' | 'audio' | 'text';
  name: string;
  path: string;
  relativePath: string;
  importedAt: string;
  metadata?: Record<string, unknown>;
}

export interface BakedNodeSegment {
  id: string;
  startTime: number;
  endTime: number;
  videoPath: string;
  pauseClipIds?: string[];
}

export interface BakedNodeManifest {
  nodeId: string;
  sourceHash: string;
  duration: number;
  segments: BakedNodeSegment[];
  bakedAt: string;
}

export interface OpenFMVProjectMetadata {
  description?: string;
  coverImage?: string;
  entryNodeId?: string;
  projectDirectory?: string;
  projectPath?: string;
  bakedNodes?: Record<string, BakedNodeManifest>;
}

export interface OpenFMVProject {
  schemaVersion: 2;
  id: string;
  title: string;
  graphData: OpenFMVGraph;
  assets: OpenFMVAsset[];
  metadata: OpenFMVProjectMetadata;
  createdAt: string;
  updatedAt: string;
}

const nonEmptyString = z.string().min(1);

export const overlayRectSchema: z.ZodType<OverlayRect> = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
});

export const colorGradingConfigSchema: z.ZodType<ColorGradingConfig> = z.object({
  brightness: z.number().finite().default(0),
  contrast: z.number().finite().default(0),
  saturation: z.number().finite().default(0),
  temperature: z.number().finite().default(0),
  tint: z.number().finite().default(0),
  blur: z.number().finite().min(0).default(0),
});

export const timelineKeyframePropertySchema = z.enum(['opacity', 'rotation', 'x', 'y', 'width', 'height', 'volume']);
export const timelineKeyframeInterpolationSchema = z.enum(['linear', 'hold']);

export const timelineClipKeyframeSchema: z.ZodType<TimelineClipKeyframe> = z.object({
  id: nonEmptyString,
  property: timelineKeyframePropertySchema,
  time: z.number().finite().min(0),
  value: z.number().finite(),
  interpolation: timelineKeyframeInterpolationSchema.default('linear'),
});

export const timelineBookmarkSchema: z.ZodType<TimelineBookmark> = z.object({
  id: nonEmptyString,
  time: z.number().finite().min(0),
  label: z.string().optional(),
  color: z.string().optional(),
});

export const buttonQteConfigSchema: z.ZodType<ButtonQteConfig> = z.object({
  input: z.enum(['click', 'space']),
  prompt: z.string().optional(),
  clickCount: z.number().finite().int().min(1).max(20).optional(),
  keyLabel: z.string().optional(),
  showCountdown: z.boolean().optional(),
  showCueLabel: z.boolean().optional(),
});

export const buttonStyleConfigSchema: z.ZodType<ButtonStyleConfig> = z.object({
  preset: z.enum(['solid', 'outline', 'glass', 'ghost']).optional(),
  shape: z.enum(['rounded', 'pill', 'square', 'oval', 'diamond', 'hexagon']).optional(),
  fillColor: z.string().optional(),
  textColor: z.string().optional(),
  borderColor: z.string().optional(),
  fillOpacity: z.number().finite().min(0).max(1).optional(),
  borderOpacity: z.number().finite().min(0).max(1).optional(),
  borderWidth: z.number().finite().min(0).max(4).optional(),
  shadow: z.enum(['none', 'soft', 'strong']).optional(),
  backgroundImageAssetId: z.string().optional(),
  backgroundImageSrc: z.string().optional(),
  backgroundImageFit: z.enum(['cover', 'contain', 'stretch']).optional(),
});

const baseTimelineClipFields = {
  id: nonEmptyString,
  startTime: z.number().finite().min(0),
  duration: z.number().finite().positive(),
  sourceStart: z.number().finite().min(0).optional(),
  sourceDuration: z.number().finite().min(0).optional(),
  name: z.string().optional(),
  enabled: z.boolean().default(true),
  hidden: z.boolean().default(false),
  opacity: z.number().finite().min(0).max(1).default(1),
  rotation: z.number().finite().default(0),
  linkGroupId: z.string().optional(),
  keyframes: z.array(timelineClipKeyframeSchema).default([]),
};

const timelineMediaClipObjectSchema = z.object({
  ...baseTimelineClipFields,
  type: z.enum(['video', 'image', 'audio']),
  src: nonEmptyString,
  assetId: z.string().optional(),
  poster: z.string().optional(),
  playbackId: z.string().optional(),
  muted: z.boolean().default(false),
  volume: z.number().finite().min(0).max(2).default(1),
  playbackRate: z.number().finite().min(0.01).max(5).default(1),
  preservePitch: z.boolean().default(true),
  freezeFrameTime: z.number().finite().min(0).optional(),
  fit: z.enum(['contain', 'cover']).default('contain'),
  rect: overlayRectSchema.optional(),
  sourceAudioEnabled: z.boolean().default(true),
  sourceVideoClipId: z.string().optional(),
  colorGrading: colorGradingConfigSchema.optional(),
});

const buttonChoiceClipObjectSchema = z.object({
  ...baseTimelineClipFields,
  type: z.literal('button'),
  mode: z.enum(['normal', 'qte']).default('normal'),
  label: z.string(),
  rect: overlayRectSchema,
  pauseOnShow: z.boolean().default(false),
  qte: buttonQteConfigSchema.optional(),
  style: buttonStyleConfigSchema.optional(),
});

export const timelineMediaClipSchema: z.ZodType<TimelineMediaClip> = timelineMediaClipObjectSchema;
export const buttonChoiceClipSchema: z.ZodType<ButtonChoiceClip> = buttonChoiceClipObjectSchema;

export const timelineClipSchema: z.ZodType<TimelineClip> = z.discriminatedUnion('type', [
  timelineMediaClipObjectSchema,
  buttonChoiceClipObjectSchema,
]);

export const timelineTrackSchema: z.ZodType<TimelineTrack> = z.object({
  id: nonEmptyString,
  type: z.enum(['media', 'interaction']),
  name: nonEmptyString,
  mediaRole: z.enum(['main', 'overlay', 'audio']).optional(),
  locked: z.boolean().default(false),
  hidden: z.boolean().default(false),
  muted: z.boolean().default(false),
  collapsed: z.boolean().default(false),
  clips: z.array(timelineClipSchema).default([]),
});

export const timelineTakeSchema: z.ZodType<TimelineTake> = z.object({
  id: nonEmptyString,
  name: nonEmptyString,
  src: nonEmptyString,
  mediaType: z.enum(['video', 'image']),
  assetId: z.string().optional(),
  poster: z.string().optional(),
  duration: z.number().finite().positive().optional(),
  sourceStart: z.number().finite().min(0).optional(),
  sourceDuration: z.number().finite().min(0).optional(),
  muted: z.boolean().optional(),
  volume: z.number().finite().min(0).max(2).optional(),
  playbackRate: z.number().finite().min(0.01).max(5).optional(),
  fit: z.enum(['contain', 'cover']).optional(),
  colorGrading: colorGradingConfigSchema.optional(),
});

export const nodeTimelineSchema: z.ZodType<NodeTimeline> = z.object({
  version: z.literal(NODE_TIMELINE_VERSION),
  duration: z.number().finite().positive(),
  tracks: z.array(timelineTrackSchema),
  bookmarks: z.array(timelineBookmarkSchema).default([]),
  takes: z.array(timelineTakeSchema).optional(),
  activeTakeId: z.string().optional(),
  takeClipId: z.string().nullable().optional(),
});

export const nodeDataSchema: z.ZodType<NodeData> = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('start'),
    label: z.string().optional(),
    title: z.string().optional(),
    bodyText: z.string().optional(),
    timeline: nodeTimelineSchema.optional(),
  }),
  z.object({
    type: z.literal('scene'),
    title: z.string(),
    bodyText: z.string().optional(),
    timeline: nodeTimelineSchema.optional(),
  }),
  z.object({
    type: z.literal('end'),
    label: z.string().optional(),
    title: z.string().optional(),
    bodyText: z.string().optional(),
    timeline: nodeTimelineSchema.optional(),
  }),
]);

export const appNodeSchema: z.ZodType<AppNode> = z.object({
  id: nonEmptyString,
  type: z.enum(['start', 'scene', 'end']),
  position: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
  }),
  data: nodeDataSchema,
  hidden: z.boolean().optional(),
  selected: z.boolean().optional(),
  dragging: z.boolean().optional(),
  draggable: z.boolean().optional(),
  selectable: z.boolean().optional(),
  connectable: z.boolean().optional(),
  deletable: z.boolean().optional(),
  width: z.number().finite().optional(),
  height: z.number().finite().optional(),
  measured: z.object({
    width: z.number().finite().optional(),
    height: z.number().finite().optional(),
  }).optional(),
  zIndex: z.number().finite().optional(),
  parentId: z.string().optional(),
});

export const appEdgeSchema: z.ZodType<AppEdge> = z.object({
  id: nonEmptyString,
  source: nonEmptyString,
  target: nonEmptyString,
  sourceHandle: z.string().nullable().optional(),
  targetHandle: z.string().nullable().optional(),
  type: z.string().optional(),
  animated: z.boolean().optional(),
  hidden: z.boolean().optional(),
  deletable: z.boolean().optional(),
  selectable: z.boolean().optional(),
  selected: z.boolean().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

export const openFMVGraphSchema: z.ZodType<OpenFMVGraph> = z.object({
  nodes: z.array(appNodeSchema),
  edges: z.array(appEdgeSchema),
});

export const openFMVAssetSchema: z.ZodType<OpenFMVAsset> = z.object({
  id: nonEmptyString,
  type: z.enum(['image', 'video', 'audio', 'text']),
  name: z.string(),
  path: nonEmptyString,
  relativePath: nonEmptyString,
  importedAt: nonEmptyString,
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const bakedNodeSegmentSchema: z.ZodType<BakedNodeSegment> = z.object({
  id: nonEmptyString,
  startTime: z.number().finite().min(0),
  endTime: z.number().finite().min(0),
  videoPath: nonEmptyString,
  pauseClipIds: z.array(z.string()).optional(),
});

export const bakedNodeManifestSchema: z.ZodType<BakedNodeManifest> = z.object({
  nodeId: nonEmptyString,
  sourceHash: nonEmptyString,
  duration: z.number().finite().min(0),
  segments: z.array(bakedNodeSegmentSchema),
  bakedAt: nonEmptyString,
});

export const openFMVProjectMetadataSchema: z.ZodType<OpenFMVProjectMetadata> = z.object({
  description: z.string().optional(),
  coverImage: z.string().optional(),
  entryNodeId: z.string().optional(),
  projectDirectory: z.string().optional(),
  projectPath: z.string().optional(),
  bakedNodes: z.record(z.string(), bakedNodeManifestSchema).optional(),
});

export const openFMVProjectSchema: z.ZodType<OpenFMVProject> = z.object({
  schemaVersion: z.literal(OPENFMV_PROJECT_SCHEMA_VERSION),
  id: nonEmptyString,
  title: nonEmptyString,
  graphData: openFMVGraphSchema,
  assets: z.array(openFMVAssetSchema),
  metadata: openFMVProjectMetadataSchema,
  createdAt: nonEmptyString,
  updatedAt: nonEmptyString,
});

export const parseOpenFMVProject = (raw: unknown): OpenFMVProject => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new UnsupportedProjectVersionError();
  }
  const version = (raw as { schemaVersion?: unknown }).schemaVersion;
  if (version !== OPENFMV_PROJECT_SCHEMA_VERSION) {
    throw new UnsupportedProjectVersionError();
  }
  return openFMVProjectSchema.parse(raw);
};

export const createTimelineId = () => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

export const roundTimelineTime = (value: number, precision = 0.01) => {
  if (!Number.isFinite(value)) return 0;
  return Number((Math.round(value / precision) * precision).toFixed(3));
};

export const clampTimelineTime = (value: number, duration = DEFAULT_NODE_TIMELINE_DURATION) => {
  if (!Number.isFinite(value)) return 0;
  return roundTimelineTime(Math.max(0, Math.min(duration, value)));
};

export const isMediaClipType = (type: unknown): type is TimelineMediaClipType => {
  return type === 'video' || type === 'image' || type === 'audio';
};

export const isInteractionClipType = (type: unknown): type is TimelineInteractionClipType => {
  return type === 'button';
};

export const isVisualMediaClip = (clip: TimelineMediaClip) => clip.type === 'video' || clip.type === 'image';

export const getClipTrackType = (clip: Pick<TimelineClip, 'type'>): TimelineTrackType => {
  return isMediaClipType(clip.type) ? 'media' : 'interaction';
};

export const getDefaultTrackIdForType = (type: TimelineTrackType) => {
  return type === 'interaction' ? INTERACTION_TRACK_ID : MEDIA_TRACK_ID;
};

export const getDefaultTrackName = (type: TimelineTrackType) => {
  return type === 'interaction' ? 'Interaction' : 'Media';
};

export const getDefaultMediaTrackName = (mediaRole?: TimelineTrack['mediaRole']) => {
  if (mediaRole === 'audio') return 'Audio';
  if (mediaRole === 'overlay') return 'Overlay';
  return 'Media';
};

export const getClipMediaTrackRole = (clip: Pick<TimelineClip, 'type'>): TimelineTrack['mediaRole'] => {
  return clip.type === 'audio' ? 'audio' : 'overlay';
};

export const getTrackMediaRole = (track: Partial<TimelineTrack>): TimelineTrack['mediaRole'] => {
  if (track.type !== 'media') return undefined;
  if (track.mediaRole === 'main' || track.mediaRole === 'overlay' || track.mediaRole === 'audio') return track.mediaRole;
  if (track.id === MEDIA_TRACK_ID) return 'main';

  const clips = Array.isArray(track.clips) ? track.clips : [];
  if (clips.length > 0 && clips.every((clip) => (clip as { type?: unknown }).type === 'audio')) return 'audio';
  return 'overlay';
};

export const getTimelineDuration = (timeline?: Partial<NodeTimeline> | null, fallback = DEFAULT_NODE_TIMELINE_DURATION) => {
  const duration = Number(timeline?.duration);
  return Number.isFinite(duration) && duration > 0 ? roundTimelineTime(duration) : fallback;
};

export const getClipDuration = (clip: { duration?: unknown; type?: unknown }) => {
  const duration = Number(clip.duration);
  if (Number.isFinite(duration) && duration > 0) return Math.max(MIN_TIMELINE_CLIP_DURATION, roundTimelineTime(duration));
  return isMediaClipType(clip.type) ? DEFAULT_MEDIA_CLIP_DURATION : DEFAULT_INTERACTION_CLIP_DURATION;
};

export const getClipEndTime = (clip: Pick<TimelineClip, 'startTime' | 'duration'>) => {
  const startTime = Number(clip.startTime) || 0;
  const duration = Number(clip.duration);
  if (Number.isFinite(duration) && duration > 0) return roundTimelineTime(startTime + duration);
  return roundTimelineTime(startTime + MIN_TIMELINE_CLIP_DURATION);
};

export const clampOverlayRect = (rect: OverlayRect): OverlayRect => {
  const width = Math.max(0.04, Math.min(1, Number(rect.width) || 0.2));
  const height = Math.max(0.04, Math.min(1, Number(rect.height) || 0.12));
  return {
    x: Math.max(0, Math.min(1 - width, Number(rect.x) || 0)),
    y: Math.max(0, Math.min(1 - height, Number(rect.y) || 0)),
    width,
    height,
  };
};

export const clampTimelineClipOpacity = (opacity: unknown) => {
  const value = Number(opacity);
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
};

export const clampTimelineClipRotation = (rotation: unknown) => {
  const value = Number(rotation);
  return Number.isFinite(value) ? value : 0;
};

export const clampTimelineMediaPlaybackRate = (playbackRate: unknown) => {
  const value = Number(playbackRate);
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.max(0.01, Math.min(5, value));
};

export const createDefaultColorGrading = (): ColorGradingConfig => ({
  brightness: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  tint: 0,
  blur: 0,
});

export const clampColorGradingConfig = (value: unknown): ColorGradingConfig | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const source = value as Record<string, unknown>;
  const clampRange = (input: unknown, min: number, max: number) => {
    const num = Number(input);
    if (!Number.isFinite(num)) return 0;
    return Math.max(min, Math.min(max, num));
  };
  return {
    brightness: clampRange(source.brightness, -1, 1),
    contrast: clampRange(source.contrast, -1, 1),
    saturation: clampRange(source.saturation, -1, 1),
    temperature: clampRange(source.temperature, -1, 1),
    tint: clampRange(source.tint, -1, 1),
    blur: clampRange(source.blur, 0, 50),
  };
};

export const isTimelineKeyframeProperty = (property: unknown): property is TimelineKeyframeProperty => (
  property === 'opacity' ||
  property === 'rotation' ||
  property === 'x' ||
  property === 'y' ||
  property === 'width' ||
  property === 'height' ||
  property === 'volume'
);

export const isTimelineKeyframeInterpolation = (interpolation: unknown): interpolation is TimelineKeyframeInterpolation => (
  interpolation === 'linear' || interpolation === 'hold'
);

export const clampTimelineKeyframeValue = (property: TimelineKeyframeProperty, value: unknown) => {
  if (property === 'opacity') return clampTimelineClipOpacity(value);
  if (property === 'rotation') return clampTimelineClipRotation(value);
  if (property === 'volume') {
    const nextValue = Number(value);
    return Number.isFinite(nextValue) ? Math.max(0, Math.min(2, nextValue)) : 1;
  }

  const nextValue = Number(value);
  if (!Number.isFinite(nextValue)) return property === 'width' || property === 'height' ? 0.1 : 0;
  if (property === 'width' || property === 'height') return Math.max(0.01, Math.min(1, nextValue));
  return Math.max(0, Math.min(1, nextValue));
};

export const getDefaultOverlayRect = (_type: TimelineInteractionClipType = 'button'): OverlayRect => {
  return { x: 0.39, y: 0.72, width: 0.22, height: 0.1 };
};

export const getButtonMode = (clip: Pick<ButtonChoiceClip, 'mode'> | null | undefined): ButtonMode => (
  clip?.mode === 'qte' ? 'qte' : 'normal'
);

export const isQteButtonClip = (clip: Pick<ButtonChoiceClip, 'mode'> | null | undefined) => (
  getButtonMode(clip) === 'qte'
);

export const normalizeButtonQteConfig = (value: unknown): ButtonQteConfig => {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const input = source.input === 'space' ? 'space' : 'click';
  const prompt = typeof source.prompt === 'string' && source.prompt.trim() ? source.prompt : undefined;
  const clickCount = Number.isFinite(Number(source.clickCount))
    ? Math.max(1, Math.min(20, Math.round(Number(source.clickCount))))
    : 1;
  const keyLabel = typeof source.keyLabel === 'string' && source.keyLabel.trim()
    ? (input === 'space' && source.keyLabel === 'Click' ? 'Space' : source.keyLabel)
    : (input === 'space' ? 'Space' : 'Click');
  return {
    input,
    ...(prompt ? { prompt } : {}),
    clickCount,
    keyLabel,
    showCountdown: source.showCountdown !== false,
    showCueLabel: source.showCueLabel !== false,
  };
};

export const createTimelineTrack = (
  type: TimelineTrackType,
  options: {
    id?: string;
    name?: string;
    mediaRole?: TimelineTrack['mediaRole'];
    locked?: boolean;
    hidden?: boolean;
    muted?: boolean;
    collapsed?: boolean;
    clips?: TimelineClip[];
  } = {}
): TimelineTrack => {
  const id = options.id || getDefaultTrackIdForType(type);
  const mediaRole = type === 'media'
    ? (options.mediaRole || (id === MEDIA_TRACK_ID ? 'main' : 'overlay'))
    : undefined;
  return {
    id,
    type,
    name: options.name || (type === 'media' ? getDefaultMediaTrackName(mediaRole) : getDefaultTrackName(type)),
    ...(mediaRole ? { mediaRole } : {}),
    locked: options.locked ?? false,
    hidden: options.hidden ?? false,
    muted: options.muted ?? false,
    collapsed: options.collapsed ?? false,
    clips: options.clips ?? [],
  };
};

export const createEmptyTimelineTrack = (
  type: TimelineTrackType,
  id = getDefaultTrackIdForType(type),
  options: { mediaRole?: TimelineTrack['mediaRole']; name?: string } = {}
): TimelineTrack => createTimelineTrack(type, { id, ...options });

export const createEmptyNodeTimeline = (duration = DEFAULT_NODE_TIMELINE_DURATION): NodeTimeline => ({
  version: NODE_TIMELINE_VERSION,
  duration: roundTimelineTime(Math.max(MIN_TIMELINE_CLIP_DURATION, duration)),
  tracks: [
    createTimelineTrack('media', { id: MEDIA_TRACK_ID, mediaRole: 'main' }),
    createTimelineTrack('interaction', { id: INTERACTION_TRACK_ID }),
  ],
  bookmarks: [],
});

const parseOptionalFiniteNumber = (value: unknown): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

export const createTimelineTake = ({
  id,
  name,
  src,
  mediaType,
  assetId,
  poster,
  duration,
  sourceStart,
  sourceDuration,
  muted,
  volume,
  playbackRate,
  fit,
  colorGrading,
}: Partial<TimelineTake> & { src: string; mediaType: 'video' | 'image' }): TimelineTake => {
  const safeName = typeof name === 'string' && name.trim()
    ? name.trim()
    : src.split(/[\\/]/).pop() || 'Take';
  const rawDuration = parseOptionalFiniteNumber(duration);
  const safeDuration = rawDuration !== undefined && rawDuration > 0
    ? Math.max(MIN_TIMELINE_CLIP_DURATION, roundTimelineTime(rawDuration))
    : undefined;
  const rawSourceStart = parseOptionalFiniteNumber(sourceStart);
  const safeSourceStart = rawSourceStart !== undefined
    ? Math.max(0, roundTimelineTime(rawSourceStart))
    : undefined;
  const rawSourceDuration = parseOptionalFiniteNumber(sourceDuration);
  const safeSourceDuration = rawSourceDuration !== undefined && rawSourceDuration >= 0
    ? roundTimelineTime(rawSourceDuration)
    : undefined;
  const rawVolume = parseOptionalFiniteNumber(volume);
  const safeVolume = rawVolume !== undefined
    ? Math.max(0, Math.min(2, rawVolume))
    : undefined;
  const rawPlaybackRate = parseOptionalFiniteNumber(playbackRate);
  const safePlaybackRate = rawPlaybackRate !== undefined
    ? clampTimelineMediaPlaybackRate(rawPlaybackRate)
    : undefined;
  const safeColorGrading = colorGrading ? clampColorGradingConfig(colorGrading) : undefined;

  return {
    id: typeof id === 'string' && id.trim() ? id : createTimelineId(),
    name: safeName,
    src,
    mediaType: mediaType === 'image' ? 'image' : 'video',
    ...(typeof assetId === 'string' ? { assetId } : {}),
    ...(typeof poster === 'string' ? { poster } : {}),
    ...(safeDuration !== undefined ? { duration: safeDuration } : {}),
    ...(safeSourceStart !== undefined ? { sourceStart: safeSourceStart } : {}),
    ...(safeSourceDuration !== undefined ? { sourceDuration: safeSourceDuration } : {}),
    ...(muted !== undefined ? { muted: Boolean(muted) } : {}),
    ...(safeVolume !== undefined ? { volume: safeVolume } : {}),
    ...(safePlaybackRate !== undefined ? { playbackRate: safePlaybackRate } : {}),
    ...(fit === 'contain' || fit === 'cover' ? { fit } : {}),
    ...(safeColorGrading ? { colorGrading: safeColorGrading } : {}),
  };
};

export const normalizeTimelineTake = (take: unknown): TimelineTake | null => {
  if (!take || typeof take !== 'object') return null;
  const source = take as Record<string, unknown>;
  if (typeof source.src !== 'string' || !source.src.trim()) return null;
  if (source.mediaType !== 'video' && source.mediaType !== 'image') return null;
  return createTimelineTake({
    id: typeof source.id === 'string' && source.id.trim() ? source.id : undefined,
    name: typeof source.name === 'string' ? source.name : undefined,
    src: source.src,
    mediaType: source.mediaType,
    assetId: typeof source.assetId === 'string' ? source.assetId : undefined,
    poster: typeof source.poster === 'string' ? source.poster : undefined,
    duration: parseOptionalFiniteNumber(source.duration),
    sourceStart: parseOptionalFiniteNumber(source.sourceStart),
    sourceDuration: parseOptionalFiniteNumber(source.sourceDuration),
    muted: typeof source.muted === 'boolean' ? source.muted : undefined,
    volume: parseOptionalFiniteNumber(source.volume),
    playbackRate: parseOptionalFiniteNumber(source.playbackRate),
    fit: source.fit === 'cover' || source.fit === 'contain' ? source.fit : undefined,
    colorGrading: clampColorGradingConfig(source.colorGrading),
  });
};

export const createTimelineBookmark = ({
  id,
  time,
  label,
  color,
}: {
  id?: string;
  time: number;
  label?: string;
  color?: string;
}): TimelineBookmark => ({
  id: id || createTimelineId(),
  time: Math.max(0, roundTimelineTime(time)),
  ...(label !== undefined ? { label } : {}),
  ...(color !== undefined ? { color } : {}),
});

export const createMediaClip = ({
  id,
  type,
  src,
  name,
  assetId,
  startTime = 0,
  duration,
  sourceStart = 0,
  sourceDuration,
  poster,
  playbackId,
  muted = false,
  volume = 1,
  playbackRate = 1,
  preservePitch = true,
  freezeFrameTime,
  fit = 'contain',
  rect,
  sourceAudioEnabled = true,
  sourceVideoClipId,
  colorGrading,
  enabled = true,
  hidden = false,
  opacity = 1,
  rotation = 0,
  linkGroupId,
  keyframes = [],
}: {
  id?: string;
  type: TimelineMediaClipType;
  src: string;
  name?: string;
  assetId?: string;
  startTime?: number;
  duration?: number;
  sourceStart?: number;
  sourceDuration?: number;
  poster?: string;
  playbackId?: string;
  muted?: boolean;
  volume?: number;
  playbackRate?: number;
  preservePitch?: boolean;
  freezeFrameTime?: number;
  fit?: 'contain' | 'cover';
  rect?: OverlayRect;
  sourceAudioEnabled?: boolean;
  sourceVideoClipId?: string;
  colorGrading?: ColorGradingConfig;
  enabled?: boolean;
  hidden?: boolean;
  opacity?: number;
  rotation?: number;
  linkGroupId?: string;
  keyframes?: TimelineClipKeyframe[];
}): TimelineMediaClip => {
  const safeDuration = Math.max(MIN_TIMELINE_CLIP_DURATION, roundTimelineTime(duration || DEFAULT_MEDIA_CLIP_DURATION));
  const safeSourceDuration = Number.isFinite(Number(sourceDuration)) && Number(sourceDuration) > 0
    ? Math.max(MIN_TIMELINE_CLIP_DURATION, roundTimelineTime(Number(sourceDuration)))
    : undefined;

  return {
    id: id || createTimelineId(),
    type,
    src,
    name: name || src.split(/[\\/]/).pop() || type,
    ...(assetId !== undefined ? { assetId } : {}),
    startTime: Math.max(0, roundTimelineTime(startTime)),
    duration: safeDuration,
    sourceStart: Math.max(0, roundTimelineTime(sourceStart)),
    ...(type === 'video' || type === 'audio' ? (safeSourceDuration !== undefined ? { sourceDuration: safeSourceDuration } : {}) : {}),
    enabled,
    hidden,
    opacity: clampTimelineClipOpacity(opacity),
    rotation: clampTimelineClipRotation(rotation),
    ...(linkGroupId ? { linkGroupId } : {}),
    keyframes: [...keyframes],
    muted: Boolean(muted),
    volume: Number.isFinite(Number(volume)) ? Math.max(0, Math.min(2, Number(volume))) : 1,
    playbackRate: clampTimelineMediaPlaybackRate(playbackRate),
    preservePitch: preservePitch !== false,
    ...(type === 'video' && Number.isFinite(Number(freezeFrameTime)) ? { freezeFrameTime: Math.max(0, roundTimelineTime(Number(freezeFrameTime))) } : {}),
    fit: fit === 'cover' ? 'cover' : 'contain',
    ...(rect ? { rect: clampOverlayRect(rect) } : {}),
    sourceAudioEnabled: type === 'video' ? sourceAudioEnabled !== false : true,
    ...(type === 'audio' && sourceVideoClipId ? { sourceVideoClipId } : {}),
    ...(poster !== undefined ? { poster } : {}),
    ...(playbackId !== undefined ? { playbackId } : {}),
    ...(colorGrading ? { colorGrading: clampColorGradingConfig(colorGrading) } : {}),
  };
};

export const createButtonClip = ({
  id,
  startTime = 0,
  duration,
  timelineDuration = DEFAULT_NODE_TIMELINE_DURATION,
  label = 'New choice',
  name = 'Button',
  mode = 'normal',
  rect,
  pauseOnShow = false,
  qte,
  style,
  enabled = true,
  hidden = false,
  opacity = 1,
  rotation = 0,
  linkGroupId,
  keyframes = [],
}: {
  id?: string;
  startTime?: number;
  duration?: number;
  timelineDuration?: number;
  label?: string;
  name?: string;
  mode?: ButtonMode;
  rect?: OverlayRect;
  pauseOnShow?: boolean;
  qte?: ButtonQteConfig;
  style?: ButtonStyleConfig;
  enabled?: boolean;
  hidden?: boolean;
  opacity?: number;
  rotation?: number;
  linkGroupId?: string;
  keyframes?: TimelineClipKeyframe[];
} = {}): ButtonChoiceClip => {
  const safeStart = clampTimelineTime(startTime, Math.max(timelineDuration, startTime + DEFAULT_INTERACTION_CLIP_DURATION));
  const safeDuration = duration !== undefined
    ? Math.max(MIN_TIMELINE_CLIP_DURATION, roundTimelineTime(duration))
    : Math.min(DEFAULT_INTERACTION_CLIP_DURATION, Math.max(MIN_TIMELINE_CLIP_DURATION, timelineDuration - safeStart || DEFAULT_INTERACTION_CLIP_DURATION));
  const safeMode: ButtonMode = mode === 'qte' ? 'qte' : 'normal';
  const normalizedStyle = normalizeButtonStyleConfig(style, safeMode);

  return {
    id: id || createTimelineId(),
    type: 'button',
    mode: safeMode,
    name,
    label,
    startTime: safeStart,
    duration: safeDuration,
    rect: clampOverlayRect(rect || getDefaultOverlayRect('button')),
    pauseOnShow: Boolean(pauseOnShow),
    ...(safeMode === 'qte' ? { qte: normalizeButtonQteConfig(qte) } : {}),
    ...(normalizedStyle ? { style: normalizedStyle } : {}),
    enabled,
    hidden,
    opacity: clampTimelineClipOpacity(opacity),
    rotation: clampTimelineClipRotation(rotation),
    ...(linkGroupId ? { linkGroupId } : {}),
    keyframes: [...keyframes],
  };
};

export const createInteractionClip = (
  _type: TimelineInteractionClipType,
  startTime: number,
  timelineDuration = DEFAULT_NODE_TIMELINE_DURATION
): ButtonChoiceClip => createButtonClip({ startTime, timelineDuration });

export const createDefaultGraphData = (): OpenFMVGraph => ({
  nodes: [
    {
      id: 'start-node',
      type: 'start',
      position: { x: 100, y: 100 },
      data: { type: 'start', label: 'Start' },
    },
  ],
  edges: [],
});

export const createEmptyProject = (
  title = 'Untitled Project',
  options: { id?: string; description?: string; createdAt?: string } = {}
): OpenFMVProject => {
  const timestamp = options.createdAt || new Date().toISOString();
  const graphData = createDefaultGraphData();
  return {
    schemaVersion: OPENFMV_PROJECT_SCHEMA_VERSION,
    id: options.id || createTimelineId(),
    title: title.trim() || 'Untitled Project',
    graphData,
    assets: [],
    metadata: {
      ...(options.description ? { description: options.description } : {}),
      entryNodeId: graphData.nodes[0]?.id,
    },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
};

type ClipRecord = Record<string, unknown> & { type?: unknown; id?: unknown };

const normalizeTimelineClipKeyframes = (clip: ClipRecord, duration: number): TimelineClipKeyframe[] => {
  if (!Array.isArray(clip.keyframes)) return [];
  return clip.keyframes
    .map((keyframe): TimelineClipKeyframe | null => {
      const source = keyframe as Record<string, unknown>;
      if (!isTimelineKeyframeProperty(source.property)) return null;
      const time = Number(source.time);
      if (!Number.isFinite(time)) return null;
      const interpolation: TimelineKeyframeInterpolation = isTimelineKeyframeInterpolation(source.interpolation)
        ? source.interpolation
        : 'linear';
      return {
        id: typeof source.id === 'string' && source.id ? source.id : createTimelineId(),
        property: source.property,
        time: roundTimelineTime(Math.max(0, Math.min(duration, time))),
        value: clampTimelineKeyframeValue(source.property, source.value),
        interpolation,
      };
    })
    .filter((keyframe): keyframe is TimelineClipKeyframe => Boolean(keyframe))
    .sort((first, second) => first.time - second.time || first.property.localeCompare(second.property));
};

const normalizeBaseClip = (clip: ClipRecord) => {
  const startTime = Math.max(0, roundTimelineTime(Number(clip.startTime) || 0));
  const duration = getClipDuration(clip);
  const keyframes = normalizeTimelineClipKeyframes(clip, duration);
  return {
    id: typeof clip.id === 'string' && clip.id ? clip.id : createTimelineId(),
    startTime,
    duration,
    ...(Number.isFinite(Number(clip.sourceStart)) ? { sourceStart: Math.max(0, roundTimelineTime(Number(clip.sourceStart))) } : {}),
    ...(Number.isFinite(Number(clip.sourceDuration)) ? { sourceDuration: Math.max(0, roundTimelineTime(Number(clip.sourceDuration))) } : {}),
    ...(typeof clip.name === 'string' ? { name: clip.name } : {}),
    enabled: clip.enabled !== false,
    hidden: clip.hidden === true,
    opacity: clampTimelineClipOpacity(clip.opacity),
    rotation: clampTimelineClipRotation(clip.rotation),
    ...(typeof clip.linkGroupId === 'string' && clip.linkGroupId ? { linkGroupId: clip.linkGroupId } : {}),
    keyframes,
  };
};

const normalizeMediaClip = (clip: ClipRecord): TimelineMediaClip | null => {
  if (!isMediaClipType(clip.type) || typeof clip.src !== 'string' || !clip.src) return null;
  const base = normalizeBaseClip(clip);
  const colorGrading = clampColorGradingConfig(clip.colorGrading);
  return {
    ...base,
    type: clip.type,
    src: clip.src,
    ...(typeof clip.assetId === 'string' ? { assetId: clip.assetId } : {}),
    ...(typeof clip.poster === 'string' ? { poster: clip.poster } : {}),
    ...(typeof clip.playbackId === 'string' ? { playbackId: clip.playbackId } : {}),
    muted: clip.muted === true,
    volume: Number.isFinite(Number(clip.volume)) ? Math.max(0, Math.min(2, Number(clip.volume))) : 1,
    playbackRate: clampTimelineMediaPlaybackRate(clip.playbackRate),
    preservePitch: clip.preservePitch !== false,
    ...(clip.type === 'video' && Number.isFinite(Number(clip.freezeFrameTime))
      ? { freezeFrameTime: Math.max(0, roundTimelineTime(Number(clip.freezeFrameTime))) }
      : {}),
    fit: clip.fit === 'cover' ? 'cover' : 'contain',
    ...(clip.rect ? { rect: clampOverlayRect(clip.rect as OverlayRect) } : {}),
    sourceAudioEnabled: clip.type === 'video' ? clip.sourceAudioEnabled !== false : true,
    ...(clip.type === 'audio' && typeof clip.sourceVideoClipId === 'string' && clip.sourceVideoClipId
      ? { sourceVideoClipId: clip.sourceVideoClipId }
      : {}),
    ...(colorGrading ? { colorGrading } : {}),
  };
};

const normalizeInteractionClip = (clip: ClipRecord): ButtonChoiceClip | null => {
  if (!isInteractionClipType(clip.type)) return null;
  const base = normalizeBaseClip(clip);
  const label = typeof clip.label === 'string' ? clip.label : 'Choice';
  const mode: ButtonMode = clip.mode === 'qte' ? 'qte' : 'normal';
  const style = normalizeButtonStyleConfig(clip.style, mode);

  return {
    ...base,
    type: 'button',
    mode,
    label,
    rect: clampOverlayRect((clip.rect as OverlayRect | undefined) || getDefaultOverlayRect('button')),
    pauseOnShow: clip.pauseOnShow === true,
    ...(mode === 'qte' ? { qte: normalizeButtonQteConfig(clip.qte) } : {}),
    ...(style ? { style } : {}),
  };
};

export const normalizeTimelineClip = (clip: unknown): TimelineClip | null => {
  if (!clip || typeof clip !== 'object') return null;
  const record = clip as ClipRecord;
  return normalizeMediaClip(record) || normalizeInteractionClip(record);
};

const normalizeTimelineTrack = (track: Partial<TimelineTrack>, fallbackType: TimelineTrackType): TimelineTrack => {
  const rawType = (track as { type?: unknown }).type;
  const type = rawType === 'media' || rawType === 'interaction' ? rawType : fallbackType;
  const mediaRole = getTrackMediaRole({ ...track, type });
  return {
    id: typeof track.id === 'string' && track.id ? track.id : getDefaultTrackIdForType(type),
    type,
    name: typeof track.name === 'string' && track.name
      ? track.name
      : (type === 'media' ? getDefaultMediaTrackName(mediaRole) : getDefaultTrackName(type)),
    ...(type === 'media' && mediaRole ? { mediaRole } : {}),
    locked: track.locked === true,
    hidden: track.hidden === true,
    muted: track.muted === true,
    collapsed: track.collapsed === true,
    clips: (Array.isArray(track.clips) ? track.clips : [])
      .map((clip) => normalizeTimelineClip(clip))
      .filter((clip): clip is TimelineClip => Boolean(clip))
      .filter((clip) => getClipTrackType(clip) === type)
      .sort((first, second) => first.startTime - second.startTime),
  };
};

const normalizeTimelineBookmark = (bookmark: unknown, timelineDuration: number): TimelineBookmark | null => {
  if (!bookmark || typeof bookmark !== 'object') return null;
  const source = bookmark as Record<string, unknown>;
  const time = Number(source.time);
  if (!Number.isFinite(time)) return null;
  return {
    id: typeof source.id === 'string' && source.id ? source.id : createTimelineId(),
    time: clampTimelineTime(time, timelineDuration),
    ...(typeof source.label === 'string' ? { label: source.label } : {}),
    ...(typeof source.color === 'string' ? { color: source.color } : {}),
  };
};

export const ensureNodeTimeline = (
  timeline?: Partial<NodeTimeline> | null,
  duration = DEFAULT_NODE_TIMELINE_DURATION
): NodeTimeline => {
  const fallback = createEmptyNodeTimeline(duration);
  const sourceTracks = Array.isArray(timeline?.tracks) ? timeline.tracks : [];
  const tracks = sourceTracks.map((track) => {
    const rawType = (track as { type?: unknown }).type;
    const trackType: TimelineTrackType = rawType === 'interaction' ? 'interaction' : 'media';
    return normalizeTimelineTrack(track as Partial<TimelineTrack>, trackType);
  });
  const withDefaults = tracks.length > 0 ? tracks : fallback.tracks;

  const timelineDuration = Math.max(
    getTimelineDuration(timeline, duration),
    ...withDefaults.flatMap((track) => track.clips.map(getClipEndTime)),
    DEFAULT_INTERACTION_CLIP_DURATION
  );

  const normalizedTakes = (Array.isArray(timeline?.takes) ? timeline.takes : [])
    .map((take) => normalizeTimelineTake(take))
    .filter((take): take is TimelineTake => Boolean(take));
  const activeTake = normalizedTakes.find((take) => take.id === timeline?.activeTakeId) ?? normalizedTakes[0];
  let takeClipId = timeline?.takeClipId;
  if (activeTake && takeClipId === undefined) {
    const matches = withDefaults.flatMap((track) => track.clips)
      .filter((clip) => clip.type === activeTake.mediaType && clip.src === activeTake.src);
    takeClipId = matches.length === 1 ? matches[0].id : null;
  }

  return {
    version: NODE_TIMELINE_VERSION,
    duration: roundTimelineTime(timelineDuration),
    tracks: withDefaults,
    bookmarks: (Array.isArray(timeline?.bookmarks) ? timeline.bookmarks : [])
      .map((bookmark) => normalizeTimelineBookmark(bookmark, timelineDuration))
      .filter((bookmark): bookmark is TimelineBookmark => Boolean(bookmark))
      .sort((first, second) => first.time - second.time),
    ...(normalizedTakes.length > 0 ? { takes: normalizedTakes } : {}),
    ...(activeTake ? { activeTakeId: activeTake.id, takeClipId } : {}),
  };
};

export const getTimelineTracksByType = (timeline: NodeTimeline | undefined, type: TimelineTrackType) => {
  return ensureNodeTimeline(timeline).tracks.filter((track) => track.type === type);
};

export const getTimelineClips = (timeline?: NodeTimeline | null): TimelineClip[] => {
  return ensureNodeTimeline(timeline).tracks.flatMap((track) => track.clips);
};

export const getMediaTimelineClips = (timeline?: NodeTimeline | null): TimelineMediaClip[] => {
  return getTimelineClips(timeline).filter((clip): clip is TimelineMediaClip => isMediaClipType(clip.type));
};

export const getInteractionTimelineClips = (timeline?: NodeTimeline | null): TimelineInteractionClip[] => {
  return getTimelineClips(timeline).filter((clip): clip is TimelineInteractionClip => isInteractionClipType(clip.type));
};

export const isTimelineClipActive = (clip: TimelineClip, time: number) => {
  if (!clip.enabled || clip.hidden) return false;
  const normalizedTime = Number(time) || 0;
  return normalizedTime >= clip.startTime && normalizedTime < getClipEndTime(clip);
};

export const getTimelineClipLocalTime = (clip: Pick<TimelineClip, 'startTime' | 'duration'>, timelineTime: number) => {
  return roundTimelineTime(Math.max(0, Math.min(clip.duration, (Number(timelineTime) || 0) - clip.startTime)));
};

export const getTimelineClipKeyframesForProperty = (
  clip: Pick<TimelineClip, 'keyframes'>,
  property: TimelineKeyframeProperty
) => {
  return [...(clip.keyframes || [])]
    .filter((keyframe) => keyframe.property === property)
    .sort((first, second) => first.time - second.time);
};

export const resolveTimelineKeyframedValue = ({
  clip,
  property,
  timelineTime,
  fallback,
}: {
  clip: Pick<TimelineClip, 'startTime' | 'duration' | 'keyframes'>;
  property: TimelineKeyframeProperty;
  timelineTime: number;
  fallback: number;
}) => {
  const keyframes = getTimelineClipKeyframesForProperty(clip, property);
  if (keyframes.length === 0) return fallback;

  const localTime = getTimelineClipLocalTime(clip, timelineTime);
  const previous = [...keyframes].reverse().find((keyframe) => keyframe.time <= localTime);
  const next = keyframes.find((keyframe) => keyframe.time >= localTime);
  if (!previous) return keyframes[0].value;
  if (!next) return keyframes[keyframes.length - 1].value;
  if (previous.id === next.id || previous.time === next.time) return previous.value;
  if (previous.interpolation === 'hold') return previous.value;

  const progress = (localTime - previous.time) / (next.time - previous.time);
  return clampTimelineKeyframeValue(property, previous.value + (next.value - previous.value) * progress);
};

export const resolveTimelineClipKeyframes = <TClip extends TimelineClip>(clip: TClip, timelineTime: number): TClip => {
  if (!clip.keyframes || clip.keyframes.length === 0) return clip;

  let nextClip = {
    ...clip,
    opacity: resolveTimelineKeyframedValue({
      clip,
      property: 'opacity',
      timelineTime,
      fallback: clampTimelineClipOpacity(clip.opacity),
    }),
    rotation: resolveTimelineKeyframedValue({
      clip,
      property: 'rotation',
      timelineTime,
      fallback: clampTimelineClipRotation(clip.rotation),
    }),
  } as TClip;

  if (nextClip.type === 'video' || nextClip.type === 'image' || nextClip.type === 'button') {
    const fallbackRect = nextClip.type === 'video' || nextClip.type === 'image'
      ? { x: 0, y: 0, width: 1, height: 1 }
      : getDefaultOverlayRect(nextClip.type);
    const rect = clampOverlayRect((nextClip.rect as OverlayRect | undefined) || fallbackRect);
    nextClip = {
      ...nextClip,
      rect: clampOverlayRect({
        x: resolveTimelineKeyframedValue({ clip, property: 'x', timelineTime, fallback: rect.x }),
        y: resolveTimelineKeyframedValue({ clip, property: 'y', timelineTime, fallback: rect.y }),
        width: resolveTimelineKeyframedValue({ clip, property: 'width', timelineTime, fallback: rect.width }),
        height: resolveTimelineKeyframedValue({ clip, property: 'height', timelineTime, fallback: rect.height }),
      }),
    } as TClip;
  }

  if (nextClip.type === 'video' || nextClip.type === 'audio') {
    nextClip = {
      ...nextClip,
      volume: resolveTimelineKeyframedValue({
        clip,
        property: 'volume',
        timelineTime,
        fallback: Number.isFinite(Number(nextClip.volume)) ? Math.max(0, Math.min(2, Number(nextClip.volume))) : 1,
      }),
    } as TClip;
  }

  return nextClip;
};

export const getTimelineQteDisplayName = (clip: Pick<TimelineInteractionClip, 'label' | 'name'>) => {
  const rawLabel = typeof clip.label === 'string'
    ? clip.label
    : typeof clip.name === 'string'
      ? clip.name
      : undefined;
  if (typeof rawLabel !== 'string') return 'QTE';

  const label = rawLabel.trim();
  if (!label) return '';
  return label === 'New choice' || label === 'Choice' ? 'QTE' : label;
};

export const getTimelineClipLabel = (clip: TimelineClip) => {
  if (clip.type === 'button') {
    if (isQteButtonClip(clip)) {
      const clickCount = Number.isFinite(Number(clip.qte?.clickCount))
        ? Math.max(1, Math.round(Number(clip.qte?.clickCount)))
        : 1;
      const input = clip.qte?.input === 'space'
        ? clip.qte.keyLabel || 'Space'
        : clickCount > 1
          ? `Click x${clickCount}`
          : 'Click';
      const name = getTimelineQteDisplayName(clip);
      return [name, input, `${roundTimelineTime(clip.duration).toFixed(2)}s`].filter(Boolean).join(' · ');
    }
    return typeof clip.label === 'string' ? clip.label : clip.name || 'Continue';
  }
  if (isMediaClipType(clip.type) && 'src' in clip) return clip.name || clip.src.split(/[\\/]/).pop() || clip.type;
  return clip.name || clip.type;
};
