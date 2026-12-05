const fs = require('fs');
const os = require('os');
const path = require('path');

const { buildOpenFMVDirectorSkillPrompt } = require('./director-skill');

const OPENFMV_AI_TOOL_NAMES = Object.freeze([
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
]);

const toUnderscoreToolName = (name) => String(name).replace(/\./g, '_');

const OPENFMV_UNDERSCORE_TOOL_NAMES = Object.freeze(
  OPENFMV_AI_TOOL_NAMES.map(toUnderscoreToolName)
);

const OPENFMV_TOOL_NAME_ALIASES = new Map(
  OPENFMV_AI_TOOL_NAMES.flatMap((name) => [
    [name, name],
    [toUnderscoreToolName(name), name],
  ])
);

const normalizeOpenFMVToolName = (rawName) => {
  if (typeof rawName !== 'string') return null;
  const trimmed = rawName.trim();
  if (!trimmed) return null;
  const stripped = trimmed
    .replace(/^mcp__openfmv__/i, '')
    .replace(/^openfmv(?:__|[:./]+)/i, '');
  return OPENFMV_TOOL_NAME_ALIASES.get(stripped) || null;
};

const SANDBOX_ROOT = path.join(os.tmpdir(), 'openfmv-ai-sandbox');

const isPathInside = (parentDir, childPath) => {
  const relative = path.relative(path.resolve(parentDir), path.resolve(childPath));
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
};

const createSandboxDirectory = (sessionId) => {
  const safeSegment = String(sessionId || 'session').replace(/[^a-zA-Z0-9_-]/g, '_');
  const sandboxDir = path.join(SANDBOX_ROOT, safeSegment);
  fs.mkdirSync(sandboxDir, { recursive: true });
  return sandboxDir;
};

const cleanupSandboxDirectory = (sandboxDir) => {
  if (!sandboxDir || typeof sandboxDir !== 'string') return;
  if (!isPathInside(SANDBOX_ROOT, sandboxDir)) return;
  try {
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup of temp sandbox directory
  }
};

const assertSandboxDirectory = (sandboxDir) => {
  if (!sandboxDir || !isPathInside(SANDBOX_ROOT, sandboxDir)) {
    throw new Error('AI agent cwd must be an isolated directory inside openfmv-ai-sandbox');
  }
};

const buildOpenFMVSystemPrompt = (projectTitle, enabledMediaServers = [], options = {}) => {
  const toolNameFormat = options?.toolNameFormat === 'underscore' ? 'underscore' : 'canonical';
  const fmt = (name) => (toolNameFormat === 'underscore' ? toUnderscoreToolName(name) : name);
  const titleHint = projectTitle ? ` for project "${projectTitle}"` : '';
  const enabledCliSkills = Array.isArray(options?.enabledCliSkills)
    ? options.enabledCliSkills.filter((skill) => skill && typeof skill === 'object')
    : [];
  const mediaHintLines = Array.isArray(enabledMediaServers) && enabledMediaServers.length > 0
    ? [
        `Active media generation MCP plugins in this session: ${enabledMediaServers.join(', ')}.`,
        `When generating media with those plugins, save output files inside your current sandbox working directory (or capture the returned HTTPS/local URL), then call ${fmt('project.import_asset')} to import the file into OpenFMV and obtain an assetId before calling ${fmt('timeline.add_media_clip')}.`,
      ]
    : [];
  const cliSkillHintLines = enabledCliSkills.length > 0
    ? [
        `Active media CLI & Skill plugins in this session: ${enabledCliSkills.map((skill) => skill.id).join(', ')}.`,
        `You may read the configured Skill documentation and invoke the enabled media CLI inside your sandbox working directory; after generating media files inside the sandbox, immediately call ${fmt('project.import_asset')} to import them into OpenFMV before calling ${fmt('timeline.add_media_clip')}.`,
      ]
    : [];

  const conversationContext = typeof options?.conversationContext === 'string'
    ? options.conversationContext.trim()
    : '';
  const historyLines = conversationContext
    ? [
        '',
        'Prior conversation history in this chat session (use as context, and always inspect current graph/timeline state with tools before mutating):',
        conversationContext,
      ]
    : [];

  return [
    `You are the OpenFMV story & timeline assistant${titleHint}.`,
    'You MUST perform all project reads and edits exclusively through the provided "openfmv" MCP tools:',
    OPENFMV_AI_TOOL_NAMES.map(fmt).join(', '),
    'Never read, write, or modify local project files on disk. Your working directory is an isolated sandbox.',
    `Always inspect the current graph with ${fmt('graph.get')} before making structural edits.`,
    `When adding a QTE button with ${fmt('timeline.add_button')}(mode="qte"), wire both its clickHandleId (button:<id>:click) and timeoutHandleId (button:<id>:timeout) using ${fmt('graph.connect')}.`,
    ...mediaHintLines,
    ...cliSkillHintLines,
    '',
    buildOpenFMVDirectorSkillPrompt(projectTitle, enabledMediaServers, { toolNameFormat, enabledCliSkills }),
    ...historyLines,
  ].join('\n');
};

class BaseAgentBackend {
  constructor(backendName) {
    this.backendName = backendName;
    this.listeners = new Set();
    this.status = {
      active: false,
      sessionId: null,
      backend: backendName,
      state: 'idle',
      projectId: null,
      provider: undefined,
      mcpUrl: null,
      sandboxCwd: null,
      error: null,
    };
  }

  onEvent(listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emitEvent(event) {
    const payload = {
      timestamp: new Date().toISOString(),
      ...event,
    };
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(payload);
      } catch {
        // Isolate listener failures from backend control flow
      }
    }
  }

  setStatus(patch) {
    this.status = {
      ...this.status,
      ...patch,
      backend: this.backendName,
    };
    return this.getStatus();
  }

  getStatus() {
    return { ...this.status };
  }

  async createSession() {
    throw new Error('createSession must be implemented by subclass');
  }

  async sendMessage() {
    throw new Error('sendMessage must be implemented by subclass');
  }

  async stopSession() {
    throw new Error('stopSession must be implemented by subclass');
  }

  async dispose() {
    await this.stopSession('disposed');
    this.listeners.clear();
  }
}

module.exports = {
  BaseAgentBackend,
  OPENFMV_AI_TOOL_NAMES,
  OPENFMV_UNDERSCORE_TOOL_NAMES,
  SANDBOX_ROOT,
  assertSandboxDirectory,
  buildOpenFMVSystemPrompt,
  cleanupSandboxDirectory,
  createSandboxDirectory,
  isPathInside,
  normalizeOpenFMVToolName,
  toUnderscoreToolName,
};
