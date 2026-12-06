'use client';

import React, { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';

import { AtSign, Settings2 } from 'lucide-react';

import { PluginAppIcon } from './PluginBrandIcon';
import type { PluginMentionOption } from './pluginMentions';

export interface PluginMentionPopoverProps {
  open: boolean;
  items: PluginMentionOption[];
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onSelect: (plugin: PluginMentionOption) => void;
  onOpenSettings?: () => void;
  className?: string;
}

export const PluginMentionPopover: React.FC<PluginMentionPopoverProps> = ({
  open,
  items,
  activeIndex,
  onActiveIndexChange,
  onSelect,
  onOpenSettings,
  className = '',
}) => {
  const t = useTranslations('ai');
  const settingsT = useTranslations('settings');
  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    activeRowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) return null;

  return (
    <div
      role="listbox"
      data-testid="ai-mention-popover"
      aria-label={t('mentionMenuTitle')}
      onMouseDown={(event) => event.preventDefault()}
      className={`absolute bottom-full left-0 z-50 mb-2 w-full max-w-[340px] overflow-hidden rounded-[12px] border border-white/[0.11] bg-[#1e1e1c] shadow-[0_18px_52px_rgba(0,0,0,0.62)] ${className}`}
    >
      <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-[#c2c0b6]">
          <AtSign size={12} strokeWidth={2} className="text-[#d97757]" />
          <span>{t('mentionMenuTitle')}</span>
        </span>
        <span className="font-mono text-[10px] text-white/35">↑↓ · Enter · Esc</span>
      </div>

      <div className="max-h-60 overflow-y-auto p-1">
        {items.length > 0 ? (
          items.map((item, index) => {
            const isActive = index === activeIndex;
            const statusText = item.enabled && item.ready
              ? t('mentionStatusEnabled')
              : item.ready
                ? t('mentionStatusReady')
                : t('mentionStatusSetup');
            const statusClass = item.enabled && item.ready
              ? 'border-emerald-500/30 bg-emerald-500/12 text-emerald-300'
              : item.ready
                ? 'border-[#d97757]/35 bg-[#d97757]/12 text-[#eb9f85]'
                : 'border-white/[0.08] bg-white/[0.04] text-white/45';

            return (
              <button
                key={item.id}
                ref={isActive ? activeRowRef : null}
                type="button"
                role="option"
                aria-selected={isActive}
                data-testid={`ai-mention-option-${item.id}`}
                onMouseEnter={() => onActiveIndexChange(index)}
                onClick={() => onSelect(item)}
                className={`flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition ${
                  isActive
                    ? 'bg-[#d97757]/14 text-[#faf9f5]'
                    : 'text-[#e5e4de] hover:bg-white/[0.05]'
                }`}
              >
                <PluginAppIcon pluginId={item.id} label={item.shortName} size="sm" />

                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[12.5px] font-medium text-[#faf9f5]">
                      {item.shortName}
                    </span>
                    <span className="truncate font-mono text-[10.5px] text-[#eb9f85]/85">
                      @{item.id}
                    </span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-white/45">
                    {item.kind === 'cli-skill' ? (
                      <span>{settingsT('cliSkillMode')}</span>
                    ) : (
                      <span>MCP</span>
                    )}
                    <span>·</span>
                    <span>
                      {item.types
                        .map((mediaType) => settingsT(`providerFilter.${mediaType}`))
                        .join(' / ')}
                    </span>
                  </span>
                </span>

                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusClass}`}
                >
                  {statusText}
                </span>
              </button>
            );
          })
        ) : (
          <div className="px-3 py-4 text-center text-xs text-white/45">
            {t('mentionNoMatches')}
          </div>
        )}
      </div>

      {onOpenSettings && (
        <div className="border-t border-white/[0.07] p-1">
          <button
            type="button"
            data-testid="ai-mention-manage-plugins"
            onClick={onOpenSettings}
            className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-xs text-white/60 transition hover:bg-white/[0.06] hover:text-white"
          >
            <Settings2 size={13} strokeWidth={1.75} className="shrink-0" />
            <span className="truncate">{t('mentionManagePlugins')}</span>
          </button>
        </div>
      )}
    </div>
  );
};
