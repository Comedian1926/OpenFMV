export const AI_TOOL_NAMES = [
  'graph.get',
  'graph.add_node',
  'graph.update_node',
  'graph.connect',
  'graph.remove_node',
  'timeline.get',
  'timeline.add_media_clip',
  'timeline.split_clip',
  'timeline.add_button',
  'project.list_assets',
  'project.import_asset',
] as const;

export type AiToolName = (typeof AI_TOOL_NAMES)[number];

export type AiToolTier = 'graph_structure' | 'timeline_interaction' | 'inspection_validation';

export const AI_TOOL_TIERS: Record<AiToolName, AiToolTier> = {
  'graph.get': 'inspection_validation',
  'graph.add_node': 'graph_structure',
  'graph.update_node': 'graph_structure',
  'graph.connect': 'graph_structure',
  'graph.remove_node': 'graph_structure',
  'timeline.get': 'inspection_validation',
  'timeline.add_media_clip': 'timeline_interaction',
  'timeline.split_clip': 'timeline_interaction',
  'timeline.add_button': 'timeline_interaction',
  'project.list_assets': 'inspection_validation',
  'project.import_asset': 'timeline_interaction',
};

export const isAiToolName = (value: unknown): value is AiToolName => (
  typeof value === 'string' && (AI_TOOL_NAMES as readonly string[]).includes(value)
);

export const toWireAiToolName = (toolName: AiToolName): string => toolName.replace(/\./g, '_');

const AI_TOOL_NAME_ALIASES: ReadonlyMap<string, AiToolName> = new Map(
  AI_TOOL_NAMES.flatMap((name) => [
    [name, name] as const,
    [toWireAiToolName(name), name] as const,
  ])
);

export const normalizeAiToolName = (value: unknown): AiToolName | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const stripped = trimmed
    .replace(/^mcp__openfmv__/i, '')
    .replace(/^openfmv(?:__|[:./]+)/i, '');
  return AI_TOOL_NAME_ALIASES.get(stripped) ?? null;
};

export type AiSessionState = 'idle' | 'starting' | 'ready' | 'running' | 'error' | 'stopped';

export interface AiSessionStartOptions {
  projectId: string;
  projectTitle?: string;
  provider?: string;
  paseoUrl?: string;
  paseoPassword?: string;
  backend?: 'paseo' | 'scripted';
  conversationContext?: string;
  mentionedPluginIds?: string[];
}

export type PaseoProbeConnectionStatus =
  | 'connected'
  | 'disconnected'
  | 'auth_required'
  | 'auth_failed';

export interface PaseoDiscoveredModel {
  id: string;
  label: string;
  description?: string;
  isDefault?: boolean;
}

export interface PaseoCustomModel {
  id: string;
  label: string;
  description?: string;
  isDefault?: boolean;
}

export interface PaseoProviderUpdateCheck {
  status: 'current' | 'available' | 'unknown' | 'error';
  versions?: string[];
  message?: string;
}

export type PaseoCustomProviderBase =
  | 'claude'
  | 'codex'
  | 'copilot'
  | 'opencode'
  | 'pi'
  | 'omp'
  | 'acp';

export interface PaseoDiscoveredProvider {
  id: string;
  label: string;
  description?: string;
  source?: 'builtin' | 'custom';
  status: 'ready' | 'loading' | 'error' | 'unavailable';
  enabled: boolean;
  installed?: boolean;
  version?: string | null;
  fetchedAt?: string | null;
  canUpdate?: boolean;
  installUrl?: string | null;
  updateUrl?: string | null;
  docsUrl?: string | null;
  error?: string;
  models: PaseoDiscoveredModel[];
  shownModels?: string[];
  additionalModels?: PaseoCustomModel[];
}

export interface PaseoUsageWindow {
  id: string;
  label: string;
  usedPct?: number | null;
  remainingPct?: number | null;
  resetsAt?: string | null;
  tone?: 'default' | 'warning' | 'danger' | 'ok';
}

export interface PaseoUsageBalance {
  id: string;
  label: string;
  used?: number | null;
  remaining?: number | null;
  limit?: number | null;
  unit: 'tokens' | 'usd' | 'credits' | 'requests';
}

export interface PaseoUsageReportItem {
  id: string;
  sourceId: string;
  sourceLabel: string;
  accountLabel?: string | null;
  fetchedAt: string;
  status: 'available' | 'unavailable' | 'error';
  planLabel?: string | null;
  windows: PaseoUsageWindow[];
  balances: PaseoUsageBalance[];
  error?: string | null;
}

export interface PaseoDaemonProbeOptions {
  paseoUrl?: string;
  password?: string;
  forceRefreshUsage?: boolean;
  reportIds?: string[];
}

export interface PaseoDaemonProbeResult {
  status: PaseoProbeConnectionStatus;
  url: string;
  providers: PaseoDiscoveredProvider[];
  defaultProvider: string | null;
  usageReports?: PaseoUsageReportItem[];
  error?: string | null;
}

export interface PaseoSetProviderEnabledOptions {
  paseoUrl?: string;
  password?: string;
  providerId: string;
  enabled: boolean;
}

export interface PaseoSetProviderEnabledResult {
  ok: boolean;
  providerId: string;
  enabled: boolean;
  error?: string;
}

export type PaseoProviderActionRequest =
  | {
      action: 'check_updates';
      paseoUrl?: string;
      password?: string;
      providerId: string;
      refresh?: boolean;
    }
  | {
      action: 'run_update';
      paseoUrl?: string;
      password?: string;
      providerId: string;
    }
  | {
      action: 'refresh_models';
      paseoUrl?: string;
      password?: string;
      providerId: string;
    }
  | {
      action: 'patch_config';
      paseoUrl?: string;
      password?: string;
      providerId: string;
      enabled?: boolean;
      shownModels?: string[];
      additionalModels?: PaseoCustomModel[];
    }
  | {
      action: 'add_custom_provider';
      paseoUrl?: string;
      password?: string;
      providerId: string;
      label: string;
      extendsProvider: PaseoCustomProviderBase;
      command?: string[];
    }
  | {
      action: 'remove_custom_provider';
      paseoUrl?: string;
      password?: string;
      providerId: string;
    }
  | {
      action: 'diagnostic';
      paseoUrl?: string;
      password?: string;
      providerId: string;
    };

export interface PaseoProviderActionResult {
  ok: boolean;
  provider?: PaseoDiscoveredProvider | null;
  updateCheck?: PaseoProviderUpdateCheck | null;
  updateMessage?: string | null;
  diagnostic?: string | null;
  error?: string | null;
}

export interface AiSessionStatus {
  active: boolean;
  sessionId: string | null;
  backend: string;
  state: AiSessionState;
  projectId: string | null;
  provider?: string;
  mcpUrl?: string | null;
  sandboxCwd?: string | null;
  error?: string | null;
}

export interface AiToolCallRequest {
  requestId: string;
  sessionId?: string;
  toolName: string;
  args: Record<string, unknown>;
}

export type AiToolCallResult =
  | { ok: true; data: unknown }
  | { ok: false; error: string };

export type AiSessionEvent =
  | { type: 'session_started'; sessionId: string; provider?: string; timestamp: string }
  | { type: 'status'; sessionId: string | null; state: AiSessionState; message?: string; timestamp: string }
  | { type: 'turn_started'; sessionId: string; turnId?: string; timestamp: string }
  | { type: 'reasoning_delta'; sessionId: string; text: string; timestamp: string }
  | { type: 'message_delta'; sessionId: string; text: string; messageId?: string; timestamp: string }
  | { type: 'message'; sessionId: string; role: 'assistant' | 'system'; text: string; messageId?: string; timestamp: string }
  | {
      type: 'tool_call';
      sessionId: string;
      callId?: string;
      toolName: string;
      status: 'running' | 'completed' | 'failed';
      summary?: string;
      detailType?: string;
      args?: Record<string, unknown>;
      result?: unknown;
      error?: string;
      timestamp: string;
    }
  | { type: 'turn_completed'; sessionId: string; turnId?: string; finalText?: string; timestamp: string }
  | { type: 'turn_failed'; sessionId: string; turnId?: string; error: string; timestamp: string }
  | { type: 'session_stopped'; sessionId: string | null; reason?: string; timestamp: string }
  | { type: 'error'; sessionId: string | null; error: string; timestamp: string };

export interface AgentBackendSessionConfig {
  sessionId: string;
  projectId: string;
  projectTitle?: string;
  sandboxCwd: string;
  mcpUrl: string;
  mcpToken: string;
  provider?: string;
  paseoUrl?: string;
  paseoPassword?: string;
  systemPrompt?: string;
  conversationContext?: string;
  extraMcpServers?: Record<string, unknown>;
  enabledMediaServers?: string[];
}

export interface AgentBackend {
  createSession(config: AgentBackendSessionConfig): Promise<AiSessionStatus>;
  sendMessage(text: string): Promise<void>;
  stopSession(reason?: string): Promise<void>;
  onEvent(listener: (event: AiSessionEvent) => void): () => void;
  getStatus(): AiSessionStatus;
  dispose(): Promise<void>;
}
