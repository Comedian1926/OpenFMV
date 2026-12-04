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
    <div className="absolute left-5 top-1/2 z-50 flex -translate-y-1/2 items-start gap-3">
      <div className="flex flex-col items-center rounded-full border border-white/10 bg-white/[0.08] p-1.5 shadow-[0_24px_80px_rgba(0,0,0,0.42)] backdrop-blur-3xl">
        <button
          type="button"
          disabled={readOnly}
          onClick={() => setShowAddMenu(!showAddMenu)}
          className={`relative flex h-12 w-12 items-center justify-center rounded-full transition-all duration-300 disabled:cursor-not-allowed disabled:opacity-40 ${showAddMenu ? 'bg-white/[0.16] text-white' : 'bg-white text-[#111] hover:scale-105'}`}
          title={t('addNode')}
          aria-label={t('addNode')}
        >
          {showAddMenu ? <X size={22} strokeWidth={ICON_STROKE_WIDTH} /> : <Plus size={24} strokeWidth={ICON_STROKE_WIDTH} />}
          <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-openfmv-accent" />
        </button>
        <div className="my-2 h-px w-8 bg-white/10" />
        <button type="button" onClick={onOpenAssets} className="flex h-11 w-11 items-center justify-center rounded-full text-openfmv-sub transition hover:bg-white/[0.10] hover:text-white" title={assetsT('title')} aria-label={assetsT('title')}>
          <FolderOpen size={20} strokeWidth={ICON_STROKE_WIDTH} />
        </button>
        <button type="button" onClick={() => onToolModeChange(toolMode === 'hand' ? 'select' : 'hand')} className={`flex h-11 w-11 items-center justify-center rounded-full transition ${toolMode === 'select' ? 'bg-white/[0.12] text-white' : 'text-openfmv-sub hover:bg-white/[0.10] hover:text-white'}`} title={t('selectTool')} aria-label={t('selectTool')}>
          <MousePointer2 size={20} strokeWidth={ICON_STROKE_WIDTH} />
        </button>
        <button type="button" disabled={readOnly} onClick={onLayout} className="flex h-11 w-11 items-center justify-center rounded-full text-openfmv-sub transition hover:bg-white/[0.10] hover:text-white disabled:cursor-not-allowed disabled:opacity-40" title={t('autoLayout')} aria-label={t('autoLayout')}>
          <LayoutList size={20} strokeWidth={ICON_STROKE_WIDTH} />
        </button>
      </div>

      {showAddMenu && !readOnly && (
        <div className="min-w-[286px] overflow-hidden rounded-[18px] border border-white/10 bg-[#1f2024]/92 p-3 text-openfmv-text shadow-[0_24px_90px_rgba(0,0,0,0.52)] backdrop-blur-3xl">
          <div className="border-b border-white/15 px-4 py-3">
            <div className="text-xs font-semibold text-openfmv-muted">{t('addNode')}</div>
          </div>

          <div className="flex flex-col gap-2 p-1 pt-3">
            {nodeRegistry.getByPlacement('toolbar').map((definition) => {
              const Icon = definition.icon;
              return (
                <button key={definition.type} type="button" onClick={() => handleAdd(definition.type)} className="group flex items-center gap-3 rounded-[15px] px-3 py-3 text-left transition-colors hover:bg-white/[0.075]">
                  <div className={`rounded-[12px] border border-white/10 p-2 transition-colors ${definition.iconColorClass} group-hover:border-white/20`}>
                    <Icon size={18} strokeWidth={ICON_STROKE_WIDTH} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-openfmv-text group-hover:text-white">{t(`nodeTypes.${definition.type}.name`)}</div>
                    <div className="mt-0.5 truncate text-xs text-openfmv-muted group-hover:text-openfmv-sub">{t(`nodeTypes.${definition.type}.description`)}</div>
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


