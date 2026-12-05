'use client';

import React, { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';

import { ThreadListPrimitive } from '@assistant-ui/react';
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronRight,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';

import type { ProjectChatSession } from '@/app/_core/ai';

export interface AssistantSessionListProps {
  sessions: ProjectChatSession[];
  activeSessionId: string | null;
  isRunning: boolean;
  onCreateSession: () => void;
  onSwitchSession: (sessionId: string) => void;
  onRenameSession: (sessionId: string, title: string) => void;
  onArchiveSession: (sessionId: string) => void;
  onUnarchiveSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onCloseList: () => void;
}

const formatRelativeTimestamp = (iso: string, justNowLabel: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  if (diffMs < 60_000) return justNowLabel;
  const now = new Date();
  const sameDay =
    now.getFullYear() === date.getFullYear() &&
    now.getMonth() === date.getMonth() &&
    now.getDate() === date.getDate();
  if (sameDay) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const sessionMatchesQuery = (session: ProjectChatSession, normalizedQuery: string): boolean => {
  if (!normalizedQuery) return true;
  if (session.title.toLowerCase().includes(normalizedQuery)) return true;
  return session.messages.some((message) => {
    if (message.role !== 'assistant') {
      return message.text.toLowerCase().includes(normalizedQuery);
    }
    return message.parts.some(
      (part) =>
        (part.type === 'text' || part.type === 'reasoning') &&
        part.text.toLowerCase().includes(normalizedQuery)
    );
  });
};

export const AssistantSessionList: React.FC<AssistantSessionListProps> = ({
  sessions,
  activeSessionId,
  isRunning,
  onCreateSession,
  onSwitchSession,
  onRenameSession,
  onArchiveSession,
  onUnarchiveSession,
  onDeleteSession,
  onCloseList,
}) => {
  const t = useTranslations('ai');
  const chatT = useTranslations('chat');
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');

  const normalizedQuery = query.trim().toLowerCase();

  const { regularSessions, archivedSessions } = useMemo(() => {
    const sorted = [...sessions]
      .filter((session) => sessionMatchesQuery(session, normalizedQuery))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    return {
      regularSessions: sorted.filter((session) => session.status === 'regular'),
      archivedSessions: sorted.filter((session) => session.status === 'archived'),
    };
  }, [normalizedQuery, sessions]);

  const startRename = (session: ProjectChatSession) => {
    setEditingId(session.id);
    setEditingDraft(session.title || chatT('newChat'));
  };

  const commitRename = (sessionId: string) => {
    onRenameSession(sessionId, editingDraft);
    setEditingId(null);
    setEditingDraft('');
  };

  const cancelRename = () => {
    setEditingId(null);
    setEditingDraft('');
  };

  const renderSessionRow = (session: ProjectChatSession) => {
    const isActive = session.id === activeSessionId;
    const isEditing = editingId === session.id;
    const isArchived = session.status === 'archived';
    const displayTitle = session.title || chatT('newChat');
    const visibleMessageCount = session.messages.filter((msg) => msg.role !== 'system').length;
    const timeLabel = formatRelativeTimestamp(session.updatedAt, chatT('justNow'));

    return (
      <div
        key={session.id}
        data-testid={`ai-session-item-${session.id}`}
        data-active={String(isActive)}
        className={`group flex items-center gap-2 rounded-[10px] px-2.5 py-2 transition ${
          isActive
            ? 'bg-white/[0.08] text-white'
            : 'text-white/75 hover:bg-white/[0.045] hover:text-white'
        }`}
      >
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            isActive ? 'bg-[#d97757]' : 'bg-white/20 group-hover:bg-white/35'
          }`}
        />

        {isEditing ? (
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <input
              type="text"
              autoFocus
              value={editingDraft}
              data-testid="ai-session-rename-input"
              onChange={(event) => setEditingDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitRename(session.id);
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  cancelRename();
                }
              }}
              onBlur={() => commitRename(session.id)}
              className="nodrag nowheel h-6 min-w-0 flex-1 rounded-[6px] border border-white/20 bg-[#141413] px-2 text-xs text-white outline-none focus:border-[#d97757]/60"
            />
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => commitRename(session.id)}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-emerald-300 hover:bg-white/[0.08]"
              aria-label={t('renameSession')}
            >
              <Check size={12} strokeWidth={2} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={isRunning}
            onClick={() => {
              onSwitchSession(session.id);
              onCloseList();
            }}
            className="min-w-0 flex-1 text-left disabled:cursor-not-allowed"
          >
            <div className="truncate text-[12.5px] font-medium leading-tight">
              {displayTitle}
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-white/40">
              <span>
                {visibleMessageCount > 0
                  ? t('sessionMessagesCount', { count: visibleMessageCount })
                  : chatT('noMessages')}
              </span>
              {timeLabel && (
                <>
                  <span>·</span>
                  <span>{timeLabel}</span>
                </>
              )}
            </div>
          </button>
        )}

        {!isEditing && (
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              disabled={isRunning}
              data-testid={`ai-session-rename-${session.id}`}
              onClick={(event) => {
                event.stopPropagation();
                startRename(session);
              }}
              title={t('renameSession')}
              aria-label={t('renameSession')}
              className="grid h-6 w-6 place-items-center rounded-[6px] text-white/45 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-35"
            >
              <Pencil size={12} strokeWidth={1.75} />
            </button>

            {isArchived ? (
              <button
                type="button"
                disabled={isRunning}
                data-testid={`ai-session-unarchive-${session.id}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onUnarchiveSession(session.id);
                }}
                title={t('unarchiveSession')}
                aria-label={t('unarchiveSession')}
                className="grid h-6 w-6 place-items-center rounded-[6px] text-white/45 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-35"
              >
                <ArchiveRestore size={12} strokeWidth={1.75} />
              </button>
            ) : (
              <button
                type="button"
                disabled={isRunning}
                data-testid={`ai-session-archive-${session.id}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onArchiveSession(session.id);
                }}
                title={t('archiveSession')}
                aria-label={t('archiveSession')}
                className="grid h-6 w-6 place-items-center rounded-[6px] text-white/45 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-35"
              >
                <Archive size={12} strokeWidth={1.75} />
              </button>
            )}

            <button
              type="button"
              disabled={isRunning}
              data-testid={`ai-session-delete-${session.id}`}
              onClick={(event) => {
                event.stopPropagation();
                onDeleteSession(session.id);
              }}
              title={t('deleteSession')}
              aria-label={t('deleteSession')}
              className="grid h-6 w-6 place-items-center rounded-[6px] text-white/45 transition hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-35"
            >
              <Trash2 size={12} strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <ThreadListPrimitive.Root
      data-testid="ai-session-list-panel"
      className="absolute inset-0 z-20 flex flex-col bg-[#141413]/98 backdrop-blur-xl animate-in fade-in duration-150"
    >
      <div className="flex items-center gap-2 border-b border-white/[0.06] px-3 py-2.5">
        <div className="relative flex-1">
          <Search
            size={13}
            strokeWidth={1.75}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-white/35"
          />
          <input
            type="text"
            value={query}
            data-testid="ai-session-search"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('searchSessionsPlaceholder')}
            className="nodrag nowheel h-8 w-full rounded-[9px] border border-white/[0.08] bg-[#1c1c1a] pl-8 pr-7 text-xs text-white outline-none placeholder:text-white/35 focus:border-white/[0.18]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-1.5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded text-white/40 hover:text-white/80"
            >
              <X size={12} strokeWidth={1.75} />
            </button>
          )}
        </div>

        <ThreadListPrimitive.New
          data-testid="ai-session-create"
          disabled={isRunning}
          onClick={() => {
            onCreateSession();
            onCloseList();
          }}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[9px] border border-white/[0.10] bg-white/[0.07] px-2.5 text-xs font-medium text-white/90 transition hover:bg-white/[0.12] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus size={13} strokeWidth={2} />
          <span>{chatT('newChat')}</span>
        </ThreadListPrimitive.New>
      </div>

      <div className="nodrag nowheel min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5">
        {regularSessions.length === 0 && archivedSessions.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-white/40">
            <MessageSquare size={18} strokeWidth={1.5} className="mb-2 text-white/25" />
            <span>{t('noMatchingSessions')}</span>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {regularSessions.map(renderSessionRow)}

            {archivedSessions.length > 0 && (
              <div className="mt-3 border-t border-white/[0.06] pt-2">
                <button
                  type="button"
                  data-testid="ai-archived-sessions-toggle"
                  onClick={() => setShowArchived((prev) => !prev)}
                  className="flex w-full items-center gap-1.5 rounded-[7px] px-2 py-1 text-left text-[11.5px] font-medium text-white/45 transition hover:bg-white/[0.04] hover:text-white/75"
                >
                  <ChevronRight
                    size={12}
                    strokeWidth={1.75}
                    className={`shrink-0 transition-transform ${showArchived ? 'rotate-90' : ''}`}
                  />
                  <span>{t('archivedSessions', { count: archivedSessions.length })}</span>
                </button>
                {showArchived && (
                  <div className="mt-1 flex flex-col gap-1">
                    {archivedSessions.map(renderSessionRow)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </ThreadListPrimitive.Root>
  );
};
