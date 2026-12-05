'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  PanelTop,
  RotateCcw,
  Send,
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

export const PASEO_SETTINGS_STORAGE_KEY = 'openfmv-paseo-settings-v2';

export interface PaseoSettings {
  paseoUrl: string;
  provider: string;
}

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
  variant?: 'drawer' | 'floating';
  floating?: boolean;
  onToggleFloating?: () => void;
  allowSession?: boolean;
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

interface EditorAiPanelViewProps {
  variant: 'drawer' | 'floating';
  floating: boolean;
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
  onToggleFloating?: () => void;
  onClose: () => void;
}

const createEntryId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const readStoredPaseoSettings = (): Partial<PaseoSettings> => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PASEO_SETTINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PaseoSettings>;
    return {
      paseoUrl: typeof parsed.paseoUrl === 'string' ? parsed.paseoUrl.trim() : undefined,
      provider: typeof parsed.provider === 'string' ? parsed.provider.trim() : undefined,
    };
  } catch {
    return {};
  }
};

const EditorAiPanelView: React.FC<EditorAiPanelViewProps> = ({
  variant,
  floating,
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
  onToggleFloating,
  onClose,
}) => {
  const t = useTranslations('ai');
  const chatT = useTranslations('chat');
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
    ? 'border-[#e86f42]/28 bg-[#e86f42]/10 text-[#f9d0bf]'
    : sessionState === 'ready'
      ? 'border-emerald-300/25 bg-emerald-400/10 text-emerald-200/90'
      : sessionState === 'error'
        ? 'border-rose-400/25 bg-rose-500/10 text-rose-200/90'
        : 'border-white/[0.08] bg-white/[0.045] text-white/[0.58]';

  const statusDotTone = sessionState === 'running'
    ? 'bg-[#e86f42]'
    : sessionState === 'ready'
      ? 'bg-emerald-300'
      : sessionState === 'error'
        ? 'bg-rose-400'
        : 'bg-white/35';

  const suggestions = [
    chatT('suggestionClarify'),
    chatT('suggestionBranch'),
    chatT('suggestionCapabilities'),
  ];

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      onSend();
    }
  };

  const containerClassName = variant === 'floating'
    ? 'fixed bottom-4 right-4 top-[68px] z-40 flex w-[420px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-[12px] border border-white/10 bg-[#111113] text-white shadow-[0_24px_80px_rgba(0,0,0,0.42)]'
    : 'relative flex h-full w-full flex-col overflow-hidden bg-[#111113] text-white';

  return (
    <section
      data-testid="editor-ai-panel"
      aria-label={t('panelTitle')}
      className={containerClassName}
    >
      <header
        data-chat-drag-handle={variant === 'drawer' ? true : undefined}
        className={`flex h-11 shrink-0 items-center justify-between border-b border-white/[0.08] px-3 ${
          variant === 'drawer' && floating ? 'cursor-move' : ''
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            data-testid="ai-session-status"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusTone}`}
          >
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${statusDotTone}`} />
            <span>{statusLabel}</span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onToggleFloating && (
            <button
              type="button"
              onClick={onToggleFloating}
              data-testid="ai-panel-float-toggle"
              className={`grid h-7 w-7 place-items-center rounded-[7px] transition hover:bg-white/[0.08] hover:text-white ${
                floating ? 'bg-white/[0.08] text-white' : 'text-white/[0.62]'
              }`}
              title={floating ? chatT('dockWindow') : chatT('floatWindow')}
              aria-label={floating ? chatT('dockWindow') : chatT('floatWindow')}
            >
              <PanelTop size={16} strokeWidth={1.75} />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            title={t('close')}
            data-testid="ai-panel-close"
            className="grid h-7 w-7 place-items-center rounded-[7px] text-white/[0.62] transition hover:bg-white/[0.08] hover:text-white"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>
      </header>

      {readOnlyByAi && (
        <div
          role="status"
          data-testid="ai-panel-readonly-banner"
          className="flex items-center gap-2 border-b border-[#e86f42]/28 bg-[#e86f42]/10 px-4 py-2 text-xs font-medium text-[#f9d0bf]"
        >
          <Lock size={13} strokeWidth={1.75} className="shrink-0 text-[#e86f42]" />
          <span>{t('readOnlyBanner')}</span>
        </div>
      )}

      {!projectOpen && (
        <div
          data-testid="ai-panel-no-project"
          className="border-b border-white/[0.08] bg-white/[0.035] px-4 py-2.5 text-xs text-openfmv-muted"
        >
          {t('openProjectRequired')}
        </div>
      )}

      {projectOpen && !bridgeAvailable && (
        <div
          data-testid="ai-panel-desktop-required"
          className="border-b border-white/[0.08] bg-white/[0.035] px-4 py-2.5 text-xs text-openfmv-muted"
        >
          {t('desktopRequired')}
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-testid="ai-panel-error"
          className="flex items-start gap-2 border-b border-rose-400/20 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200"
        >
          <AlertCircle size={14} strokeWidth={1.75} className="mt-0.5 shrink-0 text-rose-300" />
          <span className="break-words">{error}</span>
        </div>
      )}

      <div
        ref={scrollContainerRef}
        data-testid="ai-panel-messages"
        className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
      >
        {entries.length === 0 ? (
          <div className="flex h-full items-end pb-16">
            <div className="w-full text-left">
              <div className="text-[28px] font-bold leading-tight text-[#b8d3ff]">{chatT('hello')}</div>
              <div className="mt-1 text-[24px] font-bold leading-tight text-white/[0.82]">{chatT('prompt')}</div>
              <div className="mt-8 flex flex-col items-start gap-3">
                {suggestions.map((item) => (
                  <button
                    key={item}
                    type="button"
                    disabled={!projectOpen || !bridgeAvailable || isRunning}
                    onClick={() => onDraftChange(item)}
                    className="rounded-full bg-white/[0.045] px-4 py-2 text-left text-sm font-semibold text-white/[0.52] transition hover:bg-white/[0.08] hover:text-white/[0.85] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex w-full flex-col gap-3">
            {entries.map((entry) => {
              if (entry.kind === 'user') {
                return (
                  <div key={entry.id} className="flex justify-end">
                    <div className="max-w-[88%] whitespace-pre-wrap break-words rounded-[10px] border border-white/[0.08] bg-[#202124] px-3.5 py-2.5 text-sm leading-6 text-white/[0.92]">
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
                    className={`flex items-center gap-2 rounded-[8px] border px-2.5 py-1.5 text-xs ${
                      isToolFailed
                        ? 'border-rose-400/25 bg-rose-500/10 text-rose-200'
                        : isToolRunning
                          ? 'border-[#e86f42]/28 bg-[#e86f42]/10 text-[#f9d0bf]'
                          : 'border-white/[0.08] bg-white/[0.035] text-white/[0.72]'
                    }`}
                  >
                    {isToolRunning ? (
                      <Loader2 size={13} strokeWidth={1.75} className="shrink-0 animate-spin text-[#e86f42]" />
                    ) : isToolFailed ? (
                      <AlertCircle size={13} strokeWidth={1.75} className="shrink-0 text-rose-300" />
                    ) : (
                      <CheckCircle2 size={13} strokeWidth={1.75} className="shrink-0 text-emerald-300/90" />
                    )}
                    <Wrench size={12} strokeWidth={1.75} className="shrink-0 opacity-65" />
                    <span className="truncate font-mono text-[11px]">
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
                    className="rounded-[8px] border border-white/[0.08] bg-white/[0.035] px-3 py-1.5 text-xs text-openfmv-sub"
                  >
                    {entry.text}
                  </div>
                );
              }

              return (
                <div key={entry.id} className="flex justify-start">
                  <div className="w-full whitespace-pre-wrap break-words rounded-[10px] border border-transparent bg-transparent px-1 py-1 text-sm leading-6 text-white/[0.86]">
                    {entry.text}
                  </div>
                </div>
              );
            })}

            {isRunning && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-[10px] bg-transparent px-1 py-1.5 text-sm text-openfmv-sub">
                  <Loader2 size={15} strokeWidth={1.75} className="animate-spin text-[#e86f42]" />
                  <span>{chatT('aiReplying')}</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="shrink-0 border-t border-white/[0.08] bg-[#111113] p-3">
        <div className="rounded-[12px] border border-white/10 bg-[#17181b] p-2">
          <textarea
            data-testid="ai-prompt-input"
            rows={2}
            value={draft}
            disabled={!projectOpen || !bridgeAvailable || isRunning}
            onChange={(event) => onDraftChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('inputPlaceholder')}
            className="nodrag nowheel max-h-40 min-h-[56px] w-full resize-none bg-transparent px-2 pb-1 pt-2 text-sm leading-6 text-white outline-none placeholder:text-openfmv-muted disabled:cursor-not-allowed disabled:opacity-50"
          />

          <div className="mt-1 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              {hasAiCheckpoint && (
                <button
                  type="button"
                  data-testid="ai-revert-turn"
                  disabled={isRunning}
                  onClick={onRevertTurn}
                  className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-white/15 bg-white/[0.08] px-2.5 text-xs font-medium text-white transition hover:bg-white/[0.14] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <RotateCcw size={13} strokeWidth={1.75} />
                  <span>{t('revertTurn')}</span>
                </button>
              )}

              {(isRunning || sessionActive) && (
                <button
                  type="button"
                  data-testid="ai-stop-session"
                  onClick={onStop}
                  className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-rose-400/25 bg-rose-500/12 px-2.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20"
                >
                  <Square size={10} strokeWidth={1.75} fill="currentColor" />
                  <span>{t('stop')}</span>
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="ai-send-button"
              disabled={!projectOpen || !bridgeAvailable || isRunning || !draft.trim()}
              onClick={onSend}
              aria-label={t('send')}
              title={t('send')}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border border-white/[0.10] bg-white/[0.08] text-white/[0.82] transition hover:bg-white/[0.13] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isRunning ? <Loader2 size={15} strokeWidth={1.75} className="animate-spin" /> : <Send size={15} strokeWidth={1.75} />}
            </button>
          </div>
        </div>
      </footer>
    </section>
  );
};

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

  const resolvedBridge: EditorAiBridge | undefined =
    bridge ?? (typeof window !== 'undefined' ? window.openfmv : undefined);
  bridgeRef.current = resolvedBridge;
  const bridgeAvailable = Boolean(resolvedBridge?.aiStartSession && resolvedBridge?.aiSendMessage);
  const activeProjectOpen = Boolean(projectId) && allowSession;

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
    if (!activeProjectOpen) {
      if (sessionActiveRef.current || useProjectStore.getState().readOnlyByAi) {
        void stopActiveSession();
      }
      return;
    }

    if (sessionProjectIdRef.current && sessionProjectIdRef.current !== projectId) {
      void stopActiveSession();
    }
  }, [activeProjectOpen, projectId, stopActiveSession]);

  useEffect(() => {
    if (!activeProjectOpen || !projectId || !resolvedBridge) return;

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
  }, [activeProjectOpen, projectId, resolvedBridge]);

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
    if (!trimmed || !activeProjectOpen || !projectId || isRunning) return;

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
        const storedPaseo = readStoredPaseoSettings();
        const status = await activeBridge.aiStartSession({
          projectId,
          projectTitle,
          ...(storedPaseo.paseoUrl ? { paseoUrl: storedPaseo.paseoUrl } : {}),
          ...(storedPaseo.provider && storedPaseo.provider !== 'auto'
            ? { provider: storedPaseo.provider }
            : {}),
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
  }, [activeProjectOpen, backend, draft, isRunning, projectId, projectTitle]);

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
    <EditorAiPanelView
      variant={variant}
      floating={floating}
      projectOpen={activeProjectOpen}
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
      onToggleFloating={onToggleFloating}
      onClose={onClose}
    />
  );
};

export default EditorAiPanel;
