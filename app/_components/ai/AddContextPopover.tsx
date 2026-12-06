'use client';

import React from 'react';
import { useTranslations } from 'next-intl';

import { AtSign, Paperclip } from 'lucide-react';

export interface AddContextPopoverProps {
  open: boolean;
  onSelectFiles: () => void;
  onSelectMentions: () => void;
  className?: string;
}

export const AddContextPopover: React.FC<AddContextPopoverProps> = ({
  open,
  onSelectFiles,
  onSelectMentions,
  className = '',
}) => {
  const t = useTranslations('ai');

  if (!open) return null;

  return (
    <div
      role="menu"
      data-testid="ai-add-context-menu"
      aria-label={t('addContextTitle')}
      onMouseDown={(event) => event.preventDefault()}
      className={`absolute bottom-full left-0 z-50 mb-2 min-w-[196px] overflow-hidden rounded-[12px] border border-white/[0.11] bg-[#1e1e1c] p-1.5 shadow-[0_18px_52px_rgba(0,0,0,0.62)] ${className}`}
    >
      <div className="px-2.5 pb-1.5 pt-1 text-[11px] font-medium text-[#87867f]">
        {t('addContextTitle')}
      </div>

      <button
        type="button"
        role="menuitem"
        data-testid="ai-context-files"
        onClick={onSelectFiles}
        className="flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[13px] font-medium text-[#ecebe6] transition hover:bg-white/[0.06] hover:text-white"
      >
        <Paperclip size={15} strokeWidth={1.85} className="shrink-0 text-[#c2c0b6]" />
        <span>{t('contextFiles')}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="ai-context-mentions"
        onClick={onSelectMentions}
        className="flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[13px] font-medium text-[#ecebe6] transition hover:bg-white/[0.06] hover:text-white"
      >
        <AtSign size={15} strokeWidth={1.85} className="shrink-0 text-[#c2c0b6]" />
        <span>{t('contextMentions')}</span>
      </button>
    </div>
  );
};
