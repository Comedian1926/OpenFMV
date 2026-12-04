const fs = require('fs');
const os = require('os');
const path = require('path');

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
]);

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

const buildOpenFMVSystemPrompt = (projectTitle) => {
  const titleHint = projectTitle ? ` for project "${projectTitle}"` : '';
  return [
    `You are the OpenFMV story & timeline assistant${titleHint}.`,
    'You MUST perform all project reads and edits exclusively through the provided "openfmv" MCP tools:',
    OPENFMV_AI_TOOL_NAMES.join(', '),
    'Never read, write, or modify local project files on disk. Your working directory is an empty sandbox.',
    'Always inspect the current graph with graph.get before making structural edits.',
    'When adding a QTE button with timeline.add_button(mode="qte"), wire both its clickHandleId (button:<id>:click) and timeoutHandleId (button:<id>:timeout) using graph.connect.',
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
  SANDBOX_ROOT,
  assertSandboxDirectory,
  buildOpenFMVSystemPrompt,
  cleanupSandboxDirectory,
  createSandboxDirectory,
  isPathInside,
};
