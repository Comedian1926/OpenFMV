// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import EditorAiPanel, { EditorAiBridge } from '@/app/_components/ai/EditorAiPanel';
import {
  applyPluginMentionSelection,
  buildPluginMentionCatalog,
  detectActiveMentionQuery,
  extractMentionedPluginIds,
  filterPluginMentionOptions,
  findAtomicMentionBeforeCaret,
  insertAtTrigger,
  removePluginMentionById,
  tokenizeTextWithPluginMentions,
} from '@/app/_components/ai/pluginMentions';
import type { AiSessionEvent, AiSessionStartOptions } from '@/app/_core/ai';
import { createEmptyProject } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import zhMessages from '@/messages/zh-CN.json';

const {
  buildTurnPromptWithPluginMentions,
  createAiControlPlane,
  extractMentionedPluginIdsFromPrompt,
} = require('../../electron/ai');
const { BaseAgentBackend } = require('../../electron/ai/agent-backend');

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setTextareaValueAndCaret = (
  textarea: HTMLTextAreaElement,
  value: string,
  caretIndex: number = value.length
) => {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  nativeSetter?.call(textarea, value);
  textarea.setSelectionRange(caretIndex, caretIndex);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('@ plugin mention utilities', () => {
  it('detects @ trigger at start and after spaces/CJK punctuation while ignoring email addresses', () => {
    expect(detectActiveMentionQuery('@', 1)).toEqual({ start: 0, end: 1, query: '' });
    expect(detectActiveMentionQuery('@即梦', 3)).toEqual({ start: 0, end: 3, query: '即梦' });
    expect(detectActiveMentionQuery('请帮我用 @fal', 9)).toEqual({ start: 5, end: 9, query: 'fal' });
    expect(detectActiveMentionQuery('（@kling', 7)).toEqual({ start: 1, end: 7, query: 'kling' });
    expect(detectActiveMentionQuery('user@example.com', 12)).toBeNull();
    expect(detectActiveMentionQuery('@jimeng-cli 帮我生成', 16)).toBeNull();
  });

  it('matches Chinese and English aliases and prioritizes enabled/ready plugins', () => {
    const catalog = buildPluginMentionCatalog(
      {
        mediaPlugins: [
          { pluginId: 'jimeng-cli', enabled: false, apiKey: '', secondarySecret: '', endpoint: '' },
          { pluginId: 'fal-mcp', enabled: true, apiKey: 'fal-secret', secondarySecret: '', endpoint: '' },
          { pluginId: 'kling-mcp', enabled: false, apiKey: '', secondarySecret: '', endpoint: '' },
          { pluginId: 'minimax-mcp', enabled: false, apiKey: '', secondarySecret: '', endpoint: '' },
          { pluginId: 'elevenlabs-mcp', enabled: false, apiKey: '', secondarySecret: '', endpoint: '' },
          { pluginId: 'volcengine-mcp', enabled: false, apiKey: '', secondarySecret: '', endpoint: '' },
          { pluginId: 'comfyui-mcp', enabled: false, apiKey: '', secondarySecret: '', endpoint: 'http://127.0.0.1:8188' },
        ],
        customMcpServers: [
          {
            id: 'studio-render',
            name: 'Studio Render',
            enabled: false,
            types: ['video'],
            transport: 'http',
            command: '',
            args: [],
            env: {},
            url: 'http://127.0.0.1:9000/mcp',
            headers: {},
          },
        ],
      },
      { locale: 'zh-CN', jimengInstalled: true }
    );

    expect(catalog[0].id).toBe('fal-mcp');
    expect(filterPluginMentionOptions(catalog, '即梦')[0]?.id).toBe('jimeng-cli');
    expect(filterPluginMentionOptions(catalog, '可灵')[0]?.id).toBe('kling-mcp');
    expect(filterPluginMentionOptions(catalog, 'studio')[0]?.id).toBe('studio-render');
  });

  it('inserts @ mentions, removes them cleanly, supports atomic backspace, and tokenizes text', () => {
    const knownIds = new Set(['jimeng-cli', 'fal-mcp']);

    const triggered = insertAtTrigger('你好', 2, 2);
    expect(triggered).toEqual({ text: '你好 @', caretIndex: 4 });

    const applied = applyPluginMentionSelection('请用 @ji 生成', { start: 3, end: 6 }, 'jimeng-cli');
    expect(applied).toEqual({ text: '请用 @jimeng-cli 生成', caretIndex: 15 });

    const tokens = tokenizeTextWithPluginMentions('请用 @jimeng-cli 和 @fal-mcp 生成，联系 a@fal-mcp.io', knownIds);
    expect(tokens.filter((item) => item.type === 'mention').map((item) => item.pluginId)).toEqual([
      'jimeng-cli',
      'fal-mcp',
    ]);
    expect(extractMentionedPluginIds('请用 @jimeng-cli 和 @jimeng-cli', knownIds)).toEqual(['jimeng-cli']);

    expect(findAtomicMentionBeforeCaret('请用 @jimeng-cli', 14, knownIds)).toEqual({
      start: 3,
      end: 14,
      pluginId: 'jimeng-cli',
    });
    expect(removePluginMentionById('@jimeng-cli 帮我做开场', 'jimeng-cli')).toBe('帮我做开场');
  });
});

describe('EditorAiPanel @ mention UI & interactive flow', () => {
  let container: HTMLDivElement;
  let root: Root;
  let memoryStorage: Map<string, string>;
  let startedOptions: AiSessionStartOptions[];
  let sentPrompts: string[];
  let eventListeners: Set<(event: AiSessionEvent) => void>;
  let bridge: EditorAiBridge;

  beforeEach(() => {
    startedOptions = [];
    sentPrompts = [];
    eventListeners = new Set();
    memoryStorage = new Map<string, string>();
    memoryStorage.set(
      'openfmv-media-providers-v2',
      JSON.stringify({
        mediaPlugins: [
          { pluginId: 'jimeng-cli', enabled: true, apiKey: '', secondarySecret: '', endpoint: '' },
          { pluginId: 'fal-mcp', enabled: false, apiKey: 'fal-key', secondarySecret: '', endpoint: '' },
        ],
        customMcpServers: [],
      })
    );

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

    bridge = {
      aiStartSession: async (options) => {
        startedOptions.push(options);
        const now = new Date().toISOString();
        for (const listener of Array.from(eventListeners)) {
          listener({ type: 'session_started', sessionId: 'sess-1', provider: 'codex/gpt-6.2-sol', timestamp: now });
        }
        return {
          active: true,
          sessionId: 'sess-1',
          backend: 'scripted',
          state: 'ready',
          projectId: options.projectId,
          provider: 'codex/gpt-6.2-sol',
        };
      },
      aiSendMessage: async (text) => {
        sentPrompts.push(text);
        const now = new Date().toISOString();
        for (const listener of Array.from(eventListeners)) {
          listener({ type: 'turn_started', sessionId: 'sess-1', timestamp: now });
          listener({
            type: 'turn_completed',
            sessionId: 'sess-1',
            finalText: '已收到插件调用请求。',
            timestamp: now,
          });
        }
        return { ok: true };
      },
      aiStopSession: async () => ({
        active: false,
        sessionId: null,
        backend: 'scripted',
        state: 'stopped',
        projectId: null,
      }),
      aiProbeDaemon: async () => ({
        status: 'connected',
        url: 'ws://127.0.0.1:6767/ws',
        defaultProvider: 'codex/gpt-6.2-sol',
        providers: [
          {
            id: 'codex',
            label: 'Codex',
            status: 'ready',
            enabled: true,
            installed: true,
            models: [{ id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', isDefault: true }],
          },
        ],
      }),
      onAiEvent: (listener) => {
        eventListeners.add(listener);
        return () => {
          eventListeners.delete(listener);
        };
      },
    };

    useProjectStore.getState().resetSession();
    useProjectStore.getState().setAutoSaveEnabled(false);
    useProjectStore.getState().loadProjectSnapshot(createEmptyProject('Mention Story', { id: 'proj-mention' }));

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    useProjectStore.getState().resetSession();
    vi.restoreAllMocks();
  });

  it('shows + Add Context button before model selector without standalone @ button, supports @ Mentions and file upload attachments', async () => {
    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
          <EditorAiPanel isOpen onClose={() => {}} bridge={bridge} />
        </NextIntlClientProvider>
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const input = container.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement;
    const addContextBtn = container.querySelector('[data-testid="ai-add-context-trigger"]') as HTMLButtonElement;
    const modelSelectorBtn = container.querySelector('[data-testid="ai-model-selector"]') as HTMLButtonElement;
    expect(input).not.toBeNull();
    expect(addContextBtn).not.toBeNull();
    expect(modelSelectorBtn).not.toBeNull();
    expect(container.querySelector('[data-testid="ai-mention-trigger"]')).toBeNull();
    expect(Boolean(addContextBtn.compareDocumentPosition(modelSelectorBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    await act(async () => {
      addContextBtn.click();
    });
    const addContextMenu = container.querySelector('[data-testid="ai-add-context-menu"]');
    expect(addContextMenu).not.toBeNull();
    expect(container.querySelector('[data-testid="ai-context-files"]')?.textContent).toContain('上传文件');
    const mentionsMenuItem = container.querySelector('[data-testid="ai-context-mentions"]') as HTMLButtonElement;
    expect(mentionsMenuItem).not.toBeNull();

    await act(async () => {
      mentionsMenuItem.click();
    });
    expect(container.querySelector('[data-testid="ai-add-context-menu"]')).toBeNull();
    expect(input.value).toBe('@');
    expect(container.querySelector('[data-testid="ai-mention-popover"]')).not.toBeNull();

    await act(async () => {
      setTextareaValueAndCaret(input, '@即梦', 3);
    });
    expect(container.querySelector('[data-testid="ai-mention-option-jimeng-cli"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="ai-mention-option-kling-mcp"]')).toBeNull();

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(sentPrompts).toHaveLength(0);
    expect(input.value).toBe('@jimeng-cli ');
    expect(container.querySelector('[data-testid="ai-mention-popover"]')).toBeNull();
    expect(container.querySelector('[data-testid="ai-composer-mention-pill-jimeng-cli"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="ai-prompt-highlight-layer"]')?.textContent).toContain('@jimeng-cli');

    const fileInput = container.querySelector('[data-testid="ai-file-input"]') as HTMLInputElement;
    const scriptFile = new File(['第一幕：雨夜追逐\n第二幕：天台对峙'], 'story-outline.txt', { type: 'text/plain' });
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      value: [scriptFile],
    });
    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 40));
    });

    const projectAssets = useProjectStore.getState().project?.assets ?? [];
    expect(projectAssets.some((asset) => asset.name === 'story-outline.txt')).toBe(true);
    expect(container.querySelector('[data-testid^="ai-composer-attachment-"]')?.textContent).toContain('story-outline.txt');

    await act(async () => {
      setTextareaValueAndCaret(input, '@jimeng-cli 生成开场分镜');
    });

    const sendButton = container.querySelector('[data-testid="ai-send-button"]') as HTMLButtonElement;
    await act(async () => {
      sendButton.click();
    });

    expect(startedOptions).toHaveLength(1);
    expect(startedOptions[0].mentionedPluginIds).toEqual(['jimeng-cli']);
    expect(sentPrompts).toHaveLength(1);
    expect(sentPrompts[0]).toContain('@jimeng-cli 生成开场分镜');
    expect(sentPrompts[0]).toContain('[Attached Files Context]');
    expect(sentPrompts[0]).toContain('story-outline.txt');
    expect(sentPrompts[0]).toContain('第一幕：雨夜追逐');
    expect(container.querySelector('[data-testid="ai-message-mention-jimeng-cli"]')).not.toBeNull();
    expect(container.querySelector('[data-testid^="ai-message-attachment-"]')?.textContent).toContain('story-outline.txt');
  });

  it('removes mentioned plugin cleanly via pill close button and atomic Backspace', async () => {
    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
          <EditorAiPanel isOpen onClose={() => {}} bridge={bridge} backend="scripted" />
        </NextIntlClientProvider>
      );
    });

    const input = container.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement;

    await act(async () => {
      setTextareaValueAndCaret(input, '@fal-mcp 生成海报');
    });
    expect(container.querySelector('[data-testid="ai-composer-mention-pill-fal-mcp"]')).not.toBeNull();

    const removeBtn = container.querySelector('[data-testid="ai-composer-mention-remove-fal-mcp"]') as HTMLButtonElement;
    await act(async () => {
      removeBtn.click();
    });
    expect(input.value).toBe('生成海报');
    expect(container.querySelector('[data-testid="ai-composer-mention-pills"]')).toBeNull();

    await act(async () => {
      setTextareaValueAndCaret(input, '用 @jimeng-cli', 13);
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    });
    expect(input.value).toBe('用 ');
  });
});

describe('Electron AI control plane on-demand @ plugin mounting and prompt routing', () => {
  it('mounts @-mentioned plugins on demand even when disabled in settings and augments Paseo turn prompts', async () => {
    const capturedSessionConfigs: Array<Record<string, unknown>> = [];
    const capturedMessages: string[] = [];

    class FakePaseoBackend extends BaseAgentBackend {
      constructor() {
        super('paseo');
      }

      async createSession(config: Record<string, unknown>) {
        capturedSessionConfigs.push(config);
        return this.setStatus({
          active: true,
          sessionId: String(config.sessionId),
          state: 'ready',
          projectId: String(config.projectId),
        });
      }

      async sendMessage(text: string) {
        capturedMessages.push(text);
      }

      async stopSession() {
        this.setStatus({ active: false, sessionId: null, state: 'stopped', projectId: null });
      }
    }

    const controlPlane = createAiControlPlane({
      defaultBackend: 'paseo',
      backendFactory: () => new FakePaseoBackend(),
      getMediaProvidersConfig: async () => ({
        mediaPlugins: [
          { pluginId: 'jimeng-cli', enabled: false, apiKey: '', secondarySecret: '', endpoint: '' },
          { pluginId: 'fal-mcp', enabled: false, apiKey: 'fal-live-key', secondarySecret: '', endpoint: '' },
          { pluginId: 'kling-mcp', enabled: false, apiKey: '', secondarySecret: '', endpoint: '' },
        ],
        customMcpServers: [],
      }),
      resolveJimengCli: () => ({
        installed: true,
        binaryPath: '/fake/jimeng-novel',
        releaseDir: '/fake',
        skillDir: null,
        skillMdPath: '/fake/SKILL.md',
      }),
    });

    try {
      await controlPlane.startSession({
        projectId: 'proj-1',
        projectTitle: 'Demo',
        mentionedPluginIds: ['fal-mcp', 'jimeng-cli'],
      });

      expect(capturedSessionConfigs).toHaveLength(1);
      const sessionConfig = capturedSessionConfigs[0];
      expect(sessionConfig.enabledMediaServers).toEqual(['fal-mcp']);
      expect((sessionConfig.enabledCliSkills as Array<{ id: string }>).map((item) => item.id)).toEqual([
        'jimeng-cli',
      ]);

      await controlPlane.sendMessage('@jimeng-cli @fal-mcp @kling-mcp 帮我制作开场镜头');
      expect(capturedMessages).toHaveLength(1);
      expect(capturedMessages[0]).toContain('[Explicit Plugin Invocation]');
      expect(capturedMessages[0]).toContain('@jimeng-cli');
      expect(capturedMessages[0]).toContain('jimeng-novel CLI & Skill');
      expect(capturedMessages[0]).toContain('server "fal-mcp"');
      expect(capturedMessages[0]).toContain('@kling-mcp');
      expect(capturedMessages[0]).toContain('not configured yet');
    } finally {
      await controlPlane.dispose();
    }

    expect(extractMentionedPluginIdsFromPrompt('用 @fal-mcp 做图，邮箱 a@fal-mcp.com')).toEqual(['fal-mcp']);
    expect(buildTurnPromptWithPluginMentions('普通消息，不带插件')).toBe('普通消息，不带插件');
  });
});
