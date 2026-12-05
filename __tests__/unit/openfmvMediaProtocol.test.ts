import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearPrewarmedProjectsCache,
  collectProjectAssetsFromGraph,
  deleteProject,
  loadProject,
  prewarmProjectForEditor,
  PROJECTS_STORAGE_KEY,
  registerProject,
  resolveProjectForEditor,
  saveProject,
} from '@/app/_core/persistence';
import { createMediaClip, createTimelineTrack } from '@/app/_core/schema';
import { AppNode, OpenFMVProject } from '@/app/_types';
import { OPENFMV_MEDIA_PROTOCOL_PREFIX, resolveMediaSrc } from '@/app/_utils/mediaSrc';

const require = createRequire(import.meta.url);
const {
  OPENFMV_MEDIA_PRIVILEGES,
  OPENFMV_MEDIA_SCHEME,
  handleOpenFmvMediaRequest,
  registerOpenFmvMediaPrivileges,
  registerOpenFmvMediaProtocol,
} = require('../../electron/media-protocol');
const {
  collectGraphMediaPaths,
  exportWebGamePackage,
  rewriteGraphMediaPaths,
  saveProjectToDirectory,
} = require('../../electron/exporter');

const createMockStorage = () => {
  const store = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => (store.has(key) ? store.get(key)! : null)),
    setItem: vi.fn((key: string, value: string) => {
      store.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      store.delete(key);
    }),
    clear: vi.fn(() => {
      store.clear();
    }),
  };
};

const createSampleProject = (overrides: Partial<OpenFMVProject> = {}): OpenFMVProject => ({
  schemaVersion: 2,
  id: 'project-prewarm-1',
  title: 'Prewarm Demo',
  graphData: {
    nodes: [
      {
        id: 'scene-1',
        type: 'scene',
        position: { x: 0, y: 0 },
        data: {
          type: 'scene',
          title: 'Opening',
          bodyText: '',
          timeline: {
            version: 3,
            duration: 12,
            bookmarks: [],
            tracks: [
              createTimelineTrack('media', {
                id: 'media-track',
                name: 'Media',
                clips: [
                  createMediaClip({
                    id: 'clip-1',
                    type: 'video',
                    src: 'assets/videos/intro.mp4',
                    poster: 'assets/images/intro.png',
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
  assets: [],
  metadata: {
    projectDirectory: 'D:\\Projects\\Demo',
    coverImage: 'assets/images/intro.png',
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('openfmv-media protocol handler', () => {
  let tempDir: string | null = null;

  afterEach(async () => {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  const createMediaFixture = async (fileName: string, content: Buffer) => {
    if (!tempDir) {
      tempDir = await mkdtemp(path.join(os.tmpdir(), 'openfmv-media-protocol-'));
    }
    const filePath = path.join(tempDir, fileName);
    await writeFile(filePath, content);
    return filePath;
  };

  it('registers privileges and protocol handler safely', () => {
    const mockProtocol = {
      registerSchemesAsPrivileged: vi.fn(),
      handle: vi.fn(),
    };

    expect(registerOpenFmvMediaPrivileges(mockProtocol)).toBe(true);
    expect(mockProtocol.registerSchemesAsPrivileged).toHaveBeenCalledWith([OPENFMV_MEDIA_PRIVILEGES]);
    expect(OPENFMV_MEDIA_SCHEME).toBe('openfmv-media');
    expect(OPENFMV_MEDIA_PRIVILEGES.privileges).toMatchObject({
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: true,
    });

    expect(registerOpenFmvMediaProtocol(mockProtocol)).toBe(true);
    expect(mockProtocol.handle).toHaveBeenCalledWith('openfmv-media', handleOpenFmvMediaRequest);
    expect(registerOpenFmvMediaPrivileges(null)).toBe(false);
    expect(registerOpenFmvMediaProtocol(null)).toBe(false);
  });

  it('streams full media file with 200 status and CORS headers', async () => {
    const bytes = Buffer.from([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    const filePath = await createMediaFixture('sample.mp4', bytes);
    const request = new Request(`openfmv-media://local/asset?src=${encodeURIComponent(filePath)}`);

    const response = await handleOpenFmvMediaRequest(request);

    expect(response.status).toBe(200);
    expect(response.headers.get('Accept-Ranges')).toBe('bytes');
    expect(response.headers.get('Content-Type')).toBe('video/mp4');
    expect(response.headers.get('Content-Length')).toBe('10');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual(Array.from(bytes));
  });

  it('serves standard, open-ended, and suffix byte ranges with 206 Partial Content', async () => {
    const bytes = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const filePath = await createMediaFixture('clip.webm', bytes);
    const fileUrl = pathToFileURL(filePath).href;

    const standardResponse = await handleOpenFmvMediaRequest(
      new Request(`openfmv-media://local/asset?src=${encodeURIComponent(fileUrl)}`, {
        headers: { Range: 'bytes=2-5' },
      })
    );
    expect(standardResponse.status).toBe(206);
    expect(standardResponse.headers.get('Content-Type')).toBe('video/webm');
    expect(standardResponse.headers.get('Content-Length')).toBe('4');
    expect(standardResponse.headers.get('Content-Range')).toBe('bytes 2-5/10');
    expect(standardResponse.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(standardResponse.headers.get('Cache-Control')).toBe('private, max-age=3600');
    expect(Array.from(new Uint8Array(await standardResponse.arrayBuffer()))).toEqual([2, 3, 4, 5]);

    const openEndedResponse = await handleOpenFmvMediaRequest(
      new Request(`openfmv-media://local/asset?src=${encodeURIComponent(filePath)}`, {
        headers: { Range: 'bytes=7-' },
      })
    );
    expect(openEndedResponse.status).toBe(206);
    expect(openEndedResponse.headers.get('Content-Range')).toBe('bytes 7-9/10');
    expect(Array.from(new Uint8Array(await openEndedResponse.arrayBuffer()))).toEqual([7, 8, 9]);

    const suffixResponse = await handleOpenFmvMediaRequest(
      new Request(`openfmv-media://local/asset?src=${encodeURIComponent(filePath)}`, {
        headers: { Range: 'bytes=-3' },
      })
    );
    expect(suffixResponse.status).toBe(206);
    expect(suffixResponse.headers.get('Content-Range')).toBe('bytes 7-9/10');
    expect(Array.from(new Uint8Array(await suffixResponse.arrayBuffer()))).toEqual([7, 8, 9]);
  });

  it('returns 416 for unsatisfiable or malformed byte ranges', async () => {
    const filePath = await createMediaFixture('audio.mp3', Buffer.from([1, 2, 3, 4, 5]));

    for (const range of ['bytes=10-20', 'bytes=4-2', 'bytes=-0', 'bytes=-']) {
      const response = await handleOpenFmvMediaRequest(
        new Request(`openfmv-media://local/asset?src=${encodeURIComponent(filePath)}`, {
          headers: { Range: range },
        })
      );
      expect(response.status).toBe(416);
      expect(response.headers.get('Content-Range')).toBe('bytes */5');
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    }
  });

  it('blocks non-media extensions with 403 and returns 404 for missing files', async () => {
    const secretFile = await createMediaFixture('secret.txt', Buffer.from('do not read'));
    const blockedResponse = await handleOpenFmvMediaRequest(
      new Request(`openfmv-media://local/asset?src=${encodeURIComponent(secretFile)}`)
    );
    expect(blockedResponse.status).toBe(403);
    expect(blockedResponse.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const missingFile = path.join(tempDir!, 'missing.mp4');
    const missingResponse = await handleOpenFmvMediaRequest(
      new Request(`openfmv-media://local/asset?src=${encodeURIComponent(missingFile)}`)
    );
    expect(missingResponse.status).toBe(404);

    const badHostResponse = await handleOpenFmvMediaRequest(
      new Request(`openfmv-media://remote/asset?src=${encodeURIComponent(missingFile)}`)
    );
    expect(badHostResponse.status).toBe(400);

    const nullByteResponse = await handleOpenFmvMediaRequest(
      new Request(`openfmv-media://local/asset?src=${encodeURIComponent(`${secretFile}\0.mp4`)}`)
    );
    expect(nullByteResponse.status).toBe(400);
  });
});

describe('resolveMediaSrc desktop vs browser fallback', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses openfmv-media protocol when Electron preload exposes supportsMediaProtocol', () => {
    vi.stubGlobal('window', {
      openfmv: { supportsMediaProtocol: true },
    });

    const winPath = 'D:\\Assets\\scene 1.mp4';
    const fileUrl = 'file:///D:/Assets/scene%201.mp4';
    expect(resolveMediaSrc(winPath)).toBe(`${OPENFMV_MEDIA_PROTOCOL_PREFIX}?src=${encodeURIComponent(winPath)}`);
    expect(resolveMediaSrc(fileUrl)).toBe(`${OPENFMV_MEDIA_PROTOCOL_PREFIX}?src=${encodeURIComponent(fileUrl)}`);
    expect(resolveMediaSrc('openfmv-media://local/asset?src=already')).toBe('openfmv-media://local/asset?src=already');
  });

  it('falls back to /api/local-asset without Electron media protocol support', () => {
    vi.stubGlobal('window', {});

    const winPath = 'C:\\Clips\\intro.mp4';
    const fileUrl = 'file:///C:/Clips/intro.mp4';
    expect(resolveMediaSrc(winPath)).toBe(`/api/local-asset?src=${encodeURIComponent(winPath)}`);
    expect(resolveMediaSrc(fileUrl)).toBe(`/api/local-asset?src=${encodeURIComponent(fileUrl)}`);
    expect(resolveMediaSrc('https://example.com/video.mp4')).toBe('https://example.com/video.mp4');
    expect(resolveMediaSrc('openfmv-media://local/asset?src=keep')).toBe('openfmv-media://local/asset?src=keep');
  });
});

describe('prewarmProjectForEditor cache and invalidation', () => {
  let mockStorage: ReturnType<typeof createMockStorage>;

  beforeEach(() => {
    clearPrewarmedProjectsCache();
    mockStorage = createMockStorage();
    vi.stubGlobal('window', {
      localStorage: mockStorage,
    });
  });

  afterEach(() => {
    clearPrewarmedProjectsCache();
    vi.unstubAllGlobals();
  });

  it('serves hovered prewarmed projects from cache without re-reading localStorage and returns detached clones', () => {
    const project = createSampleProject();
    mockStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify([project]));
    mockStorage.getItem.mockClear();

    const prewarmed = prewarmProjectForEditor(project.id);
    expect(prewarmed).not.toBeNull();
    expect(mockStorage.getItem).toHaveBeenCalledTimes(1);

    mockStorage.getItem.mockClear();
    const loaded1 = loadProject(project.id);
    expect(loaded1).not.toBeNull();
    expect(mockStorage.getItem).not.toHaveBeenCalled();

    loaded1!.title = 'Mutated Copy';
    const loaded2 = loadProject(project.id);
    expect(loaded2?.title).toBe('Prewarm Demo');
    expect(mockStorage.getItem).not.toHaveBeenCalled();
  });

  it('invalidates prewarm cache on saveProject, registerProject, deleteProject, and explicit clear', async () => {
    const project = createSampleProject();
    registerProject(project);

    expect(prewarmProjectForEditor(project.id)?.title).toBe('Prewarm Demo');

    await saveProject({ ...project, title: 'Saved Title' });
    expect(loadProject(project.id)?.title).toBe('Saved Title');

    expect(prewarmProjectForEditor(project.id)?.title).toBe('Saved Title');
    registerProject({ ...project, title: 'Registered Title', updatedAt: '2026-02-01T00:00:00.000Z' });
    expect(loadProject(project.id)?.title).toBe('Registered Title');

    expect(prewarmProjectForEditor(project.id)?.title).toBe('Registered Title');
    deleteProject(project.id);
    expect(loadProject(project.id)).toBeNull();

    registerProject(project);
    prewarmProjectForEditor(project.id);
    clearPrewarmedProjectsCache();
    mockStorage.getItem.mockClear();
    expect(loadProject(project.id)?.id).toBe(project.id);
    expect(mockStorage.getItem).toHaveBeenCalled();
  });
});

describe('timeline takes asset collection, editor resolution, and exporter rewriting', () => {
  let tempDir: string | null = null;

  afterEach(async () => {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it('collects and resolves take src and poster assets in persistence.ts', () => {
    const nodeWithTakes = {
      id: 'scene-takes',
      type: 'scene',
      position: { x: 0, y: 0 },
      data: {
        type: 'scene',
        title: 'Multi-Take Scene',
        bodyText: '',
        timeline: {
          version: 3,
          duration: 10,
          bookmarks: [],
          tracks: [],
          takes: [
            {
              id: 'take-1',
              name: 'Take 1',
              mediaType: 'video',
              src: 'assets/videos/take-1.mp4',
              poster: 'assets/images/take-1-poster.png',
            },
            {
              id: 'take-2',
              name: 'Remote Take',
              mediaType: 'video',
              src: 'https://cdn.example.com/take-2.mp4',
              poster: 'blob:http://localhost/take-2-poster',
            },
          ],
        },
      },
    } as unknown as AppNode;

    const assets = collectProjectAssetsFromGraph({ nodes: [nodeWithTakes], edges: [] });
    expect(assets.map((asset) => asset.path)).toEqual([
      'assets/videos/take-1.mp4',
      'assets/images/take-1-poster.png',
    ]);

    const resolved = resolveProjectForEditor({
      ...createSampleProject(),
      graphData: { nodes: [nodeWithTakes], edges: [] },
      metadata: { projectDirectory: 'D:\\Projects\\TakesDemo' },
    });

    const resolvedTakes = (
      resolved.graphData.nodes[0].data.timeline as unknown as {
        takes: Array<{ src: string; poster: string }>;
      }
    ).takes;
    expect(resolvedTakes[0].src).toBe('file:///D:/Projects/TakesDemo/assets/videos/take-1.mp4');
    expect(resolvedTakes[0].poster).toBe('file:///D:/Projects/TakesDemo/assets/images/take-1-poster.png');
    expect(resolvedTakes[1].src).toBe('https://cdn.example.com/take-2.mp4');
    expect(resolvedTakes[1].poster).toBe('blob:http://localhost/take-2-poster');
  });

  it('collects, copies, and rewrites take src and poster in electron/exporter.js', async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'openfmv-exporter-takes-'));
    const takeVideo = path.join(tempDir, 'alt-take.mp4');
    const takePoster = path.join(tempDir, 'alt-poster.png');
    await writeFile(takeVideo, Buffer.from('video-take-bytes'));
    await writeFile(takePoster, Buffer.from([137, 80, 78, 71]));

    const graphData = {
      nodes: [
        {
          id: 'start',
          type: 'start',
          position: { x: 0, y: 0 },
          data: {
            type: 'start',
            label: 'Start',
            timeline: {
              version: 3,
              duration: 8,
              bookmarks: [],
              tracks: [],
              takes: [
                {
                  id: 'take-1',
                  name: 'Take 1',
                  mediaType: 'video',
                  src: takeVideo,
                  poster: pathToFileURL(takePoster).href,
                },
              ],
            },
          },
        },
      ],
      edges: [],
    };

    expect(collectGraphMediaPaths(graphData)).toEqual([takeVideo, pathToFileURL(takePoster).href]);

    const clonedForRewrite = JSON.parse(JSON.stringify(graphData));
    rewriteGraphMediaPaths(
      clonedForRewrite,
      new Map([
        [takeVideo, 'assets/alt-take.mp4'],
        [pathToFileURL(takePoster).href, 'assets/alt-poster.png'],
      ])
    );
    expect(clonedForRewrite.nodes[0].data.timeline.takes[0]).toMatchObject({
      src: 'assets/alt-take.mp4',
      poster: 'assets/alt-poster.png',
    });

    const project = {
      schemaVersion: 2,
      id: 'project-takes-export',
      title: 'Takes Export',
      graphData,
      assets: [],
      metadata: {},
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    const savedDir = path.join(tempDir, 'SavedTakes');
    const saved = await saveProjectToDirectory(project, savedDir);
    expect(saved.graphData.nodes[0].data.timeline.takes[0]).toMatchObject({
      src: 'assets/videos/alt-take.mp4',
      poster: 'assets/images/alt-poster.png',
    });
    await expect(stat(path.join(savedDir, 'assets', 'videos', 'alt-take.mp4'))).resolves.toBeTruthy();
    await expect(stat(path.join(savedDir, 'assets', 'images', 'alt-poster.png'))).resolves.toBeTruthy();

    const exportResult = await exportWebGamePackage({
      project,
      config: {
        gameTitle: 'Takes Export',
        outputDirectory: tempDir,
        entryNodeId: 'start',
        windowMode: 'windowed',
        resolution: { width: 1280, height: 720 },
        includeDebugOverlay: false,
      },
    });
    const exportedJson = JSON.parse(await readFile(path.join(exportResult.outputDirectory, 'game.json'), 'utf8'));
    expect(exportedJson.graphData.nodes[0].data.timeline.takes[0]).toMatchObject({
      src: 'assets/alt-take.mp4',
      poster: 'assets/alt-poster.png',
    });
    await expect(stat(path.join(exportResult.outputDirectory, 'assets', 'alt-take.mp4'))).resolves.toBeTruthy();
    await expect(stat(path.join(exportResult.outputDirectory, 'assets', 'alt-poster.png'))).resolves.toBeTruthy();
  });
});
