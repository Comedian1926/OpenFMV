'use client';

import React, { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import {
  ActionBarPrimitive,
  ComposerPrimitive,
  groupPartByType,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
} from '@assistant-ui/react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  Plus,
  Settings2,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';

import { AssetTypeIcon } from '@/app/_components/ui/icons';
import type { StoredChatAttachment } from '@/app/_core/ai';
import {
  canUseNativeAssetPicker,
  importAssetFile,
  importAssetFromNativePicker,
} from '@/app/_core/persistence';
import type { OpenFMVAsset } from '@/app/_types';
import { AddContextPopover } from './AddContextPopover';
import { AssistantMarkdownText } from './AssistantMarkdownText';
import { AssistantReasoningGroup, AssistantReasoningText } from './AssistantReasoningPart';
import { AssistantToolGroup, AssistantToolPart } from './AssistantToolPart';
import type { DaemonConnectionState, SelectableModelOption } from './paseoSettings';
import { PluginAppIcon } from './PluginBrandIcon';
import { PluginMentionPopover } from './PluginMentionPopover';
import {
  applyPluginMentionSelection,
  detectActiveMentionQuery,
  extractMentionedPluginIds,
  filterPluginMentionOptions,
  findAtomicMentionBeforeCaret,
  insertAtTrigger,
  PluginMentionOption,
  removePluginMentionById,
  tokenizeTextWithPluginMentions,
} from './pluginMentions';
import { PaseoProviderIcon } from './ProviderIcon';
import { useMediaPluginsCatalog } from './useMediaPluginsCatalog';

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
  pendingAttachments: StoredChatAttachment[];
  attachmentsByMessageId: ReadonlyMap<string, StoredChatAttachment[]>;
  onAddAssetAttachments: (assets: OpenFMVAsset[]) => void;
  onRemoveAttachment: (attachmentId: string) => void;
  onSubmitPendingAttachments: () => void;
  onSelectModel: (value: string) => void;
  onOpenSettings?: () => void;
  onOpenPluginSettings?: () => void;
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
  attachmentsByMessageId: ReadonlyMap<string, StoredChatAttachment[]>;
  onToggleSelectUserMessage: (messageId: string) => void;
  onRevertTurn: () => void;
}

const UserMessageActionsContext = createContext<UserMessageActionsContextValue>({
  hasAiCheckpoint: false,
  isRunning: false,
  selectedUserMessageId: null,
  attachmentsByMessageId: new Map(),
  onToggleSelectUserMessage: () => {},
  onRevertTurn: () => {},
});

interface MentionCatalogContextValue {
  optionsById: ReadonlyMap<string, PluginMentionOption>;
  knownPluginIds: ReadonlySet<string>;
}

const MentionCatalogContext = createContext<MentionCatalogContextValue>({
  optionsById: new Map(),
  knownPluginIds: new Set(),
});

const UserMessageText: React.FC<{ text: string }> = memo(({ text }) => {
  const { optionsById, knownPluginIds } = useContext(MentionCatalogContext);
  const tokens = useMemo(
    () => tokenizeTextWithPluginMentions(text, knownPluginIds),
    [knownPluginIds, text]
  );

  if (tokens.every((token) => token.type === 'text')) {
    return <>{text}</>;
  }

  return (
    <>
      {tokens.map((token, index) => {
        if (token.type === 'text') {
          return <React.Fragment key={index}>{token.value}</React.Fragment>;
        }
        const plugin = optionsById.get(token.pluginId);
        return (
          <span
            key={`${token.pluginId}-${index}`}
            data-testid={`ai-message-mention-${token.pluginId}`}
            title={plugin ? `${plugin.name} (@${plugin.id})` : token.value}
            className="mx-0.5 inline-flex items-center gap-1 rounded-[6px] border border-[#d97757]/35 bg-[#d97757]/16 px-1.5 py-[1px] align-baseline text-[12.5px] font-medium text-[#f5b49d]"
          >
            <PluginAppIcon pluginId={token.pluginId} label={plugin?.shortName} size="xs" />
            <span>{token.value}</span>
          </span>
        );
      })}
    </>
  );
});
UserMessageText.displayName = 'UserMessageText';

const USER_MESSAGE_PART_COMPONENTS = {
  Text: UserMessageText,
};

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
    attachmentsByMessageId,
    onToggleSelectUserMessage,
    onRevertTurn,
  } = useContext(UserMessageActionsContext);

  const isSelected = Boolean(messageId) && selectedUserMessageId === messageId;
  const canRevertThisMessage = isLatestUserMessage && hasAiCheckpoint && !isRunning;
  const messageAttachments = messageId ? attachmentsByMessageId.get(messageId) ?? [] : [];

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
        {messageAttachments.length > 0 && (
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
            {messageAttachments.map((att) => (
              <span
                key={att.id}
                data-testid={`ai-message-attachment-${att.id}`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-[7px] border border-white/[0.1] bg-white/[0.05] px-2 py-0.5 text-[11.5px] font-medium text-[#e6e4dc]"
              >
                <AssetTypeIcon type={att.type} size={12} className="shrink-0 text-[#c2c0b6]" />
                <span className="max-w-[180px] truncate">{att.name}</span>
              </span>
            ))}
          </div>
        )}
        <MessagePrimitive.Parts components={USER_MESSAGE_PART_COMPONENTS} />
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
  pendingAttachments,
  attachmentsByMessageId,
  onAddAssetAttachments,
  onRemoveAttachment,
  onSubmitPendingAttachments,
  onSelectModel,
  onOpenSettings,
  onOpenPluginSettings,
  onRetryProbe,
  onStop,
  onRevertTurn,
}) => {
  const t = useTranslations('ai');
  const chatT = useTranslations('chat');
  const aui = useAui();
  const composerText = useAuiState((s) => s.composer.text);
  const {
    options: mentionOptions,
    optionsById: mentionOptionsById,
    knownPluginIds,
    inspectJimengOnce,
  } = useMediaPluginsCatalog();
  const modelMenuContainerRef = useRef<HTMLDivElement>(null);
  const addContextMenuContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerRootRef = useRef<HTMLDivElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const highlightBackdropRef = useRef<HTMLDivElement>(null);
  const pendingCaretRef = useRef<number | null>(null);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [addContextMenuOpen, setAddContextMenuOpen] = useState(false);
  const [selectedUserMessageId, setSelectedUserMessageId] = useState<string | null>(null);
  const [caretIndex, setCaretIndex] = useState(0);
  const [dismissedQueryStart, setDismissedQueryStart] = useState<number | null>(null);
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);

  const canSend = projectOpen && bridgeAvailable && !isRunning;

  const activeMentionQuery = useMemo(() => {
    if (!canSend) return null;
    const effectiveCaret = Math.min(caretIndex, composerText.length);
    return detectActiveMentionQuery(composerText, effectiveCaret);
  }, [canSend, caretIndex, composerText]);

  const isMentionOpen =
    Boolean(activeMentionQuery) && dismissedQueryStart !== activeMentionQuery?.start;

  const filteredMentionOptions = useMemo(
    () => filterPluginMentionOptions(mentionOptions, activeMentionQuery?.query ?? ''),
    [activeMentionQuery?.query, mentionOptions]
  );

  const safeMentionActiveIndex =
    filteredMentionOptions.length > 0
      ? Math.min(mentionActiveIndex, filteredMentionOptions.length - 1)
      : 0;

  const mentionedPluginIds = useMemo(
    () => extractMentionedPluginIds(composerText, knownPluginIds),
    [composerText, knownPluginIds]
  );

  const highlightTokens = useMemo(
    () => tokenizeTextWithPluginMentions(composerText, knownPluginIds),
    [composerText, knownPluginIds]
  );

  const hasMentionHighlights = mentionedPluginIds.length > 0;

  const mentionCatalogValue = useMemo<MentionCatalogContextValue>(
    () => ({
      optionsById: mentionOptionsById,
      knownPluginIds,
    }),
    [knownPluginIds, mentionOptionsById]
  );

  useEffect(() => {
    if (!isMentionOpen) return;
    inspectJimengOnce();
  }, [inspectJimengOnce, isMentionOpen]);

  useEffect(() => {
    setMentionActiveIndex(0);
  }, [activeMentionQuery?.query, activeMentionQuery?.start]);

  useEffect(() => {
    if (!activeMentionQuery) {
      setDismissedQueryStart(null);
    }
  }, [activeMentionQuery]);

  useEffect(() => {
    if (!isMentionOpen) return;
    const handleOutsidePointer = (event: MouseEvent) => {
      if (!composerRootRef.current?.contains(event.target as Node)) {
        setDismissedQueryStart(activeMentionQuery?.start ?? null);
      }
    };
    document.addEventListener('mousedown', handleOutsidePointer);
    return () => {
      document.removeEventListener('mousedown', handleOutsidePointer);
    };
  }, [activeMentionQuery?.start, isMentionOpen]);

  useLayoutEffect(() => {
    const pendingCaret = pendingCaretRef.current;
    if (pendingCaret === null) return;
    pendingCaretRef.current = null;
    const el = composerInputRef.current;
    if (!el) return;
    const clamped = Math.min(pendingCaret, el.value.length);
    el.focus();
    el.setSelectionRange(clamped, clamped);
  }, [composerText]);

  const setComposerValueAndCaret = useCallback(
    (nextText: string, nextCaret: number) => {
      pendingCaretRef.current = nextCaret;
      aui.composer.setText(nextText);
      setCaretIndex(nextCaret);
      setDismissedQueryStart(null);
    },
    [aui]
  );

  const handleSelectMentionPlugin = useCallback(
    (plugin: PluginMentionOption) => {
      const range = activeMentionQuery ?? {
        start: composerText.length,
        end: composerText.length,
      };
      const applied = applyPluginMentionSelection(composerText, range, plugin.id);
      setComposerValueAndCaret(applied.text, applied.caretIndex);
    },
    [activeMentionQuery, composerText, setComposerValueAndCaret]
  );

  useEffect(() => {
    if (!addContextMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (!addContextMenuContainerRef.current?.contains(event.target as Node)) {
        setAddContextMenuOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAddContextMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [addContextMenuOpen]);

  const handleImportFilesFromInput = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (list.length === 0) return;
      try {
        const imported: OpenFMVAsset[] = [];
        for (const file of list) {
          imported.push(await importAssetFile(file));
        }
        if (imported.length > 0) {
          onAddAssetAttachments(imported);
        }
      } catch (error) {
        console.error('Failed to attach files to AI chat:', error);
      }
    },
    [onAddAssetAttachments]
  );

  const handleSelectFilesFromMenu = useCallback(async () => {
    setAddContextMenuOpen(false);
    if (!canSend) return;
    if (canUseNativeAssetPicker()) {
      try {
        const asset = await importAssetFromNativePicker();
        if (asset) {
          onAddAssetAttachments([asset]);
        }
      } catch (error) {
        console.error('Failed to attach native asset to AI chat:', error);
      }
      return;
    }
    fileInputRef.current?.click();
  }, [canSend, onAddAssetAttachments]);

  const handleSelectMentionsFromMenu = useCallback(() => {
    setAddContextMenuOpen(false);
    if (!canSend) return;
    const el = composerInputRef.current;
    const selStart = el?.selectionStart ?? composerText.length;
    const selEnd = el?.selectionEnd ?? selStart;
    const inserted = insertAtTrigger(composerText, selStart, selEnd);
    setComposerValueAndCaret(inserted.text, inserted.caretIndex);
  }, [canSend, composerText, setComposerValueAndCaret]);

  const handleRemoveMentionedPlugin = useCallback(
    (pluginId: string) => {
      const nextText = removePluginMentionById(composerText, pluginId);
      const nextCaret = Math.min(caretIndex, nextText.length);
      setComposerValueAndCaret(nextText, nextCaret);
    },
    [caretIndex, composerText, setComposerValueAndCaret]
  );

  const handleComposerChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      const nextPos = event.target.selectionStart ?? event.target.value.length;
      setCaretIndex(nextPos);
      setDismissedQueryStart(null);
    },
    []
  );

  const handleComposerSelect = useCallback(
    (event: React.SyntheticEvent<HTMLTextAreaElement>) => {
      if (pendingCaretRef.current !== null) return;
      const target = event.currentTarget;
      const nextPos = target.selectionStart ?? target.value.length;
      setCaretIndex(nextPos);
    },
    []
  );

  const handleComposerScroll = useCallback(
    (event: React.UIEvent<HTMLTextAreaElement>) => {
      if (!highlightBackdropRef.current) return;
      highlightBackdropRef.current.scrollTop = event.currentTarget.scrollTop;
      highlightBackdropRef.current.scrollLeft = event.currentTarget.scrollLeft;
    },
    []
  );

  const handleComposerKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing) return;

      if (isMentionOpen) {
        if (event.key === 'ArrowDown' && filteredMentionOptions.length > 0) {
          event.preventDefault();
          setMentionActiveIndex((current) => (current + 1) % filteredMentionOptions.length);
          return;
        }
        if (event.key === 'ArrowUp' && filteredMentionOptions.length > 0) {
          event.preventDefault();
          setMentionActiveIndex(
            (current) => (current - 1 + filteredMentionOptions.length) % filteredMentionOptions.length
          );
          return;
        }
        if ((event.key === 'Enter' || event.key === 'Tab') && filteredMentionOptions.length > 0) {
          event.preventDefault();
          const chosen = filteredMentionOptions[safeMentionActiveIndex];
          if (chosen) {
            handleSelectMentionPlugin(chosen);
          }
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setDismissedQueryStart(activeMentionQuery?.start ?? null);
          return;
        }
      }

      if (event.key === 'Backspace') {
        const el = event.currentTarget;
        const start = el.selectionStart ?? composerText.length;
        const end = el.selectionEnd ?? start;
        if (start === end) {
          const atomic = findAtomicMentionBeforeCaret(composerText, start, knownPluginIds);
          if (atomic) {
            event.preventDefault();
            const nextText = `${composerText.slice(0, atomic.start)}${composerText.slice(atomic.end)}`;
            setComposerValueAndCaret(nextText, atomic.start);
          }
        }
      }
    },
    [
      activeMentionQuery?.start,
      composerText,
      filteredMentionOptions,
      handleSelectMentionPlugin,
      isMentionOpen,
      knownPluginIds,
      safeMentionActiveIndex,
      setComposerValueAndCaret,
    ]
  );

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
      attachmentsByMessageId,
      onToggleSelectUserMessage: handleToggleSelectUserMessage,
      onRevertTurn: () => {
        setSelectedUserMessageId(null);
        onRevertTurn();
      },
    }),
    [attachmentsByMessageId, handleToggleSelectUserMessage, hasAiCheckpoint, isRunning, onRevertTurn, selectedUserMessageId]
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
    <MentionCatalogContext.Provider value={mentionCatalogValue}>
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
        <div ref={composerRootRef} className="relative">
          <PluginMentionPopover
            open={isMentionOpen}
            items={filteredMentionOptions}
            activeIndex={safeMentionActiveIndex}
            onActiveIndexChange={setMentionActiveIndex}
            onSelect={handleSelectMentionPlugin}
            onOpenSettings={
              onOpenPluginSettings
                ? () => {
                    setDismissedQueryStart(activeMentionQuery?.start ?? null);
                    onOpenPluginSettings();
                  }
                : undefined
            }
          />

          <ComposerPrimitive.Root className="rounded-[18px] border border-white/[0.09] bg-[#1e1e1c] px-3 pb-2 pt-2.5 shadow-[0_8px_28px_rgba(0,0,0,0.32)] transition-colors focus-within:border-white/[0.18]">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,video/*,audio/*,.txt,.md,.json,.srt,.csv"
              data-testid="ai-file-input"
              onChange={(event) => {
                if (event.target.files) {
                  void handleImportFilesFromInput(event.target.files);
                }
                event.target.value = '';
              }}
              className="hidden"
            />

            {(mentionedPluginIds.length > 0 || pendingAttachments.length > 0) && (
              <div
                data-testid="ai-composer-mention-pills"
                className="mb-2 flex flex-wrap items-center gap-1.5"
              >
                {pendingAttachments.map((att) => (
                  <span
                    key={att.id}
                    data-testid={`ai-composer-attachment-${att.id}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.06] py-0.5 pl-2 pr-1 text-[11px] font-medium text-[#ecebe6]"
                  >
                    <AssetTypeIcon type={att.type} size={11.5} className="shrink-0 text-[#c2c0b6]" />
                    <span className="max-w-[150px] truncate">{att.name}</span>
                    <button
                      type="button"
                      data-testid={`ai-composer-attachment-remove-${att.id}`}
                      aria-label={t('removeAttachment', { name: att.name })}
                      title={t('removeAttachment', { name: att.name })}
                      onClick={() => onRemoveAttachment(att.id)}
                      className="grid h-4 w-4 place-items-center rounded-full text-white/55 transition hover:bg-white/[0.12] hover:text-white"
                    >
                      <X size={10} strokeWidth={2.2} />
                    </button>
                  </span>
                ))}

                {mentionedPluginIds.map((pluginId) => {
                  const plugin = mentionOptionsById.get(pluginId);
                  const displayName = plugin?.shortName || pluginId;
                  const needsSetup = Boolean(plugin && !plugin.ready);
                  return (
                    <span
                      key={pluginId}
                      data-testid={`ai-composer-mention-pill-${pluginId}`}
                      className={`inline-flex items-center gap-1.5 rounded-full border py-0.5 pl-1.5 pr-1 text-[11px] font-medium transition ${
                        needsSetup
                          ? 'border-amber-400/30 bg-amber-500/10 text-amber-200'
                          : 'border-[#d97757]/35 bg-[#d97757]/14 text-[#f5b49d]'
                      }`}
                    >
                      <PluginAppIcon pluginId={pluginId} label={displayName} size="xs" />
                      <span className="max-w-[140px] truncate">{displayName}</span>
                      {needsSetup && onOpenPluginSettings && (
                        <button
                          type="button"
                          onClick={onOpenPluginSettings}
                          title={t('mentionManagePlugins')}
                          className="rounded-full bg-amber-400/15 px-1.5 py-[1px] text-[10px] text-amber-200 transition hover:bg-amber-400/25"
                        >
                          {t('mentionStatusSetup')}
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid={`ai-composer-mention-remove-${pluginId}`}
                        aria-label={t('mentionRemovePlugin', { name: displayName })}
                        title={t('mentionRemovePlugin', { name: displayName })}
                        onClick={() => handleRemoveMentionedPlugin(pluginId)}
                        className="grid h-4 w-4 place-items-center rounded-full text-current/70 transition hover:bg-white/[0.12] hover:text-white"
                      >
                        <X size={10} strokeWidth={2.2} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="relative">
              {hasMentionHighlights && (
                <div
                  ref={highlightBackdropRef}
                  aria-hidden="true"
                  data-testid="ai-prompt-highlight-layer"
                  className="pointer-events-none absolute inset-0 max-h-40 min-h-[44px] overflow-hidden whitespace-pre-wrap break-words px-0.5 py-0 text-[13.5px] leading-relaxed text-[#f5f4ef]"
                >
                  {highlightTokens.map((token, index) => (
                    token.type === 'mention' ? (
                      <span
                        key={`${token.pluginId}-${index}`}
                        className="rounded-[4px] bg-[#d97757]/24 text-[#f6b8a2] shadow-[0_0_0_1px_rgba(217,119,87,0.38)]"
                      >
                        {token.value}
                      </span>
                    ) : (
                      <React.Fragment key={index}>{token.value}</React.Fragment>
                    )
                  ))}
                  {composerText.endsWith('\n') ? '\n' : null}
                </div>
              )}

              <ComposerPrimitive.Input
                ref={composerInputRef}
                data-testid="ai-prompt-input"
                minRows={2}
                maxRows={6}
                submitMode="enter"
                disabled={!canSend}
                placeholder={t('inputPlaceholder')}
                onChange={handleComposerChange}
                onSelect={handleComposerSelect}
                onKeyDown={handleComposerKeyDown}
                onScroll={handleComposerScroll}
                className={`nodrag nowheel relative z-10 block max-h-40 min-h-[44px] w-full resize-none bg-transparent px-0.5 py-0 text-[13.5px] leading-relaxed outline-none placeholder:text-white/35 disabled:cursor-not-allowed disabled:opacity-45 ${
                  hasMentionHighlights
                    ? 'text-transparent caret-[#f5f4ef] selection:bg-[#d97757]/30'
                    : 'text-[#f5f4ef]'
                }`}
              />
            </div>

            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <div ref={addContextMenuContainerRef} className="relative">
                  <AddContextPopover
                    open={addContextMenuOpen}
                    onSelectFiles={() => void handleSelectFilesFromMenu()}
                    onSelectMentions={handleSelectMentionsFromMenu}
                  />
                  <button
                    type="button"
                    data-testid="ai-add-context-trigger"
                    disabled={!canSend}
                    onClick={() => {
                      setModelMenuOpen(false);
                      setAddContextMenuOpen((open) => !open);
                    }}
                    title={t('addContextTitle')}
                    aria-label={t('addContextTitle')}
                    aria-haspopup="menu"
                    aria-expanded={addContextMenuOpen}
                    className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border transition disabled:cursor-not-allowed disabled:opacity-40 ${
                      addContextMenuOpen || pendingAttachments.length > 0 || mentionedPluginIds.length > 0
                        ? 'border-[#d97757]/45 bg-[#d97757]/14 text-[#f5b49d]'
                        : 'border-white/[0.09] bg-white/[0.045] text-white/70 hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white'
                    }`}
                  >
                    <Plus size={15} strokeWidth={2} />
                  </button>
                </div>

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
              ) : !composerText.trim() && pendingAttachments.length > 0 ? (
                <button
                  type="button"
                  data-testid="ai-send-button"
                  disabled={!canSend}
                  onClick={onSubmitPendingAttachments}
                  aria-label={t('send')}
                  title={t('send')}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white text-[#141413] transition hover:bg-white/90 disabled:cursor-not-allowed disabled:bg-white/[0.09] disabled:text-white/30"
                >
                  <ArrowUp size={15} strokeWidth={2.25} color={canSend ? '#141413' : 'currentColor'} />
                </button>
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
        </div>
      </footer>
        </ThreadPrimitive.Root>
      </UserMessageActionsContext.Provider>
    </MentionCatalogContext.Provider>
  );
};
