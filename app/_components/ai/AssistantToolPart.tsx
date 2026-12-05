'use client';

import React, { memo, PropsWithChildren, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';

import {
  AlertCircle,
  Check,
  ChevronRight,
  Loader2,
} from 'lucide-react';

import type { ToolPartArtifact } from './useOpenFMVChatRuntime';

export interface AssistantToolGroupProps extends PropsWithChildren {
  total: number;
  completed: number;
  isRunning: boolean;
}

const AssistantToolGroupImpl: React.FC<AssistantToolGroupProps> = ({
  total,
  completed,
  isRunning,
  children,
}) => {
  const t = useTranslations('ai');
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);

  if (total <= 1) {
    return <div className="my-0.5 flex flex-col gap-0.5">{children}</div>;
  }

  const expanded = userExpanded ?? isRunning;

  return (
    <div data-testid="ai-tool-group" className="my-1">
      <button
        type="button"
        onClick={() => setUserExpanded((prev) => !(prev ?? isRunning))}
        aria-expanded={expanded}
        className="group/steps inline-flex items-center gap-1.5 py-0.5 text-left text-[12.5px] font-medium text-white/50 transition hover:text-white/85"
      >
        {isRunning ? (
          <Loader2 size={12} strokeWidth={2} className="shrink-0 animate-spin text-[#d97757]" />
        ) : (
          <Check size={12} strokeWidth={2} className="shrink-0 text-white/40" />
        )}
        <span className={isRunning ? 'openfmv-shimmer-text' : ''}>
          {isRunning
            ? t('toolStepsRunning', { completed, total })
            : t('toolStepsCompleted', { count: total })}
        </span>
        <ChevronRight
          size={13}
          strokeWidth={1.75}
          className={`shrink-0 text-white/35 transition-transform group-hover/steps:text-white/70 ${
            expanded ? 'rotate-90' : ''
          }`}
        />
      </button>

      {expanded && (
        <div className="ml-1.5 mt-1 flex flex-col gap-0.5 border-l border-white/[0.08] pl-2.5">
          {children}
        </div>
      )}
    </div>
  );
};

export const AssistantToolGroup = memo(AssistantToolGroupImpl);

export interface AssistantToolPartProps {
  toolName: string;
  args?: Record<string, unknown>;
  argsText?: string;
  result?: unknown;
  isError?: boolean;
  artifact?: unknown;
  statusType: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const buildInlinePreview = (
  args: Record<string, unknown> | undefined,
  artifact: ToolPartArtifact | null
): string | null => {
  if (artifact?.summary) {
    return artifact.summary;
  }
  if (!args) return null;

  if (typeof args.title === 'string' && args.title.trim()) {
    return args.title.trim();
  }
  if (typeof args.label === 'string' && args.label.trim()) {
    const mode = typeof args.mode === 'string' && args.mode.trim() ? ` (${args.mode.trim()})` : '';
    return `${args.label.trim()}${mode}`;
  }
  if (typeof args.source === 'string' && typeof args.target === 'string') {
    return `${args.source} → ${args.target}`;
  }
  if (typeof args.nodeId === 'string' && args.nodeId.trim()) {
    return args.nodeId.trim();
  }
  if (typeof args.filePath === 'string' && args.filePath.trim()) {
    return args.filePath.trim();
  }
  if (typeof args.command === 'string' && args.command.trim()) {
    return args.command.trim();
  }
  if (typeof args.description === 'string' && args.description.trim()) {
    return args.description.trim();
  }
  if (typeof args.name === 'string' && args.name.trim()) {
    return args.name.trim();
  }
  return null;
};

const formatJsonBlock = (value: unknown): string => {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
};

const AssistantToolPartImpl: React.FC<AssistantToolPartProps> = ({
  toolName,
  args,
  argsText,
  result,
  isError,
  artifact,
  statusType,
}) => {
  const t = useTranslations('ai');
  const [expanded, setExpanded] = useState(false);

  const parsedArtifact = useMemo<ToolPartArtifact | null>(() => {
    if (!isRecord(artifact)) return null;
    return {
      summary: typeof artifact.summary === 'string' ? artifact.summary : undefined,
      detailType: typeof artifact.detailType === 'string' ? artifact.detailType : undefined,
      error: typeof artifact.error === 'string' ? artifact.error : undefined,
    };
  }, [artifact]);

  const isToolRunning = result === undefined && statusType === 'running';
  const isToolFailed = Boolean(isError) || statusType === 'incomplete';
  const preview = useMemo(() => buildInlinePreview(args, parsedArtifact), [args, parsedArtifact]);
  const hasArgs = Boolean(args && Object.keys(args).length > 0) || Boolean(argsText && argsText !== '{}');
  const hasResult = result !== undefined && !(isRecord(result) && Object.keys(result).length === 1 && result.ok === true);
  const canExpand = hasArgs || hasResult || Boolean(parsedArtifact?.error);

  return (
    <div data-testid="ai-tool-event" className="text-xs">
      <button
        type="button"
        disabled={!canExpand}
        onClick={() => {
          if (canExpand) setExpanded((prev) => !prev);
        }}
        className={`group/tool flex w-full items-center gap-2 rounded-[6px] px-1.5 py-1 text-left transition ${
          isToolFailed
            ? 'bg-rose-500/[0.08] text-rose-200 hover:bg-rose-500/[0.12]'
            : 'text-white/60 hover:bg-white/[0.04] hover:text-white/85 disabled:hover:bg-transparent'
        }`}
      >
        {isToolRunning ? (
          <Loader2 size={12} strokeWidth={2} className="shrink-0 animate-spin text-[#d97757]" />
        ) : isToolFailed ? (
          <AlertCircle size={12} strokeWidth={2} className="shrink-0 text-rose-400" />
        ) : (
          <Check size={12} strokeWidth={2} className="shrink-0 text-white/35" />
        )}
        <span className={`truncate font-mono text-[11.5px] ${isToolRunning ? 'text-[#f3c5b4]' : ''}`}>
          {toolName}
        </span>
        {preview && (
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/38">
            {preview}
          </span>
        )}
        {canExpand && (
          <ChevronRight
            size={12}
            strokeWidth={1.75}
            className={`ml-auto shrink-0 text-white/30 opacity-0 transition group-hover/tool:opacity-100 ${
              expanded ? 'rotate-90 opacity-100' : ''
            }`}
          />
        )}
      </button>

      {expanded && canExpand && (
        <div className="mb-1.5 mt-1 space-y-2 rounded-[8px] border border-white/[0.06] bg-[#1a1a18] p-2.5 text-[11px]">
          {hasArgs && (
            <div>
              <div className="mb-1 font-medium text-white/45">{t('toolArgs')}</div>
              <pre className="nodrag nowheel max-h-40 overflow-auto rounded-[6px] bg-black/30 p-2 font-mono text-[11px] leading-4 text-white/75">
                {formatJsonBlock(args && Object.keys(args).length > 0 ? args : argsText)}
              </pre>
            </div>
          )}
          {(hasResult || parsedArtifact?.error) && (
            <div>
              <div className="mb-1 font-medium text-white/45">{t('toolResult')}</div>
              <pre className="nodrag nowheel max-h-48 overflow-auto rounded-[6px] bg-black/30 p-2 font-mono text-[11px] leading-4 text-white/75">
                {formatJsonBlock(hasResult ? result : parsedArtifact?.error)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const AssistantToolPart = memo(AssistantToolPartImpl);
