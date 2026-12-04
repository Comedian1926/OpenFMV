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
      <div className="pointer-events-auto w-full max-w-[420px] rounded-[28px] border border-white/14 bg-[#18181b]/88 p-7 text-center shadow-[0_26px_90px_rgba(0,0,0,0.48)] backdrop-blur-3xl">
        <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full border border-openfmv-accent/35 bg-openfmv-accent/10 text-openfmv-accent shadow-[0_12px_36px_rgba(0,193,212,0.18)]">
          <Plus size={22} strokeWidth={ICON_STROKE_WIDTH} />
        </div>
        <h2 className="text-xl font-semibold text-openfmv-text">{t('emptyCanvasTitle')}</h2>
        <p className="mx-auto mt-2 max-w-[300px] text-sm leading-6 text-openfmv-sub">{t('emptyCanvasDescription')}</p>
        <div className="mt-6">
          <Button type="button" disabled={readOnly} onClick={() => onAddNode('start')} size="pill" className="h-12 bg-openfmv-accent px-7 text-base font-semibold text-[#081014] shadow-[0_14px_40px_rgba(0,193,212,0.22)] hover:bg-openfmv-accent-hover">
            <Plus size={16} strokeWidth={ICON_STROKE_WIDTH} />
            {t('addStartNode')}
          </Button>
        </div>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button type="button" disabled={readOnly} variant="glass" size="sm" onClick={() => onAddNode('scene')}>
            <FileText size={15} strokeWidth={ICON_STROKE_WIDTH} />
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
    <div className="pointer-events-none absolute inset-6 z-50 grid place-items-center rounded-[34px] border border-dashed border-openfmv-accent/55 bg-openfmv-accent/[0.08] shadow-[inset_0_0_80px_rgba(0,193,212,0.12)] backdrop-blur-sm">
      <div className="rounded-[28px] border border-white/15 bg-black/45 px-7 py-5 text-center shadow-[0_24px_80px_rgba(0,0,0,0.34)] backdrop-blur-3xl">
        <div className="text-base font-semibold text-white">{t('dropFilesTitle')}</div>
        <div className="mt-2 text-sm text-openfmv-muted">{t('dropFilesDescription')}</div>
      </div>
    </div>
  );
}

export function PendingConnectMenu({ menu, onCreateNode, onCancel }: PendingConnectMenuProps) {
  const t = useTranslations('editor');

  return (
    <div
      className="fixed z-50 min-w-[160px] rounded-2xl border border-white/15 bg-white/[0.10] p-1.5 text-xs text-openfmv-text shadow-[0_24px_80px_rgba(0,0,0,0.34)] backdrop-blur-3xl"
      style={{ left: menu.x + 8, top: menu.y + 8 }}
    >
      {nodeRegistry.getByPlacement('pendingConnect').map((definition) => (
        <Button
          key={definition.type}
          type="button"
          variant="ghost"
          className="block h-auto w-full justify-start rounded-xl px-3 py-2 text-left hover:bg-white/[0.08]"
          onClick={() => onCreateNode(definition.type)}
        >
          {t(`nodeTypes.${definition.type}.name`)}
        </Button>
      ))}
      <Button type="button" variant="ghost" className="mt-1 block h-auto w-full justify-start rounded-xl px-3 py-2 text-left text-openfmv-sub hover:bg-white/[0.08]" onClick={onCancel}>
        {t('cancel')}
      </Button>
    </div>
  );
}
