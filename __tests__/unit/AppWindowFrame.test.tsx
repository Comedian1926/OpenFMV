import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PASEO_SETTINGS_STORAGE_KEY } from '@/app/_components/ai/EditorAiPanel';
import AppWindowFrame from '@/app/_components/local/AppWindowFrame';
import { createEmptyProject } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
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

  it('opens AppSettingsModal with Paseo core engine, media providers config, and language switcher', async () => {
    const getMediaProvidersConfig = vi.fn().mockResolvedValue({
      mediaProviders: [
        {
          providerId: 'openai-image',
          apiKey: 'sk-test-123',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-image-1',
        },
      ],
    });
    const saveMediaProvidersConfig = vi.fn().mockImplementation(async (config) => config);
    const testMediaProvider = vi.fn().mockResolvedValue({ ok: true, message: 'HTTP 200' });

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
    expect(dialog?.textContent).toContain(messages.settings.coreEngine);
    expect(dialog?.textContent).toContain('paseo daemon start');
    expect(dialog?.textContent).toContain(messages.settings.mediaProviders);
    expect(dialog?.textContent).toContain(messages.settings.language);
    expect(getMediaProvidersConfig).toHaveBeenCalledTimes(1);

    const paseoUrlInput = dialog?.querySelector('[data-testid="paseo-url-input"]') as HTMLInputElement | null;
    expect(paseoUrlInput?.value).toBe('ws://127.0.0.1:6767/ws');

    await act(async () => {
      if (paseoUrlInput) setInputValue(paseoUrlInput, 'ws://127.0.0.1:7788/ws');
    });

    const savePaseoButton = dialog?.querySelector('[data-testid="paseo-settings-save"]') as HTMLButtonElement | null;
    await act(async () => {
      savePaseoButton?.click();
    });

    const storedPaseo = JSON.parse(window.localStorage.getItem(PASEO_SETTINGS_STORAGE_KEY) || '{}') as {
      paseoUrl?: string;
      provider?: string;
    };
    expect(storedPaseo.paseoUrl).toBe('ws://127.0.0.1:7788/ws');
    expect(storedPaseo.provider).toBe('claude/claude-sonnet-4-5');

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

    expect(dialog?.textContent).toContain('OpenAI Image');

    const testButton = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.trim() === messages.settings.test
    ) as HTMLButtonElement | undefined;
    expect(testButton).toBeDefined();

    await act(async () => {
      testButton?.click();
    });

    expect(testMediaProvider).toHaveBeenCalledWith(expect.objectContaining({
      providerId: 'openai-image',
      apiKey: 'sk-test-123',
      model: 'gpt-image-1',
    }));
    expect(dialog?.textContent).toContain('HTTP 200');

    const saveButton = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.trim() === messages.settings.save
    ) as HTMLButtonElement | undefined;
    expect(saveButton).toBeDefined();

    await act(async () => {
      saveButton?.click();
    });

    expect(saveMediaProvidersConfig).toHaveBeenCalledTimes(1);
  });
});
