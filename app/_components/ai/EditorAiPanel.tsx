'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import {
  AiSessionEvent,
  AiSessionStartOptions,
  AiSessionState,
  AiSessionStatus,
  AiToolCallRequest,
  AiToolCallResult,
  executeAiToolOnStore,
} from '@/app/_core/ai';
import { useProjectStore } from '@/app/_core/store';

export interface EditorAiBridge {
  aiStartSession?: (options: AiSessionStartOptions) => Promise<AiSessionStatus>;
  aiSendMessage?: (text: string) => Promise<{ ok: boolean; error?: string }>;
  aiStopSession?: () => Promise<AiSessionStatus>;
  aiGetStatus?: () => Promise<AiSessionStatus>;
  onAiEvent?: (listener: (event: AiSessionEvent) => void) => () => void;
  onAiToolRequest?: (
    handler: (request: AiToolCallRequest) => AiToolCallResult | Promise<AiToolCallResult>
  ) => () => void;
}

export interface EditorAiPanelProps {
  isOpen: boolean;
  onClose: () => void;
  bridge?: EditorAiBridge;
  backend?: 'paseo' | 'scripted';
}

interface AiChatEntry {
  id: string;
  kind: 'user' | 'assistant' | 'system' | 'tool';
  text?: string;
  toolName?: string;
  toolStatus?: 'running' | 'completed' | 'failed';
  callId?: string;
  error?: string;
}

interface EditorAiPanelDrawerProps {
  projectOpen: boolean;
  bridgeAvailable: boolean;
  sessionState: AiSessionState;
  readOnlyByAi: boolean;
  hasAiCheckpoint: boolean;
  isRunning: boolean;
  sessionActive: boolean;
  error: string | null;
  entries: AiChatEntry[];
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  onRevertTurn: () => void;
  onClose: () => void;
}

const createEntryId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const EditorAiPanelDrawer: React.FC<EditorAiPanelDrawerProps> = ({
  projectOpen,
  bridgeAvailable,
  sessionState,
  readOnlyByAi,
  hasAiCheckpoint,
  isRunning,
  sessionActive,
  error,
  entries,
  draft,
  onDraftChange,
  onSend,
  onStop,
  onRevertTurn,
  onClose,
}) => {
  const t = useTranslations('ai');
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [entries]);

  const statusLabel = sessionState === 'running'
    ? t('statusRunning')
    : sessionState === 'ready'
      ? t('statusReady')
      : sessionState === 'error'
        ? t('statusError')
        : t('statusIdle');

  const statusTone = sessionState === 'running'
    ? 'border-amber-300/35 bg-amber-400/15 text-amber-100'
    : sessionState === 'ready'
      ? 'border-emerald-300/30 bg-emerald-400/15 text-emerald-100'
      : sessionState === 'error'
        ? 'border-rose-300/35 bg-rose-500/15 text-rose-100'
        : 'border-white/15 bg-white/[0.06] text-openfmv-sub';

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      onSend();
    }
  };

  return (
    <aside
      data-testid="editor-ai-panel"
      aria-label={t('panelTitle')}
      className="fixed bottom-4 right-4 top-[68px] z-40 flex w-[380px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#101218]/95 text-openfmv-text shadow-[0_24px_80px_rgba(0,0,0,0.6)] backdrop-blur-2xl"
    >
      <header className="flex items-start justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles size={15} className="shrink-0 text-openfmv-accent" />
            <h2 className="truncate text-sm font-semibold text-white">{t('panelTitle')}</h2>
            <span
              data-testid="ai-session-status"
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusTone}`}
            >
              {statusLabel}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-openfmv-muted">{t('panelSubtitle')}</p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={t('close')}
          title={t('close')}
          data-testid="ai-panel-close"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-openfmv-sub transition hover:bg-white/10 hover:text-white"
        >
          <X size={15} />
        </button>
      </header>

      {readOnlyByAi && (
        <div
          role="status"
          data-testid="ai-panel-readonly-banner"
          className="flex items-center gap-2 border-b border-amber-300/25 bg-amber-400/15 px-4 py-2 text-xs font-medium text-amber-100"
        >
          <Lock size={13} className="shrink-0 text-amber-200" />
          <span>{t('readOnlyBanner')}</span>
        </div>
      )}

      {!projectOpen && (
        <div
          data-testid="ai-panel-no-project"
          className="border-b border-white/10 bg-white/[0.04] px-4 py-3 text-xs text-openfmv-muted"
        >
          {t('openProjectRequired')}
        </div>
      )}

      {projectOpen && !bridgeAvailable && (
        <div
          data-testid="ai-panel-desktop-required"
          className="border-b border-white/10 bg-white/[0.04] px-4 py-3 text-xs text-openfmv-muted"
        >
          {t('desktopRequired')}
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-testid="ai-panel-error"
          className="flex items-start gap-2 border-b border-rose-400/25 bg-rose-500/15 px-4 py-2.5 text-xs text-rose-100"
        >
          <AlertCircle size={14} className="mt-0.5 shrink-0 text-rose-300" />
          <span className="break-words">{error}</span>
        </div>
      )}

      <div
        ref={scrollContainerRef}
        data-testid="ai-panel-messages"
        className="flex-1 space-y-2.5 overflow-y-auto px-4 py-3"
      >
        {entries.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 text-xs leading-relaxed text-openfmv-muted">
            {t('emptyState')}
          </div>
        ) : (
          entries.map((entry) => {
            if (entry.kind === 'user') {
              return (
                <div key={entry.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-openfmv-accent/20 px-3 py-2 text-xs leading-relaxed text-white ring-1 ring-openfmv-accent/35">
                    {entry.text}
                  </div>
                </div>
              );
            }

            if (entry.kind === 'tool') {
              const isToolRunning = entry.toolStatus === 'running';
              const isToolFailed = entry.toolStatus === 'failed';
              return (
                <div
                  key={entry.id}
                  data-testid="ai-tool-event"
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                    isToolFailed
                      ? 'border-rose-400/30 bg-rose-500/10 text-rose-200'
                      : isToolRunning
                        ? 'border-amber-300/25 bg-amber-400/10 text-amber-100'
                        : 'border-emerald-300/20 bg-emerald-400/10 text-emerald-100'
                  }`}
                >
                  {isToolRunning ? (
                    <Loader2 size={12} className="shrink-0 animate-spin" />
                  ) : isToolFailed ? (
                    <AlertCircle size={12} className="shrink-0" />
                  ) : (
                    <CheckCircle2 size={12} className="shrink-0" />
                  )}
                  <Wrench size={11} className="shrink-0 opacity-75" />
                  <span className="truncate font-mono">
                    {isToolRunning
                      ? t('toolRunning', { tool: entry.toolName || '' })
                      : isToolFailed
                        ? t('toolFailed', { tool: entry.toolName || '' })
                        : t('toolCompleted', { tool: entry.toolName || '' })}
                  </span>
                </div>
              );
            }

            if (entry.kind === 'system') {
              return (
                <div
                  key={entry.id}
                  className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] text-openfmv-sub"
                >
                  {entry.text}
                </div>
              );
            }

            return (
              <div key={entry.id} className="flex justify-start">
                <div className="max-w-[92%] whitespace-pre-wrap rounded-2xl rounded-bl-sm border border-white/10 bg-white/[0.06] px-3 py-2 text-xs leading-relaxed text-openfmv-text">
                  {entry.text}
                </div>
              </div>
            );
          })
        )}
      </div>

      <footer className="border-t border-white/10 bg-black/25 p-3">
        {(hasAiCheckpoint || isRunning || sessionActive) && (
          <div className="mb-2 flex items-center justify-between gap-2">
            {hasAiCheckpoint ? (
              <button
                type="button"
                data-testid="ai-revert-turn"
                disabled={isRunning}
                onClick={onRevertTurn}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/35 bg-amber-400/15 px-2.5 py-1 text-xs font-semibold text-amber-100 transition hover:bg-amber-400/25 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <RotateCcw size={12} />
                <span>{t('revertTurn')}</span>
              </button>
            ) : (
              <span />
            )}

            {(isRunning || sessionActive) && (
              <button
                type="button"
                data-testid="ai-stop-session"
                onClick={onStop}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/35 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-100 transition hover:bg-rose-500/25"
              >
                <Square size={11} fill="currentColor" />
                <span>{t('stop')}</span>
              </button>
            )}
          </div>
        )}

        <div className="flex items-end gap-2">
          <textarea
            data-testid="ai-prompt-input"
            rows={2}
            value={draft}
            disabled={!projectOpen || !bridgeAvailable || isRunning}
            onChange={(event) => onDraftChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('inputPlaceholder')}
            className="nodrag nowheel min-h-[52px] flex-1 resize-none rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2 text-xs text-white placeholder:text-openfmv-muted focus:border-openfmv-accent/60 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          />
          <button
            type="button"
            data-testid="ai-send-button"
            disabled={!projectOpen || !bridgeAvailable || isRunning || !draft.trim()}
            onClick={onSend}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-openfmv-accent px-3 text-xs font-semibold text-black transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isRunning ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
            <span>{t('send')}</span>
          </button>
        </div>
      </footer>
    </aside>
  );
};

export const EditorAiPanel: React.FC<EditorAiPanelProps> = ({
  isOpen,
  onClose,
  bridge,
  backend,
}) => {
  const { projectId, projectTitle, readOnlyByAi, hasAiCheckpoint } = useProjectStore(
    useShallow((state) => ({
      projectId: state.project?.id ?? null,
      projectTitle: state.project?.title ?? '',
      readOnlyByAi: state.readOnlyByAi,
      hasAiCheckpoint: state.aiTurnCheckpoint !== null,
    }))
  );

  const [sessionState, setSessionState] = useState<AiSessionState>('idle');
  const [sessionActive, setSessionActive] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entries, setEntries] = useState<AiChatEntry[]>([]);
  const [draft, setDraft] = useState('');

  const sessionActiveRef = useRef(false);
  const sessionProjectIdRef = useRef<string | null>(null);
  const turnEmittedMessageRef = useRef(false);
  const bridgeRef = useRef<EditorAiBridge | undefined>(undefined);

  const resolvedBridge: EditorAiBridge | undefined = bridge ?? (typeof window !== 'undefined' ? window.openfmv : undefined);
  bridgeRef.current = resolvedBridge;
  const bridgeAvailable = Boolean(resolvedBridge?.aiStartSession && resolvedBridge?.aiSendMessage);

  const stopActiveSession = useCallback(async () => {
    const activeBridge = bridgeRef.current;
    const hadActiveSession = sessionActiveRef.current;
    sessionActiveRef.current = false;
    sessionProjectIdRef.current = null;
    setSessionActive(false);
    setIsRunning(false);
    setSessionState('stopped');
    useProjectStore.getState().setReadOnlyByAi(false);

    if (hadActiveSession && activeBridge?.aiStopSession) {
      try {
        await activeBridge.aiStopSession();
      } catch (stopError) {
        console.error('Failed to stop AI session', stopError);
      }
    }
  }, []);

  useEffect(() => {
    if (!projectId) {
      if (sessionActiveRef.current || useProjectStore.getState().readOnlyByAi) {
        void stopActiveSession();
      }
      return;
    }

    if (sessionProjectIdRef.current && sessionProjectIdRef.current !== projectId) {
      void stopActiveSession();
    }
  }, [projectId, stopActiveSession]);

  useEffect(() => {
    if (!projectId || !resolvedBridge) return;

    const unsubscribeTool = resolvedBridge.onAiToolRequest?.((request) => {
      return executeAiToolOnStore(request.toolName, request.args, useProjectStore);
    });

    const unsubscribeEvent = resolvedBridge.onAiEvent?.((event) => {
      switch (event.type) {
        case 'session_started':
          sessionActiveRef.current = true;
          setSessionActive(true);
          setSessionState('ready');
          setError(null);
          break;

        case 'status':
          setSessionState(event.state);
          break;

        case 'turn_started':
          turnEmittedMessageRef.current = false;
          setIsRunning(true);
          setSessionState('running');
          useProjectStore.getState().setReadOnlyByAi(true);
          break;

        case 'message':
          if (event.role === 'assistant') {
            turnEmittedMessageRef.current = true;
          }
          setEntries((prev) => [
            ...prev,
            {
              id: event.messageId || createEntryId(),
              kind: event.role === 'system' ? 'system' : 'assistant',
              text: event.text,
            },
          ]);
          break;

        case 'message_delta':
          turnEmittedMessageRef.current = true;
          setEntries((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.kind === 'assistant' && (!event.messageId || last.id === event.messageId)) {
              return [
                ...prev.slice(0, -1),
                { ...last, text: `${last.text || ''}${event.text}` },
              ];
            }
            return [
              ...prev,
              {
                id: event.messageId || createEntryId(),
                kind: 'assistant',
                text: event.text,
              },
            ];
          });
          break;

        case 'tool_call':
          setEntries((prev) => {
            if (event.callId) {
              const existingIndex = prev.findIndex((item) => item.kind === 'tool' && item.callId === event.callId);
              if (existingIndex >= 0) {
                const next = [...prev];
                next[existingIndex] = {
                  ...next[existingIndex],
                  toolStatus: event.status,
                  error: event.error,
                };
                return next;
              }
            }
            return [
              ...prev,
              {
                id: createEntryId(),
                kind: 'tool',
                callId: event.callId,
                toolName: event.toolName,
                toolStatus: event.status,
                error: event.error,
              },
            ];
          });
          break;

        case 'turn_completed':
          setIsRunning(false);
          setSessionState('ready');
          useProjectStore.getState().setReadOnlyByAi(false);
          if (event.finalText && !turnEmittedMessageRef.current) {
            turnEmittedMessageRef.current = true;
            setEntries((prev) => [
              ...prev,
              {
                id: createEntryId(),
                kind: 'assistant',
                text: event.finalText,
              },
            ]);
          }
          break;

        case 'turn_failed':
          setIsRunning(false);
          setSessionState('error');
          setError(event.error);
          useProjectStore.getState().setReadOnlyByAi(false);
          break;

        case 'session_stopped':
          sessionActiveRef.current = false;
          sessionProjectIdRef.current = null;
          setSessionActive(false);
          setIsRunning(false);
          setSessionState('stopped');
          useProjectStore.getState().setReadOnlyByAi(false);
          break;

        case 'error':
          setError(event.error);
          setSessionState('error');
          setIsRunning(false);
          useProjectStore.getState().setReadOnlyByAi(false);
          break;
      }
    });

    return () => {
      unsubscribeTool?.();
      unsubscribeEvent?.();
    };
  }, [projectId, resolvedBridge]);

  useEffect(() => {
    return () => {
      const activeBridge = bridgeRef.current;
      const shouldStop = sessionActiveRef.current;
      sessionActiveRef.current = false;
      sessionProjectIdRef.current = null;
      useProjectStore.getState().setReadOnlyByAi(false);
      if (shouldStop && activeBridge?.aiStopSession) {
        void activeBridge.aiStopSession().catch(() => {});
      }
    };
  }, []);

  const handleSend = useCallback(async () => {
    const trimmed = draft.trim();
    if (!trimmed || !projectId || isRunning) return;

    const activeBridge = bridgeRef.current;
    if (!activeBridge?.aiStartSession || !activeBridge?.aiSendMessage) {
      setError('Desktop Electron bridge is required for AI sessions.');
      return;
    }

    setError(null);
    setDraft('');
    setEntries((prev) => [
      ...prev,
      { id: createEntryId(), kind: 'user', text: trimmed },
    ]);

    try {
      if (!sessionActiveRef.current || sessionProjectIdRef.current !== projectId) {
        setSessionState('starting');
        const status = await activeBridge.aiStartSession({
          projectId,
          projectTitle,
          ...(backend ? { backend } : {}),
        });
        sessionActiveRef.current = status.active;
        sessionProjectIdRef.current = projectId;
        setSessionActive(status.active);
        setSessionState(status.state);
      }

      turnEmittedMessageRef.current = false;
      setIsRunning(true);
      setSessionState('running');
      useProjectStore.getState().beginAiTurn();
      useProjectStore.getState().setReadOnlyByAi(true);

      const response = await activeBridge.aiSendMessage(trimmed);
      if (!response.ok) {
        setError(response.error || 'AI turn failed');
        setSessionState('error');
        setIsRunning(false);
        useProjectStore.getState().setReadOnlyByAi(false);
      }
    } catch (sendError) {
      const message = sendError instanceof Error ? sendError.message : 'Failed to run AI turn';
      setError(message);
      setSessionState('error');
      setIsRunning(false);
      useProjectStore.getState().setReadOnlyByAi(false);
    }
  }, [backend, draft, isRunning, projectId, projectTitle]);

  const handleRevertTurn = useCallback(() => {
    if (isRunning) return;
    useProjectStore.getState().revertLastAiTurn();
  }, [isRunning]);

  const handleStop = useCallback(() => {
    void stopActiveSession();
  }, [stopActiveSession]);

  if (!isOpen) {
    return null;
  }

  return (
    <EditorAiPanelDrawer
      projectOpen={Boolean(projectId)}
      bridgeAvailable={bridgeAvailable}
      sessionState={sessionState}
      readOnlyByAi={readOnlyByAi}
      hasAiCheckpoint={hasAiCheckpoint}
      isRunning={isRunning}
      sessionActive={sessionActive}
      error={error}
      entries={entries}
      draft={draft}
      onDraftChange={setDraft}
      onSend={() => void handleSend()}
      onStop={handleStop}
      onRevertTurn={handleRevertTurn}
      onClose={onClose}
    />
  );
};

export default EditorAiPanel;
