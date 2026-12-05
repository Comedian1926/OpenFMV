import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Connection, EdgeChange, EdgeProps, NodeChange, NodeProps } from '@xyflow/react';

import ComfyEdge from '@/app/_components/editor/ComfyEdge';
import EditorCanvas from '@/app/_components/editor/EditorCanvas';
import { useInNodePreviewStore } from '@/app/_components/editor/canvas/useInNodePreviewStore';
import EndNode from '@/app/_components/nodes/EndNode';
import SceneNode from '@/app/_components/nodes/SceneNode';
import StartNode from '@/app/_components/nodes/StartNode';
import { usePlayerSessionStore } from '@/app/_components/player/usePlayerSession';
import { getTimelineClipOutputHandleId, INTERACTION_TRACK_ID, MEDIA_TRACK_ID } from '@/app/_core/rules';
import {
  AppNode,
  ButtonChoiceClip,
  createButtonClip,
  createEmptyNodeTimeline,
  createEmptyProject,
  createMediaClip,
  OpenFMVProject,
} from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import messages from '@/messages/en.json';

interface CapturedFlowProps {
  nodes: AppNode[];
  edges: Array<{ id: string; source: string; target: string; sourceHandle?: string | null; selected?: boolean }>;
  onNodesChange?: (changes: NodeChange<AppNode>[]) => void;
  onEdgesChange?: (changes: EdgeChange[]) => void;
  onConnect?: (connection: Connection) => void;
}

const capturedFlowState: { current: CapturedFlowProps | null } = { current: null };
const routerPushMock = vi.fn();
const setCenterMock = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/en/editor',
  useRouter: () => ({
    push: routerPushMock,
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams('id=proj-ux'),
}));

vi.mock('@xyflow/react', () => {
  const ReactFlow = (props: CapturedFlowProps & { children?: React.ReactNode }) => {
    capturedFlowState.current = props;
    return (
      <div data-testid="mock-react-flow">
        <svg data-testid="mock-edges-svg">
          {props.edges.map((edge) => (
            <g key={edge.id} data-edge-id={edge.id}>
              <ComfyEdge
                {...({
                  id: edge.id,
                  source: edge.source,
                  target: edge.target,
                  sourceHandleId: edge.sourceHandle ?? undefined,
                  sourceX: 0,
                  sourceY: 0,
                  targetX: 200,
                  targetY: 0,
                  sourcePosition: 'right',
                  targetPosition: 'left',
                  selected: Boolean(edge.selected),
                } as unknown as EdgeProps)}
              />
            </g>
          ))}
        </svg>
        {props.nodes.map((node) => {
          const commonProps = {
            id: node.id,
            type: node.type,
            data: node.data,
            selected: Boolean(node.selected),
            dragging: false,
            zIndex: 0,
            isConnectable: true,
            positionAbsoluteX: node.position.x,
            positionAbsoluteY: node.position.y,
          } as NodeProps<AppNode>;

          return (
            <div key={node.id} data-id={node.id} data-selected={String(Boolean(node.selected))}>
              {node.type === 'start' ? (
                <StartNode {...commonProps} />
              ) : node.type === 'end' ? (
                <EndNode {...commonProps} />
              ) : (
                <SceneNode {...commonProps} />
              )}
            </div>
          );
        })}
        {props.children}
      </div>
    );
  };

  return {
    ReactFlow,
    ReactFlowProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Background: () => null,
    BackgroundVariant: { Dots: 'dots' },
    SelectionMode: { Partial: 'partial' },
    Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
    Handle: ({ id, children, onClick }: { id?: string; children?: React.ReactNode; onClick?: React.MouseEventHandler }) => (
      <div data-testid="mock-handle" data-handleid={id} onClick={onClick}>{children}</div>
    ),
    useNodeId: () => 'scene-a',
    useReactFlow: () => ({
      screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
      setCenter: setCenterMock,
      fitView: vi.fn(),
      getNodes: () => capturedFlowState.current?.nodes ?? [],
      getEdges: () => capturedFlowState.current?.edges ?? [],
      getNode: (id: string) => (capturedFlowState.current?.nodes ?? []).find((node) => node.id === id),
    }),
    BaseEdge: () => null,
    EdgeLabelRenderer: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    getBezierPath: () => ['M0 0 L200 0', 100, 0],
    getSmoothStepPath: () => ['M0 0 L200 0', 100, 0],
    getStraightPath: () => ['M0 0 L200 0', 100, 0],
  };
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const createRichProject = (): OpenFMVProject => {
  const project = createEmptyProject('Interactive Story', { id: 'proj-ux' });

  const sceneATimeline = createEmptyNodeTimeline(10);
  const mediaClipA = createMediaClip({
    id: 'clip-media-a',
    type: 'image',
    src: '/assets/scene-a-take1.png',
    name: 'Take 1 Shot',
    startTime: 0,
    duration: 10,
  });
  const linkedBtn = createButtonClip({
    id: 'btn-go-b',
    startTime: 0,
    duration: 10,
    timelineDuration: 10,
    label: 'Enter Alley',
    mode: 'normal',
    pauseOnShow: true,
    rect: { x: 0.14, y: 0.74, width: 0.3, height: 0.12 },
  });
  const unlinkedBtn = createButtonClip({
    id: 'btn-unlinked',
    startTime: 0,
    duration: 10,
    timelineDuration: 10,
    label: 'Inspect Door',
    mode: 'normal',
    pauseOnShow: true,
    rect: { x: 0.54, y: 0.74, width: 0.3, height: 0.12 },
  });

  sceneATimeline.tracks = sceneATimeline.tracks.map((track) => {
    if (track.id === MEDIA_TRACK_ID) {
      return { ...track, clips: [mediaClipA] };
    }
    if (track.id === INTERACTION_TRACK_ID) {
      return { ...track, clips: [linkedBtn, unlinkedBtn] };
    }
    return track;
  });
  sceneATimeline.takes = [
    { id: 'take-1', name: 'Take 1', src: '/assets/scene-a-take1.png', mediaType: 'image', duration: 10 },
    { id: 'take-2', name: 'Take 2', src: '/assets/scene-a-take2.png', mediaType: 'image', duration: 10 },
  ];
  sceneATimeline.activeTakeId = 'take-1';

  const sceneBTimeline = createEmptyNodeTimeline(6);
  sceneBTimeline.tracks = sceneBTimeline.tracks.map((track) => (
    track.id === MEDIA_TRACK_ID
      ? {
          ...track,
          clips: [
            createMediaClip({
              id: 'clip-media-b',
              type: 'image',
              src: '/assets/scene-b.png',
              name: 'Scene B',
              startTime: 0,
              duration: 6,
            }),
          ],
        }
      : track
  ));

  project.graphData.nodes = [
    {
      id: 'start-node',
      type: 'start',
      position: { x: 100, y: 100 },
      measured: { width: 320, height: 360 },
      data: { type: 'start', label: 'Start' },
    },
    {
      id: 'scene-a',
      type: 'scene',
      position: { x: 520, y: 100 },
      measured: { width: 320, height: 360 },
      data: {
        type: 'scene',
        title: 'Scene A',
        bodyText: 'Crossroads',
        timeline: sceneATimeline,
      },
    },
    {
      id: 'scene-b',
      type: 'scene',
      position: { x: 960, y: 100 },
      measured: { width: 320, height: 360 },
      data: {
        type: 'scene',
        title: 'Scene B',
        bodyText: 'Alleyway',
        timeline: sceneBTimeline,
      },
    },
  ];
  project.graphData.edges = [
    {
      id: 'edge-a-to-b',
      source: 'scene-a',
      sourceHandle: getTimelineClipOutputHandleId('btn-go-b', 'click'),
      target: 'scene-b',
      targetHandle: null,
      type: 'comfy',
    },
  ];

  return project;
};

describe('Canvas UX: In-Node Live Preview, Floating Toolbar, Takes Pill, and Magnetic Snapping', () => {
  let container: HTMLDivElement;
  let root: Root;

  const renderCanvas = async () => {
    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="en" messages={messages}>
          <EditorCanvas projectId="proj-ux" />
        </NextIntlClientProvider>
      );
    });
  };

  beforeEach(() => {
    capturedFlowState.current = null;
    routerPushMock.mockReset();
    setCenterMock.mockReset();
    useInNodePreviewStore.getState().stopNodePreview();
    useInNodePreviewStore.getState().setAssetPickerMode('default');
    usePlayerSessionStore.getState().reset();
    useProjectStore.getState().resetSession();
    useProjectStore.getState().setAutoSaveEnabled(false);
    useProjectStore.getState().loadProjectSnapshot(createRichProject());

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    useInNodePreviewStore.getState().stopNodePreview();
    usePlayerSessionStore.getState().reset();
    useProjectStore.getState().resetSession();
    vi.restoreAllMocks();
  });

  it('plays interactively in-node, relays connected branches with edge pulse + auto-pan, and shows unlinked notice', async () => {
    await renderCanvas();

    const playToggleA = container.querySelector('[data-testid="node-live-preview-toggle-scene-a"]') as HTMLButtonElement;
    expect(playToggleA).not.toBeNull();

    await act(async () => {
      playToggleA.click();
    });

    expect(useInNodePreviewStore.getState().activeNodeId).toBe('scene-a');
    const liveStageA = container.querySelector('[data-testid="in-node-live-stage-scene-a"]') as HTMLElement;
    expect(liveStageA).not.toBeNull();
    expect(liveStageA.querySelector('[data-openfmv-interaction-layer="runtime"]')).not.toBeNull();

    await act(async () => {
      liveStageA.click();
    });
    expect(routerPushMock).not.toHaveBeenCalled();

    const unlinkedButton = liveStageA.querySelector('button[data-clip-id="btn-unlinked"]') as HTMLButtonElement;
    expect(unlinkedButton).not.toBeNull();

    await act(async () => {
      unlinkedButton.click();
    });

    expect(useInNodePreviewStore.getState().activeNodeId).toBe('scene-a');
    expect(useInNodePreviewStore.getState().isClockPaused).toBe(true);
    const notice = container.querySelector('[data-testid="node-unlinked-notice-scene-a"]');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain('Inspect Door');

    const linkedButton = liveStageA.querySelector('button[data-clip-id="btn-go-b"]') as HTMLButtonElement;
    expect(linkedButton).not.toBeNull();

    await act(async () => {
      linkedButton.click();
    });

    expect(useInNodePreviewStore.getState().activeNodeId).toBe('scene-b');
    expect(useInNodePreviewStore.getState().pulsingEdgeIds).toContain('edge-a-to-b');
    expect(container.querySelector('[data-edge-id="edge-a-to-b"] [data-pulsing="true"]')).not.toBeNull();
    expect(setCenterMock).toHaveBeenCalledWith(960 + 160, 100 + 180, { zoom: 1, duration: 460 });
    expect(container.querySelector('[data-testid="in-node-live-stage-scene-a"]')).toBeNull();
    expect(container.querySelector('[data-testid="in-node-live-stage-scene-b"]')).not.toBeNull();

    const fullscreenButton = container.querySelector('[data-testid="node-fullscreen-preview-scene-b"]') as HTMLButtonElement;
    await act(async () => {
      fullscreenButton.click();
    });

    expect(useInNodePreviewStore.getState().activeNodeId).toBeNull();
    expect(usePlayerSessionStore.getState().isPlaying).toBe(true);
    expect(usePlayerSessionStore.getState().currentNodeId).toBe('scene-b');
  });

  it('adds staggered pauseOnShow interaction buttons, duplicates with fresh IDs, and deletes via NodeFloatingToolbar', async () => {
    await renderCanvas();

    await act(async () => {
      capturedFlowState.current?.onNodesChange?.([{ id: 'scene-b', type: 'select', selected: true }]);
    });

    const toolbar = container.querySelector('[data-testid="node-floating-toolbar-scene-b"]') as HTMLElement;
    expect(toolbar).not.toBeNull();

    const addButton = toolbar.querySelector('[data-testid="toolbar-add-button"]') as HTMLButtonElement;
    expect(addButton).not.toBeNull();

    await act(async () => {
      addButton.click();
    });
    await act(async () => {
      addButton.click();
    });

    const sceneB = useProjectStore.getState().project?.graphData.nodes.find((node) => node.id === 'scene-b');
    const buttons = (sceneB?.data.timeline?.tracks ?? [])
      .filter((track) => track.type === 'interaction')
      .flatMap((track) => track.clips)
      .filter((clip): clip is ButtonChoiceClip => clip.type === 'button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0].pauseOnShow).toBe(true);
    expect(buttons[1].pauseOnShow).toBe(true);
    expect(buttons[0].startTime).toBe(3);
    expect(buttons[0].duration).toBe(3);
    expect(buttons[0].rect).not.toEqual(buttons[1].rect);
    expect(container.querySelector(`[data-output-handle-id="${getTimelineClipOutputHandleId(buttons[0].id, 'click')}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-output-handle-id="${getTimelineClipOutputHandleId(buttons[1].id, 'click')}"]`)).not.toBeNull();

    await act(async () => {
      capturedFlowState.current?.onNodesChange?.([
        { id: 'scene-b', type: 'select', selected: false },
        { id: 'scene-a', type: 'select', selected: true },
      ]);
    });

    const toolbarA = container.querySelector('[data-testid="node-floating-toolbar-scene-a"]') as HTMLElement;
    const duplicateButton = toolbarA.querySelector('[data-testid="toolbar-duplicate-node"]') as HTMLButtonElement;
    await act(async () => {
      duplicateButton.click();
    });

    const nodesAfterDuplicate = useProjectStore.getState().project?.graphData.nodes ?? [];
    expect(nodesAfterDuplicate).toHaveLength(4);
    const originalA = nodesAfterDuplicate.find((node) => node.id === 'scene-a')!;
    const duplicateA = nodesAfterDuplicate.find((node) => node.id !== 'start-node' && node.id !== 'scene-a' && node.id !== 'scene-b')!;
    expect(duplicateA).toBeDefined();
    expect(duplicateA.data.timeline?.takes).toHaveLength(2);
    expect(duplicateA.data.timeline?.takes?.[0].id).not.toBe(originalA.data.timeline?.takes?.[0].id);
    expect(duplicateA.data.timeline?.activeTakeId).toBe(duplicateA.data.timeline?.takes?.[0].id);

    const originalClipIds = new Set(
      (originalA.data.timeline?.tracks ?? []).flatMap((track) => track.clips.map((clip) => clip.id))
    );
    const duplicateClipIds = (duplicateA.data.timeline?.tracks ?? []).flatMap((track) => track.clips.map((clip) => clip.id));
    expect(duplicateClipIds.every((id) => !originalClipIds.has(id))).toBe(true);

    const deleteButton = toolbarA.querySelector('[data-testid="toolbar-delete-node"]') as HTMLButtonElement;
    await act(async () => {
      deleteButton.click();
    });

    expect(useProjectStore.getState().project?.graphData.nodes.some((node) => node.id === 'scene-a')).toBe(false);
  });

  it('switches takes via card pill while preserving interaction buttons and outgoing edges 100%', async () => {
    await renderCanvas();

    const takesPill = container.querySelector('[data-testid="node-takes-pill-scene-a"]') as HTMLButtonElement;
    expect(takesPill).not.toBeNull();
    expect(takesPill.textContent).toContain('Take 1/2');

    await act(async () => {
      takesPill.click();
    });

    const take2Option = container.querySelector('[data-testid="node-take-option-take-2"]') as HTMLButtonElement;
    expect(take2Option).not.toBeNull();

    await act(async () => {
      take2Option.click();
    });

    const updatedSceneA = useProjectStore.getState().project?.graphData.nodes.find((node) => node.id === 'scene-a');
    expect(updatedSceneA?.data.timeline?.activeTakeId).toBe('take-2');

    const mainTrack = updatedSceneA?.data.timeline?.tracks.find((track) => track.id === MEDIA_TRACK_ID);
    const primaryMedia = mainTrack?.clips.find((clip) => clip.type === 'video' || clip.type === 'image');
    expect(primaryMedia && 'src' in primaryMedia ? primaryMedia.src : null).toBe('/assets/scene-a-take2.png');

    const interactionTrack = updatedSceneA?.data.timeline?.tracks.find((track) => track.id === INTERACTION_TRACK_ID);
    expect(interactionTrack?.clips.map((clip) => clip.id)).toEqual(['btn-go-b', 'btn-unlinked']);

    const edges = useProjectStore.getState().project?.graphData.edges ?? [];
    expect(edges).toHaveLength(1);
    expect(edges[0].id).toBe('edge-a-to-b');
    expect(edges[0].sourceHandle).toBe(getTimelineClipOutputHandleId('btn-go-b', 'click'));

    const updatedPill = container.querySelector('[data-testid="node-takes-pill-scene-a"]') as HTMLButtonElement;
    expect(updatedPill.textContent).toContain('Take 2/2');
  });

  it('renders 6px magnetic snap lines during drag and commits a single undo snapshot only on drag release', async () => {
    await renderCanvas();

    expect(useProjectStore.getState().past).toHaveLength(0);

    await act(async () => {
      capturedFlowState.current?.onNodesChange?.([
        { id: 'scene-b', type: 'position', position: { x: 960, y: 104 }, dragging: true },
      ]);
    });

    expect(useProjectStore.getState().past).toHaveLength(0);
    expect(useProjectStore.getState().project?.graphData.nodes.find((node) => node.id === 'scene-b')?.position).toEqual({
      x: 960,
      y: 100,
    });

    const horizontalLine = container.querySelector('[data-canvas-snap-line="horizontal"]');
    expect(horizontalLine).not.toBeNull();

    const displayedSceneB = capturedFlowState.current?.nodes.find((node) => node.id === 'scene-b');
    expect(displayedSceneB?.position).toEqual({ x: 960, y: 100 });

    await act(async () => {
      capturedFlowState.current?.onNodesChange?.([
        { id: 'scene-b', type: 'position', position: { x: 523, y: 520 }, dragging: true },
      ]);
    });

    expect(useProjectStore.getState().past).toHaveLength(0);
    const verticalLine = container.querySelector('[data-canvas-snap-line="vertical"]');
    expect(verticalLine).not.toBeNull();
    expect(capturedFlowState.current?.nodes.find((node) => node.id === 'scene-b')?.position).toEqual({
      x: 520,
      y: 520,
    });

    await act(async () => {
      capturedFlowState.current?.onNodesChange?.([
        { id: 'scene-b', type: 'position', dragging: false },
      ]);
    });

    expect(container.querySelector('[data-canvas-snap-line]')).toBeNull();
    expect(useProjectStore.getState().past).toHaveLength(1);
    expect(useProjectStore.getState().project?.graphData.nodes.find((node) => node.id === 'scene-b')?.position).toEqual({
      x: 520,
      y: 520,
    });

    await act(async () => {
      useProjectStore.getState().undo();
    });

    expect(useProjectStore.getState().project?.graphData.nodes.find((node) => node.id === 'scene-b')?.position).toEqual({
      x: 960,
      y: 100,
    });
  });
});
