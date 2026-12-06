'use client';

import React, { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

import { AssistantRuntimeProvider } from '@assistant-ui/react';
import {
  AlertCircle,
  ChevronDown,
  History,
  PanelTop,
  SquarePen,
  X,
} from 'lucide-react';

import { useAppWindowActions } from '@/app/_components/local/AppWindowFrame';
import { AssistantSessionList } from './AssistantSessionList';
import { AssistantThread } from './AssistantThread';
import {
  notifyPaseoSettingsChanged,
  PASEO_SETTINGS_CHANGED_EVENT,
  PASEO_SETTINGS_STORAGE_KEY,
  PaseoSettings,
} from './paseoSettings';
import { EditorAiBridge, useOpenFMVChatRuntime } from './useOpenFMVChatRuntime';

export {
  notifyPaseoSettingsChanged,
  PASEO_SETTINGS_CHANGED_EVENT,
  PASEO_SETTINGS_STORAGE_KEY,
};
export type { EditorAiBridge, PaseoSettings };

export interface EditorAiPanelProps {
  isOpen: boolean;
  onClose: () => void;
  variant?: 'drawer' | 'floating';
  floating?: boolean;
  onToggleFloating?: () => void;
  allowSession?: boolean;
  bridge?: EditorAiBridge;
  backend?: 'paseo' | 'scripted';
}

export const EditorAiPanel: React.FC<EditorAiPanelProps> = ({
  isOpen,
  onClose,
  variant = 'drawer',
  floating = false,
  onToggleFloating,
  allowSession = true,
  bridge,
  backend,
}) => {
  const t = useTranslations('ai');
  const chatT = useTranslations('chat');
  const windowActions = useAppWindowActions();
  const [sessionListOpen, setSessionListOpen] = useState(false);

  const {
    runtime,
    projectOpen,
    bridgeAvailable,
    isScriptedBackend,
    sessionState,
    daemonState,
    selectableModels,
    selectedModel,
    hasAiCheckpoint,
    isRunning,
    sessionActive,
    sessions,
    activeSessionId,
    activeSessionTitle,
    error,
    pendingAttachments,
    attachmentsByMessageId,
    onAddAssetAttachments,
    onRemoveAttachment,
    onSubmitPendingAttachments,
    onSelectModel,
    onRetryProbe,
    onStop,
    onRevertTurn,
    onCreateSession,
    onSwitchSession,
    onRenameSession,
    onArchiveSession,
    onUnarchiveSession,
    onDeleteSession,
  } = useOpenFMVChatRuntime({
    isOpen,
    allowSession,
    bridge,
    backend,
  });

  useEffect(() => {
    if (!isOpen || !projectOpen || isRunning) {
      setSessionListOpen(false);
    }
  }, [isOpen, isRunning, projectOpen]);

  if (!isOpen) {
    return null;
  }

  const onOpenSettings = windowActions
    ? () => windowActions.openSettings('coreEngine')
    : undefined;
  const onOpenPluginSettings = windowActions
    ? () => windowActions.openSettings('mediaProviders')
    : undefined;

  const effectiveStatus: 'running' | 'connecting' | 'error' | 'ready' | 'idle' =
    sessionState === 'running'
      ? 'running'
      : sessionState === 'starting' ||
          (sessionState !== 'ready' && sessionState !== 'error' && daemonState === 'connecting')
        ? 'connecting'
        : sessionState === 'error'
          ? 'error'
          : sessionState === 'ready' ||
              isScriptedBackend ||
              (daemonState === 'connected' && selectableModels.length > 0)
            ? 'ready'
            : 'idle';

  const statusLabel = effectiveStatus === 'running'
    ? t('statusRunning')
    : effectiveStatus === 'connecting'
      ? t('statusConnecting')
      : effectiveStatus === 'ready'
        ? t('statusReady')
        : effectiveStatus === 'error'
          ? t('statusError')
          : t('statusIdle');

  const headerSessionLabel = activeSessionTitle || chatT('newChat');
  const totalSessionCount = sessions.length;

  const containerClassName = variant === 'floating'
    ? 'fixed bottom-4 right-4 top-[68px] z-40 flex w-[420px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#141413] text-white shadow-[0_24px_80px_rgba(0,0,0,0.48)]'
    : 'relative flex h-full w-full flex-col overflow-hidden bg-[#141413] text-white';

  return (
    <section
      data-testid="editor-ai-panel"
      aria-label={t('panelTitle')}
      className={containerClassName}
    >
      <header
        data-chat-drag-handle={variant === 'drawer' ? true : undefined}
        className={`flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-2.5 ${
          variant === 'drawer' && floating ? 'cursor-move' : ''
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            disabled={!projectOpen || isRunning}
            onClick={() => setSessionListOpen((open) => !open)}
            data-testid="ai-panel-history-toggle"
            aria-expanded={sessionListOpen}
            title={t('sessionsTitle')}
            className={`inline-flex h-7 min-w-0 max-w-[220px] items-center gap-1.5 rounded-[7px] px-2 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
              sessionListOpen
                ? 'bg-white/[0.09] text-white'
                : 'text-white/85 hover:bg-white/[0.06] hover:text-white'
            }`}
          >
            <History size={13} strokeWidth={1.75} className="shrink-0 text-white/50" />
            <span className="truncate">{headerSessionLabel}</span>
            {totalSessionCount > 1 && (
              <span className="shrink-0 rounded-full bg-white/[0.08] px-1.5 py-0.2 text-[10px] font-medium text-white/55">
                {totalSessionCount}
              </span>
            )}
            <ChevronDown
              size={12}
              strokeWidth={1.75}
              className={`shrink-0 text-white/40 transition-transform ${sessionListOpen ? 'rotate-180' : ''}`}
            />
          </button>

          <span data-testid="ai-session-status" className="sr-only">
            {statusLabel}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {projectOpen && (
            <button
              type="button"
              disabled={isRunning}
              onClick={() => {
                onCreateSession();
                setSessionListOpen(false);
              }}
              data-testid="ai-panel-new-chat"
              title={chatT('newChat')}
              aria-label={chatT('newChat')}
              className="grid h-7 w-7 place-items-center rounded-[7px] text-white/45 transition hover:bg-white/[0.06] hover:text-white/90 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <SquarePen size={14} strokeWidth={1.75} />
            </button>
          )}

          {onToggleFloating && (
            <button
              type="button"
              onClick={onToggleFloating}
              data-testid="ai-panel-float-toggle"
              className={`grid h-7 w-7 place-items-center rounded-[7px] transition hover:bg-white/[0.06] hover:text-white/90 ${
                floating ? 'bg-white/[0.08] text-white' : 'text-white/45'
              }`}
              title={floating ? chatT('dockWindow') : chatT('floatWindow')}
              aria-label={floating ? chatT('dockWindow') : chatT('floatWindow')}
            >
              <PanelTop size={15} strokeWidth={1.75} />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            title={t('close')}
            data-testid="ai-panel-close"
            className="grid h-7 w-7 place-items-center rounded-[7px] text-white/45 transition hover:bg-white/[0.06] hover:text-white/90"
          >
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>
      </header>

      {!projectOpen && (
        <div
          data-testid="ai-panel-no-project"
          className="border-b border-white/[0.06] bg-white/[0.025] px-4 py-2 text-xs text-white/50"
        >
          {t('openProjectRequired')}
        </div>
      )}

      {projectOpen && !bridgeAvailable && (
        <div
          data-testid="ai-panel-desktop-required"
          className="border-b border-white/[0.06] bg-white/[0.025] px-4 py-2 text-xs text-white/50"
        >
          {t('desktopRequired')}
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-testid="ai-panel-error"
          className="flex items-start gap-2 border-b border-rose-400/20 bg-rose-500/10 px-4 py-2 text-xs text-rose-200"
        >
          <AlertCircle size={14} strokeWidth={1.75} className="mt-0.5 shrink-0 text-rose-300" />
          <span className="break-words">{error}</span>
        </div>
      )}

      <AssistantRuntimeProvider runtime={runtime}>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <AssistantThread
            projectOpen={projectOpen}
            bridgeAvailable={bridgeAvailable}
            isScriptedBackend={isScriptedBackend}
            daemonState={daemonState}
            selectableModels={selectableModels}
            selectedModel={selectedModel}
            hasAiCheckpoint={hasAiCheckpoint}
            isRunning={isRunning}
            sessionActive={sessionActive}
            pendingAttachments={pendingAttachments}
            attachmentsByMessageId={attachmentsByMessageId}
            onAddAssetAttachments={onAddAssetAttachments}
            onRemoveAttachment={onRemoveAttachment}
            onSubmitPendingAttachments={onSubmitPendingAttachments}
            onSelectModel={onSelectModel}
            onOpenSettings={onOpenSettings}
            onOpenPluginSettings={onOpenPluginSettings}
            onRetryProbe={onRetryProbe}
            onStop={onStop}
            onRevertTurn={onRevertTurn}
          />

          {sessionListOpen && projectOpen && (
            <AssistantSessionList
              sessions={sessions}
              activeSessionId={activeSessionId}
              isRunning={isRunning}
              onCreateSession={onCreateSession}
              onSwitchSession={onSwitchSession}
              onRenameSession={onRenameSession}
              onArchiveSession={onArchiveSession}
              onUnarchiveSession={onUnarchiveSession}
              onDeleteSession={onDeleteSession}
              onCloseList={() => setSessionListOpen(false)}
            />
          )}
        </div>
      </AssistantRuntimeProvider>
    </section>
  );
};

export default EditorAiPanel;
