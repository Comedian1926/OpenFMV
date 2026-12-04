import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import { Handle, HandleProps, useNodeId } from '@xyflow/react';
import { ChevronRight } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { NODE_DEFAULT_OUTPUT_ID } from '@/app/_core/rules';
import type { NodeType } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import { nodeRegistry } from '@/app/_registry/nodeRegistry';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import { createEditorNode } from '../editor/canvas/nodeFactory';

interface CustomHandleProps extends HandleProps {
  className?: string;
}

export const CustomHandle = ({ className, ...props }: CustomHandleProps) => {
  const t = useTranslations('editor');
  const isTarget = props.type === 'target';
  const nodeId = useNodeId();
  const { dispatch, readOnlyByAi } = useProjectStore(
    useShallow((state) => ({
      dispatch: state.dispatch,
      readOnlyByAi: state.readOnlyByAi,
    }))
  );

  const [showMenu, setShowMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (readOnlyByAi && showMenu) {
      setShowMenu(false);
    }
  }, [readOnlyByAi, showMenu]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setShowMenu(false);
      }
    };

    if (showMenu) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showMenu]);

  const handleAddNode = useCallback((type: NodeType) => {
    const state = useProjectStore.getState();
    if (!nodeId || state.readOnlyByAi || !state.project) return;

    const currentNodes = state.project.graphData.nodes;
    const sourceNode = currentNodes.find((node) => node.id === nodeId);
    if (!sourceNode) return;

    const spacingX = 350;
    const newPosition = {
      x: sourceNode.position.x + spacingX,
      y: sourceNode.position.y,
    };

    const newNode = createEditorNode(type, newPosition, currentNodes, {
      startLabel: t('startNode'),
      endLabel: t('endNode'),
      sceneTitlePrefix: t('storyTitlePrefix'),
    });

    dispatch({
      type: 'graph.addNodeAndConnect',
      payload: {
        node: newNode,
        connection: {
          source: nodeId,
          sourceHandle: props.id ?? NODE_DEFAULT_OUTPUT_ID,
          target: newNode.id,
          targetHandle: null,
          type: 'comfy',
        },
      },
    });

    setShowMenu(false);
  }, [dispatch, nodeId, props.id, t]);

  const handleClick = (event: React.MouseEvent) => {
    if (isTarget || readOnlyByAi) return;

    if (typeof props.isConnectable === 'number') {
      const edges = useProjectStore.getState().project?.graphData.edges ?? [];
      const connectedEdges = edges.filter(
        (edge) => edge.source === nodeId && (edge.sourceHandle ?? null) === (props.id ?? null)
      );
      if (connectedEdges.length >= props.isConnectable) {
        return;
      }
    }

    event.stopPropagation();
    setShowMenu(!showMenu);
  };

  if (isTarget) {
    return (
      <Handle
        {...props}
        isConnectable={!readOnlyByAi}
        isConnectableEnd={!readOnlyByAi}
        className="!w-3 !h-3 !bg-transparent !border-none !min-w-0 !min-h-0 !cursor-default"
      >
        <div
          className={`
            h-3.5 w-3.5 rounded-full border-2 border-white/24
            bg-[#1f1f1f] shadow-[0_0_0_3px_rgba(0,0,0,0.22)]
            !cursor-default transition-colors hover:border-openfmv-accent hover:bg-openfmv-accent
            ${className || ''}
          `.trim().replace(/\s+/g, ' ')}
        />
      </Handle>
    );
  }

  return (
    <div className="relative">
      <Handle
        {...props}
        isConnectable={readOnlyByAi ? false : props.isConnectable}
        onClick={handleClick}
        className="!w-6 !h-6 !bg-transparent !border-none !min-w-0 !min-h-0 !cursor-default flex items-center justify-center z-50"
      >
        <div
          className={`
            h-6 w-6 rounded-full border-2 border-white/24 bg-[#1f1f1f]
            flex items-center justify-center
            shadow-[0_0_0_3px_rgba(0,0,0,0.22)] !cursor-default transition-colors hover:border-openfmv-accent group
            ${className || ''}
          `.trim().replace(/\s+/g, ' ')}
        >
          <ChevronRight size={14} strokeWidth={2} className="text-openfmv-text-secondary group-hover:text-openfmv-accent ml-0.5 transition-colors" />
        </div>
      </Handle>

      {showMenu && !readOnlyByAi && (
        <div
          ref={menuRef}
          className="absolute top-0 left-8 z-[100] bg-white/[0.12] backdrop-blur-3xl border border-white/15 rounded-[20px] shadow-[0_24px_80px_rgba(0,0,0,0.34)] p-1.5 flex flex-col gap-1 min-w-[140px] animate-in fade-in zoom-in-95 duration-100"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="px-2 py-1.5 text-[10px] font-medium text-openfmv-muted uppercase tracking-wider">
            {t('addNextNode')}
          </div>

          {nodeRegistry.getByPlacement('quickAdd').map((definition) => {
            const Icon = definition.icon;
            return (
              <button
                key={definition.type}
                type="button"
                onClick={() => handleAddNode(definition.type)}
                className="flex items-center gap-2 px-2 py-1.5 text-sm text-openfmv-text hover:bg-white/[0.08] hover:text-openfmv-accent rounded transition-colors text-left"
              >
                <Icon size={14} strokeWidth={ICON_STROKE_WIDTH} />
                <span>{t(`nodeTypes.${definition.type}.name`)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

