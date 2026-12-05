'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import {
  BaseEdge,
  EdgeLabelRenderer,
  EdgeProps,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
} from '@xyflow/react';
import { useShallow } from 'zustand/react/shallow';

import { NODE_DEFAULT_OUTPUT_ID } from '@/app/_core/rules';
import type { AppEdge, NodeType } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import { nodeRegistry } from '@/app/_registry/nodeRegistry';
import { createEditorNode } from './canvas/nodeFactory';
import { useInNodePreviewStore } from './canvas/useInNodePreviewStore';

const EDGE_STYLE = { strokeWidth: 2, stroke: 'rgba(255,255,255,0.52)' } as const;

export default function ComfyEdge(props: EdgeProps) {
  const t = useTranslations('editor');
  const {
    id,
    source,
    sourceHandleId,
    target,
    targetHandleId,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    markerEnd,
    selected,
  } = props;

  const [menuOpen, setMenuOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [selectingType, setSelectingType] = useState(false);
  const { edgeCurveStyle, readOnlyByAi, dispatch } = useProjectStore(
    useShallow((state) => ({
      edgeCurveStyle: state.edgeCurveStyle,
      readOnlyByAi: state.readOnlyByAi,
      dispatch: state.dispatch,
    }))
  );
  const isPulsing = useInNodePreviewStore((state) => state.pulsingEdgeIds.includes(id));
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (readOnlyByAi && menuOpen) {
      setSelectingType(false);
      setMenuOpen(false);
    }
  }, [readOnlyByAi, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const eventTarget = event.target as Node;
      if (menuRef.current && !menuRef.current.contains(eventTarget)) {
        setSelectingType(false);
        setMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [menuOpen]);

  const [edgePath, labelX, labelY] = useMemo(() => {
    if (edgeCurveStyle === 'bezier') {
      return getBezierPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
      });
    }

    if (edgeCurveStyle === 'straight') {
      return getStraightPath({
        sourceX,
        sourceY,
        targetX,
        targetY,
      });
    }

    return getSmoothStepPath({
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition,
      targetPosition,
    });
  }, [edgeCurveStyle, sourcePosition, sourceX, sourceY, targetPosition, targetX, targetY]);

  const handleDeleteEdge = useCallback(() => {
    if (useProjectStore.getState().readOnlyByAi) return;
    dispatch({
      type: 'graph.disconnect',
      payload: { edgeIds: [id] },
    });
    setSelectingType(false);
    setMenuOpen(false);
  }, [dispatch, id]);

  const handleInsertNode = useCallback((nodeType: NodeType) => {
    const state = useProjectStore.getState();
    if (state.readOnlyByAi || !state.project) return;

    const currentNodes = state.project.graphData.nodes;
    const currentEdges = state.project.graphData.edges;
    const currentEdge = currentEdges.find((edge) => edge.id === id);
    if (!currentEdge) return;

    const newNode = createEditorNode(nodeType, { x: labelX - 140, y: labelY - 56 }, currentNodes, {
      startLabel: t('startNode'),
      endLabel: t('endNode'),
      sceneTitlePrefix: t('storyTitlePrefix'),
    });

    const remainingEdges = currentEdges.filter((edge) => edge.id !== id);
    const leftEdge: AppEdge = {
      id: crypto.randomUUID(),
      type: 'comfy',
      source: source ?? currentEdge.source,
      sourceHandle: sourceHandleId ?? currentEdge.sourceHandle ?? NODE_DEFAULT_OUTPUT_ID,
      target: newNode.id,
      targetHandle: null,
      animated: false,
    };

    const rightEdge: AppEdge = {
      id: crypto.randomUUID(),
      type: 'comfy',
      source: newNode.id,
      sourceHandle: NODE_DEFAULT_OUTPUT_ID,
      target: target ?? currentEdge.target,
      targetHandle: targetHandleId ?? currentEdge.targetHandle ?? null,
      animated: false,
    };

    dispatch({
      type: 'graph.setGraph',
      payload: {
        nodes: [...currentNodes, newNode],
        edges: [...remainingEdges, leftEdge, rightEdge],
      },
    });
    setSelectingType(false);
    setMenuOpen(false);
  }, [
    dispatch,
    id,
    labelX,
    labelY,
    source,
    sourceHandleId,
    target,
    targetHandleId,
    t,
  ]);

  return (
    <>
      {isPulsing && (
        <path
          d={edgePath}
          fill="none"
          stroke="#D97757"
          strokeWidth={10}
          strokeOpacity={0.28}
          className="pointer-events-none"
        />
      )}

      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={
          isPulsing || selected
            ? { ...EDGE_STYLE, stroke: '#D97757', strokeWidth: 3 }
            : EDGE_STYLE
        }
      />

      {isPulsing && (
        <path
          d={edgePath}
          fill="none"
          stroke="#F7C2AE"
          strokeWidth={2.5}
          strokeDasharray="8 6"
          data-pulsing="true"
          className="pointer-events-none animate-pulse"
        />
      )}

      <path
        d={edgePath}
        fill="none"
        strokeOpacity={0}
        strokeWidth={20}
        className="react-flow__edge-interaction"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onClick={(event) => {
          if (readOnlyByAi) return;
          event.stopPropagation();
          setSelectingType(false);
          setMenuOpen((prev) => !prev);
        }}
      />

      <EdgeLabelRenderer>
        {!readOnlyByAi && (hovered || menuOpen || selected) && (
          <div
            ref={menuRef}
            className="nodrag nopan absolute"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'all',
            }}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
          >
            {!menuOpen ? (
              <button
                type="button"
                className="h-6 w-6 rounded-full border border-white/20 bg-white/[0.12] text-xs text-white shadow-sm backdrop-blur-3xl hover:border-openfmv-accent/60 hover:bg-openfmv-accent hover:text-[#081014]"
                onClick={(event) => {
                  event.stopPropagation();
                  setSelectingType(false);
                  setMenuOpen(true);
                }}
                aria-label="Open edge menu"
              >
                +
              </button>
            ) : (
              <div className="relative min-w-[132px] rounded-[20px] border border-white/15 bg-white/[0.10] p-1.5 text-xs text-openfmv-text shadow-[0_24px_80px_rgba(0,0,0,0.34)] backdrop-blur-3xl">
                <button
                  type="button"
                  className="block w-full rounded-2xl px-3 py-2 text-left hover:bg-white/[0.08]"
                  onMouseEnter={() => setSelectingType(true)}
                  onClick={(event) => {
                    event.stopPropagation();
                    setSelectingType(true);
                  }}
                >
                  {t('addNode')}
                </button>
                <button
                  type="button"
                  className="block w-full rounded-2xl px-3 py-2 text-left text-red-300 hover:bg-white/[0.08]"
                  onMouseEnter={() => setSelectingType(false)}
                  onClick={(event) => {
                    event.stopPropagation();
                    handleDeleteEdge();
                  }}
                >
                  {t('delete')}
                </button>

                {selectingType && (
                  <div className="absolute left-full top-0 ml-2 min-w-[150px] rounded-[20px] border border-white/15 bg-white/[0.10] p-1.5 text-xs text-openfmv-text shadow-[0_24px_80px_rgba(0,0,0,0.34)] backdrop-blur-3xl">
                    {nodeRegistry.getByPlacement('edgeMenu').map((definition) => (
                      <button
                        key={definition.type}
                        type="button"
                        className="block w-full rounded-2xl px-3 py-2 text-left hover:bg-white/[0.08]"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleInsertNode(definition.type);
                        }}
                      >
                        {t(`nodeTypes.${definition.type}.name`)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
}

