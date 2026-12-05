import React, { act } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ClipInspector, ClipInspectorProps } from '@/app/_components/timeline/ClipInspector';
import InteractionLayer from '@/app/_components/timeline/InteractionLayer';
import TimelineWorkspace from '@/app/_components/timeline/TimelineWorkspace';
import { TrackArea, TrackAreaProps } from '@/app/_components/timeline/TrackArea';
import { usePlayback } from '@/app/_components/timeline/usePlayback';
import { useTimelineView } from '@/app/_components/timeline/useTimelineView';
import {
  createButtonClip,
  createEmptyNodeTimeline,
  createEmptyProject,
  createMediaClip,
  getInteractionTimelineClips,
  insertTimelineClip,
  OpenFMVProject,
  useProjectStore,
} from '@/app/_core';
import zhMessages from '@/messages/zh-CN.json';

vi.mock('@/app/_components/editor/TopBar', () => ({
  default: () => <div data-testid="mock-topbar" />,
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const withIntl = (children: React.ReactNode) => (
  <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
    {children}
  </NextIntlClientProvider>
);

const createTestProject = (): OpenFMVProject => {
  const project = createEmptyProject('Timeline Test Project', { id: 'proj-timeline-test' });
  const mediaClip = createMediaClip({
    id: 'clip-video-1',
    type: 'video',
    src: 'assets/scene.mp4',
    name: 'Scene Video',
    startTime: 0,
    duration: 10,
  });
  const buttonClip = createButtonClip({
    id: 'clip-btn-1',
    mode: 'normal',
    label: 'Open Door',
    startTime: 1,
    duration: 6,
    rect: { x: 0.3, y: 0.6, width: 0.25, height: 0.12 },
  });
  let timeline = insertTimelineClip({ timeline: createEmptyNodeTimeline(16), clip: mediaClip });
  timeline = insertTimelineClip({ timeline, clip: buttonClip });

  project.graphData.nodes = [
    {
      id: 'scene-1',
      type: 'scene',
      position: { x: 0, y: 0 },
      data: {
        type: 'scene',
        title: 'Scene 1',
        timeline,
      },
    },
    {
      id: 'scene-2',
      type: 'scene',
      position: { x: 320, y: 0 },
      data: {
        type: 'scene',
        title: 'Scene 2',
        timeline: createEmptyNodeTimeline(8),
      },
    },
  ];
  return project;
};

describe('Modular timeline components', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    usePlayback.getState().reset(16);
    useTimelineView.getState().resetView();
    useProjectStore.getState().resetSession();
    useProjectStore.getState().setAutoSaveEnabled(false);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    vi.clearAllMocks();
  });

  it('does NOT re-render TrackArea or ClipInspector when playheadTime updates 60 times', async () => {
    const project = createTestProject();
    useProjectStore.getState().loadProjectSnapshot(project);
    useProjectStore.getState().setSelectedNodeId('scene-1');
    useTimelineView.getState().selectClips(['clip-btn-1']);

    const timeline = project.graphData.nodes[0].data.timeline!;
    let trackAreaRenders = 0;
    let inspectorRenders = 0;

    const TrackAreaHarness = (props: TrackAreaProps) => {
      trackAreaRenders += 1;
      return TrackArea(props);
    };

    const ClipInspectorHarness = (props: ClipInspectorProps) => {
      inspectorRenders += 1;
      return ClipInspector(props);
    };

    await act(async () => {
      root.render(
        withIntl(
          <div>
            <TrackAreaHarness nodeId="scene-1" timeline={timeline} />
            <ClipInspectorHarness nodeId="scene-1" timeline={timeline} />
          </div>
        )
      );
    });

    expect(trackAreaRenders).toBe(1);
    expect(inspectorRenders).toBe(1);

    const playheadCursor = container.querySelector('[data-testid="timeline-playhead-cursor"]') as HTMLDivElement;
    expect(playheadCursor).not.toBeNull();
    expect(playheadCursor.style.transform).toBe('translateX(0px)');

    for (let frame = 1; frame <= 60; frame += 1) {
      await act(async () => {
        usePlayback.getState().setPlayheadTime(frame / 10);
      });
    }

    expect(trackAreaRenders).toBe(1);
    expect(inspectorRenders).toBe(1);
    expect(playheadCursor.style.transform).toBe(`translateX(${6 * useTimelineView.getState().zoom}px)`);
  });

  it('renders normal & QTE buttons in InteractionLayer, commits edit drag once, and fires runtime events', async () => {
    const normalClip = createButtonClip({
      id: 'btn-normal',
      mode: 'normal',
      label: 'Take Left',
      startTime: 0,
      duration: 5,
      rect: { x: 0.2, y: 0.5, width: 0.2, height: 0.1 },
    });
    const clickQte = createButtonClip({
      id: 'btn-qte-click',
      mode: 'qte',
      label: 'Smash',
      startTime: 0,
      duration: 5,
      rect: { x: 0.5, y: 0.5, width: 0.2, height: 0.1 },
      qte: { input: 'click', clickCount: 2, showCountdown: true, showCueLabel: true },
    });
    const spaceQte = createButtonClip({
      id: 'btn-qte-space',
      mode: 'qte',
      label: 'Dodge',
      startTime: 0,
      duration: 5,
      rect: { x: 0.75, y: 0.5, width: 0.2, height: 0.1 },
      qte: { input: 'space', keyLabel: 'Space', showCountdown: true, showCueLabel: true },
    });

    const onSelectClip = vi.fn();
    const onCommitClipRect = vi.fn();

    await act(async () => {
      root.render(
        <div style={{ width: 640, height: 360, position: 'relative' }}>
          <InteractionLayer
            clips={[normalClip, clickQte, spaceQte]}
            timelineTime={1}
            mode="edit"
            selectedClipIds={['btn-normal']}
            onSelectClip={onSelectClip}
            onCommitClipRect={onCommitClipRect}
          />
        </div>
      );
    });

    const normalEl = container.querySelector('[data-clip-id="btn-normal"]') as HTMLElement;
    expect(normalEl).not.toBeNull();
    expect(normalEl.textContent).toContain('Take Left');
    expect(normalEl.querySelectorAll('[data-resize-handle]').length).toBe(4);

    await act(async () => {
      normalEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 100, clientY: 100 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 164, clientY: 136 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 196, clientY: 154 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 196, clientY: 154 }));
    });

    expect(onSelectClip).toHaveBeenCalledWith('btn-normal', false);
    expect(onCommitClipRect).toHaveBeenCalledTimes(1);
    const committedRect = onCommitClipRect.mock.calls[0][1];
    expect(committedRect.x).toBeGreaterThan(normalClip.rect.x);
    expect(committedRect.y).toBeGreaterThan(normalClip.rect.y);

    const onTriggerClip = vi.fn();
    const onTimeoutClip = vi.fn();

    await act(async () => {
      root.render(
        <InteractionLayer
          clips={[normalClip, clickQte, spaceQte]}
          timelineTime={1}
          mode="runtime"
          onTriggerClip={onTriggerClip}
          onTimeoutClip={onTimeoutClip}
        />
      );
    });

    const runtimeNormal = container.querySelector('[data-clip-id="btn-normal"]') as HTMLButtonElement;
    await act(async () => {
      runtimeNormal.click();
    });
    expect(onTriggerClip).toHaveBeenCalledWith('btn-normal');

    const runtimeClickQte = container.querySelector('[data-clip-id="btn-qte-click"]') as HTMLButtonElement;
    await act(async () => {
      runtimeClickQte.click();
    });
    expect(onTriggerClip).not.toHaveBeenCalledWith('btn-qte-click');

    await act(async () => {
      runtimeClickQte.click();
    });
    expect(onTriggerClip).toHaveBeenCalledWith('btn-qte-click');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }));
    });
    expect(onTriggerClip).toHaveBeenCalledWith('btn-qte-space');

    await act(async () => {
      root.render(
        <InteractionLayer
          clips={[normalClip]}
          timelineTime={5.2}
          mode="runtime"
          onTriggerClip={onTriggerClip}
          onTimeoutClip={onTimeoutClip}
        />
      );
    });
    expect(onTimeoutClip).toHaveBeenCalledWith('btn-normal');
  });

  it('dispatches add-button, split, undo, and redo cleanly from TimelineWorkspace', async () => {
    const project = createTestProject();
    useProjectStore.getState().loadProjectSnapshot(project);
    useProjectStore.getState().setSelectedNodeId('scene-1');

    await act(async () => {
      root.render(withIntl(<TimelineWorkspace hideTopBar />));
    });

    const workspaceEl = container.querySelector('[data-testid="timeline-workspace"]') as HTMLElement;
    expect(workspaceEl.className).toContain('h-full');
    expect(workspaceEl.className).toContain('w-full');
    expect(workspaceEl.className).toContain('bg-[#141413]');
    expect(workspaceEl.className).not.toContain('h-screen');

    const interactTab = container.querySelector('[data-asset-bin-tab="interactions"]') as HTMLButtonElement;
    expect(interactTab).not.toBeNull();
    await act(async () => {
      interactTab.click();
    });

    const addNormalBtn = container.querySelector('[data-add-interaction="normal"]') as HTMLButtonElement;
    expect(addNormalBtn).not.toBeNull();

    await act(async () => {
      usePlayback.getState().setPlayheadTime(2);
    });
    await act(async () => {
      addNormalBtn.click();
    });

    const getButtons = () => {
      const node = useProjectStore.getState().project?.graphData.nodes[0];
      return getInteractionTimelineClips(node?.data.timeline);
    };

    expect(getButtons()).toHaveLength(2);
    const addedButton = getButtons().find((clip) => clip.id !== 'clip-btn-1')!;
    expect(addedButton.startTime).toBe(2);
    expect(useTimelineView.getState().selectedClipIds).toEqual([addedButton.id]);

    await act(async () => {
      usePlayback.getState().setPlayheadTime(4);
    });
    const splitBtn = container.querySelector('[data-testid="toolbar-split"]') as HTMLButtonElement;
    await act(async () => {
      splitBtn.click();
    });
    expect(getButtons()).toHaveLength(3);

    const undoBtn = container.querySelector('[data-testid="toolbar-undo"]') as HTMLButtonElement;
    await act(async () => {
      undoBtn.click();
    });
    expect(getButtons()).toHaveLength(2);

    const redoBtn = container.querySelector('[data-testid="toolbar-redo"]') as HTMLButtonElement;
    await act(async () => {
      redoBtn.click();
    });
    expect(getButtons()).toHaveLength(3);
  });

  it('handles workspace keyboard shortcuts, respects readOnlyByAi, and supports TrackHeaders & ClipInspector mutations', async () => {
    const project = createTestProject();
    useProjectStore.getState().loadProjectSnapshot(project);
    useProjectStore.getState().setSelectedNodeId('scene-1');

    await act(async () => {
      root.render(withIntl(<TimelineWorkspace hideTopBar />));
    });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }));
    });
    expect(usePlayback.getState().isPlaying).toBe(true);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }));
    });
    expect(usePlayback.getState().isPlaying).toBe(false);

    await act(async () => {
      usePlayback.getState().setPlayheadTime(3);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
    });
    expect(useProjectStore.getState().project?.graphData.nodes[0].data.timeline?.bookmarks).toHaveLength(1);

    await act(async () => {
      useTimelineView.getState().selectClips(['clip-btn-1']);
    });

    const addOpacityKf = container.querySelector('[data-add-keyframe="opacity"]') as HTMLButtonElement;
    expect(addOpacityKf).not.toBeNull();
    await act(async () => {
      addOpacityKf.click();
    });
    const updatedBtn = getInteractionTimelineClips(
      useProjectStore.getState().project?.graphData.nodes[0].data.timeline
    ).find((clip) => clip.id === 'clip-btn-1');
    expect(updatedBtn?.keyframes).toHaveLength(1);
    expect(updatedBtn?.keyframes[0].time).toBe(2);

    const addTrackTrigger = container.querySelector('[data-testid="add-track-menu-trigger"]') as HTMLButtonElement;
    expect(addTrackTrigger).not.toBeNull();
    await act(async () => {
      addTrackTrigger.click();
    });

    const addOverlayBtn = container.querySelector('[data-add-track="overlay"]') as HTMLButtonElement;
    expect(addOverlayBtn).not.toBeNull();
    const initialTrackCount = useProjectStore.getState().project?.graphData.nodes[0].data.timeline?.tracks.length ?? 0;
    await act(async () => {
      addOverlayBtn.click();
    });
    expect(useProjectStore.getState().project?.graphData.nodes[0].data.timeline?.tracks.length).toBe(initialTrackCount + 1);

    await act(async () => {
      useTimelineView.getState().selectClips(['clip-video-1']);
    });
    const colorGradingSection = container.querySelector('[data-testid="color-grading-section"]');
    expect(colorGradingSection).not.toBeNull();
    expect(colorGradingSection?.textContent).toContain('调色');

    await act(async () => {
      useTimelineView.getState().selectClips(['clip-btn-1']);
    });

    await act(async () => {
      useProjectStore.getState().setReadOnlyByAi(true);
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    });
    expect(
      getInteractionTimelineClips(useProjectStore.getState().project?.graphData.nodes[0].data.timeline)
    ).toHaveLength(1);

    await act(async () => {
      useProjectStore.getState().setReadOnlyByAi(false);
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    });
    expect(
      getInteractionTimelineClips(useProjectStore.getState().project?.graphData.nodes[0].data.timeline)
    ).toHaveLength(0);
  });
});
