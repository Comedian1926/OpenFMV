'use client';

import React, { memo, PropsWithChildren, useState } from 'react';
import { useTranslations } from 'next-intl';

import { ChevronRight } from 'lucide-react';

export interface AssistantReasoningGroupProps extends PropsWithChildren {
  isRunning: boolean;
}

const AssistantReasoningGroupImpl: React.FC<AssistantReasoningGroupProps> = ({
  isRunning,
  children,
}) => {
  const t = useTranslations('ai');
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = userExpanded ?? isRunning;

  return (
    <div data-testid="ai-reasoning-group" className="my-0.5">
      <button
        type="button"
        onClick={() => setUserExpanded((prev) => !(prev ?? isRunning))}
        aria-expanded={expanded}
        className="group/reason inline-flex items-center gap-1 py-0.5 text-left text-[12.5px] font-medium text-white/45 transition hover:text-white/80"
      >
        <span className={isRunning ? 'openfmv-shimmer-text' : ''}>
          {isRunning ? t('thinkingRunning') : t('thinking')}
        </span>
        <ChevronRight
          size={13}
          strokeWidth={1.75}
          className={`shrink-0 text-white/35 transition-transform group-hover/reason:text-white/70 ${
            expanded ? 'rotate-90' : ''
          }`}
        />
      </button>
      {expanded && (
        <div className="ml-1 mt-1 border-l border-white/[0.10] pl-3 text-[12.5px] leading-relaxed text-white/50">
          {children}
        </div>
      )}
    </div>
  );
};

export const AssistantReasoningGroup = memo(AssistantReasoningGroupImpl);

export interface AssistantReasoningTextProps {
  text: string;
}

const AssistantReasoningTextImpl: React.FC<AssistantReasoningTextProps> = ({ text }) => {
  if (!text) return null;
  return <div className="whitespace-pre-wrap break-words">{text}</div>;
};

export const AssistantReasoningText = memo(AssistantReasoningTextImpl);
