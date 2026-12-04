const {
  BaseAgentBackend,
  OPENFMV_AI_TOOL_NAMES,
  assertSandboxDirectory,
  buildOpenFMVSystemPrompt,
} = require('./agent-backend');

const DEFAULT_PASEO_URL = 'ws://127.0.0.1:6767/ws';
const DEFAULT_PASEO_PROVIDER = 'claude/claude-sonnet-4-5';
const DEFAULT_CONNECT_TIMEOUT_MS = 5000;

const defaultLoadPaseoClientModule = async () => {
  return import('@getpaseo/client');
};

const formatDaemonUnavailableError = (url, cause) => {
  const detail = cause instanceof Error ? cause.message : String(cause || 'Connection failed');
  return new Error(
    `Cannot reach local Paseo daemon at ${url}. Start the local Paseo daemon (e.g. "paseo daemon start") or configure OPENFMV_PASEO_URL. (${detail})`
  );
};

const pickDefaultProviderFromSnapshot = (snapshot) => {
  const entries = Array.isArray(snapshot?.providers) ? snapshot.providers : [];
  for (const entry of entries) {
    if (!entry || entry.enabled === false || entry.status === 'unavailable' || entry.status === 'error') {
      continue;
    }
    const models = Array.isArray(entry.models) ? entry.models : [];
    const defaultModel = models.find((model) => model?.isDefault) || models[0];
    if (entry.provider && defaultModel?.id) {
      return `${entry.provider}/${defaultModel.id}`;
    }
  }
  return null;
};

class PaseoAgentBackend extends BaseAgentBackend {
  constructor(options = {}) {
    super('paseo');
    this.loadClientModule = options.loadClientModule || defaultLoadPaseoClientModule;
    this.defaultPaseoUrl = options.paseoUrl || process.env.OPENFMV_PASEO_URL || DEFAULT_PASEO_URL;
    this.defaultProvider = options.provider || process.env.OPENFMV_PASEO_PROVIDER || null;
    this.connectTimeoutMs = options.connectTimeoutMs || DEFAULT_CONNECT_TIMEOUT_MS;

    this.client = null;
    this.agentHandle = null;
    this.timelineSubscription = null;
    this.sessionConfig = null;
    this.turnActive = false;
  }

  async resolveProvider(client, requestedProvider) {
    const candidate = requestedProvider || this.defaultProvider;
    if (candidate && candidate.includes('/')) {
      return candidate;
    }

    try {
      if (client.providers && typeof client.providers.snapshot === 'function') {
        const snapshot = await client.providers.snapshot();
        const discovered = pickDefaultProviderFromSnapshot(snapshot);
        if (discovered) return discovered;
      }
    } catch {
      // Fall back to canonical default provider/model
    }

    return DEFAULT_PASEO_PROVIDER;
  }

  handleTimelineEvent(streamPayload) {
    const sessionId = this.sessionConfig?.sessionId || this.status.sessionId;
    if (!sessionId || !streamPayload || !streamPayload.event) return;

    const event = streamPayload.event;
    switch (event.type) {
      case 'turn_started':
        this.turnActive = true;
        this.setStatus({ state: 'running', error: null });
        this.emitEvent({
          type: 'turn_started',
          sessionId,
          turnId: event.turnId,
        });
        break;

      case 'turn_completed':
        this.turnActive = false;
        this.setStatus({ state: 'ready', error: null });
        this.emitEvent({
          type: 'turn_completed',
          sessionId,
          turnId: event.turnId,
        });
        break;

      case 'turn_failed':
        this.turnActive = false;
        this.setStatus({ state: 'error', error: event.error || 'AI turn failed' });
        this.emitEvent({
          type: 'turn_failed',
          sessionId,
          turnId: event.turnId,
          error: event.error || 'AI turn failed',
        });
        break;

      case 'turn_canceled':
        this.turnActive = false;
        this.setStatus({ state: 'ready', error: null });
        this.emitEvent({
          type: 'turn_failed',
          sessionId,
          turnId: event.turnId,
          error: event.reason || 'AI turn canceled',
        });
        break;

      case 'timeline': {
        const item = event.item;
        if (!item || typeof item !== 'object') break;
        if (item.type === 'assistant_message' && typeof item.text === 'string') {
          this.emitEvent({
            type: 'message',
            sessionId,
            role: 'assistant',
            text: item.text,
            messageId: item.messageId,
          });
        } else if (item.type === 'tool_call') {
          const mappedStatus = item.status === 'failed'
            ? 'failed'
            : item.status === 'completed'
              ? 'completed'
              : 'running';
          this.emitEvent({
            type: 'tool_call',
            sessionId,
            callId: item.callId,
            toolName: item.name,
            status: mappedStatus,
            error: item.error ? String(item.error) : undefined,
          });
        } else if (item.type === 'error' && typeof item.message === 'string') {
          this.emitEvent({
            type: 'error',
            sessionId,
            error: item.message,
          });
        }
        break;
      }

      case 'error':
        this.emitEvent({
          type: 'error',
          sessionId,
          error: event.error || 'Paseo stream error',
        });
        break;

      default:
        break;
    }
  }

  async createSession(config) {
    assertSandboxDirectory(config?.sandboxCwd);

    // Enforce at most 1 active session at a time
    if (this.agentHandle || this.client) {
      await this.stopSession('replaced');
    }

    const paseoUrl = config.paseoUrl || this.defaultPaseoUrl;
    this.sessionConfig = { ...config, paseoUrl };
    this.setStatus({
      active: false,
      sessionId: config.sessionId,
      state: 'starting',
      projectId: config.projectId,
      mcpUrl: config.mcpUrl,
      sandboxCwd: config.sandboxCwd,
      error: null,
    });

    const paseoModule = await this.loadClientModule();
    if (!paseoModule || typeof paseoModule.createPaseoClient !== 'function') {
      throw new Error('@getpaseo/client does not export createPaseoClient');
    }

    const client = paseoModule.createPaseoClient({
      url: paseoUrl,
      connectTimeoutMs: this.connectTimeoutMs,
      reconnect: { enabled: false },
    });

    try {
      await client.connect();
    } catch (error) {
      await client.close().catch(() => {});
      const friendlyError = formatDaemonUnavailableError(paseoUrl, error);
      this.setStatus({
        active: false,
        sessionId: null,
        state: 'error',
        error: friendlyError.message,
      });
      this.emitEvent({
        type: 'error',
        sessionId: config.sessionId,
        error: friendlyError.message,
      });
      throw friendlyError;
    }

    this.client = client;

    try {
      const provider = await this.resolveProvider(client, config.provider);
      const systemPrompt = config.systemPrompt || buildOpenFMVSystemPrompt(config.projectTitle);

      const handle = await client.agents.create({
        cwd: config.sandboxCwd,
        title: config.projectTitle ? `OpenFMV: ${config.projectTitle}` : 'OpenFMV AI Session',
        config: {
          provider,
          systemPrompt,
          mcpServers: {
            openfmv: {
              type: 'http',
              url: config.mcpUrl,
              headers: {
                Authorization: `Bearer ${config.mcpToken}`,
              },
              alwaysLoad: true,
            },
          },
          toolPolicy: {
            preapproved: OPENFMV_AI_TOOL_NAMES.map((tool) => ({
              kind: 'mcp',
              server: 'openfmv',
              tool,
            })),
          },
        },
      });

      this.agentHandle = handle;

      if (handle.timeline && typeof handle.timeline.subscribe === 'function') {
        const subscription = handle.timeline.subscribe((event) => {
          this.handleTimelineEvent(event);
        });
        this.timelineSubscription = subscription;
        if (subscription && subscription.ready && typeof subscription.ready.then === 'function') {
          await subscription.ready;
        }
      }

      const status = this.setStatus({
        active: true,
        sessionId: config.sessionId,
        state: 'ready',
        projectId: config.projectId,
        provider,
        mcpUrl: config.mcpUrl,
        sandboxCwd: config.sandboxCwd,
        error: null,
      });

      this.emitEvent({
        type: 'session_started',
        sessionId: config.sessionId,
        provider,
      });

      return status;
    } catch (error) {
      await this.stopSession('init_failed');
      const message = error instanceof Error ? error.message : String(error);
      this.setStatus({
        active: false,
        sessionId: null,
        state: 'error',
        error: message,
      });
      throw error;
    }
  }

  async sendMessage(text) {
    if (!this.agentHandle || !this.sessionConfig) {
      throw new Error('No active Paseo AI session');
    }
    const prompt = String(text || '').trim();
    if (!prompt) {
      throw new Error('Prompt message cannot be empty');
    }

    const sessionId = this.sessionConfig.sessionId;
    this.turnActive = true;
    this.setStatus({ state: 'running', error: null });
    this.emitEvent({
      type: 'turn_started',
      sessionId,
    });

    try {
      if (typeof this.agentHandle.run === 'function') {
        const result = await this.agentHandle.run(prompt);
        if (this.turnActive) {
          this.turnActive = false;
          this.setStatus({ state: 'ready', error: null });
          this.emitEvent({
            type: 'turn_completed',
            sessionId,
            finalText: typeof result?.finalText === 'string' ? result.finalText : undefined,
          });
        }
        return;
      }

      await this.agentHandle.send(prompt);
    } catch (error) {
      this.turnActive = false;
      const message = error instanceof Error ? error.message : String(error);
      this.setStatus({ state: 'error', error: message });
      this.emitEvent({
        type: 'turn_failed',
        sessionId,
        error: message,
      });
      throw error;
    }
  }

  async stopSession(reason = 'stopped') {
    const previousSessionId = this.sessionConfig?.sessionId || this.status.sessionId;
    const subscription = this.timelineSubscription;
    const handle = this.agentHandle;
    const client = this.client;

    this.timelineSubscription = null;
    this.agentHandle = null;
    this.client = null;
    this.sessionConfig = null;
    this.turnActive = false;

    if (subscription) {
      try {
        if (typeof subscription.release === 'function') {
          await subscription.release();
        } else if (typeof subscription === 'function') {
          subscription();
        }
      } catch {
        // Ignore cleanup failures
      }
    }

    if (handle) {
      try {
        if (typeof handle.archive === 'function') {
          await handle.archive();
        } else if (typeof handle.detach === 'function') {
          await handle.detach();
        }
      } catch {
        if (typeof handle.detach === 'function') {
          await handle.detach().catch(() => {});
        }
      }
    }

    if (client && typeof client.close === 'function') {
      await client.close().catch(() => {});
    }

    this.setStatus({
      active: false,
      sessionId: null,
      state: 'stopped',
      projectId: null,
      mcpUrl: null,
      sandboxCwd: null,
      error: null,
    });

    if (previousSessionId) {
      this.emitEvent({
        type: 'session_stopped',
        sessionId: previousSessionId,
        reason,
      });
    }
  }
}

module.exports = {
  DEFAULT_PASEO_PROVIDER,
  DEFAULT_PASEO_URL,
  PaseoAgentBackend,
  formatDaemonUnavailableError,
};
