'use client';

import { MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  AppendMessage,
  ThreadMessageLike,
  useExternalStoreRuntime,
} from '@assistant-ui/react';
import { useShallow } from 'zustand/react/shallow';

import {
  AiSessionEvent,
  AiSessionStartOptions,
  AiSessionState,
  AiSessionStatus,
  AiToolCallRequest,
  AiToolCallResult,
  buildSessionConversationContext,
  consumePendingAiPrompt,
  createEmptyProjectChatSession,
  deriveSessionTitleFromPrompt,
  ensureValidProjectChatSessions,
  executeAiToolOnStore,
  loadProjectChatSessions,
  normalizeAiToolName,
  PaseoDaemonProbeOptions,
  PaseoDaemonProbeResult,
  PaseoDiscoveredProvider,
  ProjectChatSession,
  ProjectChatSessionsStoreData,
  recordRecentAiSession,
  saveProjectChatSessions,
  StoredAssistantTurnPart,
  StoredChatAttachment,
  StoredChatMessage,
} from '@/app/_core/ai';
import { useProjectStore } from '@/app/_core/store';
import type { OpenFMVAsset } from '@/app/_types';
import { assetToChatAttachment, formatPromptWithAttachments } from './chatAttachments';
import {
  buildSelectableModels,
  DaemonConnectionState,
  DEFAULT_PASEO_DAEMON_URL,
  PASEO_SETTINGS_CHANGED_EVENT,
  PASEO_SETTINGS_STORAGE_KEY,
  readStoredPaseoSettings,
  SelectableModelOption,
  writeStoredPaseoProvider,
} from './paseoSettings';
import { extractMentionedPluginIds } from './pluginMentions';
import { useMediaPluginsCatalog } from './useMediaPluginsCatalog';

export interface EditorAiBridge {
  aiStartSession?: (options: AiSessionStartOptions) => Promise<AiSessionStatus>;
  aiSendMessage?: (text: string) => Promise<{ ok: boolean; error?: string }>;
  aiStopSession?: () => Promise<AiSessionStatus>;
  aiGetStatus?: () => Promise<AiSessionStatus>;
  aiProbeDaemon?: (options: PaseoDaemonProbeOptions) => Promise<PaseoDaemonProbeResult>;
  onAiEvent?: (listener: (event: AiSessionEvent) => void) => () => void;
  onAiToolRequest?: (
    handler: (request: AiToolCallRequest) => AiToolCallResult | Promise<AiToolCallResult>
  ) => () => void;
}

export interface ToolPartArtifact {
  summary?: string;
  detailType?: string;
  error?: string;
}

type ThreadMessageLikePart = Exclude<ThreadMessageLike['content'], string>[number];
type ToolCallLikePart = Extract<ThreadMessageLikePart, { type: 'tool-call' }>;

interface OwnedSessionsState {
  ownerProjectId: string | null;
  data: ProjectChatSessionsStoreData;
}

export interface UseOpenFMVChatRuntimeOptions {
  isOpen: boolean;
  allowSession: boolean;
  bridge?: EditorAiBridge;
  backend?: 'paseo' | 'scripted';
}

export interface UseOpenFMVChatRuntimeResult {
  runtime: ReturnType<typeof useExternalStoreRuntime<StoredChatMessage>>;
  projectOpen: boolean;
  bridgeAvailable: boolean;
  isScriptedBackend: boolean;
  sessionState: AiSessionState;
  daemonState: DaemonConnectionState;
  selectableModels: SelectableModelOption[];
  selectedModel: string;
  readOnlyByAi: boolean;
  hasAiCheckpoint: boolean;
  isRunning: boolean;
  sessionActive: boolean;
  hasMessages: boolean;
  sessions: ProjectChatSession[];
  activeSessionId: string | null;
  activeSessionTitle: string;
  error: string | null;
  pendingAttachments: StoredChatAttachment[];
  attachmentsByMessageId: ReadonlyMap<string, StoredChatAttachment[]>;
  onAddAssetAttachments: (assets: OpenFMVAsset[]) => void;
  onRemoveAttachment: (attachmentId: string) => void;
  onSubmitPendingAttachments: () => void;
  onSelectModel: (value: string) => void;
  onRetryProbe: () => void;
  onStop: () => void;
  onRevertTurn: () => void;
  onCreateSession: () => void;
  onSwitchSession: (sessionId: string) => void;
  onRenameSession: (sessionId: string, title: string) => void;
  onArchiveSession: (sessionId: string) => void;
  onUnarchiveSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
}

const MEDIA_PLUGINS_CHANGED_EVENT = 'openfmv:media-plugins-changed';

const EMPTY_SESSIONS_DATA: ProjectChatSessionsStoreData = {
  version: 1,
  activeSessionId: null,
  sessions: [],
};

const createEntryId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const safeSerializeArgs = (args: Record<string, unknown> | undefined): string => {
  if (!args) return '{}';
  try {
    return JSON.stringify(args);
  } catch {
    return '{}';
  }
};

const toReadonlyJsonObject = (
  args: Record<string, unknown>
): NonNullable<ToolCallLikePart['args']> => {
  try {
    return JSON.parse(JSON.stringify(args)) as NonNullable<ToolCallLikePart['args']>;
  } catch {
    return {};
  }
};

const parseCreatedAt = (iso: string): Date => {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

const finalizeAssistantToolParts = (
  parts: StoredAssistantTurnPart[],
  outcome: 'completed' | 'failed'
): StoredAssistantTurnPart[] => parts.map((part) => {
  if (part.type !== 'tool-call' || part.status !== 'running') {
    return part;
  }
  if (outcome === 'failed') {
    return {
      ...part,
      status: 'failed',
      isError: true,
      result: part.result ?? { error: 'Interrupted' },
    };
  }
  return {
    ...part,
    status: 'completed',
    result: part.result ?? { ok: true },
  };
});

const sanitizeIdleSessionMessages = (messages: StoredChatMessage[]): StoredChatMessage[] => {
  const result: StoredChatMessage[] = [];
  for (const msg of messages) {
    if (msg.role !== 'assistant') {
      result.push(msg);
      continue;
    }

    const prev = result[result.length - 1];
    const isOrphanedTrailingToolOnly =
      msg.status === 'running' &&
      prev?.role === 'assistant' &&
      msg.parts.every((part) => part.type === 'tool-call');

    if (isOrphanedTrailingToolOnly && prev.role === 'assistant') {
      const existingIds = new Set(
        prev.parts
          .filter((part): part is Extract<StoredAssistantTurnPart, { type: 'tool-call' }> => part.type === 'tool-call')
          .map((part) => part.toolCallId)
      );
      const mergedPrevParts = prev.parts.map((part) => {
        if (part.type !== 'tool-call') return part;
        const lateUpdate = msg.parts.find(
          (candidate): candidate is Extract<StoredAssistantTurnPart, { type: 'tool-call' }> =>
            candidate.type === 'tool-call' && candidate.toolCallId === part.toolCallId
        );
        return lateUpdate ? { ...part, ...lateUpdate } : part;
      });
      const allDuplicateOrEmpty =
        msg.parts.length === 0 ||
        msg.parts.every(
          (part) => part.type === 'tool-call' && existingIds.has(part.toolCallId)
        );
      if (allDuplicateOrEmpty) {
        result[result.length - 1] = {
          ...prev,
          parts: finalizeAssistantToolParts(mergedPrevParts, 'completed'),
        };
        continue;
      }
    }

    if (msg.status === 'running') {
      result.push({
        ...msg,
        status: 'complete',
        parts: finalizeAssistantToolParts(msg.parts, 'completed'),
      });
    } else {
      result.push(msg);
    }
  }
  return result;
};

const healLoadedSessionsData = (data: ProjectChatSessionsStoreData): ProjectChatSessionsStoreData => ({
  ...data,
  sessions: data.sessions.map((session) => ({
    ...session,
    messages: sanitizeIdleSessionMessages(session.messages),
  })),
});

const convertChatMessage = (message: StoredChatMessage, isThreadRunning: boolean): ThreadMessageLike => {
  const createdAt = parseCreatedAt(message.createdAt);
  if (message.role !== 'assistant') {
    return {
      id: message.id,
      role: message.role,
      createdAt,
      content: [{ type: 'text', text: message.text }],
    };
  }

  const content: ThreadMessageLikePart[] = message.parts.map((part) => {
    if (part.type === 'text') {
      return { type: 'text', text: part.text };
    }
    if (part.type === 'reasoning') {
      return { type: 'reasoning', text: part.text };
    }
    const artifact: ToolPartArtifact | undefined =
      part.summary || part.detailType || part.error
        ? {
            ...(part.summary ? { summary: part.summary } : {}),
            ...(part.detailType ? { detailType: part.detailType } : {}),
            ...(part.error ? { error: part.error } : {}),
          }
        : undefined;
    const toolPart: ToolCallLikePart = {
      type: 'tool-call',
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      args: toReadonlyJsonObject(part.args),
      argsText: part.argsText,
      ...(part.result !== undefined ? { result: part.result } : {}),
      ...(part.isError ? { isError: true } : {}),
      ...(artifact ? { artifact } : {}),
    };
    return toolPart;
  });

  const effectiveStatus = message.status === 'running' && !isThreadRunning ? 'complete' : message.status;
  const status: ThreadMessageLike['status'] =
    effectiveStatus === 'running'
      ? { type: 'running' }
      : effectiveStatus === 'error'
        ? { type: 'incomplete', reason: 'error', error: message.error }
        : effectiveStatus === 'cancelled'
          ? { type: 'incomplete', reason: 'cancelled' }
          : { type: 'complete', reason: 'stop' };

  return {
    id: message.id,
    role: 'assistant',
    createdAt,
    content,
    status,
  };
};

const updateActiveAssistantInMessages = (
  messages: StoredChatMessage[],
  activeAssistantIdRef: MutableRefObject<string | null>,
  updater: (
    assistant: Extract<StoredChatMessage, { role: 'assistant' }>
  ) => Extract<StoredChatMessage, { role: 'assistant' }>
): StoredChatMessage[] => {
  const targetId = activeAssistantIdRef.current;
  if (targetId) {
    const index = messages.findIndex((item) => item.id === targetId && item.role === 'assistant');
    if (index >= 0) {
      const current = messages[index] as Extract<StoredChatMessage, { role: 'assistant' }>;
      const next = [...messages];
      next[index] = updater(current);
      return next;
    }
  }

  const last = messages[messages.length - 1];
  if (last && last.role === 'assistant' && last.status === 'running') {
    activeAssistantIdRef.current = last.id;
    const next = [...messages];
    next[messages.length - 1] = updater(last);
    return next;
  }

  const created: Extract<StoredChatMessage, { role: 'assistant' }> = {
    id: createEntryId(),
    role: 'assistant',
    parts: [],
    status: 'running',
    createdAt: new Date().toISOString(),
  };
  activeAssistantIdRef.current = created.id;
  return [...messages, updater(created)];
};

const updateSessionMessages = (
  state: OwnedSessionsState,
  targetSessionId: string | null,
  updater: (messages: StoredChatMessage[], session: ProjectChatSession) => {
    messages: StoredChatMessage[];
    title?: string;
    touchUpdatedAt?: boolean;
  }
): OwnedSessionsState => {
  if (!state.ownerProjectId || state.data.sessions.length === 0) {
    return state;
  }

  const resolvedId = targetSessionId || state.data.activeSessionId || state.data.sessions[0]?.id;
  const index = state.data.sessions.findIndex((session) => session.id === resolvedId);
  if (index < 0) return state;

  const current = state.data.sessions[index];
  const updated = updater(current.messages, current);
  const nextSession: ProjectChatSession = {
    ...current,
    messages: updated.messages,
    ...(updated.title !== undefined ? { title: updated.title } : {}),
    ...(updated.touchUpdatedAt !== false ? { updatedAt: new Date().toISOString() } : {}),
  };

  const nextSessions = [...state.data.sessions];
  nextSessions[index] = nextSession;

  return {
    ownerProjectId: state.ownerProjectId,
    data: {
      ...state.data,
      sessions: nextSessions,
    },
  };
};

export const useOpenFMVChatRuntime = ({
  isOpen,
  allowSession,
  bridge,
  backend,
}: UseOpenFMVChatRuntimeOptions): UseOpenFMVChatRuntimeResult => {
  const { projectId, projectTitle, readOnlyByAi, hasAiCheckpoint } = useProjectStore(
    useShallow((state) => ({
      projectId: state.project?.id ?? null,
      projectTitle: state.project?.title ?? '',
      readOnlyByAi: state.readOnlyByAi,
      hasAiCheckpoint: state.aiTurnCheckpoint !== null,
    }))
  );

  const activeProjectOpen = Boolean(projectId) && allowSession;

  const [ownedSessions, setOwnedSessions] = useState<OwnedSessionsState>(() => (
    activeProjectOpen && projectId
      ? { ownerProjectId: projectId, data: healLoadedSessionsData(loadProjectChatSessions(projectId)) }
      : { ownerProjectId: null, data: EMPTY_SESSIONS_DATA }
  ));

  const [sessionState, setSessionState] = useState<AiSessionState>('idle');
  const [sessionActive, setSessionActive] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [daemonState, setDaemonState] = useState<DaemonConnectionState>('idle');
  const [discoveredProviders, setDiscoveredProviders] = useState<PaseoDiscoveredProvider[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>(() => readStoredPaseoSettings().provider || '');
  const [probeTrigger, setProbeTrigger] = useState(0);
  const [pendingAttachments, setPendingAttachments] = useState<StoredChatAttachment[]>([]);
  const pendingAttachmentsRef = useRef<StoredChatAttachment[]>(pendingAttachments);
  pendingAttachmentsRef.current = pendingAttachments;

  const sessionActiveRef = useRef(false);
  const sessionProjectIdRef = useRef<string | null>(null);
  const sessionProviderRef = useRef<string | null>(null);
  const sessionMountedPluginsRef = useRef<Set<string>>(new Set());
  const backendBoundChatSessionIdRef = useRef<string | null>(null);
  const turnChatSessionIdRef = useRef<string | null>(null);
  const turnEmittedMessageRef = useRef(false);
  const isTurnRunningRef = useRef(false);
  const activeAssistantIdRef = useRef<string | null>(null);
  const bridgeRef = useRef<EditorAiBridge | undefined>(undefined);
  const ownedSessionsRef = useRef<OwnedSessionsState>(ownedSessions);
  const persistTimerRef = useRef<number | null>(null);

  const { knownPluginIds } = useMediaPluginsCatalog();
  const knownPluginIdsRef = useRef<Set<string>>(knownPluginIds);
  knownPluginIdsRef.current = knownPluginIds;

  ownedSessionsRef.current = ownedSessions;

  const resolvedBridge: EditorAiBridge | undefined =
    bridge ?? (typeof window !== 'undefined' ? window.openfmv : undefined);
  bridgeRef.current = resolvedBridge;

  const bridgeAvailable = Boolean(resolvedBridge?.aiStartSession && resolvedBridge?.aiSendMessage);
  const isScriptedBackend = backend === 'scripted';
  const selectableModels = useMemo(
    () => buildSelectableModels(discoveredProviders),
    [discoveredProviders]
  );

  const flushSessionsPersistence = useCallback((snapshot?: OwnedSessionsState) => {
    if (persistTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const target = snapshot ?? ownedSessionsRef.current;
    if (target.ownerProjectId && target.data.sessions.length > 0) {
      saveProjectChatSessions(target.ownerProjectId, target.data);
    }
  }, []);

  useEffect(() => {
    if (!activeProjectOpen || !projectId) {
      flushSessionsPersistence();
      setOwnedSessions({ ownerProjectId: null, data: EMPTY_SESSIONS_DATA });
      setPendingAttachments([]);
      turnChatSessionIdRef.current = null;
      activeAssistantIdRef.current = null;
      return;
    }

    if (ownedSessionsRef.current.ownerProjectId === projectId) {
      return;
    }

    flushSessionsPersistence();
    const loaded = healLoadedSessionsData(loadProjectChatSessions(projectId));
    setPendingAttachments([]);
    turnChatSessionIdRef.current = null;
    activeAssistantIdRef.current = null;
    isTurnRunningRef.current = false;
    setOwnedSessions({ ownerProjectId: projectId, data: loaded });
  }, [activeProjectOpen, flushSessionsPersistence, projectId]);

  useEffect(() => {
    if (!ownedSessions.ownerProjectId || ownedSessions.ownerProjectId !== projectId) {
      return;
    }

    if (isRunning && typeof window !== 'undefined') {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        saveProjectChatSessions(ownedSessions.ownerProjectId!, ownedSessions.data);
      }, 120);
      return;
    }

    flushSessionsPersistence(ownedSessions);
  }, [flushSessionsPersistence, isRunning, ownedSessions, projectId]);

  const activeSession = useMemo<ProjectChatSession | null>(() => {
    const { sessions, activeSessionId } = ownedSessions.data;
    if (sessions.length === 0) return null;
    return sessions.find((item) => item.id === activeSessionId) ?? sessions[0] ?? null;
  }, [ownedSessions.data]);

  const activeMessages = useMemo<StoredChatMessage[]>(
    () => activeSession?.messages ?? [],
    [activeSession]
  );

  const attachmentsByMessageId = useMemo<ReadonlyMap<string, StoredChatAttachment[]>>(() => {
    const map = new Map<string, StoredChatAttachment[]>();
    for (const msg of activeMessages) {
      if (msg.role === 'user' && Array.isArray(msg.attachments) && msg.attachments.length > 0) {
        map.set(msg.id, msg.attachments);
      }
    }
    return map;
  }, [activeMessages]);

  const handleAddAssetAttachments = useCallback((assets: OpenFMVAsset[]) => {
    if (!activeProjectOpen || !projectId || isRunning || assets.length === 0) return;

    const store = useProjectStore.getState();
    if (!store.readOnlyByAi) {
      store.dispatch(
        {
          type: 'assets.add',
          payload: { assets },
        },
        { source: 'ui' }
      );
    }

    const committedAssets = useProjectStore.getState().project?.assets ?? [];
    const resolvedAssets = assets.map((incoming) => {
      const matched = committedAssets.find(
        (item) =>
          item.id === incoming.id ||
          (incoming.path && item.path === incoming.path) ||
          (incoming.metadata?.originalPath && item.metadata?.originalPath === incoming.metadata.originalPath)
      );
      return matched ?? incoming;
    });

    const nextItems = resolvedAssets.map(assetToChatAttachment);
    setPendingAttachments((current) => {
      const existingAssetIds = new Set(current.map((item) => item.assetId));
      const appended = nextItems.filter((item) => !existingAssetIds.has(item.assetId));
      return appended.length > 0 ? [...current, ...appended] : current;
    });
  }, [activeProjectOpen, isRunning, projectId]);

  const handleRemoveAttachment = useCallback((attachmentId: string) => {
    setPendingAttachments((current) => current.filter((item) => item.id !== attachmentId));
  }, []);

  const runDaemonProbe = useCallback(async (isCancelled: () => boolean) => {
    if (isScriptedBackend) {
      if (!isCancelled()) {
        setDaemonState('connected');
      }
      return;
    }

    const activeBridge = bridgeRef.current;
    const stored = readStoredPaseoSettings();
    const payload: PaseoDaemonProbeOptions = {
      paseoUrl: stored.paseoUrl || DEFAULT_PASEO_DAEMON_URL,
      ...(stored.password ? { password: stored.password } : {}),
    };

    const hasBridgeProbe = typeof activeBridge?.aiProbeDaemon === 'function';
    const canFetchFallback = !bridge && typeof fetch === 'function';
    if (!hasBridgeProbe && !canFetchFallback) {
      return;
    }

    if (!isCancelled()) {
      setDaemonState('connecting');
    }

    try {
      let result: PaseoDaemonProbeResult;
      if (hasBridgeProbe && activeBridge?.aiProbeDaemon) {
        result = await activeBridge.aiProbeDaemon(payload);
      } else {
        const response = await fetch('/api/paseo/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        result = (await response.json()) as PaseoDaemonProbeResult;
      }

      if (isCancelled()) return;

      if (result.status === 'connected') {
        const providers = Array.isArray(result.providers) ? result.providers : [];
        const options = buildSelectableModels(providers);
        setDiscoveredProviders(providers);
        setDaemonState('connected');

        if (options.length > 0) {
          const optionValues = new Set(options.map((item) => item.value));
          const latestStoredProvider = readStoredPaseoSettings().provider || '';
          if (latestStoredProvider && latestStoredProvider !== 'auto' && optionValues.has(latestStoredProvider)) {
            setSelectedModel(latestStoredProvider);
          } else {
            const healedProvider =
              result.defaultProvider && optionValues.has(result.defaultProvider)
                ? result.defaultProvider
                : options[0].value;
            setSelectedModel(healedProvider);
            writeStoredPaseoProvider(healedProvider, false);
          }
        }
      } else {
        setDiscoveredProviders([]);
        setDaemonState('disconnected');
      }
    } catch {
      if (isCancelled()) return;
      setDiscoveredProviders([]);
      setDaemonState('disconnected');
    }
  }, [bridge, isScriptedBackend]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void runDaemonProbe(() => cancelled);

    const handleSettingsUpdated = () => {
      if (cancelled) return;
      const latest = readStoredPaseoSettings().provider || '';
      if (latest) {
        setSelectedModel(latest);
      }
      void runDaemonProbe(() => cancelled);
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key && event.key !== PASEO_SETTINGS_STORAGE_KEY) return;
      handleSettingsUpdated();
    };

    window.addEventListener(PASEO_SETTINGS_CHANGED_EVENT, handleSettingsUpdated);
    window.addEventListener('storage', handleStorage);
    return () => {
      cancelled = true;
      window.removeEventListener(PASEO_SETTINGS_CHANGED_EVENT, handleSettingsUpdated);
      window.removeEventListener('storage', handleStorage);
    };
  }, [isOpen, probeTrigger, runDaemonProbe]);

  const stopActiveSession = useCallback(async () => {
    const activeBridge = bridgeRef.current;
    const hadActiveSession = sessionActiveRef.current;
    sessionActiveRef.current = false;
    sessionProjectIdRef.current = null;
    sessionProviderRef.current = null;
    sessionMountedPluginsRef.current = new Set();
    backendBoundChatSessionIdRef.current = null;
    isTurnRunningRef.current = false;
    setSessionActive(false);
    setIsRunning(false);
    setSessionState('stopped');
    useProjectStore.getState().setReadOnlyByAi(false);

    const targetAssistantId = activeAssistantIdRef.current;
    const targetChatSessionId = turnChatSessionIdRef.current;
    activeAssistantIdRef.current = null;
    turnChatSessionIdRef.current = null;

    if (targetAssistantId) {
      setOwnedSessions((prev) => updateSessionMessages(prev, targetChatSessionId, (msgs) => ({
        messages: msgs.map((msg) => (
          msg.id === targetAssistantId && msg.role === 'assistant' && msg.status === 'running'
            ? { ...msg, status: 'cancelled', parts: finalizeAssistantToolParts(msg.parts, 'failed') }
            : msg
        )),
      })));
    }

    if (hadActiveSession && activeBridge?.aiStopSession) {
      try {
        await activeBridge.aiStopSession();
      } catch (stopError) {
        console.error('Failed to stop AI session', stopError);
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleMediaPluginsChanged = () => {
      if (sessionActiveRef.current && !isTurnRunningRef.current) {
        void stopActiveSession();
      }
    };
    window.addEventListener(MEDIA_PLUGINS_CHANGED_EVENT, handleMediaPluginsChanged);
    return () => {
      window.removeEventListener(MEDIA_PLUGINS_CHANGED_EVENT, handleMediaPluginsChanged);
    };
  }, [stopActiveSession]);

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
          if (event.provider) {
            sessionProviderRef.current = event.provider;
          }
          setSessionActive(true);
          setSessionState('ready');
          setError(null);
          break;

        case 'status':
          setSessionState(event.state);
          break;

        case 'turn_started':
          turnEmittedMessageRef.current = false;
          isTurnRunningRef.current = true;
          setIsRunning(true);
          setSessionState('running');
          useProjectStore.getState().setReadOnlyByAi(true);
          setOwnedSessions((prev) => updateSessionMessages(prev, turnChatSessionIdRef.current, (msgs) => ({
            messages: updateActiveAssistantInMessages(msgs, activeAssistantIdRef, (assistant) => ({
              ...assistant,
              status: 'running',
            })),
          })));
          break;

        case 'reasoning_delta':
          if (!event.text || !isTurnRunningRef.current) break;
          setOwnedSessions((prev) => updateSessionMessages(prev, turnChatSessionIdRef.current, (msgs) => ({
            messages: updateActiveAssistantInMessages(msgs, activeAssistantIdRef, (assistant) => {
              const parts = [...assistant.parts];
              const last = parts[parts.length - 1];
              if (last && last.type === 'reasoning') {
                parts[parts.length - 1] = {
                  ...last,
                  text: `${last.text}${event.text}`,
                };
              } else {
                parts.push({
                  type: 'reasoning',
                  text: event.text,
                });
              }
              return { ...assistant, parts };
            }),
          })));
          break;

        case 'message_delta':
          if (!event.text || !isTurnRunningRef.current) break;
          turnEmittedMessageRef.current = true;
          setOwnedSessions((prev) => updateSessionMessages(prev, turnChatSessionIdRef.current, (msgs) => ({
            messages: updateActiveAssistantInMessages(msgs, activeAssistantIdRef, (assistant) => {
              const parts = [...assistant.parts];
              const last = parts[parts.length - 1];
              if (
                last &&
                last.type === 'text' &&
                (!event.messageId || !last.messageId || last.messageId === event.messageId)
              ) {
                parts[parts.length - 1] = {
                  ...last,
                  text: `${last.text}${event.text}`,
                  messageId: last.messageId || event.messageId,
                };
              } else {
                parts.push({
                  type: 'text',
                  text: event.text,
                  messageId: event.messageId,
                });
              }
              return { ...assistant, parts };
            }),
          })));
          break;

        case 'message':
          if (event.role === 'system') {
            setOwnedSessions((prev) => updateSessionMessages(prev, turnChatSessionIdRef.current, (msgs) => ({
              messages: [
                ...msgs,
                {
                  id: event.messageId || createEntryId(),
                  role: 'system',
                  text: event.text,
                  createdAt: new Date().toISOString(),
                },
              ],
            })));
            break;
          }
          if (!isTurnRunningRef.current) break;
          turnEmittedMessageRef.current = true;
          setOwnedSessions((prev) => updateSessionMessages(prev, turnChatSessionIdRef.current, (msgs) => ({
            messages: updateActiveAssistantInMessages(msgs, activeAssistantIdRef, (assistant) => {
              const parts = [...assistant.parts];
              if (event.messageId) {
                const existingIndex = parts.findIndex(
                  (part) => part.type === 'text' && part.messageId === event.messageId
                );
                if (existingIndex >= 0) {
                  parts[existingIndex] = {
                    type: 'text',
                    text: event.text,
                    messageId: event.messageId,
                  };
                  return { ...assistant, parts };
                }
              }
              parts.push({
                type: 'text',
                text: event.text,
                messageId: event.messageId,
              });
              return { ...assistant, parts };
            }),
          })));
          break;

        case 'tool_call': {
          const normalizedToolName = normalizeAiToolName(event.toolName) ?? event.toolName;
          const toolCallId = event.callId || createEntryId();
          if (!isTurnRunningRef.current) {
            if (!event.callId || event.status === 'running') break;
            setOwnedSessions((prev) => updateSessionMessages(prev, turnChatSessionIdRef.current, (msgs) => {
              const lastAssistantIndex = [...msgs].reverse().findIndex((item) => item.role === 'assistant');
              if (lastAssistantIndex < 0) return { messages: msgs, touchUpdatedAt: false };
              const targetIndex = msgs.length - 1 - lastAssistantIndex;
              const target = msgs[targetIndex];
              if (target.role !== 'assistant') return { messages: msgs, touchUpdatedAt: false };
              const existingIndex = target.parts.findIndex(
                (part) => part.type === 'tool-call' && part.toolCallId === event.callId
              );
              if (existingIndex < 0) return { messages: msgs, touchUpdatedAt: false };

              const existing = target.parts[existingIndex] as Extract<StoredAssistantTurnPart, { type: 'tool-call' }>;
              const isFailed = event.status === 'failed';
              const nextParts = [...target.parts];
              nextParts[existingIndex] = {
                ...existing,
                status: event.status,
                summary: event.summary ?? existing.summary,
                detailType: event.detailType ?? existing.detailType,
                result: isFailed
                  ? { error: event.error || 'Tool execution failed' }
                  : (event.result !== undefined ? event.result : (existing.result ?? { ok: true })),
                isError: isFailed ? true : undefined,
                error: event.error ?? existing.error,
              };
              const nextMessages = [...msgs];
              nextMessages[targetIndex] = {
                ...target,
                parts: nextParts,
              };
              return { messages: nextMessages };
            }));
            break;
          }

          setOwnedSessions((prev) => updateSessionMessages(prev, turnChatSessionIdRef.current, (msgs) => ({
            messages: updateActiveAssistantInMessages(msgs, activeAssistantIdRef, (assistant) => {
              const parts = [...assistant.parts];
              const existingIndex = event.callId
                ? parts.findIndex((part) => part.type === 'tool-call' && part.toolCallId === event.callId)
                : -1;

              const existing = existingIndex >= 0
                ? (parts[existingIndex] as Extract<StoredAssistantTurnPart, { type: 'tool-call' }>)
                : null;

              const nextArgs = event.args ?? existing?.args ?? {};
              const nextArgsText = event.args ? safeSerializeArgs(event.args) : (existing?.argsText ?? '{}');
              const isFailed = event.status === 'failed';
              const isCompleted = event.status === 'completed';

              const nextResult = isFailed
                ? { error: event.error || 'Tool execution failed' }
                : isCompleted
                  ? (event.result !== undefined ? event.result : (existing?.result ?? { ok: true }))
                  : undefined;

              const updatedPart: Extract<StoredAssistantTurnPart, { type: 'tool-call' }> = {
                type: 'tool-call',
                toolCallId,
                toolName: normalizedToolName,
                args: nextArgs,
                argsText: nextArgsText,
                status: event.status,
                summary: event.summary ?? existing?.summary,
                detailType: event.detailType ?? existing?.detailType,
                result: nextResult,
                isError: isFailed ? true : undefined,
                error: event.error ?? existing?.error,
              };

              if (existingIndex >= 0) {
                parts[existingIndex] = updatedPart;
              } else {
                parts.push(updatedPart);
              }
              return { ...assistant, parts };
            }),
          })));
          break;
        }

        case 'turn_completed':
          isTurnRunningRef.current = false;
          setIsRunning(false);
          setSessionState('ready');
          useProjectStore.getState().setReadOnlyByAi(false);
          setOwnedSessions((prev) => {
            const next = updateSessionMessages(prev, turnChatSessionIdRef.current, (msgs) => ({
              messages: updateActiveAssistantInMessages(msgs, activeAssistantIdRef, (assistant) => {
                const parts = finalizeAssistantToolParts(assistant.parts, 'completed');
                if (event.finalText && !turnEmittedMessageRef.current) {
                  turnEmittedMessageRef.current = true;
                  parts.push({ type: 'text', text: event.finalText });
                }
                return {
                  ...assistant,
                  parts,
                  status: 'complete',
                };
              }),
            }));
            activeAssistantIdRef.current = null;
            turnChatSessionIdRef.current = null;
            return next;
          });
          break;

        case 'turn_failed':
          isTurnRunningRef.current = false;
          setIsRunning(false);
          setSessionState('error');
          setError(event.error);
          useProjectStore.getState().setReadOnlyByAi(false);
          setOwnedSessions((prev) => {
            const next = updateSessionMessages(prev, turnChatSessionIdRef.current, (msgs) => ({
              messages: updateActiveAssistantInMessages(msgs, activeAssistantIdRef, (assistant) => ({
                ...assistant,
                parts: finalizeAssistantToolParts(assistant.parts, 'failed'),
                status: 'error',
                error: event.error,
              })),
            }));
            activeAssistantIdRef.current = null;
            turnChatSessionIdRef.current = null;
            return next;
          });
          break;

        case 'session_stopped':
          sessionActiveRef.current = false;
          sessionProjectIdRef.current = null;
          sessionProviderRef.current = null;
          backendBoundChatSessionIdRef.current = null;
          isTurnRunningRef.current = false;
          setSessionActive(false);
          setIsRunning(false);
          setSessionState('stopped');
          useProjectStore.getState().setReadOnlyByAi(false);
          setOwnedSessions((prev) => {
            const targetId = activeAssistantIdRef.current;
            const targetSessionId = turnChatSessionIdRef.current;
            activeAssistantIdRef.current = null;
            turnChatSessionIdRef.current = null;
            if (!targetId) return prev;
            return updateSessionMessages(prev, targetSessionId, (msgs) => ({
              messages: msgs.map((msg) => (
                msg.id === targetId && msg.role === 'assistant' && msg.status === 'running'
                  ? { ...msg, status: 'cancelled', parts: finalizeAssistantToolParts(msg.parts, 'failed') }
                  : msg
              )),
            }));
          });
          break;

        case 'error':
          isTurnRunningRef.current = false;
          setError(event.error);
          setSessionState('error');
          setIsRunning(false);
          useProjectStore.getState().setReadOnlyByAi(false);
          setOwnedSessions((prev) => {
            const targetId = activeAssistantIdRef.current;
            const targetSessionId = turnChatSessionIdRef.current;
            activeAssistantIdRef.current = null;
            turnChatSessionIdRef.current = null;
            if (!targetId) return prev;
            return updateSessionMessages(prev, targetSessionId, (msgs) => ({
              messages: msgs.map((msg) => (
                msg.id === targetId && msg.role === 'assistant' && msg.status === 'running'
                  ? { ...msg, status: 'error', error: event.error, parts: finalizeAssistantToolParts(msg.parts, 'failed') }
                  : msg
              )),
            }));
          });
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
      flushSessionsPersistence();
      const activeBridge = bridgeRef.current;
      const shouldStop = sessionActiveRef.current;
      sessionActiveRef.current = false;
      sessionProjectIdRef.current = null;
      sessionProviderRef.current = null;
      backendBoundChatSessionIdRef.current = null;
      useProjectStore.getState().setReadOnlyByAi(false);
      if (shouldStop && activeBridge?.aiStopSession) {
        void activeBridge.aiStopSession().catch(() => {});
      }
    };
  }, [flushSessionsPersistence]);

  const handleSelectModel = useCallback((nextProviderModel: string) => {
    setSelectedModel(nextProviderModel);
    writeStoredPaseoProvider(nextProviderModel, true);
    if (
      sessionActiveRef.current &&
      sessionProviderRef.current &&
      sessionProviderRef.current !== nextProviderModel &&
      !isRunning
    ) {
      void stopActiveSession();
    }
  }, [isRunning, stopActiveSession]);

  const handleCreateSession = useCallback(() => {
    if (!activeProjectOpen || !projectId || isRunning) return;
    setError(null);
    setPendingAttachments([]);

    const current = ownedSessionsRef.current;
    const active = current.data.sessions.find((s) => s.id === current.data.activeSessionId);
    if (active && active.status === 'regular' && active.messages.length === 0) {
      return;
    }

    if (sessionActiveRef.current) {
      void stopActiveSession();
    }

    const created = createEmptyProjectChatSession(projectId);
    setOwnedSessions((prev) => {
      const baseData = prev.ownerProjectId === projectId
        ? prev.data
        : loadProjectChatSessions(projectId);
      return {
        ownerProjectId: projectId,
        data: {
          version: 1,
          activeSessionId: created.id,
          sessions: [created, ...baseData.sessions],
        },
      };
    });
  }, [activeProjectOpen, isRunning, projectId, stopActiveSession]);

  const handleSwitchSession = useCallback((targetSessionId: string) => {
    if (!activeProjectOpen || !projectId || isRunning) return;
    if (ownedSessionsRef.current.data.activeSessionId === targetSessionId) return;

    const targetExists = ownedSessionsRef.current.data.sessions.some(
      (session) => session.id === targetSessionId
    );
    if (!targetExists) return;

    setError(null);
    setPendingAttachments([]);
    if (sessionActiveRef.current) {
      void stopActiveSession();
    }

    setOwnedSessions((prev) => {
      if (prev.ownerProjectId !== projectId) return prev;
      return {
        ownerProjectId: projectId,
        data: {
          ...prev.data,
          activeSessionId: targetSessionId,
        },
      };
    });
  }, [activeProjectOpen, isRunning, projectId, stopActiveSession]);

  const handleRenameSession = useCallback((targetSessionId: string, nextTitle: string) => {
    if (!projectId) return;
    const trimmed = nextTitle.trim();
    setOwnedSessions((prev) => {
      if (prev.ownerProjectId !== projectId) return prev;
      return {
        ownerProjectId: projectId,
        data: {
          ...prev.data,
          sessions: prev.data.sessions.map((session) => (
            session.id === targetSessionId
              ? {
                  ...session,
                  title: trimmed,
                  titleLocked: Boolean(trimmed),
                  updatedAt: new Date().toISOString(),
                }
              : session
          )),
        },
      };
    });
  }, [projectId]);

  const handleArchiveSession = useCallback((targetSessionId: string) => {
    if (!projectId || isRunning) return;
    const isArchivingActive = ownedSessionsRef.current.data.activeSessionId === targetSessionId;
    if (isArchivingActive && sessionActiveRef.current) {
      void stopActiveSession();
    }
    setOwnedSessions((prev) => {
      if (prev.ownerProjectId !== projectId) return prev;
      const updated = prev.data.sessions.map((session) => (
        session.id === targetSessionId
          ? { ...session, status: 'archived' as const, updatedAt: new Date().toISOString() }
          : session
      ));
      const nextActiveId = isArchivingActive ? null : prev.data.activeSessionId;
      return {
        ownerProjectId: projectId,
        data: ensureValidProjectChatSessions(projectId, {
          version: 1,
          activeSessionId: nextActiveId,
          sessions: updated,
        }),
      };
    });
  }, [isRunning, projectId, stopActiveSession]);

  const handleUnarchiveSession = useCallback((targetSessionId: string) => {
    if (!projectId) return;
    setOwnedSessions((prev) => {
      if (prev.ownerProjectId !== projectId) return prev;
      return {
        ownerProjectId: projectId,
        data: {
          ...prev.data,
          sessions: prev.data.sessions.map((session) => (
            session.id === targetSessionId
              ? { ...session, status: 'regular' as const, updatedAt: new Date().toISOString() }
              : session
          )),
        },
      };
    });
  }, [projectId]);

  const handleDeleteSession = useCallback((targetSessionId: string) => {
    if (!projectId || isRunning) return;
    const isDeletingActive = ownedSessionsRef.current.data.activeSessionId === targetSessionId;
    if (isDeletingActive && sessionActiveRef.current) {
      void stopActiveSession();
    }
    setOwnedSessions((prev) => {
      if (prev.ownerProjectId !== projectId) return prev;
      const remaining = prev.data.sessions.filter((session) => session.id !== targetSessionId);
      const nextActiveId = isDeletingActive ? null : prev.data.activeSessionId;
      return {
        ownerProjectId: projectId,
        data: ensureValidProjectChatSessions(projectId, {
          version: 1,
          activeSessionId: nextActiveId,
          sessions: remaining,
        }),
      };
    });
  }, [isRunning, projectId, stopActiveSession]);

  const sendPromptText = useCallback(async (
    rawText: string,
    explicitSessionId?: string,
    explicitAttachments?: StoredChatAttachment[]
  ) => {
    const trimmed = rawText.trim();
    const turnAttachments = explicitAttachments ?? pendingAttachmentsRef.current;
    if ((!trimmed && turnAttachments.length === 0) || !activeProjectOpen || !projectId || isRunning) return;

    const activeBridge = bridgeRef.current;
    if (!activeBridge?.aiStartSession || !activeBridge?.aiSendMessage) {
      setError('Desktop Electron bridge is required for AI sessions.');
      return;
    }

    const displayText = trimmed || turnAttachments.map((item) => item.name).join(', ');
    const outboundPrompt = formatPromptWithAttachments(displayText, turnAttachments);

    setError(null);
    if (!explicitAttachments && turnAttachments.length > 0) {
      setPendingAttachments([]);
    }

    const currentSnapshot = ownedSessionsRef.current;
    const baseData = currentSnapshot.ownerProjectId === projectId
      ? currentSnapshot.data
      : loadProjectChatSessions(projectId);
    const resolvedTargetSession =
      (explicitSessionId ? baseData.sessions.find((item) => item.id === explicitSessionId) : null) ??
      baseData.sessions.find((item) => item.id === baseData.activeSessionId) ??
      baseData.sessions[0] ??
      createEmptyProjectChatSession(projectId);

    const targetChatSessionId = resolvedTargetSession.id;
    const priorConversationContext = buildSessionConversationContext(resolvedTargetSession.messages);

    recordRecentAiSession({
      projectId,
      projectTitle,
      prompt: displayText,
      chatSessionId: targetChatSessionId,
    });

    const nowIso = new Date().toISOString();
    const userMessage: StoredChatMessage = {
      id: createEntryId(),
      role: 'user',
      text: displayText,
      ...(turnAttachments.length > 0 ? { attachments: turnAttachments } : {}),
      createdAt: nowIso,
    };
    const assistantMessageId = createEntryId();
    const assistantPlaceholder: StoredChatMessage = {
      id: assistantMessageId,
      role: 'assistant',
      parts: [],
      status: 'running',
      createdAt: nowIso,
    };
    activeAssistantIdRef.current = assistantMessageId;
    turnChatSessionIdRef.current = targetChatSessionId;
    isTurnRunningRef.current = true;
    useProjectStore.getState().beginAiTurn();

    setOwnedSessions((prev) => {
      const currentData = prev.ownerProjectId === projectId ? prev.data : baseData;
      const exists = currentData.sessions.some((item) => item.id === targetChatSessionId);
      const ensuredSessions = exists
        ? currentData.sessions
        : [resolvedTargetSession, ...currentData.sessions];

      const nextSessions = ensuredSessions.map((session) => {
        if (session.id !== targetChatSessionId) return session;
        const shouldAutoTitle = !session.title && !session.titleLocked;
        return {
          ...session,
          status: 'regular' as const,
          title: shouldAutoTitle ? deriveSessionTitleFromPrompt(displayText) : session.title,
          messages: [...session.messages, userMessage, assistantPlaceholder],
          updatedAt: nowIso,
        };
      });

      return {
        ownerProjectId: projectId,
        data: {
          version: 1,
          activeSessionId: targetChatSessionId,
          sessions: nextSessions,
        },
      };
    });

    try {
      const storedPaseo = readStoredPaseoSettings();
      const effectiveProvider =
        (selectedModel && selectedModel !== 'auto' ? selectedModel : undefined) ||
        (storedPaseo.provider && storedPaseo.provider !== 'auto' ? storedPaseo.provider : undefined);
      const mentionedPluginIds = extractMentionedPluginIds(displayText, knownPluginIdsRef.current);
      const sameBoundSession =
        sessionActiveRef.current &&
        sessionProjectIdRef.current === projectId &&
        backendBoundChatSessionIdRef.current === targetChatSessionId;
      const hasUnmountedMention = mentionedPluginIds.some(
        (pluginId) => !sessionMountedPluginsRef.current.has(pluginId)
      );
      const needsSessionRestart =
        !sameBoundSession ||
        hasUnmountedMention ||
        Boolean(
          effectiveProvider &&
          sessionProviderRef.current &&
          sessionProviderRef.current !== effectiveProvider
        );

      if (needsSessionRestart) {
        const combinedMentionedIds = Array.from(
          new Set([
            ...(sameBoundSession ? Array.from(sessionMountedPluginsRef.current) : []),
            ...mentionedPluginIds,
          ])
        );
        setSessionState('starting');
        const status = await activeBridge.aiStartSession({
          projectId,
          projectTitle,
          ...(storedPaseo.paseoUrl ? { paseoUrl: storedPaseo.paseoUrl } : {}),
          ...(storedPaseo.password ? { paseoPassword: storedPaseo.password } : {}),
          ...(effectiveProvider ? { provider: effectiveProvider } : {}),
          ...(backend ? { backend } : {}),
          ...(priorConversationContext ? { conversationContext: priorConversationContext } : {}),
          ...(combinedMentionedIds.length > 0 ? { mentionedPluginIds: combinedMentionedIds } : {}),
        });
        sessionActiveRef.current = status.active;
        sessionProjectIdRef.current = projectId;
        sessionProviderRef.current = status.provider || effectiveProvider || null;
        sessionMountedPluginsRef.current = new Set(combinedMentionedIds);
        backendBoundChatSessionIdRef.current = targetChatSessionId;
        setSessionActive(status.active);
        setSessionState(status.state);
      }

      turnEmittedMessageRef.current = false;
      setIsRunning(true);
      setSessionState('running');
      useProjectStore.getState().setReadOnlyByAi(true);

      const response = await activeBridge.aiSendMessage(outboundPrompt);
      if (!response.ok) {
        isTurnRunningRef.current = false;
        const failureText = response.error || 'AI turn failed';
        setError(failureText);
        setSessionState('error');
        setIsRunning(false);
        useProjectStore.getState().setReadOnlyByAi(false);
        setOwnedSessions((prev) => updateSessionMessages(prev, targetChatSessionId, (msgs) => ({
          messages: msgs.map((msg) => (
            msg.id === assistantMessageId && msg.role === 'assistant'
              ? { ...msg, status: 'error', error: failureText, parts: finalizeAssistantToolParts(msg.parts, 'failed') }
              : msg
          )),
        })));
        activeAssistantIdRef.current = null;
        turnChatSessionIdRef.current = null;
      }
    } catch (sendError) {
      isTurnRunningRef.current = false;
      const message = sendError instanceof Error ? sendError.message : 'Failed to run AI turn';
      setError(message);
      setSessionState('error');
      setIsRunning(false);
      useProjectStore.getState().setReadOnlyByAi(false);
      setOwnedSessions((prev) => updateSessionMessages(prev, targetChatSessionId, (msgs) => ({
        messages: msgs.map((msg) => (
          msg.id === assistantMessageId && msg.role === 'assistant'
            ? { ...msg, status: 'error', error: message, parts: finalizeAssistantToolParts(msg.parts, 'failed') }
            : msg
        )),
      })));
      activeAssistantIdRef.current = null;
      turnChatSessionIdRef.current = null;
    }
  }, [activeProjectOpen, backend, isRunning, projectId, projectTitle, selectedModel]);

  const handleSubmitPendingAttachments = useCallback(() => {
    if (pendingAttachmentsRef.current.length === 0) return;
    void sendPromptText('');
  }, [sendPromptText]);

  const handleNewMessage = useCallback(async (message: AppendMessage) => {
    const text = message.content
      .filter((part): part is Extract<AppendMessage['content'][number], { type: 'text' }> => part.type === 'text')
      .map((part) => part.text)
      .join('\n');
    await sendPromptText(text);
  }, [sendPromptText]);

  const regularThreads = useMemo(
    () =>
      ownedSessions.data.sessions
        .filter((session) => session.status === 'regular')
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .map((session) => ({
          id: session.id,
          status: 'regular' as const,
          title: session.title || undefined,
        })),
    [ownedSessions.data.sessions]
  );

  const archivedThreads = useMemo(
    () =>
      ownedSessions.data.sessions
        .filter((session) => session.status === 'archived')
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .map((session) => ({
          id: session.id,
          status: 'archived' as const,
          title: session.title || undefined,
        })),
    [ownedSessions.data.sessions]
  );

  const threadListAdapter = useMemo(
    () => ({
      threadId: activeSession?.id,
      threads: regularThreads,
      archivedThreads,
      onSwitchToNewThread: handleCreateSession,
      onSwitchToThread: handleSwitchSession,
      onRename: handleRenameSession,
      onArchive: handleArchiveSession,
      onUnarchive: handleUnarchiveSession,
      onDelete: handleDeleteSession,
    }),
    [
      activeSession?.id,
      archivedThreads,
      handleArchiveSession,
      handleCreateSession,
      handleDeleteSession,
      handleRenameSession,
      handleSwitchSession,
      handleUnarchiveSession,
      regularThreads,
    ]
  );

  const convertMessageWithRunningState = useCallback(
    (message: StoredChatMessage) => convertChatMessage(message, isRunning),
    [isRunning]
  );

  const runtime = useExternalStoreRuntime<StoredChatMessage>({
    messages: activeMessages,
    convertMessage: convertMessageWithRunningState,
    isRunning,
    isDisabled: !activeProjectOpen || !bridgeAvailable,
    isSendDisabled: !activeProjectOpen || !bridgeAvailable || isRunning,
    onNew: handleNewMessage,
    onCancel: stopActiveSession,
    adapters: {
      threadList: threadListAdapter,
    },
  });

  useEffect(() => {
    if (!activeProjectOpen || !projectId) return;
    const pending = consumePendingAiPrompt(projectId);
    if (!pending) return;

    if (pending.chatSessionId) {
      const target = ownedSessionsRef.current.data.sessions.find(
        (item) => item.id === pending.chatSessionId
      );
      if (target) {
        handleSwitchSession(target.id);
      }
    }

    if (pending.openDrawerOnly) return;
    const trimmed = pending.prompt.trim();
    const pendingFiles = Array.isArray(pending.attachments) ? pending.attachments : [];
    if (!trimmed && pendingFiles.length === 0) return;

    let explicitSessionId = pending.chatSessionId;
    if (!explicitSessionId) {
      const currentActive = ownedSessionsRef.current.data.sessions.find(
        (item) => item.id === ownedSessionsRef.current.data.activeSessionId
      );
      if (currentActive && currentActive.messages.length > 0) {
        const fresh = createEmptyProjectChatSession(projectId);
        explicitSessionId = fresh.id;
        setOwnedSessions((prev) => ({
          ownerProjectId: projectId,
          data: {
            version: 1,
            activeSessionId: fresh.id,
            sessions: [fresh, ...prev.data.sessions],
          },
        }));
      }
    }

    if (pending.autoSend && bridgeAvailable && !isRunning) {
      void sendPromptText(trimmed, explicitSessionId, pendingFiles);
    } else {
      if (trimmed) {
        runtime.thread.composer.setText(trimmed);
      }
      if (pendingFiles.length > 0) {
        setPendingAttachments(pendingFiles);
      }
    }
  }, [activeProjectOpen, bridgeAvailable, handleSwitchSession, isRunning, projectId, runtime, sendPromptText]);

  const handleRevertTurn = useCallback(() => {
    if (isRunning) return;
    useProjectStore.getState().revertLastAiTurn();
    setError(null);

    const currentSnapshot = ownedSessionsRef.current;
    const targetId =
      currentSnapshot.data.activeSessionId || currentSnapshot.data.sessions[0]?.id || null;
    const targetSession = targetId
      ? currentSnapshot.data.sessions.find((item) => item.id === targetId) ?? null
      : null;

    let revertedPromptText = '';
    let revertedAttachments: StoredChatAttachment[] = [];
    if (targetSession) {
      for (let i = targetSession.messages.length - 1; i >= 0; i -= 1) {
        const msg = targetSession.messages[i];
        if (msg?.role === 'user') {
          revertedPromptText = msg.text;
          revertedAttachments = Array.isArray(msg.attachments) ? msg.attachments : [];
          break;
        }
      }
    }

    setOwnedSessions((prev) => updateSessionMessages(prev, targetId, (msgs, session) => {
      let lastUserIdx = -1;
      for (let i = msgs.length - 1; i >= 0; i -= 1) {
        if (msgs[i]?.role === 'user') {
          lastUserIdx = i;
          break;
        }
      }
      if (lastUserIdx < 0) {
        return { messages: msgs, touchUpdatedAt: false };
      }
      const nextMessages = msgs.slice(0, lastUserIdx);
      const resetUnlockedTitle = nextMessages.length === 0 && !session.titleLocked;
      return {
        messages: nextMessages,
        ...(resetUnlockedTitle ? { title: '' } : {}),
      };
    }));

    backendBoundChatSessionIdRef.current = null;

    if (revertedPromptText) {
      try {
        const existingComposerText = runtime.thread.composer.getState().text;
        if (!existingComposerText || !existingComposerText.trim()) {
          runtime.thread.composer.setText(revertedPromptText);
        }
      } catch {
        // Ignore composer state access errors if unmounted
      }
    }
    if (revertedAttachments.length > 0 && pendingAttachmentsRef.current.length === 0) {
      setPendingAttachments(revertedAttachments);
    }
  }, [isRunning, runtime]);

  const handleStop = useCallback(() => {
    void stopActiveSession();
  }, [stopActiveSession]);

  const handleRetryProbe = useCallback(() => {
    setProbeTrigger((count) => count + 1);
  }, []);

  return {
    runtime,
    projectOpen: activeProjectOpen,
    bridgeAvailable,
    isScriptedBackend,
    sessionState,
    daemonState,
    selectableModels,
    selectedModel,
    readOnlyByAi,
    hasAiCheckpoint,
    isRunning,
    sessionActive,
    hasMessages: activeMessages.length > 0,
    sessions: ownedSessions.data.sessions,
    activeSessionId: activeSession?.id ?? null,
    activeSessionTitle: activeSession?.title ?? '',
    error,
    pendingAttachments,
    attachmentsByMessageId,
    onAddAssetAttachments: handleAddAssetAttachments,
    onRemoveAttachment: handleRemoveAttachment,
    onSubmitPendingAttachments: handleSubmitPendingAttachments,
    onSelectModel: handleSelectModel,
    onRetryProbe: handleRetryProbe,
    onStop: handleStop,
    onRevertTurn: handleRevertTurn,
    onCreateSession: handleCreateSession,
    onSwitchSession: handleSwitchSession,
    onRenameSession: handleRenameSession,
    onArchiveSession: handleArchiveSession,
    onUnarchiveSession: handleUnarchiveSession,
    onDeleteSession: handleDeleteSession,
  };
};
