'use client';

import { useTranslations } from 'next-intl';

import { FileText, Plus } from 'lucide-react';

import { NodeType } from '@/app/_core/schema';
import { nodeRegistry } from '@/app/_registry/nodeRegistry';
import { Button } from '../../ui/button';
import { ICON_STROKE_WIDTH } from '../../ui/icons';

export type PendingConnectMenuState =
  | {
      kind: 'connect';
      x: number;
      y: number;
      nodeId: string;
      handleId: string | null;
      handleType: string | null;
    }
  | {
      kind: 'reconnect';
      x: number;
      y: number;
      edgeId: string;
      handleType: string;
    };

interface EmptyCanvasPromptProps {
  onAddNode: (type: NodeType) => void;
  readOnly?: boolean;
}

interface PendingConnectMenuProps {
  menu: PendingConnectMenuState;
  onCreateNode: (type: NodeType) => void;
  onCancel: () => void;
}

export function EmptyCanvasPrompt({ onAddNode, readOnly = false }: EmptyCanvasPromptProps) {
  const t = useTranslations('editor');

  return (
    <div className="pointer-events-none absolute inset-0 z-40 grid place-items-center p-6">
      <div className="pointer-events-auto w-full max-w-[380px] rounded-[12px] border border-white/[0.09] bg-[#18181b]/95 p-6 text-center shadow-[0_12px_32px_rgba(0,0,0,0.42)] backdrop-blur-xl">
        <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#00c1d4]/30 bg-[#00c1d4]/12 text-[#00c1d4]">
          <Plus size={20} strokeWidth={ICON_STROKE_WIDTH} />
        </div>
        <h2 className="text-base font-semibold text-openfmv-text">{t('emptyCanvasTitle')}</h2>
        <p className="mx-auto mt-1.5 max-w-[280px] text-xs leading-5 text-openfmv-sub">{t('emptyCanvasDescription')}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button type="button" disabled={readOnly} onClick={() => onAddNode('start')} size="sm" className="h-8 rounded-[7px] bg-[#00c1d4] px-4 text-xs font-semibold text-[#081014] hover:bg-[#1ad1e3]">
            <Plus size={14} strokeWidth={ICON_STROKE_WIDTH} />
            {t('addStartNode')}
          </Button>
          <Button type="button" disabled={readOnly} variant="outline" size="sm" onClick={() => onAddNode('scene')} className="h-8 rounded-[7px] border-white/[0.09] bg-[#222227] px-3.5 text-xs font-medium text-openfmv-sub hover:border-white/[0.18] hover:text-white">
            <FileText size={14} strokeWidth={ICON_STROKE_WIDTH} />
            {t('nodeTypes.story.name')}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function FileDropOverlay() {
  const t = useTranslations('editor');

  return (
    <div className="pointer-events-none absolute inset-5 z-50 grid place-items-center rounded-[14px] border border-dashed border-[#00c1d4]/55 bg-[#00c1d4]/[0.06] backdrop-blur-sm">
      <div className="rounded-[10px] border border-white/[0.09] bg-[#18181b]/95 px-6 py-4 text-center shadow-[0_12px_32px_rgba(0,0,0,0.42)]">
        <div className="text-sm font-semibold text-white">{t('dropFilesTitle')}</div>
        <div className="mt-1.5 text-xs text-openfmv-muted">{t('dropFilesDescription')}</div>
      </div>
    </div>
  );
}

export function PendingConnectMenu({ menu, onCreateNode, onCancel }: PendingConnectMenuProps) {
  const t = useTranslations('editor');

  return (
    <div
      className="fixed z-50 min-w-[160px] rounded-[10px] border border-white/[0.09] bg-[#18181b]/95 p-1.5 text-xs text-openfmv-text shadow-[0_12px_32px_rgba(0,0,0,0.42)] backdrop-blur-xl"
      style={{ left: menu.x + 8, top: menu.y + 8 }}
    >
      {nodeRegistry.getByPlacement('pendingConnect').map((definition) => (
        <Button
          key={definition.type}
          type="button"
          variant="ghost"
          size="sm"
          className="flex h-8 w-full justify-start rounded-[7px] px-2.5 text-left text-xs font-medium text-openfmv-text hover:bg-white/[0.07] hover:text-white"
          onClick={() => onCreateNode(definition.type)}
        >
          {t(`nodeTypes.${definition.type}.name`)}
        </Button>
      ))}
      <div className="my-1 h-px bg-white/[0.07]" />
      <Button type="button" variant="ghost" size="sm" className="flex h-8 w-full justify-start rounded-[7px] px-2.5 text-left text-xs text-openfmv-muted hover:bg-white/[0.07] hover:text-white" onClick={onCancel}>
        {t('cancel')}
      </Button>
    </div>
  );
}
