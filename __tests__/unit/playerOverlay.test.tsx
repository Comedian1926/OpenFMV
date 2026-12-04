import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildColorGradingCssFilter,
  findActiveBakedSegment,
  MediaStageLayer,
} from '@/app/_components/player/MediaStageLayer';
import PlayerOverlay from '@/app/_components/player/PlayerOverlay';
import { RuntimeInteractionOverlay } from '@/app/_components/player/RuntimeInteractionOverlay';
import { usePlayerSessionStore } from '@/app/_components/player/usePlayerSession';
import { createButtonClip, createMediaClip, createTimelineTrack } from '@/app/_core/schema';
import { BakedNodeManifest, OpenFMVGraph } from '@/app/_types';
import messages from '@/messages/zh-CN.json';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('PlayerOverlay, MediaStageLayer, and RuntimeInteractionOverlay', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    usePlayerSessionStore.getState().reset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    usePlayerSessionStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('builds CSS filter strings from colorGrading config and resolves active baked segments', () => {
    expect(buildColorGradingCssFilter(undefined)).toBeUndefined();
    expect(buildColorGradingCssFilter({
      brightness: 0,
      contrast: 0,
      saturation: 0,
      temperature: 0,
      tint: 0,
      blur: 0,
    })).toBeUndefined();

    const filter = buildColorGradingCssFilter({
      brightness: 0.25,
      contrast: -0.1,
      saturation: 0.5,
      temperature: 0.4,
      tint: 0.1,
      blur: 4,
    });
    expect(filter).toContain('brightness(1.250)');
    expect(filter).toContain('contrast(0.900)');
    expect(filter).toContain('saturate(1.500)');
    expect(filter).toContain('sepia(');
    expect(filter).toContain('hue-rotate(3.0deg)');
    expect(filter).toContain('blur(4.00px)');

    const manifest: BakedNodeManifest = {
      nodeId: 'scene-1',
      sourceHash: 'abc',
      duration: 8,
      bakedAt: '2026-01-01T00:00:00.000Z',
      segments: [
        { id: 'seg-0', startTime: 0, endTime: 3, videoPath: 'assets/seg-0.webm' },
        { id: 'seg-1', startTime: 3, endTime: 8, videoPath: 'assets/seg-1.webm' },
      ],
    };
    expect(findActiveBakedSegment(manifest, 1.5)?.id).toBe('seg-0');
    expect(findActiveBakedSegment(manifest, 4.2)?.id).toBe('seg-1');
    expect(findActiveBakedSegment(manifest, 9.0)?.id).toBe('seg-1');
  });

  it('renders visual media with colorGrading filter, audio layer, and switches to baked segment when manifest is provided', async () => {
    await act(async () => {
      root.render(
        <MediaStageLayer
          nodeId="scene-1"
          sceneTitle="Opening"
          visualMediaEffects={[
            {
              type: 'playMedia',
              mediaType: 'image',
              src: 'https://example.com/frame.png',
              rect: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
              fit: 'cover',
              opacity: 0.8,
              rotation: 6,
              colorGrading: { brightness: 0.2, contrast: 0, saturation: 0, temperature: 0, tint: 0, blur: 3 },
            },
          ]}
          audioMediaEffects={[
            {
              type: 'playMedia',
              mediaType: 'audio',
              src: 'https://example.com/music.mp3',
              muted: false,
              volume: 0.6,
            },
          ]}
          timelineTime={1}
          paused={true}
        />
      );
    });

    const stage = container.querySelector('[data-openfmv-runtime-stage]') as HTMLElement;
    expect(stage).not.toBeNull();
    const img = container.querySelector('img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.style.filter).toContain('brightness(1.200)');
    expect(img.style.filter).toContain('blur(3.00px)');
    expect(container.querySelector('audio[data-openfmv-audio-media]')).not.toBeNull();

    const bakedManifest: BakedNodeManifest = {
      nodeId: 'scene-1',
      sourceHash: 'hash',
      duration: 6,
      bakedAt: '2026-01-01T00:00:00.000Z',
      segments: [
        { id: 'seg-baked', startTime: 0, endTime: 6, videoPath: 'https://example.com/baked.webm' },
      ],
    };

    await act(async () => {
      root.render(
        <MediaStageLayer
          nodeId="scene-1"
          sceneTitle="Opening"
          visualMediaEffects={[]}
          audioMediaEffects={[
            { type: 'playMedia', mediaType: 'audio', src: 'https://example.com/music.mp3', muted: false },
          ]}
          timelineTime={2}
          paused={true}
          bakedManifest={bakedManifest}
        />
      );
    });

    expect(container.querySelector('[data-openfmv-baked-segment="seg-baked"]')).not.toBeNull();
    expect(container.querySelector('audio[data-openfmv-audio-media]')).toBeNull();
  });

  it('triggers normal and QTE interactions via RuntimeInteractionOverlay', async () => {
    const onTriggerClip = vi.fn();
    const normalClip = createButtonClip({
      id: 'btn-normal',
      label: 'Open Door',
      startTime: 0,
      duration: 4,
    });
    const clickQteClip = createButtonClip({
      id: 'btn-qte-click',
      mode: 'qte',
      label: 'Break Free',
      startTime: 0,
      duration: 4,
      qte: { input: 'click', clickCount: 2, showCountdown: true, showCueLabel: true },
    });
    const spaceQteClip = createButtonClip({
      id: 'btn-qte-space',
      mode: 'qte',
      label: 'Dodge',
      startTime: 0,
      duration: 4,
      qte: { input: 'space', keyLabel: 'Space', showCountdown: true, showCueLabel: true },
    });

    await act(async () => {
      root.render(
        <RuntimeInteractionOverlay
          clips={[normalClip, clickQteClip, spaceQteClip]}
          timelineTime={1}
          mode="runtime"
          onTriggerClip={onTriggerClip}
        />
      );
    });

    const normalButton = container.querySelector('[data-clip-id="btn-normal"]') as HTMLButtonElement;
    expect(normalButton.textContent).toContain('Open Door');
    await act(async () => {
      normalButton.click();
    });
    expect(onTriggerClip).toHaveBeenCalledWith('btn-normal');

    const qteClickButton = container.querySelector('[data-clip-id="btn-qte-click"]') as HTMLButtonElement;
    await act(async () => {
      qteClickButton.click();
    });
    expect(onTriggerClip).not.toHaveBeenCalledWith('btn-qte-click');
    await act(async () => {
      qteClickButton.click();
    });
    expect(onTriggerClip).toHaveBeenCalledWith('btn-qte-click');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space' }));
    });
    expect(onTriggerClip).toHaveBeenCalledWith('btn-qte-space');
  });

  it('renders PlayerOverlay, navigates on interaction trigger, and exits cleanly', async () => {
    const graph: OpenFMVGraph = {
      nodes: [
        {
          id: 'start-node',
          type: 'start',
          position: { x: 0, y: 0 },
          data: {
            type: 'start',
            label: 'Intro Scene',
            bodyText: 'Choose your path',
            timeline: {
              version: 3,
              duration: 6,
              bookmarks: [],
              tracks: [
                createTimelineTrack('media', {
                  id: 'media-track',
                  mediaRole: 'main',
                  clips: [
                    createMediaClip({
                      id: 'bg-img',
                      type: 'image',
                      src: 'https://example.com/intro.png',
                      startTime: 0,
                      duration: 6,
                    }),
                  ],
                }),
                createTimelineTrack('interaction', {
                  id: 'interaction-track',
                  clips: [
                    createButtonClip({
                      id: 'go-end',
                      label: 'Go To Ending',
                      startTime: 0,
                      duration: 4,
                    }),
                  ],
                }),
              ],
            },
          },
        },
        {
          id: 'end-node',
          type: 'end',
          position: { x: 240, y: 0 },
          data: {
            type: 'end',
            label: 'Finale',
            bodyText: 'The end',
          },
        },
      ],
      edges: [
        {
          id: 'edge-go-end',
          source: 'start-node',
          sourceHandle: 'button:go-end:click',
          target: 'end-node',
        },
      ],
    };

    usePlayerSessionStore.getState().start(graph, { entryNodeId: 'start-node' });

    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={messages}>
          <PlayerOverlay />
        </NextIntlClientProvider>
      );
    });

    expect(container.querySelector('[data-openfmv-runtime-stage]')).not.toBeNull();
    const choiceButton = container.querySelector('[data-clip-id="go-end"]') as HTMLButtonElement;
    expect(choiceButton).not.toBeNull();
    expect(choiceButton.textContent).toContain('Go To Ending');

    await act(async () => {
      choiceButton.click();
    });

    expect(usePlayerSessionStore.getState().currentNodeId).toBe('end-node');
    expect(container.textContent).toContain(messages.player.restart);

    const exitButton = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes(messages.player.exit)
    );
    expect(exitButton).toBeDefined();
    await act(async () => {
      exitButton?.click();
    });

    expect(usePlayerSessionStore.getState().isPlaying).toBe(false);
    expect(container.querySelector('[data-openfmv-runtime-stage]')).toBeNull();
  });
});
