import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AppWindowFrame from '@/app/_components/local/AppWindowFrame';
import messages from '@/messages/zh-CN.json';

const replaceMock = vi.fn();
const refreshMock = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/zh-CN/projects',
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

describe('AppWindowFrame', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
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
    delete window.openfmv;
    vi.restoreAllMocks();
  });

  it('renders children with Settings button and without legacy global Ask AI button', async () => {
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
    expect(document.querySelector(`button[title="${messages.settings.open}"]`)).not.toBeNull();
    expect(document.querySelector(`button[title="${messages.navigation.askAi}"]`)).toBeNull();
  });

  it('opens AppSettingsModal with language switcher and media providers config', async () => {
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
    expect(dialog?.textContent).toContain(messages.settings.interfaceLanguage);
    expect(dialog?.textContent).toContain(messages.settings.mediaProviders);
    expect(getMediaProvidersConfig).toHaveBeenCalledTimes(1);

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
