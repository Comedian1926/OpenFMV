export const PROJECT_CHAT_SESSIONS_KEY_PREFIX = 'openfmv-project-chat-sessions-v1:';

const MAX_SESSIONS_PER_PROJECT = 30;
const MAX_TOOL_RESULT_SERIALIZED_CHARS = 8192;
const DEFAULT_CONTEXT_MAX_CHARS = 6000;
const MAX_CONTEXT_MESSAGES = 12;

const MAX_ATTACHMENT_TEXT_CHARS = 8000;

export interface StoredChatAttachment {
  id: string;
  assetId: string;
  name: string;
  type: 'image' | 'video' | 'audio' | 'text';
  localPath?: string;
  duration?: number;
  textContent?: string;
}

export interface StoredAssistantTurnPartText {
  type: 'text';
  text: string;
  messageId?: string;
}

export interface StoredAssistantTurnPartReasoning {
  type: 'reasoning';
  text: string;
}

export interface StoredAssistantTurnPartToolCall {
  type: 'tool-call';
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  argsText: string;
  status: 'running' | 'completed' | 'failed';
  summary?: string;
  detailType?: string;
  result?: unknown;
  isError?: boolean;
  error?: string;
}

export type StoredAssistantTurnPart =
  | StoredAssistantTurnPartText
  | StoredAssistantTurnPartReasoning
  | StoredAssistantTurnPartToolCall;

export type StoredChatMessage =
  | {
      id: string;
      role: 'user' | 'system';
      text: string;
      attachments?: StoredChatAttachment[];
      createdAt: string;
    }
  | {
      id: string;
      role: 'assistant';
      parts: StoredAssistantTurnPart[];
      status: 'running' | 'complete' | 'error' | 'cancelled';
      error?: string;
      createdAt: string;
    };

export interface ProjectChatSession {
  id: string;
  projectId: string;
  title: string;
  titleLocked?: boolean;
  status: 'regular' | 'archived';
  messages: StoredChatMessage[];
  provider?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectChatSessionsStoreData {
  version: 1;
  activeSessionId: string | null;
  sessions: ProjectChatSession[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const createSessionId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
};

export const getProjectChatSessionsStorageKey = (projectId: string): string => (
  `${PROJECT_CHAT_SESSIONS_KEY_PREFIX}${projectId}`
);

export const deriveSessionTitleFromPrompt = (prompt: string): string => {
  const normalized = prompt.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  return normalized.length > 36 ? `${normalized.slice(0, 36)}…` : normalized;
};

export const createEmptyProjectChatSession = (projectId: string): ProjectChatSession => {
  const now = new Date().toISOString();
  return {
    id: createSessionId(),
    projectId,
    title: '',
    status: 'regular',
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
};

const truncateToolResult = (result: unknown): unknown => {
  if (result === undefined || result === null) return result;
  try {
    const serialized = typeof result === 'string' ? result : JSON.stringify(result);
    if (!serialized || serialized.length <= MAX_TOOL_RESULT_SERIALIZED_CHARS) {
      return result;
    }
    return {
      truncated: true,
      preview: serialized.slice(0, 1200),
    };
  } catch {
    return { truncated: true, preview: String(result).slice(0, 1200) };
  }
};

const sanitizePartForStorage = (part: StoredAssistantTurnPart): StoredAssistantTurnPart => {
  if (part.type !== 'tool-call') {
    return part;
  }
  return {
    ...part,
    ...(part.result !== undefined ? { result: truncateToolResult(part.result) } : {}),
  };
};

const normalizeStoredAttachment = (raw: unknown): StoredChatAttachment | null => {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const assetId = typeof raw.assetId === 'string' && raw.assetId.trim() ? raw.assetId.trim() : id;
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '';
  const type = raw.type === 'image' || raw.type === 'video' || raw.type === 'audio' || raw.type === 'text'
    ? raw.type
    : null;
  if (!id || !name || !type) return null;
  return {
    id,
    assetId,
    name,
    type,
    ...(typeof raw.localPath === 'string' && raw.localPath.trim() ? { localPath: raw.localPath.trim() } : {}),
    ...(typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration > 0
      ? { duration: raw.duration }
      : {}),
    ...(typeof raw.textContent === 'string' && raw.textContent.length > 0
      ? { textContent: raw.textContent.slice(0, MAX_ATTACHMENT_TEXT_CHARS) }
      : {}),
  };
};

const sanitizeAttachmentForStorage = (attachment: StoredChatAttachment): StoredChatAttachment => ({
  ...attachment,
  ...(typeof attachment.textContent === 'string'
    ? { textContent: attachment.textContent.slice(0, MAX_ATTACHMENT_TEXT_CHARS) }
    : {}),
});

const sanitizeSessionForStorage = (session: ProjectChatSession): ProjectChatSession => ({
  ...session,
  messages: session.messages.map((message) => {
    if (message.role !== 'assistant') {
      if (!message.attachments || message.attachments.length === 0) {
        return message;
      }
      return {
        ...message,
        attachments: message.attachments.map(sanitizeAttachmentForStorage),
      };
    }
    return {
      ...message,
      parts: message.parts.map(sanitizePartForStorage),
    };
  }),
});

export const sanitizeSessionsForStorage = (
  data: ProjectChatSessionsStoreData
): ProjectChatSessionsStoreData => {
  const sorted = [...data.sessions].sort(
    (first, second) => new Date(second.updatedAt).getTime() - new Date(first.updatedAt).getTime()
  );

  let capped = sorted.slice(0, MAX_SESSIONS_PER_PROJECT);
  if (
    data.activeSessionId &&
    !capped.some((session) => session.id === data.activeSessionId)
  ) {
    const active = sorted.find((session) => session.id === data.activeSessionId);
    if (active) {
      capped = [active, ...capped.slice(0, MAX_SESSIONS_PER_PROJECT - 1)];
    }
  }

  return {
    version: 1,
    activeSessionId: data.activeSessionId,
    sessions: capped.map(sanitizeSessionForStorage),
  };
};

const normalizeStoredPart = (raw: unknown): StoredAssistantTurnPart | null => {
  if (!isRecord(raw) || typeof raw.type !== 'string') return null;

  if (raw.type === 'text' && typeof raw.text === 'string') {
    return {
      type: 'text',
      text: raw.text,
      ...(typeof raw.messageId === 'string' ? { messageId: raw.messageId } : {}),
    };
  }

  if (raw.type === 'reasoning' && typeof raw.text === 'string') {
    return {
      type: 'reasoning',
      text: raw.text,
    };
  }

  if (raw.type === 'tool-call' && typeof raw.toolName === 'string') {
    const toolCallId = typeof raw.toolCallId === 'string' && raw.toolCallId
      ? raw.toolCallId
      : createSessionId();
    const args = isRecord(raw.args) ? raw.args : {};
    const argsText = typeof raw.argsText === 'string' ? raw.argsText : JSON.stringify(args);
    const wasRunning = raw.status === 'running' || (raw.result === undefined && !raw.isError);
    const status: 'running' | 'completed' | 'failed' = wasRunning
      ? 'failed'
      : raw.status === 'failed' || raw.isError === true
        ? 'failed'
        : 'completed';
    const result = wasRunning
      ? { error: 'Interrupted' }
      : raw.result !== undefined
        ? raw.result
        : status === 'failed'
          ? { error: typeof raw.error === 'string' ? raw.error : 'Interrupted' }
          : { ok: true };

    return {
      type: 'tool-call',
      toolCallId,
      toolName: raw.toolName,
      args,
      argsText,
      status,
      ...(typeof raw.summary === 'string' ? { summary: raw.summary } : {}),
      ...(typeof raw.detailType === 'string' ? { detailType: raw.detailType } : {}),
      result,
      ...(status === 'failed' ? { isError: true } : {}),
      ...(typeof raw.error === 'string'
        ? { error: raw.error }
        : wasRunning
          ? { error: 'Interrupted' }
          : {}),
    };
  }

  return null;
};

const normalizeStoredMessage = (raw: unknown): StoredChatMessage | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  const createdAt = typeof raw.createdAt === 'string' && raw.createdAt
    ? raw.createdAt
    : new Date().toISOString();

  if ((raw.role === 'user' || raw.role === 'system') && typeof raw.text === 'string') {
    const attachments = Array.isArray(raw.attachments)
      ? raw.attachments
          .map(normalizeStoredAttachment)
          .filter((item): item is StoredChatAttachment => item !== null)
      : [];
    return {
      id: raw.id,
      role: raw.role,
      text: raw.text,
      ...(attachments.length > 0 ? { attachments } : {}),
      createdAt,
    };
  }

  if (raw.role === 'assistant' && Array.isArray(raw.parts)) {
    const parts = raw.parts
      .map(normalizeStoredPart)
      .filter((part): part is StoredAssistantTurnPart => part !== null);
    const status: 'running' | 'complete' | 'error' | 'cancelled' =
      raw.status === 'running'
        ? 'cancelled'
        : raw.status === 'error' || raw.status === 'cancelled' || raw.status === 'complete'
          ? raw.status
          : 'complete';

    return {
      id: raw.id,
      role: 'assistant',
      parts,
      status,
      ...(typeof raw.error === 'string' ? { error: raw.error } : {}),
      createdAt,
    };
  }

  return null;
};

const normalizeLoadedSession = (
  raw: unknown,
  fallbackProjectId: string
): ProjectChatSession | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  const now = new Date().toISOString();
  const createdAt = typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now;
  const updatedAt = typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : createdAt;
  const messages = Array.isArray(raw.messages)
    ? raw.messages
        .map(normalizeStoredMessage)
        .filter((msg): msg is StoredChatMessage => msg !== null)
    : [];

  return {
    id: raw.id,
    projectId: typeof raw.projectId === 'string' && raw.projectId ? raw.projectId : fallbackProjectId,
    title: typeof raw.title === 'string' ? raw.title : '',
    ...(raw.titleLocked === true ? { titleLocked: true } : {}),
    status: raw.status === 'archived' ? 'archived' : 'regular',
    messages,
    ...(typeof raw.provider === 'string' && raw.provider ? { provider: raw.provider } : {}),
    createdAt,
    updatedAt,
  };
};

export const ensureValidProjectChatSessions = (
  projectId: string,
  data: ProjectChatSessionsStoreData
): ProjectChatSessionsStoreData => {
  const sessions = [...data.sessions];
  const hasRegular = sessions.some((session) => session.status === 'regular');
  if (!hasRegular) {
    sessions.unshift(createEmptyProjectChatSession(projectId));
  }

  const activeExists = data.activeSessionId
    ? sessions.some((session) => session.id === data.activeSessionId)
    : false;
  const fallbackRegular = sessions
    .filter((session) => session.status === 'regular')
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];

  return {
    version: 1,
    activeSessionId: activeExists ? data.activeSessionId : (fallbackRegular?.id ?? sessions[0]?.id ?? null),
    sessions,
  };
};

export const loadProjectChatSessions = (projectId: string): ProjectChatSessionsStoreData => {
  if (!projectId) {
    return { version: 1, activeSessionId: null, sessions: [] };
  }

  if (typeof window === 'undefined') {
    const initial = createEmptyProjectChatSession(projectId);
    return { version: 1, activeSessionId: initial.id, sessions: [initial] };
  }

  try {
    const raw = window.localStorage.getItem(getProjectChatSessionsStorageKey(projectId));
    if (!raw) {
      const initial = createEmptyProjectChatSession(projectId);
      return { version: 1, activeSessionId: initial.id, sessions: [initial] };
    }

    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !Array.isArray(parsed.sessions)) {
      const initial = createEmptyProjectChatSession(projectId);
      return { version: 1, activeSessionId: initial.id, sessions: [initial] };
    }

    const sessions = parsed.sessions
      .map((item) => normalizeLoadedSession(item, projectId))
      .filter((item): item is ProjectChatSession => item !== null);

    return ensureValidProjectChatSessions(projectId, {
      version: 1,
      activeSessionId: typeof parsed.activeSessionId === 'string' ? parsed.activeSessionId : null,
      sessions,
    });
  } catch {
    const initial = createEmptyProjectChatSession(projectId);
    return { version: 1, activeSessionId: initial.id, sessions: [initial] };
  }
};

export const saveProjectChatSessions = (
  projectId: string,
  data: ProjectChatSessionsStoreData
): void => {
  if (!projectId || typeof window === 'undefined') return;

  const key = getProjectChatSessionsStorageKey(projectId);
  let payload = sanitizeSessionsForStorage(data);

  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      window.localStorage.setItem(key, JSON.stringify(payload));
      return;
    } catch {
      if (payload.sessions.length <= 1) {
        return;
      }
      const trimmedSessions = [...payload.sessions];
      const dropIndex = trimmedSessions.findLastIndex(
        (session) => session.id !== payload.activeSessionId && session.status === 'archived'
      );
      if (dropIndex >= 0) {
        trimmedSessions.splice(dropIndex, 1);
      } else {
        const oldestInactive = trimmedSessions.findLastIndex(
          (session) => session.id !== payload.activeSessionId
        );
        if (oldestInactive < 0) return;
        trimmedSessions.splice(oldestInactive, 1);
      }
      payload = { ...payload, sessions: trimmedSessions };
    }
  }
};

export const buildSessionConversationContext = (
  messages: StoredChatMessage[],
  maxChars = DEFAULT_CONTEXT_MAX_CHARS
): string | undefined => {
  const lines: string[] = [];
  const recent = messages.slice(-MAX_CONTEXT_MESSAGES);

  for (const message of recent) {
    if (message.role === 'user') {
      const text = message.text.trim();
      if (text) lines.push(`User: ${text}`);
      continue;
    }

    if (message.role === 'assistant') {
      const textBlocks = message.parts
        .filter((part): part is StoredAssistantTurnPartText => part.type === 'text')
        .map((part) => part.text.trim())
        .filter(Boolean);
      const toolNames = message.parts
        .filter((part): part is StoredAssistantTurnPartToolCall => part.type === 'tool-call')
        .map((part) => part.toolName);

      if (textBlocks.length === 0 && toolNames.length === 0) continue;

      const summaryParts: string[] = [];
      if (toolNames.length > 0) {
        summaryParts.push(`[Tools used: ${Array.from(new Set(toolNames)).join(', ')}]`);
      }
      if (textBlocks.length > 0) {
        summaryParts.push(textBlocks.join('\n'));
      }
      lines.push(`Assistant: ${summaryParts.join(' ')}`);
    }
  }

  if (lines.length === 0) return undefined;

  const joined = lines.join('\n\n');
  if (joined.length <= maxChars) return joined;
  return `…\n${joined.slice(joined.length - maxChars)}`;
};
