import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LocalProjectsClient from '@/app/_components/local/LocalProjectsClient';
import { peekPendingAiPrompt } from '@/app/_core/ai';
import { createAndSaveProject, listProjects } from '@/app/_core/persistence';
import { UNSUPPORTED_PROJECT_VERSION_MESSAGE } from '@/app/_core/schema';
import messages from '@/messages/zh-CN.json';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => '/zh-CN/projects',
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

describe('LocalProjectsClient (v2 persistence)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: createMemoryStorage(),
    });
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      value: createMemoryStorage(),
    });
    pushMock.mockReset();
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

  const renderProjects = async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={messages}>
          <LocalProjectsClient />
        </NextIntlClientProvider>
      );
    });
  };

  it('creates, lists, renames, duplicates, and deletes v2 projects', async () => {
    await renderProjects();

    const startButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes(messages.projects.startCreating)
    ) as HTMLButtonElement | undefined;
    expect(startButton).toBeDefined();

    await act(async () => {
      startButton?.click();
    });

    const createdProjects = listProjects();
    expect(createdProjects).toHaveLength(1);
    expect(createdProjects[0].schemaVersion).toBe(2);
    expect(pushMock).toHaveBeenCalledWith(`/zh-CN/editor?id=${createdProjects[0].id}`);
    expect(container.textContent).toContain(createdProjects[0].title);

    vi.spyOn(window, 'prompt').mockReturnValue('Renamed V2 Story');
    const renameButton = container.querySelector(`button[title="${messages.projects.rename}"]`) as HTMLButtonElement | null;
    expect(renameButton).not.toBeNull();

    await act(async () => {
      renameButton?.click();
    });

    expect(listProjects()[0].title).toBe('Renamed V2 Story');
    expect(container.textContent).toContain('Renamed V2 Story');

    const duplicateButton = container.querySelector(`button[title="${messages.projects.duplicate}"]`) as HTMLButtonElement | null;
    expect(duplicateButton).not.toBeNull();

    await act(async () => {
      duplicateButton?.click();
    });

    expect(listProjects()).toHaveLength(2);
    expect(listProjects().every((project) => project.schemaVersion === 2)).toBe(true);

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const deleteButtons = container.querySelectorAll(`button[title="${messages.projects.deleteProject}"]`);
    expect(deleteButtons.length).toBe(2);

    await act(async () => {
      (deleteButtons[0] as HTMLButtonElement).click();
    });

    expect(listProjects()).toHaveLength(1);
  });

  it('shows unsupported version message when importing a v1 project file in browser mode', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    await renderProjects();

    const fileInput = container.querySelector('input[type="file"][accept*=".openfmv"]') as HTMLInputElement | null;
    expect(fileInput).not.toBeNull();

    const legacyV1Project = {
      id: 'legacy-v1-id',
      title: 'Legacy V1 Project',
      graphData: { nodes: [], edges: [] },
      assets: [],
      metadata: {},
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    };

    const legacyFile = new File([JSON.stringify(legacyV1Project)], 'legacy.openfmv.json', {
      type: 'application/json',
    });

    Object.defineProperty(fileInput, 'files', {
      value: [legacyFile],
      configurable: true,
    });

    await act(async () => {
      fileInput?.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(alertSpy).toHaveBeenCalledWith(UNSUPPORTED_PROJECT_VERSION_MESSAGE);
    const alertBanner = container.querySelector('[role="alert"]');
    expect(alertBanner?.textContent).toContain('此项目由旧版本创建，不再支持');
    expect(listProjects()).toHaveLength(0);
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('shows unsupported version message when Electron openProject returns unsupported_version', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    await createAndSaveProject('Existing V2 Project');

    window.openfmv = {
      openProject: vi.fn().mockResolvedValue({ status: 'unsupported_version' }),
    } as unknown as typeof window.openfmv;

    await renderProjects();

    const importButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes(messages.projects.importProject)
    ) as HTMLButtonElement | undefined;
    expect(importButton).toBeDefined();

    await act(async () => {
      importButton?.click();
    });

    expect(alertSpy).toHaveBeenCalledWith('此项目由旧版本创建，不再支持');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('此项目由旧版本创建，不再支持');
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('renders pure-CSS hero and feature cards without raster backgrounds, expands toolbar via view-all, and switches to inline asset library', async () => {
    const project = await createAndSaveProject('Workspace Demo');
    await renderProjects();

    expect(container.textContent).toContain(messages.projects.heroGreeting);
    const scrollContainer = container.querySelector('[data-testid="workspace-scroll-container"]');
    expect(scrollContainer).not.toBeNull();
    expect(scrollContainer?.classList.contains('openfmv-subtle-scrollbar')).toBe(true);
    expect(scrollContainer?.classList.contains('overflow-y-auto')).toBe(true);
    expect(container.querySelector('[data-testid="home-create-canvas"]')?.textContent).toContain('新建项目');
    expect(container.querySelector(`button[aria-label="${messages.projects.heroPromptStarter}"]`)).toBeNull();
    expect(container.querySelector('aside svg.text-\\[\\#87867f\\]')).not.toBeNull();
    expect(container.querySelector('img[src*="start-creating-background"]')).toBeNull();
    expect(container.querySelector('img[src*="/feature-"]')).toBeNull();
    expect(container.querySelector('[data-testid="home-local-folder-card"]')).not.toBeNull();
    expect(container.textContent).not.toContain(messages.projects.continueLatest);
    expect(
      container.querySelector('[data-testid="home-local-folder-card"]')?.textContent
    ).not.toContain('.openfmv');

    const timelineCard = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes(messages.projects.features.nodeTimeline.title)
    ) as HTMLButtonElement | undefined;
    expect(timelineCard).toBeDefined();

    await act(async () => {
      timelineCard?.click();
    });
    expect(pushMock).toHaveBeenCalledWith(`/zh-CN/nodes?id=${project.id}`);

    const interactiveCard = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes(messages.projects.features.interactivePreview.title)
    ) as HTMLButtonElement | undefined;
    expect(interactiveCard).toBeDefined();

    await act(async () => {
      interactiveCard?.click();
    });
    expect(pushMock).toHaveBeenCalledWith(`/zh-CN/play/${project.id}`);

    const mediaModelsCard = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes(messages.projects.features.mediaModels.title)
    ) as HTMLButtonElement | undefined;
    expect(mediaModelsCard).toBeDefined();

    await act(async () => {
      mediaModelsCard?.click();
    });
    const settingsDialog = container.querySelector('[role="dialog"]');
    expect(settingsDialog).not.toBeNull();
    expect(settingsDialog?.textContent).toContain(messages.settings.mediaProviders);

    const closeSettingsButton = settingsDialog?.querySelector(
      `button[title="${messages.settings.close}"]`
    ) as HTMLButtonElement | null;
    await act(async () => {
      closeSettingsButton?.click();
    });

    const viewAllButton = container.querySelector(
      '[data-testid="home-view-all-toggle"]'
    ) as HTMLButtonElement | null;
    expect(viewAllButton).not.toBeNull();

    await act(async () => {
      viewAllButton?.click();
    });

    const listViewButton = container.querySelector(
      `button[title="${messages.assets.listView}"]`
    ) as HTMLButtonElement | null;
    expect(listViewButton).not.toBeNull();

    await act(async () => {
      listViewButton?.click();
    });
    expect(container.textContent).toContain('Workspace Demo');

    const assetNavButton = Array.from(container.querySelectorAll('aside button')).find((button) =>
      button.textContent?.includes(messages.projects.sidebar.assetLibrary)
    ) as HTMLButtonElement | undefined;
    expect(assetNavButton).toBeDefined();

    await act(async () => {
      assetNavButton?.click();
    });
    expect(container.textContent).toContain(messages.projects.assetLibraryTitle);
  });

  it('creates a project and records a recent session when submitting the hero Agent prompt bar', async () => {
    await renderProjects();

    const promptInput = container.querySelector(
      '[data-testid="home-agent-prompt-input"]'
    ) as HTMLInputElement | null;
    const submitButton = container.querySelector(
      '[data-testid="home-agent-prompt-submit"]'
    ) as HTMLButtonElement | null;
    expect(promptInput).not.toBeNull();
    expect(submitButton).not.toBeNull();

    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      nativeSetter?.call(promptInput, '写一个赛博朋克双结局互动短剧');
      promptInput?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      submitButton?.click();
    });

    const createdProjects = listProjects();
    expect(createdProjects).toHaveLength(1);
    expect(createdProjects[0].schemaVersion).toBe(2);
    expect(createdProjects[0].title).toBe('写一个赛博朋克双结局互动短剧');
    expect(pushMock).toHaveBeenCalledWith(`/zh-CN/editor?id=${createdProjects[0].id}`);
    expect(peekPendingAiPrompt()).toEqual({
      projectId: createdProjects[0].id,
      prompt: '写一个赛博朋克双结局互动短剧',
      autoSend: true,
      openDrawerOnly: false,
    });

    const sessionsTab = container.querySelector(
      '[data-testid="home-tab-sessions"]'
    ) as HTMLButtonElement | null;
    expect(sessionsTab).not.toBeNull();

    await act(async () => {
      sessionsTab?.click();
    });
    expect(container.textContent).toContain('写一个赛博朋克双结局互动短剧');
  });
});
