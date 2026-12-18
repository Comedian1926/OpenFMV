import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
import { Script } from 'vm';
import { describe, expect, it } from 'vitest';

import { graphRuntimeFunctionNames } from '@/app/_utils/graphRuntimeCore.mjs';

const require = createRequire(import.meta.url);
const {
  UNSUPPORTED_PROJECT_VERSION_MESSAGE,
  exportGamePackage,
  exportWebGamePackage,
  saveProjectToDirectory,
} = require('../../../electron/exporter');

const expectExportPlayerScriptToParse = (html: string) => {
  const playerScript = html.split('<script>').at(-1)?.split('</script>')[0] || '';
  expect(playerScript).toContain('const appRoot');
  expect(() => new Script(playerScript)).not.toThrow();
};

const createV3Track = (overrides: Record<string, unknown>) => ({
  id: 'media-track',
  type: 'media',
  name: 'Media',
  mediaRole: 'main',
  locked: false,
  hidden: false,
  muted: false,
  collapsed: false,
  clips: [],
  ...overrides,
});

const createV3MediaClip = (overrides: Record<string, unknown>) => ({
  id: 'media-clip',
  type: 'image',
  src: 'assets/example.png',
  startTime: 0,
  duration: 4,
  enabled: true,
  hidden: false,
  opacity: 1,
  rotation: 0,
  keyframes: [],
  muted: false,
  volume: 1,
  playbackRate: 1,
  preservePitch: true,
  fit: 'contain',
  sourceAudioEnabled: true,
  ...overrides,
});

const createV3ButtonClip = (overrides: Record<string, unknown>) => ({
  id: 'button-clip',
  type: 'button',
  mode: 'normal',
  label: 'Choose',
  startTime: 0,
  duration: 2,
  rect: { x: 0.4, y: 0.7, width: 0.2, height: 0.1 },
  pauseOnShow: false,
  enabled: true,
  hidden: false,
  opacity: 1,
  rotation: 0,
  keyframes: [],
  ...overrides,
});

describe('game exporter (schemaVersion 2 / timeline v3)', () => {
  it('preserves an existing directory and gives concurrent exports distinct paths', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openfmv-export-collision-'));
    try {
      const existingDirectory = join(root, 'Game');
      await mkdir(existingDirectory);
      const notes = join(existingDirectory, 'notes.txt');
      await writeFile(notes, 'Keep this');
      const project = { schemaVersion: 2, id: 'original', title: 'Game', graphData: { nodes: [], edges: [] } };
      const config = { outputDirectory: root };
      const results = await Promise.all([
        exportWebGamePackage({ project, config }),
        exportWebGamePackage({ project, config }),
      ]);

      expect(results.map((result) => result.outputDirectory).sort()).toEqual([join(root, 'Game-2'), join(root, 'Game-3')]);
      await expect(readFile(notes, 'utf8')).resolves.toBe('Keep this');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('copies relative media from the source directory and rejects overwriting another project', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openfmv-save-copy-'));
    try {
      const source = join(root, 'source');
      const destination = join(root, 'copy');
      const video = 'assets/videos/clip.mp4';
      const poster = 'assets/images/poster.png';
      await mkdir(join(source, 'assets', 'videos'), { recursive: true });
      await mkdir(join(source, 'assets', 'images'), { recursive: true });
      await writeFile(join(source, video), 'Video');
      await writeFile(join(source, poster), 'Poster');
      const project = {
        schemaVersion: 2,
        id: 'original',
        title: 'Game',
        graphData: { nodes: [{ data: { timeline: { version: 3, tracks: [
          createV3Track({ clips: [createV3MediaClip({ type: 'video', src: video, poster })] }),
        ] } } }], edges: [] },
        assets: [{ path: video, relativePath: video, metadata: { poster } }],
        metadata: { coverImage: poster },
      };
      await saveProjectToDirectory(project, source);
      const copy = { ...project, id: 'copy' };
      await expect(saveProjectToDirectory(copy, source)).rejects.toThrow('another OpenFMV project');
      await saveProjectToDirectory(copy, destination, source);

      await expect(readFile(join(destination, video), 'utf8')).resolves.toBe('Video');
      await expect(readFile(join(destination, poster), 'utf8')).resolves.toBe('Poster');
      expect(JSON.parse(await readFile(join(source, 'project.openfmv.json'), 'utf8')).id).toBe('original');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects projects whose schemaVersion is not 2', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openfmv-export-v1-reject-'));
    const legacyProject = {
      schemaVersion: 1,
      id: 'legacy-1',
      title: 'Legacy Project',
      graphData: { nodes: [], edges: [] },
      assets: [],
      metadata: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const config = {
      gameTitle: 'Legacy Project',
      outputDirectory: root,
      entryNodeId: 'start',
      windowMode: 'windowed',
      resolution: { width: 1280, height: 720 },
      includeDebugOverlay: false,
    };

    await expect(saveProjectToDirectory(legacyProject, join(root, 'Saved'))).rejects.toThrow(UNSUPPORTED_PROJECT_VERSION_MESSAGE);
    await expect(exportWebGamePackage({ project: legacyProject, config })).rejects.toThrow(UNSUPPORTED_PROJECT_VERSION_MESSAGE);
    await expect(exportGamePackage({ project: legacyProject, config })).rejects.toThrow(UNSUPPORTED_PROJECT_VERSION_MESSAGE);
  });

  it('exports a playable web package with v3 timeline media and button background rewritten to relative assets', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openfmv-export-v3-'));
    const sourceImage = join(root, 'source.png');
    const buttonBgImage = join(root, 'button-bg.png');
    await writeFile(sourceImage, Buffer.from([137, 80, 78, 71]));
    await writeFile(buttonBgImage, Buffer.from([137, 80, 78, 71]));

    const project = {
      schemaVersion: 2,
      id: 'project-1',
      title: 'Offline Game',
      graphData: {
        nodes: [
          {
            id: 'start',
            type: 'start',
            position: { x: 0, y: 0 },
            data: {
              type: 'start',
              label: 'Start',
              bodyText: 'Hello local game',
              timeline: {
                version: 3,
                duration: 24,
                bookmarks: [],
                tracks: [
                  createV3Track({
                    id: 'media-track',
                    type: 'media',
                    clips: [createV3MediaClip({ id: 'image-clip', type: 'image', src: pathToFileURL(sourceImage).href })],
                  }),
                  createV3Track({
                    id: 'interaction-track',
                    type: 'interaction',
                    name: 'Interaction',
                    mediaRole: undefined,
                    clips: [
                      createV3ButtonClip({
                        id: 'btn-1',
                        label: 'Enter',
                        style: {
                          preset: 'solid',
                          shape: 'rounded',
                          backgroundImageSrc: buttonBgImage,
                          backgroundImageFit: 'cover',
                        },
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
      assets: [
        {
          id: 'asset-1',
          type: 'image',
          name: 'source.png',
          path: pathToFileURL(sourceImage).href,
          relativePath: pathToFileURL(sourceImage).href,
          importedAt: new Date().toISOString(),
        },
      ],
      metadata: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const result = await exportWebGamePackage({
      project,
      config: {
        gameTitle: 'Offline Game',
        outputDirectory: root,
        entryNodeId: 'start',
        windowMode: 'windowed',
        resolution: { width: 1280, height: 720 },
        includeDebugOverlay: false,
      },
    });

    const gameJson = JSON.parse(await readFile(join(result.outputDirectory, 'game.json'), 'utf8'));
    const rewrittenImage = gameJson.graphData.nodes[0].data.timeline.tracks[0].clips[0].src;
    const rewrittenButtonBg = gameJson.graphData.nodes[0].data.timeline.tracks[1].clips[0].style.backgroundImageSrc;

    expect(gameJson.schemaVersion).toBe(2);
    expect(rewrittenImage).toBe('assets/source.png');
    expect(rewrittenButtonBg).toBe('assets/button-bg.png');
    expect(gameJson.assets[0].path).toBe('assets/source.png');
    expect(gameJson.assets[0].relativePath).toBe('assets/source.png');

    await expect(stat(join(result.outputDirectory, rewrittenImage))).resolves.toBeTruthy();
    await expect(stat(join(result.outputDirectory, rewrittenButtonBg))).resolves.toBeTruthy();
    await expect(stat(join(result.outputDirectory, 'resources'))).rejects.toBeTruthy();

    const html = await readFile(join(result.outputDirectory, 'index.html'), 'utf8');
    expect(html).toContain('id="game-data"');
    expect(html).toContain('assets/source.png');
    expect(html).toContain('assets/button-bg.png');
    expect(html).not.toContain("fetch('game.json')");
    expect(html).toContain('class="content"');
    expect(html).toContain('class="scene-copy"');
    expectExportPlayerScriptToParse(html);
  });

  it('copies and rewrites bakedNodes segment src and videoPath manifests for export and project save', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openfmv-export-baked-'));
    const seg0 = join(root, 'scene-1-seg-0.webm');
    const seg1 = join(root, 'scene-1-seg-1.webm');
    await writeFile(seg0, Buffer.from('webm-segment-0'));
    await writeFile(seg1, Buffer.from('webm-segment-1'));

    const project = {
      schemaVersion: 2,
      id: 'project-baked',
      title: 'Baked Game',
      graphData: {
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
                tracks: [
                  createV3Track({
                    id: 'interaction-track',
                    type: 'interaction',
                    name: 'Interaction',
                    mediaRole: undefined,
                    clips: [createV3ButtonClip({ id: 'choice-a', startTime: 3, duration: 2, pauseOnShow: true })],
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
        bakedNodes: {
          start: {
            nodeId: 'start',
            sourceHash: 'abc123',
            duration: 8,
            bakedAt: new Date().toISOString(),
            segments: [
              { id: 'seg-0', startTime: 0, endTime: 5, videoPath: seg0, src: seg0, pauseClipIds: ['choice-a'] },
              { id: 'seg-1', startTime: 5, endTime: 8, videoPath: pathToFileURL(seg1).href, src: pathToFileURL(seg1).href },
            ],
          },
        },
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const exportResult = await exportWebGamePackage({
      project,
      config: {
        gameTitle: 'Baked Game',
        outputDirectory: root,
        entryNodeId: 'start',
        windowMode: 'windowed',
        resolution: { width: 1280, height: 720 },
        includeDebugOverlay: false,
      },
    });

    const exportedGameJson = JSON.parse(await readFile(join(exportResult.outputDirectory, 'game.json'), 'utf8'));
    const exportedSegments = exportedGameJson.metadata.bakedNodes.start.segments;
    expect(exportedSegments[0].videoPath).toBe('assets/scene-1-seg-0.webm');
    expect(exportedSegments[0].src).toBe('assets/scene-1-seg-0.webm');
    expect(exportedSegments[1].videoPath).toBe('assets/scene-1-seg-1.webm');
    expect(exportedSegments[1].src).toBe('assets/scene-1-seg-1.webm');
    await expect(stat(join(exportResult.outputDirectory, 'assets', 'scene-1-seg-0.webm'))).resolves.toBeTruthy();
    await expect(stat(join(exportResult.outputDirectory, 'assets', 'scene-1-seg-1.webm'))).resolves.toBeTruthy();

    const html = await readFile(join(exportResult.outputDirectory, 'index.html'), 'utf8');
    expect(html).toContain('data-baked-segment');
    expect(html).toContain('findActiveBakedSegment');
    expect(html).toContain('updateBakedMediaLayer');
    expectExportPlayerScriptToParse(html);

    const savedProjectDir = join(root, 'Saved Baked');
    const savedProject = await saveProjectToDirectory(project, savedProjectDir);
    expect(savedProject.metadata.bakedNodes.start.segments[0].videoPath).toBe('assets/videos/scene-1-seg-0.webm');
    expect(savedProject.metadata.bakedNodes.start.segments[0].src).toBe('assets/videos/scene-1-seg-0.webm');
    expect(savedProject.metadata.bakedNodes.start.segments[1].videoPath).toBe('assets/videos/scene-1-seg-1.webm');
    await expect(stat(join(savedProjectDir, 'assets', 'videos', 'scene-1-seg-0.webm'))).resolves.toBeTruthy();
  });

  it('materializes base64 WebM data-URL baked segments into assets/baked-*.webm and emits baked pause-boundary runtime', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openfmv-export-baked-dataurl-'));
    const seg0Bytes = Buffer.from('FAKE_WEBM_HEADER_SEGMENT_0');
    const seg1Bytes = Buffer.from('FAKE_WEBM_HEADER_SEGMENT_1');
    const seg0DataUrl = `data:video/webm;codecs=vp9,opus;base64,${seg0Bytes.toString('base64')}`;
    const seg1DataUrl = `data:video/webm;base64,${seg1Bytes.toString('base64')}`;

    const project = {
      schemaVersion: 2,
      id: 'project-baked-dataurl',
      title: 'Baked DataURL Game',
      graphData: {
        nodes: [
          {
            id: 'scene-1',
            type: 'start',
            position: { x: 0, y: 0 },
            data: {
              type: 'start',
              label: 'Scene 1',
              timeline: {
                version: 3,
                duration: 8,
                bookmarks: [],
                tracks: [
                  createV3Track({
                    id: 'interaction-track',
                    type: 'interaction',
                    name: 'Interaction',
                    mediaRole: undefined,
                    clips: [createV3ButtonClip({ id: 'pause-choice', startTime: 4, duration: 2, pauseOnShow: true })],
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
        bakedNodes: {
          'scene-1': {
            nodeId: 'scene-1',
            sourceHash: 'fnv1a-deadbeef',
            duration: 8,
            bakedAt: new Date().toISOString(),
            segments: [
              { id: 'seg-0', startTime: 0, endTime: 4, videoPath: seg0DataUrl, src: seg0DataUrl, pauseClipIds: ['pause-choice'] },
              { id: 'seg-1', startTime: 4, endTime: 8, videoPath: seg1DataUrl, src: seg1DataUrl },
            ],
          },
        },
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const exportResult = await exportWebGamePackage({
      project,
      config: {
        gameTitle: 'Baked DataURL Game',
        outputDirectory: root,
        entryNodeId: 'scene-1',
        windowMode: 'windowed',
        resolution: { width: 1280, height: 720 },
        includeDebugOverlay: false,
      },
    });

    const exportedGameJson = JSON.parse(await readFile(join(exportResult.outputDirectory, 'game.json'), 'utf8'));
    const exportedSegments = exportedGameJson.metadata.bakedNodes['scene-1'].segments;
    expect(exportedSegments[0].src).toBe('assets/baked-scene-1-seg-0.webm');
    expect(exportedSegments[0].videoPath).toBe('assets/baked-scene-1-seg-0.webm');
    expect(exportedSegments[1].src).toBe('assets/baked-scene-1-seg-1.webm');
    expect(exportedSegments[1].videoPath).toBe('assets/baked-scene-1-seg-1.webm');

    const writtenSeg0 = await readFile(join(exportResult.outputDirectory, 'assets', 'baked-scene-1-seg-0.webm'));
    const writtenSeg1 = await readFile(join(exportResult.outputDirectory, 'assets', 'baked-scene-1-seg-1.webm'));
    expect(writtenSeg0.equals(seg0Bytes)).toBe(true);
    expect(writtenSeg1.equals(seg1Bytes)).toBe(true);

    const html = await readFile(join(exportResult.outputDirectory, 'index.html'), 'utf8');
    expect(html).toContain('assets/baked-scene-1-seg-0.webm');
    expect(html).toContain('assets/baked-scene-1-seg-1.webm');
    expect(html).not.toContain('data:video/webm');
    expect(html).toContain('data-baked-video="1"');
    expect(html).toContain('bakedEndedWired');
    expect(html).toContain('pauseClipIds');
    expectExportPlayerScriptToParse(html);
  });

  it('leaves non-project asset sources out of export copying', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openfmv-export-sources-'));
    const localImage = join(root, 'local.png');
    await writeFile(localImage, Buffer.from([137, 80, 78, 71]));

    const project = {
      schemaVersion: 2,
      id: 'project-sources',
      title: 'Asset Sources',
      graphData: {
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
                duration: 24,
                bookmarks: [],
                tracks: [
                  createV3Track({
                    clips: [
                      createV3MediaClip({ id: 'remote-clip', type: 'image', src: 'https://example.com/remote.png' }),
                      createV3MediaClip({
                        id: 'data-clip',
                        type: 'video',
                        src: 'data:video/mp4;base64,AAAA',
                        poster: 'blob:http://localhost/thumb',
                        startTime: 4,
                      }),
                    ],
                  }),
                ],
              },
            },
          },
          {
            id: 'local',
            type: 'scene',
            position: { x: 100, y: 0 },
            data: {
              type: 'scene',
              title: 'Local',
              bodyText: '',
              timeline: {
                version: 3,
                duration: 24,
                bookmarks: [],
                tracks: [
                  createV3Track({
                    clips: [createV3MediaClip({ id: 'local-clip', type: 'image', src: localImage })],
                  }),
                ],
              },
            },
          },
        ],
        edges: [],
      },
      assets: [
        {
          id: 'remote',
          type: 'image',
          name: 'Remote',
          path: 'https://example.com/remote.png',
          relativePath: 'https://example.com/remote.png',
          importedAt: new Date().toISOString(),
        },
        {
          id: 'data',
          type: 'text',
          name: 'Data',
          path: 'data:text/plain;base64,SGVsbG8=',
          relativePath: 'data:text/plain;base64,SGVsbG8=',
          importedAt: new Date().toISOString(),
        },
        {
          id: 'local',
          type: 'image',
          name: 'Local',
          path: localImage,
          relativePath: localImage,
          importedAt: new Date().toISOString(),
        },
      ],
      metadata: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const result = await exportWebGamePackage({
      project,
      config: {
        gameTitle: 'Asset Sources',
        outputDirectory: root,
        entryNodeId: 'start',
        windowMode: 'windowed',
        resolution: { width: 1280, height: 720 },
        includeDebugOverlay: false,
      },
    });

    const gameJson = JSON.parse(await readFile(join(result.outputDirectory, 'game.json'), 'utf8'));
    expect(gameJson.graphData.nodes[0].data.timeline.tracks[0].clips[0].src).toBe('https://example.com/remote.png');
    expect(gameJson.graphData.nodes[0].data.timeline.tracks[0].clips[1].src).toBe('data:video/mp4;base64,AAAA');
    expect(gameJson.graphData.nodes[0].data.timeline.tracks[0].clips[1].poster).toBe('blob:http://localhost/thumb');
    expect(gameJson.graphData.nodes[1].data.timeline.tracks[0].clips[0].src).toBe('assets/local.png');
    await expect(readdir(join(result.outputDirectory, 'assets'))).resolves.toEqual(['local.png']);
  });

  it('exports QTE and styled button timeline support without legacy countdown logic', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openfmv-export-qte-'));
    const buttonBg = join(root, 'button-background.png');
    await writeFile(buttonBg, Buffer.from([137, 80, 78, 71]));

    const project = {
      schemaVersion: 2,
      id: 'project-qte',
      title: 'QTE Game',
      graphData: {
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
                duration: 4,
                bookmarks: [],
                tracks: [
                  createV3Track({
                    id: 'interaction-track',
                    type: 'interaction',
                    name: 'Interaction',
                    mediaRole: undefined,
                    clips: [
                      createV3ButtonClip({
                        id: 'space-qte',
                        mode: 'qte',
                        label: 'Dodge',
                        pauseOnShow: true,
                        opacity: 0.65,
                        rotation: 8,
                        qte: { input: 'space', prompt: 'Press Space', keyLabel: 'Space', showCountdown: true, showCueLabel: true },
                        style: {
                          preset: 'glass',
                          shape: 'diamond',
                          fillColor: '#22c55e',
                          textColor: '#111827',
                          borderColor: '#ffffff',
                          fillOpacity: 0.4,
                          borderWidth: 2,
                          shadow: 'soft',
                          backgroundImageSrc: buttonBg,
                          backgroundImageFit: 'contain',
                        },
                      }),
                    ],
                  }),
                ],
              },
            },
          },
          {
            id: 'success',
            type: 'scene',
            position: { x: 200, y: 0 },
            data: { type: 'scene', title: 'Success', bodyText: '' },
          },
          {
            id: 'fail',
            type: 'scene',
            position: { x: 400, y: 0 },
            data: { type: 'scene', title: 'Fail', bodyText: '' },
          },
        ],
        edges: [
          { id: 'success-edge', source: 'start', sourceHandle: 'button:space-qte:click', target: 'success' },
          { id: 'fail-edge', source: 'start', sourceHandle: 'button:space-qte:timeout', target: 'fail' },
        ],
      },
      assets: [],
      metadata: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const result = await exportWebGamePackage({
      project,
      config: {
        gameTitle: 'QTE Game',
        outputDirectory: root,
        entryNodeId: 'start',
        windowMode: 'windowed',
        resolution: { width: 1280, height: 720 },
        includeDebugOverlay: false,
      },
    });

    const html = await readFile(join(result.outputDirectory, 'index.html'), 'utf8');
    expect(html).toContain('timelineResolvedQteClipIds');
    expect(html).toContain('timelineClockTimer = setInterval');
    expect(html).toContain("const autoNext = effect('autoNavigate')");
    expect(html).toContain('timelineButtonCssText');
    expect(html).toContain('"preset": "glass"');
    expect(html).toContain('"shape": "diamond"');
    expect(html).toContain('"backgroundImageSrc": "assets/button-background.png"');
    expect(html).toContain('background-image:url');
    expect(html).toContain('clip-path:');
    expect(html).toContain('data-qte-input');
    expect(html).toContain("document.addEventListener('keydown'");
    expect(html).toContain("send({ type: reason === 'timeout' ? 'timeline.clip.timeout' : 'timeline.clip.triggered'");
    expect(html).toContain('timelineQteMatchesKeyEvent');
    expect(html).not.toContain('countdownTimer');
    expect(html).not.toContain('timer.timeout');
    expectExportPlayerScriptToParse(html);
  });

  it('exports layered timeline v3 media with colorGrading filter preview and shared runtime contract', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openfmv-export-layered-media-'));
    const sourceImage = join(root, 'card.png');
    const sourceVideo = join(root, 'clip.mp4');
    const sourceAudio = join(root, 'bed.mp3');
    await writeFile(sourceImage, Buffer.from([137, 80, 78, 71]));
    await writeFile(sourceVideo, Buffer.from('video'));
    await writeFile(sourceAudio, Buffer.from('audio'));

    const project = {
      schemaVersion: 2,
      id: 'project-layered-media',
      title: 'Layered Media',
      graphData: {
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
                duration: 6,
                bookmarks: [],
                tracks: [
                  createV3Track({
                    clips: [
                      createV3MediaClip({
                        id: 'image-clip',
                        type: 'image',
                        src: sourceImage,
                        rect: { x: 0, y: 0, width: 1, height: 1 },
                        fit: 'cover',
                        opacity: 0.75,
                        rotation: 4,
                        colorGrading: { brightness: 0.2, contrast: 0.1, saturation: 0, temperature: 0, tint: 0, blur: 2 },
                      }),
                      createV3MediaClip({
                        id: 'video-clip',
                        type: 'video',
                        src: sourceVideo,
                        poster: sourceImage,
                        startTime: 1,
                        duration: 4,
                        sourceStart: 0.5,
                        sourceDuration: 2,
                        playbackRate: 1.25,
                        rect: { x: 0.1, y: 0.12, width: 0.8, height: 0.76 },
                        fit: 'contain',
                      }),
                      createV3MediaClip({
                        id: 'audio-clip',
                        type: 'audio',
                        src: sourceAudio,
                        startTime: 0,
                        duration: 6,
                        volume: 0.4,
                        sourceStart: 0.2,
                      }),
                    ],
                  }),
                ],
              },
            },
          },
          {
            id: 'next',
            type: 'scene',
            position: { x: 200, y: 0 },
            data: { type: 'scene', title: 'Next', bodyText: '' },
          },
        ],
        edges: [{ id: 'default-edge', source: 'start', sourceHandle: 'node:default', target: 'next' }],
      },
      assets: [],
      metadata: { entryNodeId: 'start' },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const result = await exportWebGamePackage({
      project,
      config: {
        gameTitle: 'Layered Media',
        outputDirectory: root,
        entryNodeId: 'start',
        windowMode: 'windowed',
        resolution: { width: 1280, height: 720 },
        includeDebugOverlay: false,
      },
    });

    const html = await readFile(join(result.outputDirectory, 'index.html'), 'utf8');
    const gameJson = JSON.parse(await readFile(join(result.outputDirectory, 'game.json'), 'utf8'));
    const clips = gameJson.graphData.nodes[0].data.timeline.tracks[0].clips;

    expect(clips.map((clip: { src: string }) => clip.src)).toEqual(['assets/card.png', 'assets/clip.mp4', 'assets/bed.mp3']);
    expect(clips[1].poster).toBe('assets/card.png');
    expect(html).toContain('window.OpenFMVGraphRuntime');
    expect(html).toContain('window.OpenFMVRuntimeCore');
    for (const functionName of graphRuntimeFunctionNames) {
      expect(html).toContain(functionName);
    }
    expect(html).toContain('buildColorGradingCssFilter');
    expect(html).toContain('class="runtime-stage"');
    expect(html).toContain('data-visual-layer');
    expect(html).toContain('data-audio-index');
    expect(html).toContain("const next = effect('showContinue')");
    expect(html).toContain("send({ type: 'navigate', nodeId: button.dataset.next })");
    expect(html).not.toContain('showChoices');
    expect(html).not.toContain('input.submitted');
    expectExportPlayerScriptToParse(html);
  });

  it('copies packaged electron runtime without leaking editor resources and strips unknown keys on project save', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openfmv-packaged-runtime-'));
    const runtimeDir = join(root, 'runtime');
    const sourceImage = join(root, 'cover.png');
    await mkdir(join(runtimeDir, 'resources', 'app'), { recursive: true });
    await writeFile(join(runtimeDir, 'OpenFMV.exe'), Buffer.from('client-exe'));
    await writeFile(join(runtimeDir, 'electron.exe'), Buffer.from('electron-exe'));
    await writeFile(join(runtimeDir, 'resources', 'app', 'editor-only.txt'), 'editor');
    await writeFile(sourceImage, Buffer.from([137, 80, 78, 71]));

    const project = {
      schemaVersion: 2,
      id: 'project-runtime',
      title: 'Runtime Clean Game',
      graphData: {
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
                duration: 4,
                bookmarks: [],
                tracks: [
                  createV3Track({
                    clips: [createV3MediaClip({ id: 'cover-clip', type: 'image', src: sourceImage })],
                  }),
                ],
              },
            },
          },
        ],
        edges: [],
      },
      assets: [
        {
          id: 'asset-cover',
          type: 'image',
          name: 'cover.png',
          path: sourceImage,
          relativePath: pathToFileURL(sourceImage).href,
          importedAt: new Date().toISOString(),
        },
      ],
      metadata: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      aiSettings: {
        byokProviders: [{ providerId: 'anthropic', apiKey: 'secret-api-key' }],
      },
    };

    const result = await exportGamePackage({
      project,
      config: {
        gameTitle: 'Runtime Clean Game',
        outputDirectory: root,
        entryNodeId: 'start',
        windowMode: 'borderless',
        resolution: { width: 1280, height: 720 },
        includeDebugOverlay: false,
      },
      electronExecutablePath: join(runtimeDir, 'OpenFMV.exe'),
      electronRuntimeDir: runtimeDir,
    });

    const main = await readFile(join(result.outputDirectory, 'resources', 'app', 'main.js'), 'utf8');
    expect(main).toContain('frame: false');
    await expect(stat(join(result.outputDirectory, 'Runtime Clean Game.exe'))).resolves.toBeTruthy();
    await expect(stat(join(result.outputDirectory, 'resources', 'app', 'editor-only.txt'))).rejects.toBeTruthy();
    expect((await readdir(result.outputDirectory)).filter((entry) => entry.endsWith('.exe'))).toEqual(['Runtime Clean Game.exe']);

    const projectDir = join(root, 'Saved Clean Project');
    const savedProject = await saveProjectToDirectory(project, projectDir);
    const rawJson = await readFile(join(projectDir, 'project.openfmv.json'), 'utf8');
    const savedJson = JSON.parse(rawJson);

    expect(savedProject.graphData.nodes[0].data.timeline.tracks[0].clips[0].src).toBe('assets/images/cover.png');
    expect(savedJson.assets[0].path).toBe('assets/images/cover.png');
    expect(rawJson).not.toContain('secret-api-key');
    expect(rawJson).not.toContain('aiSettings');
    expect(savedJson.aiSettings).toBeUndefined();
  });

  it('recovers from autoplay rejection and falls back to live media when a baked segment errors', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openfmv-export-fallback-'));
    try {
      const sourceImage = join(root, 'poster.png');
      const seg0 = join(root, 'seg-0.webm');
      await writeFile(sourceImage, Buffer.from([137, 80, 78, 71]));
      await writeFile(seg0, Buffer.from('FAKE_WEBM'));

      const project = {
        schemaVersion: 2,
        id: 'project-fallback',
        title: 'Fallback Game',
        graphData: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              position: { x: 0, y: 0 },
              data: {
                type: 'start',
                label: 'Start',
                bodyText: 'Scene visible above shade',
                timeline: {
                  version: 3,
                  duration: 4,
                  bookmarks: [],
                  tracks: [
                    createV3Track({
                      clips: [createV3MediaClip({ id: 'img-1', type: 'image', src: sourceImage })],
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
          bakedNodes: {
            start: {
              nodeId: 'start',
              sourceHash: 'abc',
              duration: 4,
              bakedAt: new Date().toISOString(),
              segments: [{ id: 'seg-0', startTime: 0, endTime: 4, videoPath: seg0, src: seg0 }],
            },
          },
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const result = await exportWebGamePackage({
        project,
        config: {
          gameTitle: 'Fallback Game',
          outputDirectory: root,
          entryNodeId: 'start',
          windowMode: 'windowed',
          resolution: { width: 1280, height: 720 },
          includeDebugOverlay: false,
        },
      });

      const html = await readFile(join(result.outputDirectory, 'index.html'), 'utf8');
      expect(html).toContain('tryPlayMediaElement');
      expect(html).toContain('failedBakedSegments');
      expect(html).toContain('.content { pointer-events: none; position: relative; z-index: 15;');
      expectExportPlayerScriptToParse(html);

      const gameDataJson = html.split('<script type="application/json" id="game-data">')[1].split('</script>')[0];
      const runtimeScript = html.split('<script>')[1].split('</script>')[0];
      const playerScript = html.split('<script>').at(-1)?.split('</script>')[0] || '';

      document.body.innerHTML = `<div id="app"></div><script type="application/json" id="game-data">${gameDataJson}</script>`;
      const playMock = HTMLMediaElement.prototype.play;
      let blockUnmutedPlay = true;
      HTMLMediaElement.prototype.play = function mockedPlay(this: HTMLMediaElement) {
        if (blockUnmutedPlay && !this.muted) {
          return Promise.reject(new DOMException('NotAllowedError'));
        }
        return Promise.resolve();
      };

      try {
        new Function(runtimeScript)();
        new Function(playerScript)();
        await new Promise((resolve) => setTimeout(resolve, 10));

        const bakedVideo = document.querySelector('video[data-baked-video="1"]') as HTMLVideoElement | null;
        expect(bakedVideo).not.toBeNull();
        expect(bakedVideo?.muted).toBe(true);
        const prompt = document.getElementById('autoplayPrompt') as HTMLButtonElement | null;
        expect(prompt?.hidden).toBe(false);

        // User gesture clears autoplay mute fallback
        blockUnmutedPlay = false;
        document.dispatchEvent(new Event('pointerdown'));
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(prompt?.hidden).toBe(true);

        // Baked video error falls back cleanly to live v3 image layer
        const currentBakedVideo = document.querySelector('video[data-baked-video="1"]');
        currentBakedVideo?.dispatchEvent(new Event('error'));
        expect(document.querySelector('video[data-baked-video="1"]')).toBeNull();
        expect(document.querySelector('img[data-visual-index="0"]')?.getAttribute('src')).toBe('assets/poster.png');
      } finally {
        HTMLMediaElement.prototype.play = playMock;
        document.body.innerHTML = '';
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
