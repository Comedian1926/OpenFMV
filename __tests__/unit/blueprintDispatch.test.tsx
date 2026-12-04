import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Connection, EdgeChange, NodeChange, NodeProps } from '@xyflow/react';

import EditorCanvas from '@/app/_components/editor/EditorCanvas';
import TopBar from '@/app/_components/editor/TopBar';
import SceneNode from '@/app/_components/nodes/SceneNode';
import { NODE_DEFAULT_OUTPUT_ID } from '@/app/_core/rules';
import { AppNode, createEmptyProject } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import messages from '@/messages/en.json';

interface CapturedFlowProps {
  nodes: AppNode[];
  edges: Array<{ id: string; source: string; target: string; sourceHandle?: string | null; selected?: boolean }>;
  onNodesChange?: (changes: NodeChange<AppNode>[]) => void;
  onEdgesChange?: (changes: EdgeChange[]) => void;
  onConnect?: (connection: Connection) => void;
  nodesDraggable?: boolean;
  nodesConnectable?: boolean;
  edgesReconnectable?: boolean;
  deleteKeyCode?: string[] | null;
}

const capturedFlowState: { current: CapturedFlowProps | null } = { current: null };

vi.mock('next/navigation', () => ({
  usePathname: () => '/en/editor',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams('id=proj-1'),
}));

vi.mock('@xyflow/react', () => {
  const ReactFlow = (props: CapturedFlowProps & { children?: React.ReactNode }) => {
    capturedFlowState.current = props;
    return (
      <div data-testid="mock-react-flow">
        {props.nodes.map((node) => (
          <div key={node.id} data-id={node.id} data-selected={String(Boolean(node.selected))}>
            {node.type === 'scene' ? (
              <SceneNode
                {...({
                  id: node.id,
                  type: 'scene',
                  data: node.data,
                  selected: Boolean(node.selected),
                  dragging: false,
                  zIndex: 0,
                  isConnectable: true,
                  positionAbsoluteX: node.position.x,
                  positionAbsoluteY: node.position.y,
                } as NodeProps<AppNode>)}
              />
            ) : (
              <span>{node.data.type === 'start' ? node.data.label : node.id}</span>
            )}
          </div>
        ))}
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
    Handle: ({ children, onClick }: { children?: React.ReactNode; onClick?: React.MouseEventHandler }) => (
      <div data-testid="mock-handle" onClick={onClick}>{children}</div>
    ),
    useNodeId: () => 'start-node',
    useReactFlow: () => ({
      screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
      fitView: vi.fn(),
      getNodes: () => capturedFlowState.current?.nodes ?? [],
      getEdges: () => capturedFlowState.current?.edges ?? [],
      getNode: (id: string) => (capturedFlowState.current?.nodes ?? []).find((node) => node.id === id),
    }),
    BaseEdge: () => null,
    EdgeLabelRenderer: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    getBezierPath: () => ['', 0, 0],
    getSmoothStepPath: () => ['', 0, 0],
    getStraightPath: () => ['', 0, 0],
  };
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setInputValue = (input: HTMLInputElement, value: string) => {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('Blueprint editor core dispatch and undo/redo', () => {
  let container: HTMLDivElement;
  let root: Root;

  const seedProject = () => {
    const project = createEmptyProject('Blueprint Story', { id: 'proj-1' });
    useProjectStore.getState().setAutoSaveEnabled(false);
    useProjectStore.getState().loadProjectSnapshot(project);
  };

  const renderBlueprint = async () => {
    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="en" messages={messages}>
          <TopBar />
          <EditorCanvas projectId="proj-1" />
        </NextIntlClientProvider>
      );
    });
  };

  beforeEach(() => {
    capturedFlowState.current = null;
    useProjectStore.getState().resetSession();
    seedProject();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    useProjectStore.getState().resetSession();
    vi.restoreAllMocks();
  });

  it('adds nodes, connects edges, updates scene text, and runs auto-layout through core dispatch', async () => {
    await renderBlueprint();

    const addNodeButton = container.querySelector(`button[title="${messages.editor.addNode}"]`) as HTMLButtonElement;
    expect(addNodeButton).not.toBeNull();

    await act(async () => {
      addNodeButton.click();
    });

    const sceneMenuButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.includes(messages.editor.nodeTypes.scene.name)
    ) as HTMLButtonElement;
    expect(sceneMenuButton).not.toBeUndefined();

    await act(async () => {
      sceneMenuButton.click();
    });

    const nodesAfterAdd = useProjectStore.getState().project?.graphData.nodes ?? [];
    expect(nodesAfterAdd).toHaveLength(2);
    const createdScene = nodesAfterAdd.find((node) => node.type === 'scene');
    expect(createdScene).toBeDefined();

    await act(async () => {
      capturedFlowState.current?.onConnect?.({
        source: 'start-node',
        sourceHandle: NODE_DEFAULT_OUTPUT_ID,
        target: createdScene!.id,
        targetHandle: null,
      });
    });

    expect(useProjectStore.getState().project?.graphData.edges).toHaveLength(1);
    expect(useProjectStore.getState().project?.graphData.edges[0]).toMatchObject({
      source: 'start-node',
      sourceHandle: NODE_DEFAULT_OUTPUT_ID,
      target: createdScene!.id,
    });

    const sceneInput = container.querySelector(`input[placeholder="${messages.editor.nodeTypes.story.name}"]`) as HTMLInputElement;
    expect(sceneInput).not.toBeNull();

    await act(async () => {
      setInputValue(sceneInput, 'Opening Alley');
    });

    const updatedScene = useProjectStore.getState().project?.graphData.nodes.find((node) => node.id === createdScene!.id);
    expect(updatedScene?.data.type === 'scene' ? updatedScene.data.title : '').toBe('Opening Alley');

    const beforeLayoutPositions = (useProjectStore.getState().project?.graphData.nodes ?? []).map((node) => ({
      id: node.id,
      position: { ...node.position },
    }));

    const layoutButton = container.querySelector(`button[title="${messages.editor.autoLayout}"]`) as HTMLButtonElement;
    expect(layoutButton).not.toBeNull();

    await act(async () => {
      layoutButton.click();
    });

    const afterLayoutPositions = (useProjectStore.getState().project?.graphData.nodes ?? []).map((node) => ({
      id: node.id,
      position: { ...node.position },
    }));
    expect(afterLayoutPositions).not.toEqual(beforeLayoutPositions);
  });

  it('supports Ctrl+Z undo and Ctrl+Y redo via keyboard events and ignores editable elements', async () => {
    await renderBlueprint();

    const undoButton = container.querySelector('[data-testid="topbar-undo"]') as HTMLButtonElement;
    const redoButton = container.querySelector('[data-testid="topbar-redo"]') as HTMLButtonElement;
    expect(undoButton.disabled).toBe(true);
    expect(redoButton.disabled).toBe(true);

    await act(async () => {
      useProjectStore.getState().dispatch({
        type: 'graph.addNode',
        payload: { id: 'scene-1', nodeType: 'scene', title: 'Scene 1', position: { x: 400, y: 120 } },
      });
    });

    expect(useProjectStore.getState().project?.graphData.nodes).toHaveLength(2);
    expect(undoButton.disabled).toBe(false);
    expect(redoButton.disabled).toBe(true);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    });

    expect(useProjectStore.getState().project?.graphData.nodes).toHaveLength(1);
    expect(undoButton.disabled).toBe(true);
    expect(redoButton.disabled).toBe(false);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true, cancelable: true }));
    });

    expect(useProjectStore.getState().project?.graphData.nodes).toHaveLength(2);
    expect(undoButton.disabled).toBe(false);
    expect(redoButton.disabled).toBe(true);

    const sceneInput = container.querySelector(`input[placeholder="${messages.editor.nodeTypes.story.name}"]`) as HTMLInputElement;
    expect(sceneInput).not.toBeNull();
    sceneInput.focus();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    });

    expect(useProjectStore.getState().project?.graphData.nodes).toHaveLength(2);
    sceneInput.blur();

    await act(async () => {
      undoButton.click();
    });
    expect(useProjectStore.getState().project?.graphData.nodes).toHaveLength(1);

    await act(async () => {
      redoButton.click();
    });
    expect(useProjectStore.getState().project?.graphData.nodes).toHaveLength(2);
  });

  it('keeps selection changes local without dirtying the project and coalesces drags into one undo step', async () => {
    await renderBlueprint();

    expect(useProjectStore.getState().dirty).toBe(false);
    expect(useProjectStore.getState().past).toHaveLength(0);

    await act(async () => {
      capturedFlowState.current?.onNodesChange?.([{ id: 'start-node', type: 'select', selected: true }]);
    });

    expect(useProjectStore.getState().selectedNodeId).toBe('start-node');
    expect(useProjectStore.getState().dirty).toBe(false);
    expect(useProjectStore.getState().past).toHaveLength(0);

    await act(async () => {
      capturedFlowState.current?.onNodesChange?.([
        { id: 'start-node', type: 'position', position: { x: 150, y: 120 }, dragging: true },
      ]);
      capturedFlowState.current?.onNodesChange?.([
        { id: 'start-node', type: 'position', position: { x: 240, y: 180 }, dragging: true },
      ]);
      capturedFlowState.current?.onNodesChange?.([
        { id: 'start-node', type: 'position', dragging: false },
      ]);
    });

    expect(useProjectStore.getState().past).toHaveLength(1);
    expect(useProjectStore.getState().project?.graphData.nodes[0]?.position).toEqual({ x: 240, y: 180 });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    });

    expect(useProjectStore.getState().project?.graphData.nodes[0]?.position).toEqual({ x: 100, y: 100 });
  });

  it('blocks mutations and displays the read-only badge when readOnlyByAi is true', async () => {
    useProjectStore.getState().dispatch({
      type: 'graph.addNode',
      payload: { id: 'scene-ro', nodeType: 'scene', title: 'Locked Scene', position: { x: 400, y: 100 } },
    });
    useProjectStore.getState().setReadOnlyByAi(true);

    await renderBlueprint();

    const badge = container.querySelector('[data-testid="ai-readonly-badge"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toContain(messages.chat.aiReplying);

    const undoButton = container.querySelector('[data-testid="topbar-undo"]') as HTMLButtonElement;
    const redoButton = container.querySelector('[data-testid="topbar-redo"]') as HTMLButtonElement;
    const addNodeButton = container.querySelector(`button[title="${messages.editor.addNode}"]`) as HTMLButtonElement;
    const layoutButton = container.querySelector(`button[title="${messages.editor.autoLayout}"]`) as HTMLButtonElement;
    const titleInput = container.querySelector('header input[type="text"]') as HTMLInputElement;
    const sceneInput = container.querySelector(`input[placeholder="${messages.editor.nodeTypes.story.name}"]`) as HTMLInputElement;

    expect(undoButton.disabled).toBe(true);
    expect(redoButton.disabled).toBe(true);
    expect(addNodeButton.disabled).toBe(true);
    expect(layoutButton.disabled).toBe(true);
    expect(titleInput.disabled).toBe(true);
    expect(sceneInput.disabled).toBe(true);
    expect(capturedFlowState.current?.nodesDraggable).toBe(false);
    expect(capturedFlowState.current?.nodesConnectable).toBe(false);
    expect(capturedFlowState.current?.edgesReconnectable).toBe(false);
    expect(capturedFlowState.current?.deleteKeyCode).toBeNull();

    await act(async () => {
      capturedFlowState.current?.onConnect?.({
        source: 'start-node',
        sourceHandle: NODE_DEFAULT_OUTPUT_ID,
        target: 'scene-ro',
        targetHandle: null,
      });
      capturedFlowState.current?.onNodesChange?.([{ id: 'scene-ro', type: 'remove' }]);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    });

    expect(useProjectStore.getState().project?.graphData.nodes).toHaveLength(2);
    expect(useProjectStore.getState().project?.graphData.edges).toHaveLength(0);
    expect(useProjectStore.getState().project?.title).toBe('Blueprint Story');
  });
});
