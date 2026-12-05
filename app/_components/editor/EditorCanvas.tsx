'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import {
  Background,
  BackgroundVariant,
  Connection,
  Edge,
  EdgeChange,
  NodeChange,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useShallow } from 'zustand/react/shallow';

import type { GraphEdgeChange, GraphNodeChange } from '@/app/_core/commands';
import { defaultGraphData, importAssetFile } from '@/app/_core/persistence';
import {
  CanvasSnapLine,
  DEFAULT_CANVAS_NODE_HEIGHT,
  DEFAULT_CANVAS_NODE_WIDTH,
  DEFAULT_CANVAS_SNAP_THRESHOLD,
  isValidGraphConnection,
  isValidNodeOutputHandle,
  resolveCanvasNodeSnap,
  upsertTimelineOutputEdge,
} from '@/app/_core/rules';
import type { AppEdge, AppNode, NodeType, OpenFMVAsset } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import { getLayoutedElements } from '@/app/lib/autoLayout';
import AssetPicker from './AssetPicker';
import FloatingToolbar from './FloatingToolbar';
import { getPickerAssetUpdate, PickerAsset } from './canvas/assetBinding';
import {
  EmptyCanvasPrompt,
  FileDropOverlay,
  PendingConnectMenu,
  PendingConnectMenuState,
} from './canvas/CanvasOverlays';
import {
  ConnectionStartState,
  createNodeDropConnection,
  createPendingNodeConnection,
  createPendingReconnectConnection,
  createReconnectToNodeConnection,
  getEventClientPoint,
} from './canvas/connectionStrategy';
import { edgeTypes, nodeTypes } from './canvas/flowTypes';
import { createEditorNode, EditorNodeDefaults, getAvailableNodePosition } from './canvas/nodeFactory';
import { useInNodePreviewStore } from './canvas/useInNodePreviewStore';

const EMPTY_NODES: AppNode[] = [];
const EMPTY_EDGES: AppEdge[] = [];

const isEditableElement = (element: Element | null): boolean => {
  if (!element || !(element instanceof HTMLElement)) return false;
  const tagName = element.tagName.toLowerCase();
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') return true;
  if (
    element.isContentEditable ||
    element.getAttribute('contenteditable') === 'true' ||
    element.getAttribute('contenteditable') === ''
  ) {
    return true;
  }
  return false;
};

const toPickerAsset = (asset: OpenFMVAsset): PickerAsset => ({
  id: asset.id,
  type: asset.type,
  url: asset.relativePath || asset.path,
  prompt: typeof asset.metadata?.title === 'string' ? asset.metadata.title : asset.name,
  metadata: asset.metadata || {},
  createdAt: new Date(asset.importedAt),
});

const createSceneNodeFromAsset = (
  asset: PickerAsset,
  position: { x: number; y: number },
  currentNodes: AppNode[],
  fallbackTitle: string
): AppNode | null => {
  if (asset.type === 'audio') return null;

  const node = createEditorNode('scene', getAvailableNodePosition(position, currentNodes), currentNodes);
  const metadata = typeof asset.metadata === 'object' && asset.metadata ? asset.metadata as Record<string, unknown> : {};
  const title = typeof metadata.title === 'string' ? metadata.title : asset.prompt || fallbackTitle;
  const baseNode = {
    ...node,
    data: {
      ...node.data,
      title,
    },
  } as AppNode;
  const update = getPickerAssetUpdate(baseNode, asset);
  if (!update) return null;
  return {
    ...baseNode,
    data: {
      ...baseNode.data,
      ...update,
    },
  } as AppNode;
};

const EditorContent = ({ projectId }: { projectId?: string | null }) => {
  const t = useTranslations('editor');
  const assetsT = useTranslations('assets');
  const {
    nodes,
    edges,
    currentProjectId,
    readOnlyByAi,
    dispatch,
    setSelectedNodeId,
    isAssetPickerOpen,
    setAssetPickerOpen,
    targetNodeIdForAsset,
    setTargetNodeIdForAsset,
  } = useProjectStore(
    useShallow((state) => ({
      nodes: state.project?.graphData.nodes ?? EMPTY_NODES,
      edges: state.project?.graphData.edges ?? EMPTY_EDGES,
      currentProjectId: state.project?.id ?? null,
      readOnlyByAi: state.readOnlyByAi,
      dispatch: state.dispatch,
      setSelectedNodeId: state.setSelectedNodeId,
      isAssetPickerOpen: state.isAssetPickerOpen,
      setAssetPickerOpen: state.setAssetPickerOpen,
      targetNodeIdForAsset: state.targetNodeIdForAsset,
      setTargetNodeIdForAsset: state.setTargetNodeIdForAsset,
    }))
  );

  const [isInitialized, setIsInitialized] = useState(false);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);

  useEffect(() => {
    if (projectId && projectId !== currentProjectId) {
      setIsInitialized(false);
    } else {
      setIsInitialized(true);
    }
  }, [projectId, currentProjectId]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditableElement(document.activeElement)) return;
      if (event.target instanceof Element && isEditableElement(event.target)) return;

      const state = useProjectStore.getState();
      if (state.readOnlyByAi) return;

      const hasModifier = event.ctrlKey || event.metaKey;
      if (!hasModifier || event.altKey) return;

      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        state.undo();
        return;
      }

      if ((key === 'y' && !event.shiftKey) || (key === 'z' && event.shiftKey)) {
        event.preventDefault();
        state.redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const [toolMode, setToolMode] = useState<'hand' | 'select'>('hand');
  const [pendingConnectMenu, setPendingConnectMenu] = useState<PendingConnectMenuState | null>(null);
  const [isFileDragging, setIsFileDragging] = useState(false);
  const [dragPositions, setDragPositions] = useState<Record<string, { x: number; y: number }>>({});
  const dragPositionsRef = useRef<Record<string, { x: number; y: number }>>({});
  const [snapLines, setSnapLines] = useState<CanvasSnapLine[]>([]);
  const skipNextPaneClickRef = useRef(false);
  const { pendingFocusNodeId, consumePendingFocusNode } = useInNodePreviewStore(
    useShallow((state) => ({
      pendingFocusNodeId: state.pendingFocusNodeId,
      consumePendingFocusNode: state.consumePendingFocusNode,
    }))
  );
  const nodeDefaults = useMemo<EditorNodeDefaults>(() => ({
    startLabel: t('startNode'),
    endLabel: t('endNode'),
    sceneTitlePrefix: t('storyTitlePrefix'),
  }), [t]);

  useEffect(() => {
    if (readOnlyByAi) {
      if (pendingConnectMenu) setPendingConnectMenu(null);
      if (Object.keys(dragPositionsRef.current).length > 0) {
        dragPositionsRef.current = {};
        setDragPositions({});
      }
      setSnapLines([]);
    }
  }, [readOnlyByAi, pendingConnectMenu]);

  useEffect(() => {
    dragPositionsRef.current = {};
    setDragPositions({});
    setSnapLines([]);
  }, [currentProjectId]);

  useEffect(() => () => {
    useInNodePreviewStore.getState().stopNodePreview();
  }, []);

  const reactFlow = useReactFlow();
  const { screenToFlowPosition, fitView } = reactFlow;

  const getStoreGraph = useCallback(() => {
    const project = useProjectStore.getState().project;
    return {
      nodes: project?.graphData.nodes ?? EMPTY_NODES,
      edges: project?.graphData.edges ?? EMPTY_EDGES,
    };
  }, []);

  useEffect(() => {
    if (!pendingFocusNodeId) return;
    const targetNode = getStoreGraph().nodes.find((node) => node.id === pendingFocusNodeId);
    if (targetNode) {
      const width = targetNode.measured?.width ?? targetNode.width ?? DEFAULT_CANVAS_NODE_WIDTH;
      const height = targetNode.measured?.height ?? targetNode.height ?? DEFAULT_CANVAS_NODE_HEIGHT;
      const centerX = targetNode.position.x + width / 2;
      const centerY = targetNode.position.y + height / 2;
      const viewport = reactFlow.getViewport?.() ?? { x: 0, y: 0, zoom: 1 };
      reactFlow.setCenter?.(centerX, centerY, { zoom: viewport.zoom, duration: 460 });
    }
    consumePendingFocusNode();
  }, [consumePendingFocusNode, getStoreGraph, pendingFocusNodeId, reactFlow]);

  const getClosestHandleId = useCallback(
    (nodeElement: Element, clientX: number, clientY: number, handleType: 'source' | 'target') => {
      const allHandles = Array.from(nodeElement.querySelectorAll('.react-flow__handle')) as HTMLElement[];
      if (!allHandles.length) return null;

      const handlesByType = allHandles.filter((handle) => {
        const className = handle.className;
        if (typeof className !== 'string') return false;
        return className.includes(`react-flow__handle-${handleType}`) || className.includes(` ${handleType} `) || className.endsWith(` ${handleType}`);
      });

      const candidateHandles = handlesByType.length ? handlesByType : allHandles;

      let closest: HTMLElement | null = null;
      let minDistance = Number.POSITIVE_INFINITY;

      for (const handle of candidateHandles) {
        const rect = handle.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dist = (cx - clientX) ** 2 + (cy - clientY) ** 2;
        if (dist < minDistance) {
          minDistance = dist;
          closest = handle;
        }
      }

      if (!closest) return null;
      return closest.getAttribute('data-handleid') ?? closest.getAttribute('data-id') ?? null;
    },
    []
  );

  const onNodesChange = useCallback(
    (changes: NodeChange<AppNode>[]) => {
      const selectChanges = changes.filter((change) => change.type === 'select');
      if (selectChanges.length > 0) {
        setSelectedNodeIds((previous) => {
          const next = new Set(previous);
          for (const change of selectChanges) {
            if (change.selected) {
              next.add(change.id);
            } else {
              next.delete(change.id);
            }
          }
          const nextArray = Array.from(next);
          const lastSelected = [...selectChanges].reverse().find((change) => change.selected);
          setSelectedNodeId(lastSelected ? lastSelected.id : (nextArray[nextArray.length - 1] ?? null));
          return nextArray;
        });
      }

      if (useProjectStore.getState().readOnlyByAi) return;

      const currentNodes = getStoreGraph().nodes;
      const dimensionChanges: GraphNodeChange[] = [];
      const draggingPositionChanges: Array<{ id: string; position: { x: number; y: number } }> = [];
      const dragEndPositionChanges: Array<{ id: string; position?: { x: number; y: number } }> = [];
      const immediatePositionChanges: GraphNodeChange[] = [];
      const structuralChanges: GraphNodeChange[] = [];
      const removedIds: string[] = [];

      for (const change of changes) {
        if (change.type === 'select') continue;

        if (change.type === 'dimensions') {
          const existing = currentNodes.find((node) => node.id === change.id);
          const dims = change.dimensions;
          const sameMeasured = Boolean(
            existing &&
            dims &&
            existing.measured?.width === dims.width &&
            existing.measured?.height === dims.height &&
            !change.setAttributes
          );
          if (!sameMeasured && dims) {
            dimensionChanges.push({
              id: change.id,
              type: 'dimensions',
              dimensions: dims,
              resizing: change.resizing,
              setAttributes: change.setAttributes,
            });
          }
          continue;
        }

        if (change.type === 'position') {
          if (change.dragging === true && change.position) {
            draggingPositionChanges.push({
              id: change.id,
              position: change.position,
            });
          } else if (change.dragging === false) {
            dragEndPositionChanges.push({
              id: change.id,
              position: change.position,
            });
          } else if (change.position) {
            immediatePositionChanges.push({
              id: change.id,
              type: 'position',
              position: change.position,
              positionAbsolute: change.positionAbsolute,
              dragging: change.dragging,
            });
          }
          continue;
        }

        if (change.type === 'remove') {
          removedIds.push(change.id);
          structuralChanges.push({ id: change.id, type: 'remove' });
          continue;
        }

        if (change.type === 'add') {
          structuralChanges.push({ type: 'add', item: change.item, index: change.index });
          continue;
        }

        if (change.type === 'replace') {
          structuralChanges.push({ id: change.id, type: 'replace', item: change.item });
        }
      }

      if (dimensionChanges.length > 0) {
        dispatch(
          { type: 'graph.applyNodeChanges', payload: { changes: dimensionChanges } },
          { recordHistory: false }
        );
      }

      if (draggingPositionChanges.length > 0) {
        const movingNodeIds = draggingPositionChanges.map((item) => item.id);
        const primary = draggingPositionChanges[0];
        const snapResult = resolveCanvasNodeSnap({
          movingNodeId: primary.id,
          movingNodeIds,
          candidatePosition: primary.position,
          nodes: currentNodes,
          threshold: DEFAULT_CANVAS_SNAP_THRESHOLD,
        });
        const nextDragPositions = { ...dragPositionsRef.current };
        for (const item of draggingPositionChanges) {
          nextDragPositions[item.id] = item.id === primary.id
            ? snapResult.snappedPosition
            : {
                x: item.position.x + snapResult.delta.x,
                y: item.position.y + snapResult.delta.y,
              };
        }
        dragPositionsRef.current = nextDragPositions;
        setDragPositions(nextDragPositions);
        setSnapLines(snapResult.lines);
      }

      if (dragEndPositionChanges.length > 0) {
        const movingNodeIds = dragEndPositionChanges.map((item) => item.id);
        const nextDragPositions = { ...dragPositionsRef.current };
        const moves: Array<{ nodeId: string; position: { x: number; y: number } }> = [];

        for (const item of dragEndPositionChanges) {
          const finalPosition = item.position
            ? resolveCanvasNodeSnap({
                movingNodeId: item.id,
                movingNodeIds,
                candidatePosition: item.position,
                nodes: currentNodes,
                threshold: DEFAULT_CANVAS_SNAP_THRESHOLD,
              }).snappedPosition
            : nextDragPositions[item.id];
          delete nextDragPositions[item.id];
          if (!finalPosition) continue;
          const existing = currentNodes.find((node) => node.id === item.id);
          if (existing && (existing.position.x !== finalPosition.x || existing.position.y !== finalPosition.y)) {
            moves.push({ nodeId: item.id, position: finalPosition });
          }
        }

        dragPositionsRef.current = nextDragPositions;
        setDragPositions(nextDragPositions);
        setSnapLines([]);

        if (moves.length > 0) {
          dispatch({ type: 'graph.moveNodes', payload: { moves } });
        }
      }

      if (immediatePositionChanges.length > 0) {
        dispatch(
          { type: 'graph.applyNodeChanges', payload: { changes: immediatePositionChanges } },
          { coalesceKey: 'graph.moveNodes' }
        );
      }

      if (structuralChanges.length > 0) {
        const result = dispatch({ type: 'graph.applyNodeChanges', payload: { changes: structuralChanges } });
        if (result.ok && removedIds.length > 0) {
          const removedSet = new Set(removedIds);
          setSelectedNodeIds((previous) => previous.filter((id) => !removedSet.has(id)));
          const currentSelected = useProjectStore.getState().selectedNodeId;
          if (currentSelected && removedSet.has(currentSelected)) {
            setSelectedNodeId(null);
          }
        }
      }
    },
    [dispatch, getStoreGraph, setSelectedNodeId]
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const selectChanges = changes.filter((change) => change.type === 'select');
      if (selectChanges.length > 0) {
        setSelectedEdgeIds((previous) => {
          const next = new Set(previous);
          for (const change of selectChanges) {
            if (change.selected) {
              next.add(change.id);
            } else {
              next.delete(change.id);
            }
          }
          return Array.from(next);
        });
      }

      if (useProjectStore.getState().readOnlyByAi) return;

      const structuralChanges: GraphEdgeChange[] = [];
      const removedIds: string[] = [];

      for (const change of changes) {
        if (change.type === 'select') continue;
        if (change.type === 'remove') {
          removedIds.push(change.id);
          structuralChanges.push({ id: change.id, type: 'remove' });
          continue;
        }
        if (change.type === 'add') {
          structuralChanges.push({ type: 'add', item: change.item as AppEdge, index: change.index });
          continue;
        }
        if (change.type === 'replace') {
          structuralChanges.push({ id: change.id, type: 'replace', item: change.item as AppEdge });
        }
      }

      if (structuralChanges.length > 0) {
        const result = dispatch({ type: 'graph.applyEdgeChanges', payload: { changes: structuralChanges } });
        if (result.ok && removedIds.length > 0) {
          const removedSet = new Set(removedIds);
          setSelectedEdgeIds((previous) => previous.filter((id) => !removedSet.has(id)));
        }
      }
    },
    [dispatch]
  );

  const isValidConnection = useCallback((connection: Connection | Edge) => {
    const { nodes: currentNodes, edges: currentEdges } = getStoreGraph();
    const sourceNode = currentNodes.find((node) => node.id === connection.source);
    return (
      isValidGraphConnection(connection, currentEdges, currentNodes) &&
      isValidNodeOutputHandle(sourceNode, connection.sourceHandle)
    );
  }, [getStoreGraph]);

  const onConnect = useCallback((params: Connection | Edge) => {
    if (useProjectStore.getState().readOnlyByAi) return;
    dispatch({
      type: 'graph.connect',
      payload: {
        source: params.source,
        target: params.target,
        sourceHandle: params.sourceHandle ?? null,
        targetHandle: params.targetHandle ?? null,
        type: 'comfy',
      },
    });
  }, [dispatch]);

  const handleLayout = useCallback(() => {
    if (useProjectStore.getState().readOnlyByAi) return;
    const { nodes: currentNodes, edges: currentEdges } = getStoreGraph();
    if (currentNodes.length === 0) return;

    const { nodes: layoutedNodes } = getLayoutedElements(currentNodes, currentEdges);
    const positionById = new Map(layoutedNodes.map((node) => [node.id, node.position]));
    const nextNodes = currentNodes.map((node) => ({
      ...node,
      position: positionById.get(node.id) ?? node.position,
    }));

    dispatch({
      type: 'graph.setGraph',
      payload: {
        nodes: nextNodes,
        edges: currentEdges,
      },
    });

    window.requestAnimationFrame(() => {
      fitView({ duration: 400 });
    });
  }, [dispatch, fitView, getStoreGraph]);

  const handleReset = useCallback(() => {
    if (useProjectStore.getState().readOnlyByAi) return;
    if (confirm(t('resetCanvasConfirm'))) {
      dispatch({
        type: 'graph.setGraph',
        payload: defaultGraphData(),
      });
    }
  }, [dispatch, t]);

  const handleAssetSelect = useCallback((asset: PickerAsset) => {
    if (useProjectStore.getState().readOnlyByAi) return;

    if (targetNodeIdForAsset) {
      const targetNode = getStoreGraph().nodes.find((node) => node.id === targetNodeIdForAsset);
      const pickerMode = useInNodePreviewStore.getState().assetPickerMode;
      if (targetNode && (asset.type === 'video' || asset.type === 'image')) {
        const metadata = typeof asset.metadata === 'object' && asset.metadata
          ? (asset.metadata as Record<string, unknown>)
          : {};
        const rawDuration = Number(metadata.duration);
        const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : undefined;
        const poster = typeof metadata.poster === 'string' && metadata.poster ? metadata.poster : undefined;
        const name = asset.prompt || undefined;

        if (pickerMode === 'add-take') {
          dispatch({
            type: 'timeline.addTake',
            payload: {
              nodeId: targetNode.id,
              take: {
                ...(name ? { name } : {}),
                src: asset.url,
                mediaType: asset.type,
                assetId: asset.id,
                ...(poster ? { poster } : {}),
                ...(duration !== undefined ? { duration } : {}),
              },
              activate: true,
            },
          });
        } else {
          dispatch({
            type: 'timeline.replacePrimaryMedia',
            payload: {
              nodeId: targetNode.id,
              src: asset.url,
              mediaType: asset.type,
              ...(name ? { name } : {}),
              assetId: asset.id,
              ...(poster ? { poster } : {}),
              ...(duration !== undefined ? { duration } : {}),
            },
          });
        }
      } else if (targetNode) {
        const update = getPickerAssetUpdate(targetNode, asset);
        if (update) {
          dispatch({
            type: 'graph.updateNode',
            payload: {
              nodeId: targetNode.id,
              data: update,
            },
          });
        }
      }
      useInNodePreviewStore.getState().setAssetPickerMode('default');
      setTargetNodeIdForAsset(null);
      setAssetPickerOpen(false);
      return;
    }

    const centerX = window.innerWidth / 2;
    const centerY = window.innerHeight / 2;
    const position = screenToFlowPosition({ x: centerX, y: centerY });
    const currentNodes = getStoreGraph().nodes;
    const newNode = createSceneNodeFromAsset(asset, position, currentNodes, t('assetStoryFallback'));
    if (newNode) {
      dispatch({ type: 'graph.addNode', payload: { node: newNode } });
    } else {
      alert(assetsT('audioCannotBind'));
    }
    setAssetPickerOpen(false);
  }, [assetsT, dispatch, getStoreGraph, screenToFlowPosition, setAssetPickerOpen, setTargetNodeIdForAsset, t, targetNodeIdForAsset]);

  const displayNodes = useMemo(() => {
    const selectedSet = new Set(selectedNodeIds);
    return nodes.map((node) => ({
      ...node,
      position: dragPositions[node.id] ?? node.position,
      selected: selectedSet.has(node.id),
    }));
  }, [dragPositions, nodes, selectedNodeIds]);

  const displayEdges = useMemo(() => {
    const selectedSet = new Set(selectedEdgeIds);
    return edges.map((edge) => ({
      ...edge,
      type: 'comfy',
      reconnectable: !readOnlyByAi,
      selected: selectedSet.has(edge.id),
    }));
  }, [edges, readOnlyByAi, selectedEdgeIds]);

  const handleAddNode = useCallback((type: NodeType) => {
    if (useProjectStore.getState().readOnlyByAi) return;

    const centerX = window.innerWidth / 2;
    const centerY = window.innerHeight / 2;
    const position = screenToFlowPosition({ x: centerX, y: centerY });
    const currentNodes = getStoreGraph().nodes;
    const node = createEditorNode(type, getAvailableNodePosition(position, currentNodes), currentNodes, nodeDefaults);
    dispatch({ type: 'graph.addNode', payload: { node } });
  }, [dispatch, getStoreGraph, nodeDefaults, screenToFlowPosition]);

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    if (useProjectStore.getState().readOnlyByAi) {
      event.dataTransfer.dropEffect = 'none';
      setIsFileDragging(false);
      return;
    }
    const hasFiles = Array.from(event.dataTransfer.types).includes('Files');
    event.dataTransfer.dropEffect = hasFiles ? 'copy' : 'move';
    setIsFileDragging(hasFiles);
  }, []);

  const onDragLeave = useCallback((event: React.DragEvent) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setIsFileDragging(false);
  }, []);

  const onDrop = useCallback(
    async (event: React.DragEvent) => {
      event.preventDefault();
      setIsFileDragging(false);

      if (useProjectStore.getState().readOnlyByAi) return;

      if (event.dataTransfer.files.length > 0) {
        try {
          const dropPosition = screenToFlowPosition({
            x: event.clientX,
            y: event.clientY,
          });
          const importedAssets = await Promise.all(
            Array.from(event.dataTransfer.files).map((file) => importAssetFile(file))
          );
          dispatch({ type: 'assets.add', payload: { assets: importedAssets } });

          const currentNodes = getStoreGraph().nodes;
          const createdNodes: AppNode[] = [];
          for (const asset of importedAssets) {
            const newNode = createSceneNodeFromAsset(
              toPickerAsset(asset),
              {
                x: dropPosition.x + createdNodes.length * 34,
                y: dropPosition.y + createdNodes.length * 34,
              },
              [...currentNodes, ...createdNodes],
              t('assetStoryFallback')
            );
            if (!newNode) continue;
            createdNodes.push(newNode);
          }

          createdNodes.forEach((node) => {
            dispatch({ type: 'graph.addNode', payload: { node } });
          });

          if (createdNodes.length < importedAssets.length) {
            alert(assetsT('audioCannotBind'));
          }
        } catch (error) {
          console.error('Failed to import dropped files', error);
          alert(assetsT('importFailed'));
        }
        return;
      }

      const type = event.dataTransfer.getData('application/reactflow') as NodeType;
      if (typeof type === 'undefined' || !type) {
        return;
      }

      const position = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });

      const currentNodes = getStoreGraph().nodes;
      const node = createEditorNode(type, getAvailableNodePosition(position, currentNodes), currentNodes, nodeDefaults);
      dispatch({ type: 'graph.addNode', payload: { node } });
    },
    [assetsT, dispatch, getStoreGraph, nodeDefaults, screenToFlowPosition, t]
  );

  const connectionStartParams = useRef<ConnectionStartState>({ nodeId: null, handleId: null, handleType: null });

  const onConnectStart = useCallback(
    (_event: MouseEvent | TouchEvent, params: { nodeId: string | null; handleId: string | null; handleType: string | null }) => {
      connectionStartParams.current = params;
      setPendingConnectMenu(null);
    },
    []
  );

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent) => {
      if (useProjectStore.getState().readOnlyByAi) {
        setPendingConnectMenu(null);
        return;
      }

      const currentNodes = getStoreGraph().nodes;
      const { nodeId, handleId, handleType } = connectionStartParams.current;
      const fromNode = nodeId ? currentNodes.find((node) => node.id === nodeId) : null;

      if (!fromNode) return;

      const { x: clientX, y: clientY } = getEventClientPoint(event);
      const targetElement = document.elementFromPoint(clientX, clientY);
      const targetHandleElement = targetElement?.closest('.react-flow__handle');
      const targetNodeElement = targetElement?.closest('.react-flow__node');

      if (targetHandleElement) {
        setPendingConnectMenu(null);
        return;
      }

      if (targetNodeElement) {
        const targetNodeId = targetNodeElement.getAttribute('data-id');
        if (targetNodeId && targetNodeId !== fromNode.id) {
          const snappedHandleId = getClosestHandleId(
            targetNodeElement,
            clientX,
            clientY,
            handleType === 'target' ? 'source' : 'target'
          );

          const connection = createNodeDropConnection(connectionStartParams.current, targetNodeId, snappedHandleId);

          if (connection && isValidConnection(connection)) {
            dispatch({
              type: 'graph.connect',
              payload: {
                source: connection.source,
                target: connection.target,
                sourceHandle: connection.sourceHandle ?? null,
                targetHandle: connection.targetHandle ?? null,
                type: 'comfy',
              },
            });
          }
        }
        setPendingConnectMenu(null);
        return;
      }

      setPendingConnectMenu({
        kind: 'connect',
        x: clientX,
        y: clientY,
        nodeId: fromNode.id,
        handleId,
        handleType,
      });
      skipNextPaneClickRef.current = true;
    },
    [dispatch, getClosestHandleId, getStoreGraph, isValidConnection]
  );

  const onNodeClick = useCallback((_event: React.MouseEvent, node: AppNode) => {
    setSelectedNodeId(node.id);
    setSelectedNodeIds([node.id]);
  }, [setSelectedNodeId]);

  const onPaneClick = useCallback(() => {
    if (skipNextPaneClickRef.current) {
      skipNextPaneClickRef.current = false;
      return;
    }

    setSelectedNodeId(null);
    setSelectedNodeIds([]);
    setSelectedEdgeIds([]);
    setPendingConnectMenu(null);
  }, [setSelectedNodeId]);

  const createNodeFromPendingConnection = useCallback(
    (type: NodeType) => {
      if (!pendingConnectMenu || useProjectStore.getState().readOnlyByAi) return;

      const { nodes: currentNodes, edges: currentEdges } = getStoreGraph();
      const position = screenToFlowPosition({
        x: pendingConnectMenu.x,
        y: pendingConnectMenu.y,
      });
      const newNode = createEditorNode(type, getAvailableNodePosition(position, currentNodes), currentNodes, nodeDefaults);

      if (pendingConnectMenu.kind === 'connect') {
        const connection = createPendingNodeConnection(
          newNode.id,
          pendingConnectMenu.nodeId,
          pendingConnectMenu.handleId,
          pendingConnectMenu.handleType
        );
        dispatch({
          type: 'graph.addNodeAndConnect',
          payload: {
            node: newNode,
            connection: {
              source: connection.source,
              target: connection.target,
              sourceHandle: connection.sourceHandle ?? null,
              targetHandle: connection.targetHandle ?? null,
              type: 'comfy',
            },
          },
        });
      } else {
        const oldEdge = currentEdges.find((edge) => edge.id === pendingConnectMenu.edgeId);
        if (!oldEdge) {
          setPendingConnectMenu(null);
          return;
        }

        const reconnectConnection = createPendingReconnectConnection(oldEdge, newNode.id, pendingConnectMenu.handleType);
        const nextNodes = [...currentNodes, newNode];
        const withoutOld = currentEdges.filter((edge) => edge.id !== oldEdge.id);
        const nextEdges = upsertTimelineOutputEdge(
          {
            source: reconnectConnection.source,
            target: reconnectConnection.target,
            sourceHandle: reconnectConnection.sourceHandle ?? null,
            targetHandle: reconnectConnection.targetHandle ?? null,
            type: 'comfy',
          },
          withoutOld,
          nextNodes
        );
        dispatch({
          type: 'graph.setGraph',
          payload: {
            nodes: nextNodes,
            edges: nextEdges,
          },
        });
      }

      setPendingConnectMenu(null);
    },
    [dispatch, getStoreGraph, nodeDefaults, pendingConnectMenu, screenToFlowPosition]
  );

  const onReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      if (useProjectStore.getState().readOnlyByAi) return;
      dispatch({
        type: 'graph.reconnectEdge',
        payload: {
          edgeId: oldEdge.id,
          connection: {
            source: newConnection.source,
            target: newConnection.target,
            sourceHandle: newConnection.sourceHandle ?? null,
            targetHandle: newConnection.targetHandle ?? null,
            type: 'comfy',
          },
        },
      });
    },
    [dispatch]
  );

  const onReconnectEnd = useCallback(
    (
      event: MouseEvent | TouchEvent,
      edge: Edge,
      handleType: string,
      connectionState: { toNode: unknown | null; isValid: boolean | null }
    ) => {
      if (useProjectStore.getState().readOnlyByAi || connectionState.toNode || connectionState.isValid) {
        setPendingConnectMenu(null);
        return;
      }

      const { x: clientX, y: clientY } = getEventClientPoint(event);
      const targetElement = document.elementFromPoint(clientX, clientY);
      const targetNodeElement = targetElement?.closest('.react-flow__node');

      if (targetNodeElement) {
        const targetNodeId = targetNodeElement.getAttribute('data-id');
        if (targetNodeId) {
          const snappedHandleId = getClosestHandleId(
            targetNodeElement,
            clientX,
            clientY,
            handleType === 'source' ? 'source' : 'target'
          );
          const reconnectConnection = createReconnectToNodeConnection(edge, handleType, targetNodeId, snappedHandleId);

          if (reconnectConnection && reconnectConnection.source !== reconnectConnection.target) {
            dispatch({
              type: 'graph.reconnectEdge',
              payload: {
                edgeId: edge.id,
                connection: {
                  source: reconnectConnection.source,
                  target: reconnectConnection.target,
                  sourceHandle: reconnectConnection.sourceHandle ?? null,
                  targetHandle: reconnectConnection.targetHandle ?? null,
                  type: 'comfy',
                },
              },
            });
            setPendingConnectMenu(null);
            return;
          }
        }
      }

      setPendingConnectMenu({
        kind: 'reconnect',
        x: clientX,
        y: clientY,
        edgeId: edge.id,
        handleType,
      });
      skipNextPaneClickRef.current = true;
    },
    [dispatch, getClosestHandleId]
  );

  void handleReset;

  if (projectId && !isInitialized) {
    return <div className="openfmv-infinite-canvas relative h-full w-full" />;
  }

  const showCanvasPrompt = nodes.length === 0;
  const viewport = reactFlow.getViewport?.() ?? { x: 0, y: 0, zoom: 1 };

  return (
    <div className="openfmv-infinite-canvas relative h-full w-full" onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      <ReactFlow
        nodes={displayNodes}
        edges={displayEdges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onReconnect={onReconnect}
        onReconnectEnd={onReconnectEnd}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        isValidConnection={isValidConnection}
        connectionRadius={32}
        reconnectRadius={16}
        fitView
        fitViewOptions={{ padding: 0.5, minZoom: 0.5, maxZoom: 1 }}
        snapToGrid={false}
        defaultEdgeOptions={{ type: 'comfy', animated: false, reconnectable: !readOnlyByAi, style: { strokeWidth: 2, stroke: '#94a3b8' } }}
        nodesDraggable={!readOnlyByAi}
        nodesConnectable={!readOnlyByAi}
        edgesReconnectable={!readOnlyByAi}
        deleteKeyCode={readOnlyByAi ? null : ['Backspace', 'Delete']}
        selectionKeyCode="Shift"
        multiSelectionKeyCode="Shift"
        panOnScroll={false}
        zoomOnScroll={true}
        panOnDrag={toolMode === 'hand'}
        selectionOnDrag={toolMode === 'select'}
        selectionMode={SelectionMode.Partial}
        zoomOnDoubleClick={true}
        minZoom={0.1}
        maxZoom={4}
        proOptions={{ hideAttribution: true }}
        className="openfmv-flow-surface"
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.1} color="rgba(255,255,255,0.15)" />
      </ReactFlow>

      {snapLines.length > 0 && (
        <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
          {snapLines.map((line, index) => (
            <div
              key={`${line.orientation}-${line.position}-${index}`}
              data-canvas-snap-line={line.orientation}
              className="pointer-events-none absolute bg-[#D97757] shadow-[0_0_8px_rgba(217,119,87,0.45)]"
              style={
                line.orientation === 'vertical'
                  ? {
                      left: `${line.position * viewport.zoom + viewport.x}px`,
                      top: `${line.min * viewport.zoom + viewport.y}px`,
                      width: '1px',
                      height: `${Math.max(1, (line.max - line.min) * viewport.zoom)}px`,
                    }
                  : {
                      top: `${line.position * viewport.zoom + viewport.y}px`,
                      left: `${line.min * viewport.zoom + viewport.x}px`,
                      height: '1px',
                      width: `${Math.max(1, (line.max - line.min) * viewport.zoom)}px`,
                    }
              }
            />
          ))}
        </div>
      )}

      {showCanvasPrompt && (
        <EmptyCanvasPrompt onAddNode={handleAddNode} readOnly={readOnlyByAi} />
      )}

      {isFileDragging && (
        <FileDropOverlay />
      )}
      {!isAssetPickerOpen && (
        <FloatingToolbar
          onAddNode={handleAddNode}
          onLayout={handleLayout}
          toolMode={toolMode}
          onToolModeChange={setToolMode}
          onOpenAssets={() => {
            useInNodePreviewStore.getState().setAssetPickerMode('default');
            setTargetNodeIdForAsset(null);
            setAssetPickerOpen(true);
          }}
          readOnly={readOnlyByAi}
        />
      )}

      <AssetPicker
        isOpen={isAssetPickerOpen}
        onClose={() => {
          useInNodePreviewStore.getState().setAssetPickerMode('default');
          setTargetNodeIdForAsset(null);
          setAssetPickerOpen(false);
        }}
        onSelect={handleAssetSelect}
      />

      {pendingConnectMenu && !readOnlyByAi && (
        <PendingConnectMenu
          menu={pendingConnectMenu}
          onCreateNode={createNodeFromPendingConnection}
          onCancel={() => setPendingConnectMenu(null)}
        />
      )}
    </div>
  );
};

export default function EditorCanvas({ projectId }: { projectId?: string | null }) {
  return (
    <ReactFlowProvider>
      <EditorContent projectId={projectId} />
    </ReactFlowProvider>
  );
}




