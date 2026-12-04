export type {
  AppEdge,
  AppNode,
  BakedNodeManifest,
  BakedNodeSegment,
  BaseTimelineClip,
  ButtonChoiceClip,
  ButtonMode,
  ButtonQteConfig,
  ButtonQteInput,
  ButtonStyleBackgroundFit,
  ButtonStyleConfig,
  ButtonStylePreset,
  ButtonStyleShadow,
  ButtonStyleShape,
  ColorGradingConfig,
  NodeData,
  NodeTimeline,
  NodeType,
  OpenFMVAsset,
  OpenFMVGraph,
  OpenFMVProject,
  OpenFMVProjectMetadata,
  OverlayRect,
  TimelineBookmark,
  TimelineClip,
  TimelineClipKeyframe,
  TimelineClipType,
  TimelineInteractionClip,
  TimelineInteractionClipType,
  TimelineKeyframeInterpolation,
  TimelineKeyframeProperty,
  TimelineMediaClip,
  TimelineMediaClipType,
  TimelineTrack,
  TimelineTrackType,
  XYPosition,
} from '../_core/schema';

export interface GameExportConfig {
  gameTitle: string;
  outputDirectory: string;
  locale?: string;
  entryNodeId?: string;
  windowMode: 'windowed' | 'fullscreen' | 'borderless';
  resolution: {
    width: number;
    height: number;
  };
  includeDebugOverlay: boolean;
}

export type OpenFMVMediaProviderId =
  | 'openai-image'
  | 'doubao-image'
  | 'doubao-video'
  | 'google-imagen'
  | 'google-veo'
  | 'kling-video'
  | 'minimax-video'
  | 'minimax-tts'
  | 'elevenlabs-audio'
  | 'senseaudio';

export type OpenFMVMediaProviderType = 'image' | 'video' | 'audio';

export interface OpenFMVMediaProviderConfig {
  providerId: OpenFMVMediaProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface OpenFMVMediaProvidersConfig {
  mediaProviders: OpenFMVMediaProviderConfig[];
}

export interface OpenFMVConnectionTestResult {
  ok: boolean;
  message: string;
}
