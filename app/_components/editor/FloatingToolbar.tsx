'use client';

import React, { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

import { FolderOpen, LayoutList, MousePointer2, Plus, X } from 'lucide-react';

import { NodeType } from '@/app/_core/schema';
import { nodeRegistry } from '@/app/_registry/nodeRegistry';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';

interface FloatingToolbarProps {
  onAddNode: (type: NodeType) => void;
  onLayout: () => void;
  toolMode: 'hand' | 'select';
  onToolModeChange: (mode: 'hand' | 'select') => void;
  onOpenAssets: () => void;
  readOnly?: boolean;
}

export default function FloatingToolbar({
  onAddNode,
  onLayout,
  toolMode,
  onToolModeChange,
  onOpenAssets,
  readOnly = false,
}: FloatingToolbarProps) {
  const t = useTranslations('editor');
  const assetsT = useTranslations('assets');
  const [showAddMenu, setShowAddMenu] = useState(false);

  useEffect(() => {
    if (readOnly && showAddMenu) {
      setShowAddMenu(false);
    }
  }, [readOnly, showAddMenu]);

  const handleAdd = (type: NodeType) => {
    if (readOnly) return;
    onAddNode(type);
    setShowAddMenu(false);
  };

  return (
    <div className="absolute left-4 top-1/2 z-50 flex -translate-y-1/2 items-start gap-2.5">
      <div className="flex flex-col items-center gap-1 rounded-[10px] border border-white/[0.09] bg-[#18181b]/95 p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.42)] backdrop-blur-xl">
        <button
          type="button"
          disabled={readOnly}
          onClick={() => setShowAddMenu(!showAddMenu)}
          className={`flex h-8 w-8 items-center justify-center rounded-[7px] transition disabled:cursor-not-allowed disabled:opacity-40 ${
            showAddMenu
              ? 'border border-white/[0.12] bg-[#222227] text-white'
              : 'bg-[#f08c3a] text-[#17100a] hover:bg-[#f59e52]'
          }`}
          title={t('addNode')}
          aria-label={t('addNode')}
        >
          {showAddMenu ? <X size={16} strokeWidth={ICON_STROKE_WIDTH} /> : <Plus size={17} strokeWidth={ICON_STROKE_WIDTH} />}
        </button>
        <div className="my-1 h-px w-6 bg-white/[0.08]" />
        <button
          type="button"
          onClick={onOpenAssets}
          className="flex h-8 w-8 items-center justify-center rounded-[7px] text-openfmv-sub transition hover:bg-white/[0.06] hover:text-white"
          title={assetsT('title')}
          aria-label={assetsT('title')}
        >
          <FolderOpen size={16} strokeWidth={ICON_STROKE_WIDTH} />
        </button>
        <button
          type="button"
          onClick={() => onToolModeChange(toolMode === 'hand' ? 'select' : 'hand')}
          className={`flex h-8 w-8 items-center justify-center rounded-[7px] transition ${
            toolMode === 'select'
              ? 'border border-[#f08c3a]/35 bg-[#f08c3a]/14 text-[#f08c3a]'
              : 'text-openfmv-sub hover:bg-white/[0.06] hover:text-white'
          }`}
          title={t('selectTool')}
          aria-label={t('selectTool')}
        >
          <MousePointer2 size={16} strokeWidth={ICON_STROKE_WIDTH} />
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={onLayout}
          className="flex h-8 w-8 items-center justify-center rounded-[7px] text-openfmv-sub transition hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          title={t('autoLayout')}
          aria-label={t('autoLayout')}
        >
          <LayoutList size={16} strokeWidth={ICON_STROKE_WIDTH} />
        </button>
      </div>

      {showAddMenu && !readOnly && (
        <div className="min-w-[260px] overflow-hidden rounded-[10px] border border-white/[0.09] bg-[#18181b]/95 p-2 text-openfmv-text shadow-[0_12px_32px_rgba(0,0,0,0.42)] backdrop-blur-xl">
          <div className="border-b border-white/[0.07] px-2.5 pb-2 pt-1">
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-openfmv-muted">{t('addNode')}</div>
          </div>

          <div className="flex flex-col gap-1 pt-2">
            {nodeRegistry.getByPlacement('toolbar').map((definition) => {
              const Icon = definition.icon;
              return (
                <button
                  key={definition.type}
                  type="button"
                  onClick={() => handleAdd(definition.type)}
                  className="group flex items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06]"
                >
                  <div className={`grid h-8 w-8 shrink-0 place-items-center rounded-[7px] border border-white/[0.08] bg-[#222227] text-openfmv-sub transition-colors group-hover:border-[#f08c3a]/40 group-hover:text-[#f08c3a]`}>
                    <Icon size={15} strokeWidth={ICON_STROKE_WIDTH} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-openfmv-text group-hover:text-white">{t(`nodeTypes.${definition.type}.name`)}</div>
                    <div className="mt-0.5 truncate text-[11px] text-openfmv-muted group-hover:text-openfmv-sub">{t(`nodeTypes.${definition.type}.description`)}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}


