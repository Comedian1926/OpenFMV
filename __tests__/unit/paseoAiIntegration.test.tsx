import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AgentWorkspaceAura from '@/app/_components/ai/AgentWorkspaceAura';
import EditorAiPanel, {
  EditorAiBridge,
  PASEO_SETTINGS_STORAGE_KEY,
} from '@/app/_components/ai/EditorAiPanel';
import TopBar from '@/app/_components/editor/TopBar';
import {
  AiSessionEvent,
  AiToolCallRequest,
  AiToolCallResult,
  getProjectChatSessionsStorageKey,
} from '@/app/_core/ai';
import {
  getButtonClickOutputId,
  getButtonTimeoutOutputId,
} from '@/app/_core/rules';
import {
  createEmptyProject,
  getInteractionTimelineClips,
  OpenFMVProject,
} from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import zhMessages from '@/messages/zh-CN.json';

const { createAiControlPlane, ScriptedAgentBackend } = require('../../electron/ai');
const { defaultScriptHandler } = require('../../electron/ai/scripted-backend');

vi.mock('next/navigation', () => ({
  usePathname: () => '/zh-CN/editor',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams('id=proj-ai-e2e'),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setTextareaValue = (textarea: HTMLTextAreaElement, value: string) => {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  nativeSetter?.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('Step 6 End-to-End: EditorAiPanel + Loopback MCP Server + ScriptedAgentBackend', () => {
  let container: HTMLDivElement;
  let root: Root;
  let controlPlane: ReturnType<typeof createAiControlPlane>;
  let eventListeners: Set<(event: AiSessionEvent) => void>;
  let toolHandler: ((request: AiToolCallRequest) => AiToolCallResult | Promise<AiToolCallResult>) | null;
  let releaseMidTurnGate: (() => void) | null;
  let midTurnReached: Promise<void>;
  let resolveMidTurnReached: (() => void) | null;
  let bridge: EditorAiBridge;

  const createWiredControlPlane = () => {
    eventListeners = new Set();
    toolHandler = null;
    releaseMidTurnGate = null;
    midTurnReached = new Promise<void>((resolve) => {
      resolveMidTurnReached = resolve;
    });

    controlPlane = createAiControlPlane({
      defaultBackend: 'scripted',
      sendEventToRenderer: (event: AiSessionEvent) => {
        for (const listener of Array.from(eventListeners)) {
          listener(event);
        }
      },
      invokeRendererTool: async (request: AiToolCallRequest) => {
        if (!toolHandler) {
          return { ok: false, error: 'No renderer tool handler registered' };
        }
        return toolHandler(request);
      },
      backendFactory: () => new ScriptedAgentBackend({
        scriptHandler: async (ctx: Parameters<typeof defaultScriptHandler>[0]) => {
          resolveMidTurnReached?.();
          await new Promise<void>((resolve) => {
            releaseMidTurnGate = resolve;
          });
          return defaultScriptHandler(ctx);
        },
      }),
    });

    bridge = {
      aiStartSession: (options) => controlPlane.startSession(options),
      aiSendMessage: (text) => controlPlane.sendMessage(text),
      aiStopSession: () => controlPlane.stopSession('user_stopped'),
      aiGetStatus: async () => controlPlane.getStatus(),
      onAiEvent: (listener) => {
        eventListeners.add(listener);
        return () => {
          eventListeners.delete(listener);
        };
      },
      onAiToolRequest: (handler) => {
        toolHandler = handler;
        return () => {
          if (toolHandler === handler) toolHandler = null;
        };
      },
    };
  };

  const setInputValue = (input: HTMLInputElement, value: string) => {
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    nativeSetter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  let memoryStorage: Map<string, string>;

  beforeEach(() => {
    memoryStorage = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        get length() {
          return memoryStorage.size;
        },
        clear: () => memoryStorage.clear(),
        getItem: (key: string) => memoryStorage.get(key) ?? null,
        key: (index: number) => Array.from(memoryStorage.keys())[index] ?? null,
        removeItem: (key: string) => {
          memoryStorage.delete(key);
        },
        setItem: (key: string, value: string) => {
          memoryStorage.set(key, String(value));
        },
      },
    });
    useProjectStore.getState().resetSession();
    useProjectStore.getState().setAutoSaveEnabled(false);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    createWiredControlPlane();
  });

  afterEach(async () => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    await controlPlane?.dispose();
    useProjectStore.getState().resetSession();
    vi.restoreAllMocks();
  });

  it('omits TopBar AI toggle when onToggleAiPanel is not passed, and gates it by open project when provided', async () => {
    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
          <TopBar />
        </NextIntlClientProvider>
      );
    });

    expect(container.querySelector('[data-testid="topbar-ai-toggle"]')).toBeNull();

    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
          <TopBar isAiPanelOpen={false} onToggleAiPanel={() => {}} />
        </NextIntlClientProvider>
      );
    });

    const toggleButton = container.querySelector('[data-testid="topbar-ai-toggle"]') as HTMLButtonElement;
    expect(toggleButton).not.toBeNull();
    expect(toggleButton.disabled).toBe(true);

    const project = createEmptyProject('AI Gate Story', { id: 'proj-ai-e2e' });
    await act(async () => {
      useProjectStore.getState().loadProjectSnapshot(project);
    });

    expect(toggleButton.disabled).toBe(false);
  });

  it('executes the §8 Step 6 prompt live via MCP, enforces readOnlyByAi during execution, reverts cleanly with "撤销这轮", and stops session on unmount', async () => {
    const initialProject = createEmptyProject('互动分支测试', { id: 'proj-ai-e2e' });
    useProjectStore.getState().loadProjectSnapshot(initialProject);
    const snapshotBeforeTurn = JSON.parse(JSON.stringify(useProjectStore.getState().project)) as OpenFMVProject;

    const TestHarness = () => {
      const [isOpen, setIsOpen] = React.useState(false);
      return (
        <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
          <TopBar isAiPanelOpen={isOpen} onToggleAiPanel={() => setIsOpen((v) => !v)} />
          <AgentWorkspaceAura />
          <EditorAiPanel isOpen={isOpen} onClose={() => setIsOpen(false)} bridge={bridge} backend="scripted" />
        </NextIntlClientProvider>
      );
    };

    await act(async () => {
      root.render(<TestHarness />);
    });

    // Open the editor-scoped AI drawer from TopBar
    const toggleButton = container.querySelector('[data-testid="topbar-ai-toggle"]') as HTMLButtonElement;
    expect(toggleButton.disabled).toBe(false);
    await act(async () => {
      toggleButton.click();
    });

    const panel = container.querySelector('[data-testid="editor-ai-panel"]');
    expect(panel).not.toBeNull();

    const promptInput = container.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement;
    const sendButton = container.querySelector('[data-testid="ai-send-button"]') as HTMLButtonElement;

    const targetPrompt = '加 3 个分支场景，给场景 1 加一个 5 秒 QTE 按钮';
    await act(async () => {
      setTextareaValue(promptInput, targetPrompt);
    });

    // Trigger AI turn without awaiting completion yet so we can verify mid-turn read-only protection
    await act(async () => {
      sendButton.click();
      await midTurnReached;
    });

    // Mid-turn assertions: readOnlyByAi lock active, old chat banner removed, workspace aura + creating pill shown, user edits rejected!
    expect(useProjectStore.getState().readOnlyByAi).toBe(true);
    expect(container.querySelector('[data-testid="ai-panel-readonly-banner"]')).toBeNull();
    expect(container.querySelector('[data-testid="ai-workspace-aura"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="ai-creating-pill"]')?.textContent).toContain('Agent 正在创作');
    const userEditDuringAi = useProjectStore.getState().dispatch(
      {
        type: 'graph.addNode',
        payload: { id: 'user-blocked-node', nodeType: 'scene', title: 'Blocked' },
      },
      { source: 'ui' }
    );
    expect(userEditDuringAi.ok).toBe(false);
    if (!userEditDuringAi.ok) {
      expect(userEditDuringAi.error).toMatch(/read-only/i);
    }

    // Verify sandbox cwd is isolated inside os.tmpdir()/openfmv-ai-sandbox
    const runningStatus = controlPlane.getStatus();
    expect(runningStatus.active).toBe(true);
    expect(runningStatus.sandboxCwd).toBeTruthy();
    expect(path.resolve(runningStatus.sandboxCwd!)).toContain(path.join(os.tmpdir(), 'openfmv-ai-sandbox'));

    // Release gate so ScriptedAgentBackend finishes calling MCP tools over loopback HTTP
    await act(async () => {
      releaseMidTurnGate?.();
      await new Promise((resolve) => setTimeout(resolve, 120));
    });

    // Post-turn assertions: unlocked, aura dismissed, 3 branch scenes added, Scene 1 has 5s QTE button wired to click/timeout branches
    expect(useProjectStore.getState().readOnlyByAi).toBe(false);
    expect(container.querySelector('[data-testid="ai-workspace-aura"]')).toBeNull();
    const updatedProject = useProjectStore.getState().project!;
    const sceneNodes = updatedProject.graphData.nodes.filter((node) => node.type === 'scene');
    expect(sceneNodes).toHaveLength(3);

    const scene1 = sceneNodes[0];
    const buttons = getInteractionTimelineClips(scene1.data.timeline);
    expect(buttons).toHaveLength(1);
    const qteButton = buttons[0];
    expect(qteButton.mode).toBe('qte');
    expect(qteButton.duration).toBe(5);

    const clickHandle = getButtonClickOutputId(qteButton.id);
    const timeoutHandle = getButtonTimeoutOutputId(qteButton.id);
    const edges = updatedProject.graphData.edges;
    expect(edges.some((edge) => edge.source === scene1.id && edge.sourceHandle === clickHandle)).toBe(true);
    expect(edges.some((edge) => edge.source === scene1.id && edge.sourceHandle === timeoutHandle)).toBe(true);

    // Verify "撤销这轮" button lives under the latest user message (not composer footer), shows on selection, and restores exact pre-turn state
    const composerFooter = container.querySelector('footer');
    expect(composerFooter?.querySelector('[data-testid="ai-revert-turn"]')).toBeNull();

    const userMessageRoot = container.querySelector('[data-user-message-root="true"]') as HTMLElement | null;
    expect(userMessageRoot).not.toBeNull();
    const userBubble = userMessageRoot?.firstElementChild as HTMLElement | null;
    const actionsWrapper = userMessageRoot?.querySelector('[data-testid="ai-user-message-actions"]') as HTMLElement | null;
    expect(actionsWrapper?.className).toContain('opacity-0');

    await act(async () => {
      userBubble?.click();
    });
    expect(userMessageRoot?.getAttribute('data-selected')).toBe('true');
    expect(actionsWrapper?.className).toContain('opacity-100');

    const revertButton = userMessageRoot?.querySelector('[data-testid="ai-revert-turn"]') as HTMLButtonElement;
    expect(revertButton).not.toBeNull();
    expect(revertButton.textContent).toBe('');
    expect(revertButton.getAttribute('aria-label')).toContain('撤销这轮');
    expect(revertButton.getAttribute('title')).toContain('撤销这轮');
    expect(revertButton.className).not.toContain('d97757');
    expect(revertButton.disabled).toBe(false);

    await act(async () => {
      revertButton.click();
    });

    expect(useProjectStore.getState().aiTurnCheckpoint).toBeNull();
    expect(useProjectStore.getState().project).toEqual(snapshotBeforeTurn);
    expect(container.querySelector('[data-user-message-root="true"]')).toBeNull();
    expect(container.querySelector('[data-testid="ai-panel-messages"]')?.textContent).not.toContain(targetPrompt);
    expect((container.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement)?.value).toBe(targetPrompt);

    // Verify unmounting EditorAiPanel (leaving project) automatically stops the active AI session
    expect(controlPlane.getStatus().active).toBe(true);
    await act(async () => {
      root.unmount();
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(controlPlane.getStatus().active).toBe(false);
    expect(useProjectStore.getState().readOnlyByAi).toBe(false);
  });

  it('probes local daemon on open, shows Ready status and Codex model selector, heals stale claude default, switches model, and deduplicates streamed messages', async () => {
    const project = createEmptyProject('Codex Panel Story', { id: 'proj-codex-panel' });
    useProjectStore.getState().loadProjectSnapshot(project);

    const storageMap = new Map<string, string>();
    storageMap.set(
      PASEO_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        paseoUrl: 'ws://127.0.0.1:6767/ws',
        password: '',
        provider: 'claude/claude-sonnet-4-5',
      })
    );
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        get length() {
          return storageMap.size;
        },
        clear: () => storageMap.clear(),
        getItem: (key: string) => storageMap.get(key) ?? null,
        key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
        setItem: (key: string, value: string) => {
          storageMap.set(key, String(value));
        },
      },
    });

    const listeners = new Set<(event: AiSessionEvent) => void>();
    const aiProbeDaemon = vi.fn().mockResolvedValue({
      status: 'connected',
      url: 'ws://127.0.0.1:6767/ws',
      providers: [
        {
          id: 'claude',
          label: 'Claude',
          status: 'unavailable',
          enabled: false,
          installed: false,
          models: [],
        },
        {
          id: 'codex',
          label: 'Codex',
          status: 'ready',
          enabled: true,
          installed: true,
          version: '0.174.0',
          models: [
            { id: 'gpt-5.4', label: 'GPT-5.4', isDefault: true },
            { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini' },
          ],
          shownModels: [],
          additionalModels: [],
        },
      ],
      defaultProvider: 'codex/gpt-5.4',
      usageReports: [],
      error: null,
    });

    const aiStartSession = vi.fn().mockImplementation(async (options) => ({
      active: true,
      sessionId: 'sess-codex-ui',
      backend: 'paseo',
      state: 'ready' as const,
      projectId: options.projectId,
      provider: options.provider,
    }));

    const aiSendMessage = vi.fn().mockImplementation(async () => {
      const now = new Date().toISOString();
      for (const listener of listeners) {
        listener({ type: 'message', sessionId: 'sess-codex-ui', role: 'assistant', messageId: 'msg-1', text: '正在构思', timestamp: now });
        listener({ type: 'message', sessionId: 'sess-codex-ui', role: 'assistant', messageId: 'msg-1', text: '正在构思互动故事大纲。', timestamp: now });
        listener({ type: 'turn_completed', sessionId: 'sess-codex-ui', timestamp: now });
      }
      return { ok: true };
    });

    const mockedBridge: EditorAiBridge = {
      aiProbeDaemon,
      aiStartSession,
      aiSendMessage,
      aiStopSession: vi.fn().mockResolvedValue({
        active: false,
        sessionId: null,
        backend: 'paseo',
        state: 'stopped',
        projectId: null,
      }),
      onAiEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      onAiToolRequest: () => () => {},
    };

    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
          <EditorAiPanel isOpen onClose={() => {}} bridge={mockedBridge} />
        </NextIntlClientProvider>
      );
      await Promise.resolve();
    });

    expect(aiProbeDaemon).toHaveBeenCalledTimes(1);
    const historyToggle = container.querySelector('[data-testid="ai-panel-history-toggle"]');
    expect(historyToggle?.textContent).toContain(zhMessages.chat.newChat);
    expect(historyToggle?.textContent).not.toContain(zhMessages.chat.creativeAssistant);

    const statusBadge = container.querySelector('[data-testid="ai-session-status"]');
    expect(statusBadge?.textContent).toBe(zhMessages.ai.statusReady);
    expect(statusBadge?.className).toContain('sr-only');
    expect(statusBadge?.querySelector('.rounded-full')).toBeNull();

    const modelSelector = container.querySelector('[data-testid="ai-model-selector"]') as HTMLButtonElement | null;
    expect(modelSelector).not.toBeNull();
    expect(modelSelector?.textContent).toContain('GPT-5.4');

    // Stored stale claude default should be auto-healed to codex/gpt-5.4
    const healedStored = JSON.parse(window.localStorage.getItem(PASEO_SETTINGS_STORAGE_KEY) || '{}') as { provider?: string };
    expect(healedStored.provider).toBe('codex/gpt-5.4');

    // Open model dropdown and switch to GPT-5.4 Mini
    await act(async () => {
      modelSelector?.click();
    });
    const miniOption = container.querySelector('[data-testid="ai-model-option-codex/gpt-5.4-mini"]') as HTMLButtonElement | null;
    expect(miniOption).not.toBeNull();

    await act(async () => {
      miniOption?.click();
    });
    expect(container.querySelector('[data-testid="ai-model-selector"]')?.textContent).toContain('GPT-5.4 Mini');

    // Send prompt and verify codex/gpt-5.4-mini is passed to aiStartSession + message deduplication works
    const promptInput = container.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement;
    const sendButton = container.querySelector('[data-testid="ai-send-button"]') as HTMLButtonElement;

    await act(async () => {
      setTextareaValue(promptInput, '帮我生成一个互动故事');
    });
    await act(async () => {
      sendButton.click();
      await Promise.resolve();
    });

    expect(aiStartSession).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'proj-codex-panel',
      provider: 'codex/gpt-5.4-mini',
    }));
    const messagesText = container.querySelector('[data-testid="ai-panel-messages"]')?.textContent || '';
    expect(messagesText).toContain('正在构思互动故事大纲。');
    expect(messagesText.match(/正在构思/g)).toHaveLength(1);
  });

  it('concatenates streamed message_delta chunks, renders Markdown, groups consecutive tool calls, displays reasoning, and clears thread on New Chat', async () => {
    const project = createEmptyProject('Assistant UI Streaming Story', { id: 'proj-aui-stream' });
    useProjectStore.getState().loadProjectSnapshot(project);

    const listeners = new Set<(event: AiSessionEvent) => void>();
    const mockedBridge: EditorAiBridge = {
      aiProbeDaemon: vi.fn().mockResolvedValue({
        status: 'connected',
        url: 'ws://127.0.0.1:6767/ws',
        providers: [
          {
            id: 'codex',
            label: 'Codex',
            status: 'ready',
            enabled: true,
            installed: true,
            models: [{ id: 'gpt-5.4', label: 'GPT-5.4', isDefault: true }],
          },
        ],
        defaultProvider: 'codex/gpt-5.4',
        usageReports: [],
        error: null,
      }),
      aiStartSession: vi.fn().mockResolvedValue({
        active: true,
        sessionId: 'sess-aui-1',
        backend: 'paseo',
        state: 'ready',
        projectId: 'proj-aui-stream',
        provider: 'codex/gpt-5.4',
      }),
      aiSendMessage: vi.fn().mockImplementation(async () => {
        const now = new Date().toISOString();
        const emit = (event: AiSessionEvent) => {
          for (const listener of listeners) listener(event);
        };
        emit({ type: 'reasoning_delta', sessionId: 'sess-aui-1', text: '分析当前图结构并规划分支', timestamp: now });
        emit({ type: 'message_delta', sessionId: 'sess-aui-1', messageId: 'm-1', text: '好的，已创建 **3 个分支场景**，', timestamp: now });
        emit({ type: 'message_delta', sessionId: 'sess-aui-1', messageId: 'm-1', text: '并在 `3.0 秒` 添加 QTE。', timestamp: now });
        emit({
          type: 'tool_call',
          sessionId: 'sess-aui-1',
          callId: 'tc-1',
          toolName: 'graph.add_node',
          status: 'completed',
          args: { title: '分支 1' },
          result: { nodeId: 'scene-1' },
          timestamp: now,
        });
        emit({
          type: 'tool_call',
          sessionId: 'sess-aui-1',
          callId: 'tc-2',
          toolName: 'graph.connect',
          status: 'completed',
          args: { source: 'start-node', target: 'scene-1' },
          result: { ok: true },
          timestamp: now,
        });
        emit({ type: 'message_delta', sessionId: 'sess-aui-1', messageId: 'm-1', text: '全部完成。', timestamp: now });
        emit({ type: 'turn_completed', sessionId: 'sess-aui-1', timestamp: now });
        return { ok: true };
      }),
      aiStopSession: vi.fn().mockResolvedValue({
        active: false,
        sessionId: null,
        backend: 'paseo',
        state: 'stopped',
        projectId: null,
      }),
      onAiEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      onAiToolRequest: () => () => {},
    };

    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
          <EditorAiPanel isOpen onClose={() => {}} bridge={mockedBridge} />
        </NextIntlClientProvider>
      );
      await Promise.resolve();
    });

    const promptInput = container.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement;
    const sendButton = container.querySelector('[data-testid="ai-send-button"]') as HTMLButtonElement;

    await act(async () => {
      setTextareaValue(promptInput, '加三个分支场景 第三个场景第三秒要一个qte');
    });
    await act(async () => {
      sendButton.click();
      await Promise.resolve();
    });

    const viewport = container.querySelector('[data-testid="ai-panel-messages"]') as HTMLElement;
    expect(viewport.textContent).toContain('好的，已创建 3 个分支场景，并在 3.0 秒 添加 QTE。');
    expect(viewport.textContent).toContain('全部完成。');
    expect(viewport.querySelector('strong')?.textContent).toBe('3 个分支场景');
    expect(viewport.querySelector('code')?.textContent).toBe('3.0 秒');

    const reasoningGroup = viewport.querySelector('[data-testid="ai-reasoning-group"]') as HTMLElement;
    expect(reasoningGroup).not.toBeNull();
    const reasoningToggle = reasoningGroup.querySelector('button') as HTMLButtonElement;
    await act(async () => {
      reasoningToggle.click();
    });
    expect(reasoningGroup.textContent).toContain('分析当前图结构并规划分支');

    const toolGroup = viewport.querySelector('[data-testid="ai-tool-group"]') as HTMLElement;
    expect(toolGroup).not.toBeNull();
    expect(toolGroup.textContent).toContain('已执行 2 个步骤');
    const toolGroupToggle = toolGroup.querySelector('button') as HTMLButtonElement;
    await act(async () => {
      toolGroupToggle.click();
    });
    const toolRows = toolGroup.querySelectorAll('[data-testid="ai-tool-event"]');
    expect(toolRows).toHaveLength(2);
    expect(toolRows[0].textContent).toContain('分支 1');
    expect(toolRows[1].textContent).toContain('start-node → scene-1');

    const newChatButton = container.querySelector('[data-testid="ai-panel-new-chat"]') as HTMLButtonElement;
    expect(newChatButton).not.toBeNull();
    await act(async () => {
      newChatButton.click();
    });
    expect(viewport.querySelector('[data-testid="ai-tool-group"]')).toBeNull();
    expect(viewport.textContent).toContain(zhMessages.chat.hello);
  });

  it('persists multiple sessions per project, restores history on remount, supports rename/switch/archive/delete, and injects conversationContext on resume', async () => {
    const project = createEmptyProject('Multi-Session Story', { id: 'proj-multi-sess' });
    useProjectStore.getState().loadProjectSnapshot(project);

    const listeners = new Set<(event: AiSessionEvent) => void>();
    const aiStartSession = vi.fn().mockImplementation(async (options) => ({
      active: true,
      sessionId: `backend-sess-${aiStartSession.mock.calls.length}`,
      backend: 'paseo',
      state: 'ready' as const,
      projectId: options.projectId,
      provider: options.provider || 'codex/gpt-5.4',
    }));
    const aiSendMessage = vi.fn().mockImplementation(async (text: string) => {
      const now = new Date().toISOString();
      for (const listener of listeners) {
        listener({
          type: 'message_delta',
          sessionId: 'backend-sess',
          text: `收到回复：${text}`,
          timestamp: now,
        });
        listener({ type: 'turn_completed', sessionId: 'backend-sess', timestamp: now });
      }
      return { ok: true };
    });
    const mockedBridge: EditorAiBridge = {
      aiProbeDaemon: vi.fn().mockResolvedValue({
        status: 'connected',
        url: 'ws://127.0.0.1:6767/ws',
        providers: [
          {
            id: 'codex',
            label: 'Codex',
            status: 'ready',
            enabled: true,
            installed: true,
            models: [{ id: 'gpt-5.4', label: 'GPT-5.4', isDefault: true }],
          },
        ],
        defaultProvider: 'codex/gpt-5.4',
        usageReports: [],
        error: null,
      }),
      aiStartSession,
      aiSendMessage,
      aiStopSession: vi.fn().mockResolvedValue({
        active: false,
        sessionId: null,
        backend: 'paseo',
        state: 'stopped',
        projectId: null,
      }),
      onAiEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      onAiToolRequest: () => () => {},
    };

    const renderPanel = async () => {
      await act(async () => {
        root.render(
          <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
            <EditorAiPanel isOpen onClose={() => {}} bridge={mockedBridge} />
          </NextIntlClientProvider>
        );
        await Promise.resolve();
      });
    };

    await renderPanel();

    // 1. Send first message in Session 1
    let promptInput = container.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement;
    let sendButton = container.querySelector('[data-testid="ai-send-button"]') as HTMLButtonElement;
    await act(async () => {
      setTextareaValue(promptInput, '第一条故事主线');
    });
    await act(async () => {
      sendButton.click();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="ai-panel-messages"]')?.textContent).toContain('收到回复：第一条故事主线');
    expect(container.querySelector('[data-testid="ai-panel-history-toggle"]')?.textContent).toContain('第一条故事主线');

    // Verify saved to project-scoped localStorage
    const rawSaved1 = window.localStorage.getItem(getProjectChatSessionsStorageKey('proj-multi-sess'));
    expect(rawSaved1).toBeTruthy();
    const parsedSaved1 = JSON.parse(rawSaved1!) as { activeSessionId: string; sessions: Array<{ id: string; title: string; messages: unknown[] }> };
    expect(parsedSaved1.sessions).toHaveLength(1);
    const session1Id = parsedSaved1.sessions[0].id;

    // 2. Create Session 2 and send a different prompt
    const newChatButton = container.querySelector('[data-testid="ai-panel-new-chat"]') as HTMLButtonElement;
    await act(async () => {
      newChatButton.click();
    });
    expect(container.querySelector('[data-testid="ai-panel-messages"]')?.textContent).not.toContain('第一条故事主线');

    promptInput = container.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement;
    sendButton = container.querySelector('[data-testid="ai-send-button"]') as HTMLButtonElement;
    await act(async () => {
      setTextareaValue(promptInput, '第二条支线任务');
    });
    await act(async () => {
      sendButton.click();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="ai-panel-messages"]')?.textContent).toContain('收到回复：第二条支线任务');

    // 3. Open session list, rename Session 1, and switch back to Session 1
    const historyToggle = container.querySelector('[data-testid="ai-panel-history-toggle"]') as HTMLButtonElement;
    await act(async () => {
      historyToggle.click();
    });
    expect(container.querySelector('[data-testid="ai-session-list-panel"]')).not.toBeNull();

    const renameBtn = container.querySelector(`[data-testid="ai-session-rename-${session1Id}"]`) as HTMLButtonElement;
    await act(async () => {
      renameBtn.click();
    });
    const renameInput = container.querySelector('[data-testid="ai-session-rename-input"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(renameInput, '主线剧情会话');
    });
    await act(async () => {
      renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    const session1Row = container.querySelector(`[data-testid="ai-session-item-${session1Id}"]`) as HTMLElement;
    expect(session1Row.textContent).toContain('主线剧情会话');
    const session1SelectBtn = session1Row.querySelector('button') as HTMLButtonElement;
    await act(async () => {
      session1SelectBtn.click();
    });
    expect(container.querySelector('[data-testid="ai-panel-messages"]')?.textContent).toContain('收到回复：第一条故事主线');

    // 4. Unmount and remount EditorAiPanel (simulating re-entering project) -> history & title restored
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await renderPanel();

    expect(container.querySelector('[data-testid="ai-panel-history-toggle"]')?.textContent).toContain('主线剧情会话');
    expect(container.querySelector('[data-testid="ai-panel-messages"]')?.textContent).toContain('收到回复：第一条故事主线');

    // 5. Sending a follow-up in restored Session 1 injects conversationContext into aiStartSession
    promptInput = container.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement;
    sendButton = container.querySelector('[data-testid="ai-send-button"]') as HTMLButtonElement;
    await act(async () => {
      setTextareaValue(promptInput, '接着补充一个隐藏结局');
    });
    await act(async () => {
      sendButton.click();
      await Promise.resolve();
    });

    const lastStartCall = aiStartSession.mock.calls[aiStartSession.mock.calls.length - 1]?.[0] as {
      conversationContext?: string;
    };
    expect(lastStartCall?.conversationContext).toContain('第一条故事主线');
    expect(lastStartCall?.conversationContext).toContain('收到回复：第一条故事主线');

    // 6. Archive & delete sessions cleanly
    await act(async () => {
      (container.querySelector('[data-testid="ai-panel-history-toggle"]') as HTMLButtonElement).click();
    });
    const archiveBtn = container.querySelector(`[data-testid="ai-session-archive-${session1Id}"]`) as HTMLButtonElement;
    await act(async () => {
      archiveBtn.click();
    });
    const archivedToggle = container.querySelector('[data-testid="ai-archived-sessions-toggle"]') as HTMLButtonElement;
    expect(archivedToggle).not.toBeNull();
    await act(async () => {
      archivedToggle.click();
    });
    const deleteBtn = container.querySelector(`[data-testid="ai-session-delete-${session1Id}"]`) as HTMLButtonElement;
    await act(async () => {
      deleteBtn.click();
    });
    expect(container.querySelector(`[data-testid="ai-session-item-${session1Id}"]`)).toBeNull();
  });

  it('ignores late post-turn tool_call events so no orphaned assistant message or breathing dot remains after completion', async () => {
    const project = createEmptyProject('Late Tool Event Story', { id: 'proj-late-tool' });
    useProjectStore.getState().loadProjectSnapshot(project);

    const listeners = new Set<(event: AiSessionEvent) => void>();
    const mockedBridge: EditorAiBridge = {
      aiProbeDaemon: vi.fn().mockResolvedValue({
        status: 'connected',
        url: 'ws://127.0.0.1:6767/ws',
        providers: [
          {
            id: 'codex',
            label: 'Codex',
            status: 'ready',
            enabled: true,
            installed: true,
            models: [{ id: 'gpt-5.4', label: 'GPT-5.4', isDefault: true }],
          },
        ],
        defaultProvider: 'codex/gpt-5.4',
        usageReports: [],
        error: null,
      }),
      aiStartSession: vi.fn().mockResolvedValue({
        active: true,
        sessionId: 'sess-late-tool',
        backend: 'paseo',
        state: 'ready',
        projectId: 'proj-late-tool',
        provider: 'codex/gpt-5.4',
      }),
      aiSendMessage: vi.fn().mockImplementation(async () => {
        const now = new Date().toISOString();
        for (const listener of listeners) {
          listener({
            type: 'tool_call',
            sessionId: 'sess-late-tool',
            callId: 'call-pricing',
            toolName: 'Pricing',
            status: 'completed',
            summary: 'pricing',
            timestamp: now,
          });
          listener({
            type: 'message_delta',
            sessionId: 'sess-late-tool',
            messageId: 'msg-final',
            text: '查询完成。',
            timestamp: now,
          });
          listener({
            type: 'turn_completed',
            sessionId: 'sess-late-tool',
            timestamp: now,
          });
          // Simulate late sub-agent / tool_call event arriving after turn_completed
          listener({
            type: 'tool_call',
            sessionId: 'sess-late-tool',
            callId: 'call-late-orphan',
            toolName: 'Pricing',
            status: 'completed',
            summary: 'pricing',
            timestamp: now,
          });
        }
        return { ok: true };
      }),
      aiStopSession: vi.fn().mockResolvedValue({
        active: false,
        sessionId: null,
        backend: 'paseo',
        state: 'stopped',
        projectId: null,
      }),
      onAiEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      onAiToolRequest: () => () => {},
    };

    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
          <EditorAiPanel isOpen onClose={() => {}} bridge={mockedBridge} />
        </NextIntlClientProvider>
      );
      await Promise.resolve();
    });

    const promptInput = container.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement;
    const sendButton = container.querySelector('[data-testid="ai-send-button"]') as HTMLButtonElement;
    await act(async () => {
      setTextareaValue(promptInput, '查一下即梦积分');
    });
    await act(async () => {
      sendButton.click();
      await Promise.resolve();
    });

    const messagesViewport = container.querySelector('[data-testid="ai-panel-messages"]');
    expect(messagesViewport?.textContent).toContain('查询完成。');
    expect(messagesViewport?.querySelector('.animate-pulse')).toBeNull();
    const storedRaw = window.localStorage.getItem(getProjectChatSessionsStorageKey('proj-late-tool'));
    expect(storedRaw).toBeTruthy();
    const stored = JSON.parse(storedRaw || '{}') as {
      sessions?: Array<{ messages: Array<{ role: string; status?: string }> }>;
    };
    const assistantMessages = (stored.sessions?.[0]?.messages ?? []).filter((m) => m.role === 'assistant');
    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0]?.status).toBe('complete');
  });
});
