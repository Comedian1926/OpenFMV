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
] as const;

export type AiToolName = (typeof AI_TOOL_NAMES)[number];

export const isAiToolName = (value: unknown): value is AiToolName => (
  typeof value === 'string' && (AI_TOOL_NAMES as readonly string[]).includes(value)
);

export type AiSessionState = 'idle' | 'starting' | 'ready' | 'running' | 'error' | 'stopped';

export interface AiSessionStartOptions {
  projectId: string;
  projectTitle?: string;
  provider?: string;
  paseoUrl?: string;
  backend?: 'paseo' | 'scripted';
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
  | { type: 'message_delta'; sessionId: string; text: string; messageId?: string; timestamp: string }
  | { type: 'message'; sessionId: string; role: 'assistant' | 'system'; text: string; messageId?: string; timestamp: string }
  | {
      type: 'tool_call';
      sessionId: string;
      callId?: string;
      toolName: string;
      status: 'running' | 'completed' | 'failed';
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
  systemPrompt?: string;
}

export interface AgentBackend {
  createSession(config: AgentBackendSessionConfig): Promise<AiSessionStatus>;
  sendMessage(text: string): Promise<void>;
  stopSession(reason?: string): Promise<void>;
  onEvent(listener: (event: AiSessionEvent) => void): () => void;
  getStatus(): AiSessionStatus;
  dispose(): Promise<void>;
}
