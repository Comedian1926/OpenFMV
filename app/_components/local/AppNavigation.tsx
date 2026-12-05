'use client';

import React from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';

import { Minus, Settings, Sparkles, Square, X } from 'lucide-react';

import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import { getLocalizedPath } from '@/app/_utils/localePaths';

interface AppNavigationProps {
  chatOpen?: boolean;
  compact?: boolean;
  onOpenSettings?: () => void;
  onToggleChat?: () => void;
}

export default function AppNavigation({
  chatOpen = false,
  compact = false,
  onOpenSettings,
  onToggleChat,
}: AppNavigationProps) {
  const locale = useLocale();
  const t = useTranslations('navigation');
  const settingsT = useTranslations('settings');

  return (
    <header
      className={`relative z-[100] flex shrink-0 items-center justify-between border-b border-white/[0.05] bg-[#171719] [-webkit-app-region:drag] ${
        compact ? 'h-10 px-3' : 'h-11 px-4'
      }`}
    >
      <Link
        href={getLocalizedPath(locale, '/projects')}
        className="flex min-w-0 items-center gap-2.5 text-white/90 transition hover:text-white [-webkit-app-region:no-drag]"
      >
        <img
          src="/logo.png"
          alt="OpenFMV"
          className="h-6 w-6 shrink-0 rounded-[6px] object-cover"
        />
        <span className="truncate text-[13px] font-semibold text-white/90">OpenFMV</span>
      </Link>

      <div className="flex min-w-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
        <button
          type="button"
          onClick={onToggleChat}
          aria-pressed={chatOpen}
          data-testid="nav-ask-ai"
          className={`inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-medium transition ${
            chatOpen
              ? 'bg-white/[0.14] text-white'
              : 'bg-white/[0.07] text-white/85 hover:bg-white/[0.12] hover:text-white'
          }`}
          title={t('askAi')}
        >
          <Sparkles size={14} strokeWidth={ICON_STROKE_WIDTH} className="text-[#00c1d4]" />
          <span>{t('askAi')}</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex h-7 w-7 items-center justify-center rounded-[7px] text-white/75 transition hover:bg-white/[0.08] hover:text-white"
          title={settingsT('open')}
          aria-label={settingsT('open')}
        >
          <Settings size={15} strokeWidth={ICON_STROKE_WIDTH} />
        </button>

        <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-white/12" />

        <button
          type="button"
          onClick={() => void window.openfmv?.minimizeWindow?.()}
          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-white/75 transition hover:bg-white/[0.08] hover:text-white"
          title={t('minimize')}
        >
          <Minus size={15} strokeWidth={ICON_STROKE_WIDTH} />
        </button>
        <button
          type="button"
          onClick={() => void window.openfmv?.toggleMaximizeWindow?.()}
          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-white/75 transition hover:bg-white/[0.08] hover:text-white"
          title={t('maximize')}
        >
          <Square size={12} strokeWidth={ICON_STROKE_WIDTH} />
        </button>
        <button
          type="button"
          onClick={() => void window.openfmv?.closeWindow?.()}
          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-white/75 transition hover:bg-red-500 hover:text-white"
          title={t('close')}
        >
          <X size={15} strokeWidth={ICON_STROKE_WIDTH} />
        </button>
      </div>
    </header>
  );
}
