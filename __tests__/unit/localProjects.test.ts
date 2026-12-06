import { beforeEach, describe, expect, it, vi } from 'vitest';

import { executeCommand } from '@/app/_core/commands';
import {
  deleteProject,
  duplicateProject,
  importAssetFile,
  listProjects,
  openProjectFromDiskOrFile,
  PROJECTS_STORAGE_KEY,
  saveProject,
} from '@/app/_core/persistence';
import { createMediaClip, createTimelineTrack, UNSUPPORTED_PROJECT_VERSION_MESSAGE } from '@/app/_core/schema';
import { OpenFMVAsset, OpenFMVProject } from '@/app/_types';

vi.mock('@/app/_utils/browserAssets', () => ({
  saveBrowserAssetFile: vi.fn(async () => 'openfmv-idb://asset-2'),
}));

const project: OpenFMVProject = {
  schemaVersion: 2,
  id: 'project-1',
  title: 'Project',
  graphData: {
    nodes: [
      {
        id: 'start-node',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { type: 'start', label: 'Start' },
      },
    ],
    edges: [],
  },
  assets: [
    {
      id: 'asset-1',
      type: 'image',
      name: 'Scene',
      path: 'file:///D:/scene.png',
      relativePath: 'assets/scene.png',
      importedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  metadata: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const nextAsset: OpenFMVAsset = {
  id: 'asset-2',
  type: 'video',
  name: 'Clip',
  path: 'file:///D:/clip.mp4',
  relativePath: 'assets/clip.mp4',
  importedAt: '2026-01-02T00:00:00.000Z',
};

describe('localProjects persistence v2', () => {
  let storage: Record<string, string>;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('crypto', {
      randomUUID: vi.fn(() => 'asset-id'),
    });

    storage = {
      [PROJECTS_STORAGE_KEY]: JSON.stringify([project]),
    };

    const localStorageMock = {
      getItem: vi.fn((key: string) => storage[key] ?? null),
      setItem: vi.fn((key: string, value: string) => {
        storage[key] = value;
      }),
      removeItem: vi.fn((key: string) => {
        delete storage[key];
      }),
      clear: vi.fn(() => {
        storage = {};
      }),
      key: vi.fn((index: number) => Object.keys(storage)[index] ?? null),
      get length() {
        return Object.keys(storage).length;
      },
    };

    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: localStorageMock,
    });
    Object.defineProperty(window, 'openfmv', {
      configurable: true,
      value: undefined,
    });
  });

  it('adds assets via assets.add command with de-duplication and persists to v2 storage', async () => {
    const result = executeCommand(project, {
      type: 'assets.add',
      payload: {
        assets: [
          { ...nextAsset, id: 'duplicate-id', path: 'file:///other/scene.png', relativePath: 'assets/scene.png' },
          nextAsset,
        ],
      },
    });
    if (!result.ok) throw new Error(result.error);

    await saveProject(result.project);
    const savedProjects = JSON.parse(storage[PROJECTS_STORAGE_KEY]) as OpenFMVProject[];

    expect(savedProjects[0].assets).toHaveLength(2);
    expect(savedProjects[0].assets.map((asset) => asset.id)).toEqual(['asset-1', 'asset-2']);
  });

  it('does not duplicate assets copied from the same original source', () => {
    const baseProject: OpenFMVProject = {
      ...project,
      assets: [
        {
          ...nextAsset,
          id: 'asset-existing',
          path: 'file:///D:/OpenFMV/assets/a.mp4',
          relativePath: 'file:///D:/OpenFMV/assets/a.mp4',
          metadata: { originalPath: 'D:\\media\\clip.mp4', duration: 7.06 },
        },
      ],
    };

    const result = executeCommand(baseProject, {
      type: 'assets.add',
      payload: {
        assets: {
          ...nextAsset,
          id: 'asset-copy',
          path: 'file:///D:/OpenFMV/assets/b.mp4',
          relativePath: 'file:///D:/OpenFMV/assets/b.mp4',
          metadata: { originalPath: 'D:/media/clip.mp4', duration: 7.06 },
        },
      },
    });
    if (!result.ok) throw new Error(result.error);

    expect(result.project.assets).toHaveLength(1);
    expect(result.project.assets[0].id).toBe('asset-existing');
  });

  it('removes an asset from the library without mutating graph timeline clips', async () => {
    const projectWithTimeline: OpenFMVProject = {
      ...project,
      graphData: {
        ...project.graphData,
        nodes: [
          {
            ...project.graphData.nodes[0],
            data: {
              ...project.graphData.nodes[0].data,
              timeline: {
                version: 3,
                duration: 6,
                bookmarks: [],
                tracks: [
                  createTimelineTrack('media', {
                    id: 'media-track-main',
                    mediaRole: 'main',
                    clips: [
                      createMediaClip({
                        id: 'clip-1',
                        type: 'image',
                        src: 'assets/scene.png',
                        assetId: 'asset-1',
                        startTime: 0,
                        duration: 6,
                      }),
                    ],
                  }),
                ],
              },
            },
          },
        ],
      },
    };

    const removed = executeCommand(projectWithTimeline, {
      type: 'assets.remove',
      payload: { assetId: 'asset-1' },
    });
    if (!removed.ok) throw new Error(removed.error);
    await saveProject(removed.project);

    const savedProjects = JSON.parse(storage[PROJECTS_STORAGE_KEY]) as OpenFMVProject[];
    const timeline = savedProjects[0].graphData.nodes[0].data.timeline;

    expect(savedProjects[0].assets).toEqual([]);
    expect(timeline?.tracks[0].clips[0].type === 'image' ? timeline.tracks[0].clips[0].assetId : null).toBe('asset-1');
  });

  it('returns editor-resolved native project asset paths while storing raw project-relative paths', async () => {
    const nativeProject: OpenFMVProject = {
      ...project,
      metadata: {
        projectDirectory: 'D:\\OpenFMVProject',
        projectPath: 'D:\\OpenFMVProject\\project.openfmv.json',
      },
      assets: [
        {
          ...nextAsset,
          path: 'assets/videos/clip.mp4',
          relativePath: 'assets/videos/clip.mp4',
          metadata: {
            poster: 'assets/images/poster.jpg',
            thumbnail: 'assets/images/poster.jpg',
          },
        },
      ],
      graphData: {
        nodes: [
          {
            ...project.graphData.nodes[0],
            data: {
              ...project.graphData.nodes[0].data,
              timeline: {
                version: 3,
                duration: 6,
                bookmarks: [],
                tracks: [
                  createTimelineTrack('media', {
                    id: 'media-track-main',
                    mediaRole: 'main',
                    clips: [
                      createMediaClip({
                        id: 'clip-1',
                        type: 'video',
                        src: 'assets/videos/clip.mp4',
                        poster: 'assets/images/poster.jpg',
                        assetId: 'asset-2',
                        startTime: 0,
                        duration: 6,
                      }),
                    ],
                  }),
                ],
              },
            },
          },
        ],
        edges: [],
      },
    };
    Object.defineProperty(window, 'openfmv', {
      configurable: true,
      value: {
        saveProject: vi.fn(async () => nativeProject),
      },
    });

    const savedProject = await saveProject(project);
    const savedTimeline = savedProject.graphData.nodes[0].data.timeline;
    const storedProjects = JSON.parse(storage[PROJECTS_STORAGE_KEY]) as OpenFMVProject[];
    const storedTimeline = storedProjects[0].graphData.nodes[0].data.timeline;
    const savedClip = savedTimeline?.tracks[0].clips[0];
    const storedClip = storedTimeline?.tracks[0].clips[0];

    expect(savedProject.assets[0].relativePath).toBe('file:///D:/OpenFMVProject/assets/videos/clip.mp4');
    expect(savedProject.assets[0].metadata?.poster).toBe('file:///D:/OpenFMVProject/assets/images/poster.jpg');
    expect(savedClip?.type === 'video' ? savedClip.src : null).toBe('file:///D:/OpenFMVProject/assets/videos/clip.mp4');
    expect(savedClip?.type === 'video' ? savedClip.poster : null).toBe('file:///D:/OpenFMVProject/assets/images/poster.jpg');
    expect(storedProjects[0].assets[0].relativePath).toBe('assets/videos/clip.mp4');
    expect(storedProjects[0].assets[0].metadata?.poster).toBe('assets/images/poster.jpg');
    expect(storedClip?.type === 'video' ? storedClip.src : null).toBe('assets/videos/clip.mp4');
    expect(storedClip?.type === 'video' ? storedClip.poster : null).toBe('assets/images/poster.jpg');
  });

  it('rejects v1 project files when opening from file input or Electron IPC', async () => {
    const legacyFile = {
      text: vi.fn(async () => JSON.stringify({ ...project, schemaVersion: 1 })),
    } as unknown as File;

    const fileResult = await openProjectFromDiskOrFile(legacyFile);
    expect(fileResult).toEqual({
      status: 'unsupported_version',
      message: UNSUPPORTED_PROJECT_VERSION_MESSAGE,
    });

    Object.defineProperty(window, 'openfmv', {
      configurable: true,
      value: {
        openProject: vi.fn(async () => ({ status: 'unsupported_version' })),
      },
    });

    const ipcResult = await openProjectFromDiskOrFile();
    expect(ipcResult).toEqual({
      status: 'unsupported_version',
      message: UNSUPPORTED_PROJECT_VERSION_MESSAGE,
    });
  });

  it('duplicates and deletes projects in v2 storage', async () => {
    const copy = await duplicateProject('project-1', 'Project Copy');
    expect(copy?.title).toBe('Project Copy');
    expect(copy?.id).toBe('asset-id');
    expect(listProjects()).toHaveLength(2);

    deleteProject('project-1');
    expect(listProjects().map((item) => item.id)).toEqual(['asset-id']);
  });

  it('passes the source directory separately when duplicating a desktop project', async () => {
    const sourceDirectory = '/openfmv/original';
    storage[PROJECTS_STORAGE_KEY] = JSON.stringify([{ ...project, metadata: { projectDirectory: sourceDirectory } }]);
    const save = vi.fn(async (snapshot: OpenFMVProject) => snapshot);
    Object.defineProperty(window, 'openfmv', { configurable: true, value: { saveProject: save } });

    await duplicateProject(project.id, project.title);

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: 'asset-id', metadata: {} }), sourceDirectory);
  });

  it('reads browser video metadata during asset import', async () => {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:clip'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    });
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
      if (tagName !== 'video') return originalCreateElement(tagName, options);
      const video = {
        duration: 12.345,
        videoWidth: 1920,
        videoHeight: 1080,
        preload: '',
        src: '',
        onloadedmetadata: null as ((event: Event) => void) | null,
        onerror: null as ((event: Event) => void) | null,
        removeAttribute: vi.fn(),
        load: vi.fn(function load(this: { onloadedmetadata: ((event: Event) => void) | null }) {
          this.onloadedmetadata?.(new Event('loadedmetadata'));
        }),
      };
      return video as unknown as HTMLVideoElement;
    }) as typeof document.createElement);

    const asset = await importAssetFile(new File([new Uint8Array([1, 2, 3])], 'clip.mp4', { type: 'video/mp4' }));

    expect(asset).toMatchObject({
      id: 'asset-id',
      type: 'video',
      name: 'clip.mp4',
      path: 'openfmv-idb://asset-2',
      metadata: {
        duration: 12.345,
        width: 1920,
        height: 1080,
        size: 3,
        mimeType: 'video/mp4',
      },
    });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:clip');
  });
});
