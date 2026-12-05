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
  TimelineTake,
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

export type OpenFMVMediaPluginId =
  | 'jimeng-cli'
  | 'fal-mcp'
  | 'minimax-mcp'
  | 'elevenlabs-mcp'
  | 'kling-mcp'
  | 'volcengine-mcp'
  | 'comfyui-mcp';

export type OpenFMVMediaProviderType = 'image' | 'video' | 'audio';
export type OpenFMVMediaMcpTransport = 'stdio' | 'http' | 'sse';
export type OpenFMVMediaPluginKind = 'mcp' | 'cli-skill';

export interface OpenFMVMediaPluginDefinition {
  id: OpenFMVMediaPluginId;
  name: string;
  kind?: OpenFMVMediaPluginKind;
  types: OpenFMVMediaProviderType[];
  transport: 'stdio' | 'cli';
  command: string;
  args: string[];
  requiresApiKey: boolean;
  apiKeyEnvVar: string;
  secondarySecretEnvVar: string;
  endpointEnvVar: string;
  defaultEndpoint: string;
}

export type OpenFMVMediaCliPluginAction = 'inspect' | 'install' | 'login' | 'verify' | 'logout';

export interface OpenFMVMediaCliPluginActionRequest {
  pluginId: 'jimeng-cli';
  action: OpenFMVMediaCliPluginAction;
}

export type OpenFMVJimengAuthStatus =
  | 'not_installed'
  | 'not_logged_in'
  | 'waiting'
  | 'logged_in'
  | 'error';

export interface OpenFMVMediaCliPluginActionResult {
  ok: boolean;
  pluginId: 'jimeng-cli';
  installed: boolean;
  version: string | null;
  binaryPath: string | null;
  skillMdPath: string | null;
  loggedIn: boolean;
  authStatus: OpenFMVJimengAuthStatus;
  waitActive: boolean;
  verificationUrl?: string | null;
  userCode?: string | null;
  accountName?: string | null;
  creditBalance?: number | null;
  availableModelCount?: number | null;
  verified?: boolean;
  message?: string | null;
  error?: string | null;
}

export interface OpenFMVMediaPluginConfig {
  pluginId: OpenFMVMediaPluginId;
  enabled: boolean;
  apiKey: string;
  secondarySecret: string;
  endpoint: string;
}

export interface OpenFMVCustomMediaMcpServer {
  id: string;
  name: string;
  enabled: boolean;
  types: OpenFMVMediaProviderType[];
  transport: OpenFMVMediaMcpTransport;
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  headers: Record<string, string>;
}

export interface OpenFMVMediaProvidersConfig {
  mediaPlugins: OpenFMVMediaPluginConfig[];
  customMcpServers: OpenFMVCustomMediaMcpServer[];
}

export type OpenFMVMediaTestTarget =
  | { kind: 'builtin'; plugin: OpenFMVMediaPluginConfig }
  | { kind: 'custom'; server: OpenFMVCustomMediaMcpServer };

export interface OpenFMVConnectionTestResult {
  ok: boolean;
  message: string;
}
