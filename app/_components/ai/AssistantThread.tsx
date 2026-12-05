'use client';

import React, { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import {
  ActionBarPrimitive,
  ComposerPrimitive,
  groupPartByType,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
} from '@assistant-ui/react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  Settings2,
  Sparkles,
  Undo2,
} from 'lucide-react';

import { AssistantMarkdownText } from './AssistantMarkdownText';
import { AssistantReasoningGroup, AssistantReasoningText } from './AssistantReasoningPart';
import { AssistantToolGroup, AssistantToolPart } from './AssistantToolPart';
import type { DaemonConnectionState, SelectableModelOption } from './paseoSettings';
import { PaseoProviderIcon } from './ProviderIcon';

export interface AssistantThreadProps {
  projectOpen: boolean;
  bridgeAvailable: boolean;
  isScriptedBackend: boolean;
  daemonState: DaemonConnectionState;
  selectableModels: SelectableModelOption[];
  selectedModel: string;
  hasAiCheckpoint: boolean;
  isRunning: boolean;
  sessionActive: boolean;
  onSelectModel: (value: string) => void;
  onOpenSettings?: () => void;
  onRetryProbe: () => void;
  onStop: () => void;
  onRevertTurn: () => void;
}

const GROUP_PARTS_BY_TYPE = groupPartByType({
  reasoning: ['group-reasoning'],
  'tool-call': ['group-tool'],
});

interface UserMessageActionsContextValue {
  hasAiCheckpoint: boolean;
  isRunning: boolean;
  selectedUserMessageId: string | null;
  onToggleSelectUserMessage: (messageId: string) => void;
  onRevertTurn: () => void;
}

const UserMessageActionsContext = createContext<UserMessageActionsContextValue>({
  hasAiCheckpoint: false,
  isRunning: false,
  selectedUserMessageId: null,
  onToggleSelectUserMessage: () => {},
  onRevertTurn: () => {},
});

const UserMessage: React.FC = memo(() => {
  const t = useTranslations('ai');
  const messageId = useAuiState((s) => s.message.id);
  const isLatestUserMessage = useAuiState((s) => {
    const msgs = s.thread.messages;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      if (msgs[i]?.role === 'user') {
        return msgs[i]?.id === s.message.id;
      }
    }
    return false;
  });

  const {
    hasAiCheckpoint,
    isRunning,
    selectedUserMessageId,
    onToggleSelectUserMessage,
    onRevertTurn,
  } = useContext(UserMessageActionsContext);

  const isSelected = Boolean(messageId) && selectedUserMessageId === messageId;
  const canRevertThisMessage = isLatestUserMessage && hasAiCheckpoint && !isRunning;

  const handleBubbleClick = () => {
    if (!messageId) return;
    onToggleSelectUserMessage(messageId);
  };

  return (
    <MessagePrimitive.Root
      data-user-message-root="true"
      data-selected={isSelected ? 'true' : undefined}
      className="group flex w-full flex-col items-end gap-1"
    >
      <div
        onClick={handleBubbleClick}
        className={`max-w-[85%] cursor-pointer whitespace-pre-wrap break-words rounded-[18px] border px-3.5 py-2 text-[13.5px] leading-relaxed text-[#f4f3ee] transition-colors ${
          isSelected
            ? 'border-white/[0.2] bg-[#2c2c29]'
            : 'border-white/[0.06] bg-[#262624]'
        }`}
      >
        <MessagePrimitive.Parts />
      </div>

      <div
        data-testid="ai-user-message-actions"
        className={`flex items-center justify-end gap-0.5 pr-1 transition-opacity duration-150 ${
          isSelected
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
        }`}
      >
        <ActionBarPrimitive.Copy
          copiedDuration={1800}
          aria-label={t('copyMessage')}
          title={t('copyMessage')}
          onClick={(event) => event.stopPropagation()}
          className="grid h-6 w-6 place-items-center rounded-[6px] text-white/40 transition hover:bg-white/[0.06] hover:text-white/80"
        >
          <MessagePrimitive.If copied>
            <Check size={13} strokeWidth={2} className="text-emerald-300" />
          </MessagePrimitive.If>
          <MessagePrimitive.If copied={false}>
            <Copy size={13} strokeWidth={1.75} />
          </MessagePrimitive.If>
        </ActionBarPrimitive.Copy>

        {canRevertThisMessage && (
          <button
            type="button"
            data-testid="ai-revert-turn"
            aria-label={t('revertTurn')}
            title={t('revertTurn')}
            onClick={(event) => {
              event.stopPropagation();
              onRevertTurn();
            }}
            className="grid h-6 w-6 place-items-center rounded-[6px] text-white/40 transition hover:bg-white/[0.06] hover:text-white/80"
          >
            <Undo2 size={13} strokeWidth={1.75} />
          </button>
        )}
      </div>
    </MessagePrimitive.Root>
  );
});
UserMessage.displayName = 'UserMessage';

const SystemMessage: React.FC = memo(() => {
  return (
    <MessagePrimitive.Root className="w-full">
      <div className="rounded-[10px] border border-white/[0.06] bg-white/[0.025] px-3 py-1.5 text-xs text-white/55">
        <MessagePrimitive.Parts />
      </div>
    </MessagePrimitive.Root>
  );
});
SystemMessage.displayName = 'SystemMessage';

const AssistantMessage: React.FC = memo(() => {
  const t = useTranslations('ai');

  return (
    <MessagePrimitive.Root className="group flex w-full flex-col items-start gap-1">
      <div className="flex w-full flex-col gap-1.5 px-0.5">
        <MessagePrimitive.GroupedParts
          groupBy={GROUP_PARTS_BY_TYPE}
          indicator="no-text"
        >
          {({ part, children }) => {
            switch (part.type) {
              case 'group-reasoning':
                return (
                  <AssistantReasoningGroup isRunning={part.status.type === 'running'}>
                    {children}
                  </AssistantReasoningGroup>
                );

              case 'group-tool':
                return (
                  <AssistantToolGroup
                    total={part.indices.length}
                    completed={part.counts.complete + part.counts.incomplete}
                    isRunning={part.status.type === 'running'}
                  >
                    {children}
                  </AssistantToolGroup>
                );

              case 'reasoning':
                return <AssistantReasoningText text={part.text} />;

              case 'text':
                return <AssistantMarkdownText />;

              case 'tool-call':
                return (
                  <AssistantToolPart
                    toolName={part.toolName}
                    args={part.args as Record<string, unknown> | undefined}
                    argsText={part.argsText}
                    result={part.result}
                    isError={part.isError}
                    artifact={part.artifact}
                    statusType={part.status.type}
                  />
                );

              case 'indicator':
                return (
                  <div className="inline-flex items-center gap-2 py-1 text-xs text-white/45">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-[#d97757]" />
                  </div>
                );

              default:
                return null;
            }
          }}
        </MessagePrimitive.GroupedParts>
      </div>

      <ActionBarPrimitive.Root
        hideWhenRunning
        autohide="not-last"
        className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 data-[floating]:opacity-100"
      >
        <ActionBarPrimitive.Copy
          copiedDuration={1800}
          aria-label={t('copyMessage')}
          title={t('copyMessage')}
          className="inline-flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[11px] text-white/40 transition hover:bg-white/[0.06] hover:text-white/80"
        >
          <MessagePrimitive.If copied>
            <Check size={12} strokeWidth={2} className="text-emerald-300" />
            <span>{t('copiedMessage')}</span>
          </MessagePrimitive.If>
          <MessagePrimitive.If copied={false}>
            <Copy size={12} strokeWidth={1.75} />
          </MessagePrimitive.If>
        </ActionBarPrimitive.Copy>
      </ActionBarPrimitive.Root>
    </MessagePrimitive.Root>
  );
});
AssistantMessage.displayName = 'AssistantMessage';

const THREAD_MESSAGE_COMPONENTS = {
  UserMessage,
  AssistantMessage,
  SystemMessage,
};

export const AssistantThread: React.FC<AssistantThreadProps> = ({
  projectOpen,
  bridgeAvailable,
  isScriptedBackend,
  daemonState,
  selectableModels,
  selectedModel,
  hasAiCheckpoint,
  isRunning,
  onSelectModel,
  onOpenSettings,
  onRetryProbe,
  onStop,
  onRevertTurn,
}) => {
  const t = useTranslations('ai');
  const chatT = useTranslations('chat');
  const modelMenuContainerRef = useRef<HTMLDivElement>(null);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [selectedUserMessageId, setSelectedUserMessageId] = useState<string | null>(null);

  const canSend = projectOpen && bridgeAvailable && !isRunning;

  useEffect(() => {
    if (isRunning || !hasAiCheckpoint) {
      setSelectedUserMessageId(null);
    }
  }, [hasAiCheckpoint, isRunning]);

  useEffect(() => {
    if (!selectedUserMessageId) return;
    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-user-message-root="true"]')) {
        setSelectedUserMessageId(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [selectedUserMessageId]);

  const handleToggleSelectUserMessage = useCallback((messageId: string) => {
    setSelectedUserMessageId((current) => (current === messageId ? null : messageId));
  }, []);

  const userMessageActionsValue = useMemo<UserMessageActionsContextValue>(
    () => ({
      hasAiCheckpoint,
      isRunning,
      selectedUserMessageId,
      onToggleSelectUserMessage: handleToggleSelectUserMessage,
      onRevertTurn: () => {
        setSelectedUserMessageId(null);
        onRevertTurn();
      },
    }),
    [handleToggleSelectUserMessage, hasAiCheckpoint, isRunning, onRevertTurn, selectedUserMessageId]
  );

  useEffect(() => {
    if (!modelMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!modelMenuContainerRef.current?.contains(event.target as Node)) {
        setModelMenuOpen(false);
      }
    };
    const handleKeyDownWindow = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setModelMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDownWindow);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDownWindow);
    };
  }, [modelMenuOpen]);

  const activeModelOption = useMemo(
    () => selectableModels.find((item) => item.value === selectedModel) ?? selectableModels[0] ?? null,
    [selectableModels, selectedModel]
  );

  const groupedModelOptions = useMemo(() => {
    const groups: Array<{
      providerId: string;
      providerLabel: string;
      items: SelectableModelOption[];
    }> = [];
    const byProvider = new Map<string, SelectableModelOption[]>();
    for (const option of selectableModels) {
      let bucket = byProvider.get(option.providerId);
      if (!bucket) {
        bucket = [];
        byProvider.set(option.providerId, bucket);
        groups.push({
          providerId: option.providerId,
          providerLabel: option.providerLabel,
          items: bucket,
        });
      }
      bucket.push(option);
    }
    return groups;
  }, [selectableModels]);

  const suggestions = [
    chatT('suggestionClarify'),
    chatT('suggestionBranch'),
    chatT('suggestionCapabilities'),
  ];

  return (
    <UserMessageActionsContext.Provider value={userMessageActionsValue}>
      <ThreadPrimitive.Root className="relative flex min-h-0 flex-1 flex-col bg-[#141413]">
      <ThreadPrimitive.Viewport
        data-testid="ai-panel-messages"
        className="nodrag nowheel flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4 pt-5"
      >
        <ThreadPrimitive.Empty>
          <div className="flex min-h-full flex-1 flex-col items-center justify-center px-2 pb-10 text-center">
            <div className="mb-3 grid h-9 w-9 place-items-center rounded-xl border border-white/[0.08] bg-[#1e1e1c] text-[#d97757]">
              <Sparkles size={17} strokeWidth={1.75} />
            </div>
            <div className="text-[15px] font-medium tracking-tight text-white/90">
              <span>{chatT('hello')}</span>
              <span>{chatT('prompt')}</span>
            </div>
            <p className="mt-1.5 max-w-[300px] text-xs leading-5 text-white/40">
              {t('emptyState')}
            </p>
            <div className="mt-6 flex w-full flex-col gap-2">
              {suggestions.map((item) => (
                <ThreadPrimitive.Suggestion
                  key={item}
                  prompt={item}
                  send={false}
                  clearComposer
                  disabled={!canSend}
                  className="w-full rounded-xl border border-white/[0.07] bg-[#1b1b19] px-3.5 py-2.5 text-left text-[12.5px] font-medium text-white/65 transition hover:border-white/[0.14] hover:bg-[#222220] hover:text-white/95 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {item}
                </ThreadPrimitive.Suggestion>
              ))}
            </div>
          </div>
        </ThreadPrimitive.Empty>

        <ThreadPrimitive.Messages components={THREAD_MESSAGE_COMPONENTS} />

        <div className="pointer-events-none sticky bottom-2 z-10 mt-auto flex justify-center">
          <ThreadPrimitive.ScrollToBottom
            aria-label={t('scrollToBottom')}
            title={t('scrollToBottom')}
            className="pointer-events-auto inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/[0.12] bg-[#222220]/95 text-white/75 shadow-lg backdrop-blur transition hover:bg-[#2c2c29] hover:text-white disabled:hidden"
          >
            <ArrowDown size={14} strokeWidth={2} />
          </ThreadPrimitive.ScrollToBottom>
        </div>
      </ThreadPrimitive.Viewport>

      <footer className="shrink-0 bg-[#141413] px-3 pb-3 pt-1">
        <ComposerPrimitive.Root className="rounded-[18px] border border-white/[0.09] bg-[#1e1e1c] px-3 pb-2 pt-2.5 shadow-[0_8px_28px_rgba(0,0,0,0.32)] transition-colors focus-within:border-white/[0.18]">
          <ComposerPrimitive.Input
            data-testid="ai-prompt-input"
            minRows={2}
            maxRows={6}
            submitMode="enter"
            disabled={!canSend}
            placeholder={t('inputPlaceholder')}
            className="nodrag nowheel max-h-40 min-h-[44px] w-full resize-none bg-transparent px-0.5 text-[13.5px] leading-relaxed text-[#f5f4ef] outline-none placeholder:text-white/35 disabled:cursor-not-allowed disabled:opacity-45"
          />

          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {selectableModels.length > 0 ? (
                <div ref={modelMenuContainerRef} className="relative">
                  <button
                    type="button"
                    data-testid="ai-model-selector"
                    disabled={isRunning}
                    onClick={() => setModelMenuOpen((open) => !open)}
                    title={activeModelOption ? `${activeModelOption.providerLabel} · ${activeModelOption.modelLabel}` : t('selectModel')}
                    aria-label={t('selectModel')}
                    aria-haspopup="listbox"
                    aria-expanded={modelMenuOpen}
                    className="inline-flex h-8 max-w-[204px] items-center gap-2 rounded-full border border-white/[0.09] bg-white/[0.045] px-3 text-xs font-medium text-white/85 transition hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    {activeModelOption && (
                      <PaseoProviderIcon
                        providerId={activeModelOption.providerId}
                        className="h-3.5 w-3.5 shrink-0 text-white/80"
                      />
                    )}
                    <span className="truncate">
                      {activeModelOption ? activeModelOption.modelLabel : t('selectModel')}
                    </span>
                    <ChevronDown
                      size={12}
                      strokeWidth={1.75}
                      className={`shrink-0 text-white/45 transition-transform ${modelMenuOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {modelMenuOpen && (
                    <div
                      role="listbox"
                      data-testid="ai-model-menu"
                      className="absolute bottom-full left-0 z-50 mb-2 w-64 overflow-hidden rounded-[12px] border border-white/[0.10] bg-[#1e1e1c] shadow-[0_16px_48px_rgba(0,0,0,0.58)]"
                    >
                      <div className="max-h-64 overflow-y-auto p-1">
                        {groupedModelOptions.map((group) => (
                          <div key={group.providerId} className="py-0.5">
                            <div className="flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/35">
                              <PaseoProviderIcon
                                providerId={group.providerId}
                                className="h-3 w-3 shrink-0"
                              />
                              <span className="truncate">{group.providerLabel}</span>
                            </div>
                            {group.items.map((option) => {
                              const isSelected = activeModelOption?.value === option.value;
                              return (
                                <button
                                  key={option.value}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  data-testid={`ai-model-option-${option.value}`}
                                  onClick={() => {
                                    onSelectModel(option.value);
                                    setModelMenuOpen(false);
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-xs transition ${
                                    isSelected
                                      ? 'bg-white/[0.08] text-white'
                                      : 'text-white/75 hover:bg-white/[0.05] hover:text-white'
                                  }`}
                                >
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate font-medium">{option.modelLabel}</span>
                                    {option.modelId !== option.modelLabel && (
                                      <span className="block truncate font-mono text-[10px] text-white/35">
                                        {option.modelId}
                                      </span>
                                    )}
                                  </span>
                                  {isSelected && (
                                    <Check size={13} strokeWidth={2.2} className="shrink-0 text-[#d97757]" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        ))}
                      </div>

                      {onOpenSettings && (
                        <div className="border-t border-white/[0.07] p-1">
                          <button
                            type="button"
                            onClick={() => {
                              setModelMenuOpen(false);
                              onOpenSettings();
                            }}
                            className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-xs text-white/60 transition hover:bg-white/[0.06] hover:text-white"
                          >
                            <Settings2 size={13} strokeWidth={1.75} className="shrink-0" />
                            <span className="truncate">{t('manageModels')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : !isScriptedBackend && (daemonState === 'connected' || daemonState === 'disconnected') ? (
                <button
                  type="button"
                  data-testid="ai-model-selector"
                  onClick={() => {
                    if (onOpenSettings) {
                      onOpenSettings();
                    } else {
                      onRetryProbe();
                    }
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.045] px-3 text-xs font-medium text-white/80 transition hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white"
                >
                  <Settings2 size={12} strokeWidth={1.75} className="shrink-0" />
                  <span>{t('configureEngine')}</span>
                </button>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {isRunning ? (
                <>
                  <ComposerPrimitive.Send
                    data-testid="ai-send-button"
                    disabled
                    aria-label={t('send')}
                    className="sr-only"
                  />
                  <button
                    type="button"
                    data-testid="ai-stop-session"
                    onClick={onStop}
                    aria-label={t('stop')}
                    title={t('stop')}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white transition hover:bg-white/90"
                  >
                    <span className="block h-2.5 w-2.5 rounded-[2px] bg-[#141413]" />
                  </button>
                </>
              ) : (
                <ComposerPrimitive.Send
                  data-testid="ai-send-button"
                  disabled={!canSend}
                  aria-label={t('send')}
                  title={t('send')}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white text-[#141413] transition hover:bg-white/90 disabled:cursor-not-allowed disabled:bg-white/[0.09] disabled:text-white/30"
                >
                  <ArrowUp size={15} strokeWidth={2.25} color={canSend ? '#141413' : 'currentColor'} />
                </ComposerPrimitive.Send>
              )}
            </div>
          </div>
        </ComposerPrimitive.Root>
      </footer>
      </ThreadPrimitive.Root>
    </UserMessageActionsContext.Provider>
  );
};
