import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PASEO_SETTINGS_STORAGE_KEY } from '@/app/_components/ai/EditorAiPanel';
import AppWindowFrame from '@/app/_components/local/AppWindowFrame';
import { createEmptyProject } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import enMessages from '@/messages/en.json';
import jaMessages from '@/messages/ja.json';
import koMessages from '@/messages/ko.json';
import messages from '@/messages/zh-CN.json';

let mockPathname = '/zh-CN/projects';
const replaceMock = vi.fn();
const refreshMock = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    replace: replaceMock,
    refresh: refreshMock,
  }),
  useSearchParams: () => new URLSearchParams(),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const createMemoryStorage = (): Storage => {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
};

const setInputValue = (input: HTMLInputElement, value: string) => {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('AppWindowFrame', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mockPathname = '/zh-CN/projects';
    useProjectStore.getState().resetSession();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: createMemoryStorage(),
    });
    replaceMock.mockReset();
    refreshMock.mockReset();
    delete window.openfmv;
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    useProjectStore.getState().resetSession();
    delete window.openfmv;
    vi.restoreAllMocks();
  });

  it('renders Ask AI and Settings buttons, opens docked/floatable AI drawer with 8 resize handles, and disables input on /projects', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={messages}>
          <AppWindowFrame><div>content</div></AppWindowFrame>
        </NextIntlClientProvider>
      );
    });

    expect(document.body.textContent).toContain('content');
    const header = document.querySelector('header');
    expect(header?.className).toContain('h-11');
    expect(container.innerHTML).toContain('h-[calc(100dvh-2.75rem)]');
    expect(document.querySelector(`button[title="${messages.settings.open}"]`)).not.toBeNull();

    const askAiButton = document.querySelector('[data-testid="nav-ask-ai"]') as HTMLButtonElement | null;
    expect(askAiButton).not.toBeNull();
    expect(askAiButton?.getAttribute('title')).toBe(messages.navigation.askAi);

    await act(async () => {
      askAiButton?.click();
    });

    const drawer = document.querySelector('[data-testid="app-ai-drawer"]') as HTMLElement | null;
    expect(drawer).not.toBeNull();
    expect(drawer?.getAttribute('data-floating')).toBe('false');
    expect(document.querySelector('[data-testid="ai-panel-no-project"]')).not.toBeNull();
    expect(document.querySelector('[data-chat-drag-handle]')).not.toBeNull();

    const promptInput = document.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement | null;
    expect(promptInput?.disabled).toBe(true);

    const floatToggle = document.querySelector('[data-testid="ai-panel-float-toggle"]') as HTMLButtonElement | null;
    expect(floatToggle).not.toBeNull();

    await act(async () => {
      floatToggle?.click();
    });

    expect(drawer?.getAttribute('data-floating')).toBe('true');
    expect(document.querySelectorAll('[data-chat-resize-handle]').length).toBe(8);

    const closeButton = document.querySelector('[data-testid="ai-panel-close"]') as HTMLButtonElement | null;
    await act(async () => {
      closeButton?.click();
    });

    expect(document.querySelector('[data-testid="app-ai-drawer"]')).toBeNull();
  });

  it('stops active AI session and clears readOnlyByAi when navigating out of /editor', async () => {
    mockPathname = '/zh-CN/editor';
    const aiStopSession = vi.fn().mockResolvedValue({
      active: false,
      sessionId: null,
      backend: 'paseo',
      state: 'stopped',
      projectId: null,
    });
    window.openfmv = {
      aiStopSession,
    } as unknown as typeof window.openfmv;

    const project = createEmptyProject('Active Story', { id: 'proj-route-leave' });
    useProjectStore.getState().loadProjectSnapshot(project);
    useProjectStore.getState().setReadOnlyByAi(true);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={messages}>
          <AppWindowFrame><div>editor</div></AppWindowFrame>
        </NextIntlClientProvider>
      );
    });

    expect(useProjectStore.getState().readOnlyByAi).toBe(true);

    mockPathname = '/zh-CN/projects';
    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={messages}>
          <AppWindowFrame><div>projects</div></AppWindowFrame>
        </NextIntlClientProvider>
      );
    });

    expect(useProjectStore.getState().readOnlyByAi).toBe(false);
    expect(aiStopSession).toHaveBeenCalledTimes(1);
  });

  it('opens AppSettingsModal with Core Engine, media MCP plugins config, and language switcher without exposing restricted brand names', async () => {
    const getMediaProvidersConfig = vi.fn().mockResolvedValue({
      mediaProviders: [
        {
          providerId: 'minimax-video',
          apiKey: 'mm-migrated-key',
          baseUrl: 'https://api.minimax.io/v1',
          model: 'video-01',
        },
      ],
    });
    const saveMediaProvidersConfig = vi.fn().mockImplementation(async (config) => config);
    const testMediaProvider = vi.fn().mockResolvedValue({ ok: true, message: 'Ready · npx detected' });

    window.openfmv = {
      getMediaProvidersConfig,
      saveMediaProvidersConfig,
      testMediaProvider,
    } as unknown as typeof window.openfmv;

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={messages}>
          <AppWindowFrame><div>content</div></AppWindowFrame>
        </NextIntlClientProvider>
      );
    });

    const settingsButton = document.querySelector(`button[title="${messages.settings.open}"]`) as HTMLButtonElement;
    expect(settingsButton).not.toBeNull();

    await act(async () => {
      settingsButton.click();
    });

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).not.toMatch(/paseo/i);
    expect(dialog?.textContent).toContain(messages.settings.coreEngine);
    expect(dialog?.textContent).toContain(messages.settings.paseoProvidersTitle);
    expect(dialog?.textContent).toContain('Claude');
    expect(dialog?.textContent).toContain('Codex');
    expect(dialog?.textContent).toContain(messages.settings.paseoAddProvider);
    expect(dialog?.textContent).toContain(messages.settings.paseoUsageTitle);
    expect(dialog?.textContent).toContain(messages.settings.mediaProviders);
    expect(dialog?.textContent).toContain(messages.settings.language);
    expect(dialog?.textContent).not.toContain(messages.settings.configuredProviders);
    expect(dialog?.querySelector('[data-testid="paseo-daemon-status"]')).toBeNull();
    expect(dialog?.querySelector('[data-testid="paseo-connection-toggle"]')).toBeNull();
    expect(dialog?.querySelector('[data-testid="paseo-url-input"]')).toBeNull();
    expect(dialog?.querySelector('[data-testid="paseo-provider-select"]')).toBeNull();
    expect(getMediaProvidersConfig).toHaveBeenCalledTimes(1);

    const languageTabButton = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.includes(messages.settings.language)
    ) as HTMLButtonElement | undefined;
    expect(languageTabButton).toBeDefined();

    await act(async () => {
      languageTabButton?.click();
    });

    expect(dialog?.textContent).toContain(messages.settings.interfaceLanguage);

    const englishButton = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.includes('English')
    ) as HTMLButtonElement | undefined;
    expect(englishButton).toBeDefined();

    await act(async () => {
      englishButton?.click();
    });

    expect(window.localStorage.getItem('openfmv.locale')).toBe('en');
    expect(replaceMock).toHaveBeenCalledWith('/en/projects');
    expect(refreshMock).toHaveBeenCalledTimes(1);

    const mediaTabButton = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.includes(messages.settings.mediaProviders)
    ) as HTMLButtonElement | undefined;
    expect(mediaTabButton).toBeDefined();

    await act(async () => {
      mediaTabButton?.click();
    });

    expect(dialog?.textContent).not.toMatch(/paseo/i);
    expect(dialog?.textContent).toContain(messages.settings.allPluginsSection);
    expect(dialog?.textContent).toContain('Fal Media Hub (MCP)');
    expect(dialog?.textContent).toContain('MiniMax Multimodal (MCP)');
    expect(dialog?.querySelector('[data-testid="media-plugin-card-fal-mcp"] svg path[fill="#EC0648"]')).not.toBeNull();
    expect(dialog?.querySelector('[data-testid="media-plugin-card-kling-mcp"] svg radialGradient')).not.toBeNull();

    const falConfigureBtn = dialog?.querySelector('[data-testid="media-plugin-configure-fal-mcp"]') as HTMLButtonElement | null;
    expect(falConfigureBtn).not.toBeNull();

    await act(async () => {
      falConfigureBtn?.click();
    });

    const falApiKeyInput = dialog?.querySelector('[data-testid="media-plugin-apikey-fal-mcp"]') as HTMLInputElement | null;
    expect(falApiKeyInput).not.toBeNull();

    await act(async () => {
      if (falApiKeyInput) setInputValue(falApiKeyInput, 'fal-secret-key');
    });

    const falTestButton = dialog?.querySelector('[data-testid="media-plugin-test-fal-mcp"]') as HTMLButtonElement | null;
    expect(falTestButton).not.toBeNull();

    await act(async () => {
      falTestButton?.click();
    });

    expect(testMediaProvider).toHaveBeenCalledWith({
      kind: 'builtin',
      plugin: expect.objectContaining({
        pluginId: 'fal-mcp',
        enabled: true,
        apiKey: 'fal-secret-key',
      }),
    });
    expect(dialog?.textContent).toContain('Ready · npx detected');

    const backToPluginsBtn = dialog?.querySelector('[data-testid="media-breadcrumb-back"]') as HTMLButtonElement | null;
    expect(backToPluginsBtn).not.toBeNull();

    await act(async () => {
      backToPluginsBtn?.click();
    });

    const addCustomBtn = dialog?.querySelector('[data-testid="media-add-custom-mcp"]') as HTMLButtonElement | null;
    expect(addCustomBtn).not.toBeNull();

    await act(async () => {
      addCustomBtn?.click();
    });
    expect(dialog?.querySelector('[data-testid="custom-mcp-card-custom-media-1"]')).not.toBeNull();

    const saveButton = dialog?.querySelector('[data-testid="media-plugins-save"]') as HTMLButtonElement | null;
    expect(saveButton).not.toBeNull();

    await act(async () => {
      saveButton?.click();
    });

    expect(saveMediaProvidersConfig).toHaveBeenCalledTimes(1);
    const savedPayload = saveMediaProvidersConfig.mock.calls[0][0] as {
      mediaPlugins: Array<{ pluginId: string; apiKey: string; enabled: boolean }>;
      customMcpServers: Array<{ id: string }>;
    };
    expect(savedPayload.mediaPlugins.find((item) => item.pluginId === 'fal-mcp')).toMatchObject({
      enabled: true,
      apiKey: 'fal-secret-key',
    });
    expect(savedPayload.mediaPlugins.find((item) => item.pluginId === 'minimax-mcp')).toMatchObject({
      enabled: true,
      apiKey: 'mm-migrated-key',
    });
    expect(savedPayload.customMcpServers).toHaveLength(1);
  });

  it('auto-initializes Paseo client, drills into provider detail view for model config, and displays usage reports', async () => {
    const aiProbeDaemon = vi.fn().mockResolvedValue({
      status: 'connected',
      url: 'ws://127.0.0.1:6767/ws',
      providers: [
        {
          id: 'codex',
          label: 'Codex',
          status: 'ready',
          enabled: true,
          installed: true,
          version: '0.174.0',
          fetchedAt: new Date().toISOString(),
          models: [
            { id: 'gpt-5.4', label: 'GPT-5.4', description: 'Fast coding model', isDefault: true },
            { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini', description: 'Lightweight model' },
          ],
          shownModels: [],
          additionalModels: [],
        },
        {
          id: 'claude',
          label: 'Claude',
          status: 'unavailable',
          enabled: false,
          installed: false,
          version: null,
          models: [],
          shownModels: [],
          additionalModels: [],
        },
      ],
      defaultProvider: 'codex/gpt-5.4',
      usageReports: [
        {
          id: 'codex',
          sourceId: 'codex',
          sourceLabel: 'Codex',
          accountLabel: 'studio@example.com',
          fetchedAt: '2026-12-05T12:00:00.000Z',
          status: 'available',
          planLabel: 'prolite',
          windows: [
            {
              id: 'weekly',
              label: '每周',
              usedPct: 2,
              resetsAt: '2026-12-12T00:57:00.000Z',
            },
          ],
          balances: [
            {
              id: 'credits',
              label: '积分',
              remaining: 0,
              unit: 'credits',
            },
          ],
        },
      ],
      error: null,
    });
    const aiSetProviderEnabled = vi.fn().mockResolvedValue({
      ok: true,
      providerId: 'codex',
      enabled: false,
    });
    const aiProviderAction = vi.fn().mockImplementation(async (req: { action: string; providerId: string }) => {
      if (req.action === 'check_updates') {
        return {
          ok: true,
          updateCheck: {
            status: 'error',
            message: 'https://api.github.com/repos/openai/codex/releases/latest returned 403',
          },
        };
      }
      if (req.action === 'diagnostic') {
        return {
          ok: true,
          diagnostic: 'codex binary OK: /usr/local/bin/codex',
        };
      }
      return { ok: true };
    });

    window.openfmv = {
      aiProbeDaemon,
      aiSetProviderEnabled,
      aiProviderAction,
    } as unknown as typeof window.openfmv;

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={messages}>
          <AppWindowFrame><div>content</div></AppWindowFrame>
        </NextIntlClientProvider>
      );
    });

    const settingsButton = document.querySelector(`button[title="${messages.settings.open}"]`) as HTMLButtonElement;
    await act(async () => {
      settingsButton.click();
    });

    expect(aiProbeDaemon).toHaveBeenCalledWith({ paseoUrl: 'ws://127.0.0.1:6767/ws' });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.querySelector('[data-testid="paseo-daemon-status"]')).toBeNull();
    expect(dialog?.querySelector('[data-testid="paseo-connection-toggle"]')).toBeNull();

    const codexRow = dialog?.querySelector('[data-testid="paseo-provider-row-codex"]');
    expect(codexRow?.textContent).toContain('0.174.0 · 2 个 Model');
    const claudeRow = dialog?.querySelector('[data-testid="paseo-provider-row-claude"]');
    expect(claudeRow?.textContent).toContain(messages.settings.paseoNotInstalled);

    const usageCard = dialog?.querySelector('[data-testid="paseo-usage-card-codex"]');
    expect(usageCard?.textContent).toContain('prolite');
    expect(usageCard?.textContent).toContain('已使用 2%');
    expect(usageCard?.textContent).toContain('剩余 0');
    expect(usageCard?.textContent).toContain('studio@example.com');

    const codexToggle = dialog?.querySelector('[data-testid="paseo-provider-toggle-codex"]') as HTMLButtonElement | null;
    expect(codexToggle).not.toBeNull();
    await act(async () => {
      codexToggle?.click();
    });
    expect(aiSetProviderEnabled).toHaveBeenCalledWith({
      paseoUrl: 'ws://127.0.0.1:6767/ws',
      providerId: 'codex',
      enabled: false,
    });

    const codexOpenButton = dialog?.querySelector('[data-testid="paseo-provider-open-codex"]') as HTMLButtonElement | null;
    await act(async () => {
      codexOpenButton?.click();
    });

    expect(aiProviderAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'check_updates',
      providerId: 'codex',
    }));
    expect(dialog?.querySelector('[data-testid="paseo-detail-version"]')?.textContent).toBe('0.174.0');
    expect(dialog?.querySelector('[data-testid="paseo-detail-update-status"]')?.textContent).toContain(
      messages.settings.paseoUpdateCheckFailed
    );
    expect(dialog?.textContent).toContain(messages.settings.paseoNoCustomModels);

    const searchInput = dialog?.querySelector('[data-testid="paseo-detail-models-search"]') as HTMLInputElement | null;
    await act(async () => {
      if (searchInput) setInputValue(searchInput, 'mini');
    });
    expect(dialog?.querySelector('[data-testid="paseo-detail-model-row-gpt-5.4"]')).toBeNull();
    expect(dialog?.querySelector('[data-testid="paseo-detail-model-row-gpt-5.4-mini"]')).not.toBeNull();

    const selectMiniButton = dialog?.querySelector('[data-testid="paseo-detail-model-default-gpt-5.4-mini"]') as HTMLButtonElement | null;
    await act(async () => {
      selectMiniButton?.click();
    });

    const stored = JSON.parse(window.localStorage.getItem(PASEO_SETTINGS_STORAGE_KEY) || '{}') as {
      provider?: string;
    };
    expect(stored.provider).toBe('codex/gpt-5.4-mini');

    const diagnosticBtn = dialog?.querySelector('[data-testid="paseo-detail-diagnostic-btn"]') as HTMLButtonElement | null;
    await act(async () => {
      diagnosticBtn?.click();
    });
    expect(dialog?.querySelector('[data-testid="paseo-detail-diagnostic-output"]')?.textContent).toContain(
      'codex binary OK'
    );

    const backBtn = dialog?.querySelector('[data-testid="paseo-breadcrumb-back"]') as HTMLButtonElement | null;
    await act(async () => {
      backBtn?.click();
    });
    expect(dialog?.querySelector('[data-testid="paseo-provider-row-codex"]')).not.toBeNull();
  });

  it('contains zero user-visible restricted brand mentions across all 4 locale bundles', () => {
    const collectValues = (node: unknown): string[] => {
      if (typeof node === 'string') return [node];
      if (!node || typeof node !== 'object') return [];
      return Object.values(node).flatMap(collectValues);
    };

    const allBundles = [
      { locale: 'zh-CN', data: messages },
      { locale: 'en', data: enMessages },
      { locale: 'ja', data: jaMessages },
      { locale: 'ko', data: koMessages },
    ];

    for (const bundle of allBundles) {
      const offenders = collectValues(bundle.data).filter((value) => /paseo/i.test(value));
      expect(offenders, `Found restricted brand text in ${bundle.locale}`).toEqual([]);
    }
  });
});
