import type { StoredChatAttachment } from './projectChatSessions';

export const RECENT_AI_SESSIONS_STORAGE_KEY = 'openfmv-recent-ai-sessions-v1';
export const PENDING_AI_PROMPT_STORAGE_KEY = 'openfmv-pending-ai-prompt-v1';

const MAX_RECENT_AI_SESSIONS = 12;

export interface RecentAiSessionItem {
  id: string;
  projectId: string;
  projectTitle: string;
  prompt: string;
  chatSessionId?: string;
  updatedAt: string;
}

export interface PendingAiPrompt {
  projectId: string;
  prompt: string;
  autoSend?: boolean;
  openDrawerOnly?: boolean;
  chatSessionId?: string;
  attachments?: StoredChatAttachment[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null
);

const isValidSessionItem = (value: unknown): value is RecentAiSessionItem => {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.projectId === 'string' &&
    value.projectId.length > 0 &&
    typeof value.projectTitle === 'string' &&
    typeof value.prompt === 'string' &&
    value.prompt.length > 0 &&
    typeof value.updatedAt === 'string' &&
    value.updatedAt.length > 0
  );
};

const sortSessionsByRecency = (items: RecentAiSessionItem[]): RecentAiSessionItem[] => (
  [...items].sort(
    (first, second) => new Date(second.updatedAt).getTime() - new Date(first.updatedAt).getTime()
  )
);

const persistRecentAiSessions = (items: RecentAiSessionItem[]): RecentAiSessionItem[] => {
  const capped = sortSessionsByRecency(items).slice(0, MAX_RECENT_AI_SESSIONS);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RECENT_AI_SESSIONS_STORAGE_KEY, JSON.stringify(capped));
    } catch {
      // Ignore storage quota errors for optional recent session history
    }
  }
  return capped;
};

const createSessionId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
};

export const listRecentAiSessions = (): RecentAiSessionItem[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_AI_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortSessionsByRecency(parsed.filter(isValidSessionItem));
  } catch {
    return [];
  }
};

export const recordRecentAiSession = (input: {
  projectId: string;
  projectTitle: string;
  prompt: string;
  chatSessionId?: string;
}): RecentAiSessionItem[] => {
  const trimmedPrompt = input.prompt.trim();
  if (!trimmedPrompt || !input.projectId) {
    return listRecentAiSessions();
  }

  const now = new Date().toISOString();
  const existing = listRecentAiSessions();
  const matchedIndex = existing.findIndex((item) => (
    input.chatSessionId
      ? item.projectId === input.projectId && item.chatSessionId === input.chatSessionId
      : item.projectId === input.projectId && item.prompt === trimmedPrompt
  ));

  if (matchedIndex >= 0) {
    const updated: RecentAiSessionItem = {
      ...existing[matchedIndex],
      projectTitle: input.projectTitle || existing[matchedIndex].projectTitle,
      prompt: trimmedPrompt,
      ...(input.chatSessionId ? { chatSessionId: input.chatSessionId } : {}),
      updatedAt: now,
    };
    const next = [
      updated,
      ...existing.slice(0, matchedIndex),
      ...existing.slice(matchedIndex + 1),
    ];
    return persistRecentAiSessions(next);
  }

  const entry: RecentAiSessionItem = {
    id: createSessionId(),
    projectId: input.projectId,
    projectTitle: input.projectTitle,
    prompt: trimmedPrompt,
    ...(input.chatSessionId ? { chatSessionId: input.chatSessionId } : {}),
    updatedAt: now,
  };
  return persistRecentAiSessions([entry, ...existing]);
};

export const removeRecentAiSession = (sessionId: string): RecentAiSessionItem[] => {
  const next = listRecentAiSessions().filter((item) => item.id !== sessionId);
  return persistRecentAiSessions(next);
};

export const setPendingAiPrompt = (payload: PendingAiPrompt): void => {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(PENDING_AI_PROMPT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
};

export const peekPendingAiPrompt = (): PendingAiPrompt | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_AI_PROMPT_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    if (typeof parsed.projectId !== 'string' || parsed.projectId.length === 0) return null;
    if (typeof parsed.prompt !== 'string') return null;
    const attachments: StoredChatAttachment[] = Array.isArray(parsed.attachments)
      ? parsed.attachments
          .filter((item): item is StoredChatAttachment => (
            isRecord(item) &&
            typeof item.id === 'string' &&
            typeof item.assetId === 'string' &&
            typeof item.name === 'string' &&
            (item.type === 'image' || item.type === 'video' || item.type === 'audio' || item.type === 'text')
          ))
      : [];
    return {
      projectId: parsed.projectId,
      prompt: parsed.prompt,
      autoSend: parsed.autoSend === true,
      openDrawerOnly: parsed.openDrawerOnly === true,
      ...(typeof parsed.chatSessionId === 'string' && parsed.chatSessionId.length > 0
        ? { chatSessionId: parsed.chatSessionId }
        : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
    };
  } catch {
    return null;
  }
};

export const consumePendingAiPrompt = (projectId: string): PendingAiPrompt | null => {
  const pending = peekPendingAiPrompt();
  if (!pending || pending.projectId !== projectId) return null;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(PENDING_AI_PROMPT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return pending;
};
