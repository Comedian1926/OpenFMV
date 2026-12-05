'use client';

import React, { memo } from 'react';
import { useTranslations } from 'next-intl';

import { useProjectStore } from '@/app/_core/store';

const AgentWorkspaceAuraImpl: React.FC = () => {
  const t = useTranslations('ai');
  const readOnlyByAi = useProjectStore((state) => state.readOnlyByAi);

  if (!readOnlyByAi) {
    return null;
  }

  return (
    <div
      data-testid="ai-workspace-aura"
      aria-live="polite"
      style={{ right: 'var(--openfmv-chat-dock-offset, 0px)' }}
      className="pointer-events-none absolute bottom-0 left-0 top-12 z-[45] overflow-hidden animate-in fade-in duration-300"
    >
      <div className="openfmv-workspace-aura-glow" />

      <div
        role="status"
        data-testid="ai-creating-pill"
        className="absolute left-1/2 top-4 flex min-h-[44px] -translate-x-1/2 items-center gap-3 rounded-full border border-[#eb9576]/40 bg-[#171615]/90 px-6 py-2.5 text-[14px] font-semibold tracking-[0.02em] text-[#f5f4ef] shadow-[0_16px_44px_rgba(0,0,0,0.58),0_0_36px_rgba(217,119,87,0.28),inset_0_1px_0_rgba(255,255,255,0.10)] backdrop-blur-2xl"
      >
        <span className="relative grid h-6 w-6 shrink-0 place-items-center rounded-full border border-[#d97757]/35 bg-[#d97757]/15">
          <span className="absolute inline-flex h-3.5 w-3.5 animate-ping rounded-full bg-[#eb9a7e] opacity-70" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#d97757]" />
        </span>
        <span className="openfmv-shimmer-text">{t('agentCreating')}</span>
      </div>
    </div>
  );
};

export const AgentWorkspaceAura = memo(AgentWorkspaceAuraImpl);
export default AgentWorkspaceAura;
