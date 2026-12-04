const crypto = require('crypto');

const {
  OPENFMV_AI_TOOL_NAMES,
  SANDBOX_ROOT,
  buildOpenFMVSystemPrompt,
  cleanupSandboxDirectory,
  createSandboxDirectory,
} = require('./agent-backend');
const { OPENFMV_MCP_TOOLS, createLoopbackMcpServer } = require('./mcp-server');
const { DEFAULT_PASEO_PROVIDER, DEFAULT_PASEO_URL, PaseoAgentBackend } = require('./paseo-backend');
const { ScriptedAgentBackend } = require('./scripted-backend');

const createAiControlPlane = ({
  sendEventToRenderer = () => {},
  invokeRendererTool,
  defaultBackend = process.env.OPENFMV_AI_BACKEND || 'paseo',
  backendFactory,
} = {}) => {
  let activeBackend = null;
  let activeUnsubscribe = null;
  let activeSessionId = null;
  let activeSandboxCwd = null;
  let activeProjectId = null;

  const mcpServer = createLoopbackMcpServer({
    onToolCall: async (toolName, args) => {
      if (typeof invokeRendererTool !== 'function') {
        return { ok: false, error: 'No active editor tool bridge connected' };
      }
      return invokeRendererTool({
        requestId: crypto.randomUUID(),
        sessionId: activeSessionId || undefined,
        toolName,
        args,
      });
    },
  });

  const createBackendInstance = (backendType) => {
    if (typeof backendFactory === 'function') {
      return backendFactory(backendType);
    }
    if (backendType === 'scripted') {
      return new ScriptedAgentBackend();
    }
    return new PaseoAgentBackend();
  };

  const getIdleStatus = () => ({
    active: false,
    sessionId: null,
    backend: activeBackend ? activeBackend.backendName : defaultBackend,
    state: 'idle',
    projectId: null,
    mcpUrl: mcpServer.getUrl(),
    sandboxCwd: null,
    error: null,
  });

  const stopSession = async (reason = 'stopped') => {
    const backendToStop = activeBackend;
    const unsubscribe = activeUnsubscribe;
    const sandboxToClean = activeSandboxCwd;

    activeBackend = null;
    activeUnsubscribe = null;
    activeSessionId = null;
    activeSandboxCwd = null;
    activeProjectId = null;

    if (backendToStop) {
      try {
        await backendToStop.stopSession(reason);
      } catch {
        // Best-effort backend stop
      }
    }

    if (unsubscribe) {
      unsubscribe();
    }

    if (mcpServer.isRunning()) {
      mcpServer.rotateToken();
    }

    if (sandboxToClean) {
      cleanupSandboxDirectory(sandboxToClean);
    }

    return {
      active: false,
      sessionId: null,
      backend: backendToStop ? backendToStop.backendName : defaultBackend,
      state: 'stopped',
      projectId: null,
      mcpUrl: mcpServer.getUrl(),
      sandboxCwd: null,
      error: null,
    };
  };

  const startSession = async (options) => {
    if (!options || typeof options.projectId !== 'string' || !options.projectId.trim()) {
      throw new Error('Cannot start AI session without an open project');
    }

    // Enforce at most 1 active session at a time
    if (activeBackend) {
      await stopSession('replaced');
    }

    const mcpInfo = await mcpServer.start();
    const mcpToken = mcpServer.rotateToken();
    const sessionId = crypto.randomUUID();
    const sandboxCwd = createSandboxDirectory(sessionId);
    const backendType = options.backend || defaultBackend;
    const backend = createBackendInstance(backendType);

    activeBackend = backend;
    activeSessionId = sessionId;
    activeSandboxCwd = sandboxCwd;
    activeProjectId = options.projectId;
    activeUnsubscribe = backend.onEvent((event) => {
      sendEventToRenderer(event);
    });

    try {
      const status = await backend.createSession({
        sessionId,
        projectId: options.projectId,
        projectTitle: options.projectTitle,
        sandboxCwd,
        mcpUrl: mcpInfo.url,
        mcpToken,
        provider: options.provider,
        paseoUrl: options.paseoUrl,
        systemPrompt: buildOpenFMVSystemPrompt(options.projectTitle),
      });
      return status;
    } catch (error) {
      await stopSession('start_failed');
      throw error;
    }
  };

  const sendMessage = async (text) => {
    if (!activeBackend || !activeSessionId) {
      return { ok: false, error: 'No active AI session' };
    }
    try {
      await activeBackend.sendMessage(text);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const getStatus = () => {
    if (!activeBackend) {
      return getIdleStatus();
    }
    return {
      ...activeBackend.getStatus(),
      projectId: activeProjectId,
    };
  };

  const dispose = async () => {
    await stopSession('disposed');
    await mcpServer.stop();
  };

  return {
    mcpServer,
    startSession,
    sendMessage,
    stopSession,
    getStatus,
    dispose,
  };
};

module.exports = {
  DEFAULT_PASEO_PROVIDER,
  DEFAULT_PASEO_URL,
  OPENFMV_AI_TOOL_NAMES,
  OPENFMV_MCP_TOOLS,
  PaseoAgentBackend,
  SANDBOX_ROOT,
  ScriptedAgentBackend,
  createAiControlPlane,
  createLoopbackMcpServer,
};
