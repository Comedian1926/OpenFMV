'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Eye,
  EyeOff,
  Film,
  Layers,
  Lock,
  MousePointerClick,
  Music2,
  Plus,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';

import {
  canDeleteTimelineTrack,
  canTimelineTrackBeHidden,
  canTimelineTrackHaveAudio,
  getNodeTimelineTrackHeight,
  getTrackMediaRole,
  TIMELINE_TRACK_GAP_PX,
  TimelineTrack,
  useProjectStore,
} from '@/app/_core';

import { useTimelineView } from './useTimelineView';

export interface TrackHeadersProps {
  nodeId: string;
  tracks: TimelineTrack[];
  readOnly?: boolean;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  onScroll?: (scrollTop: number) => void;
}

interface TrackHeaderContextMenu {
  trackId: string;
  x: number;
  y: number;
}

const ICON_STROKE = 1.75;

const getTrackIcon = (track: TimelineTrack) => {
  if (track.type === 'interaction') return MousePointerClick;
  const role = getTrackMediaRole(track);
  if (role === 'audio') return Music2;
  if (role === 'overlay') return Layers;
  return Film;
};

export const TrackHeaders: React.FC<TrackHeadersProps> = ({
  nodeId,
  tracks,
  readOnly = false,
  scrollRef,
  onScroll,
}) => {
  const t = useTranslations('nodeTimeline');
  const selectedTrackId = useTimelineView((state) => state.selectedTrackId);
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<TrackHeaderContextMenu | null>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isAddMenuOpen && !contextMenu) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (isAddMenuOpen && addMenuRef.current && !addMenuRef.current.contains(event.target as Node)) {
        setIsAddMenuOpen(false);
      }
      if (contextMenu) {
        const target = event.target as HTMLElement | null;
        if (!target?.closest('[data-track-header-context-menu]')) {
          setContextMenu(null);
        }
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsAddMenuOpen(false);
        setContextMenu(null);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu, isAddMenuOpen]);

  const updateTrack = (
    trackId: string,
    patch: Partial<Pick<TimelineTrack, 'locked' | 'hidden' | 'muted' | 'collapsed'>>
  ) => {
    if (readOnly) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.updateTrack',
      payload: { nodeId, trackId, patch },
    });
  };

  const removeTrack = (trackId: string) => {
    if (readOnly) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.removeTrack',
      payload: { nodeId, trackId },
    });
  };

  const addTrack = (
    trackType: TimelineTrack['type'],
    mediaRole?: TimelineTrack['mediaRole'],
    afterTrackId?: string
  ) => {
    if (readOnly) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.addTrack',
      payload: { nodeId, trackType, mediaRole, afterTrackId },
    });
  };

  const moveTrack = (trackId: string, direction: 'up' | 'down') => {
    if (readOnly) return;
    const currentIndex = tracks.findIndex((item) => item.id === trackId);
    if (currentIndex < 0) return;
    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= tracks.length) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.reorderTrack',
      payload: { nodeId, trackId, targetIndex },
    });
  };

  const contextTrackIndex = contextMenu ? tracks.findIndex((item) => item.id === contextMenu.trackId) : -1;
  const contextTrack = contextTrackIndex >= 0 ? tracks[contextTrackIndex] : null;

  return (
    <aside
      data-testid="timeline-track-headers"
      className="grid min-h-0 grid-rows-[36px_minmax(0,1fr)] border-r border-white/[0.08] bg-[#191918] select-none"
    >
      <div ref={addMenuRef} className="relative flex h-9 items-center justify-end border-b border-white/[0.08] bg-[#151514] px-1.5">
        <button
          type="button"
          data-testid="add-track-menu-trigger"
          disabled={readOnly}
          aria-expanded={isAddMenuOpen}
          aria-label={t('timeline.toolbar.addTrack')}
          title={t('timeline.toolbar.addTrack')}
          onClick={() => setIsAddMenuOpen((value) => !value)}
          className="grid h-6 w-6 place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-white/[0.08] hover:text-white disabled:opacity-35"
        >
          <Plus size={14} strokeWidth={ICON_STROKE} />
        </button>

        {isAddMenuOpen && (
          <div
            role="menu"
            className="absolute left-1.5 top-[calc(100%+4px)] z-50 w-40 overflow-hidden rounded-openfmv-tool border border-white/10 bg-[#1f1e1d] p-1 text-xs text-openfmv-sub shadow-[0_20px_70px_rgba(0,0,0,0.45)]"
          >
            <button
              type="button"
              role="menuitem"
              data-add-track="overlay"
              disabled={readOnly}
              onClick={() => {
                addTrack('media', 'overlay');
                setIsAddMenuOpen(false);
              }}
              className="flex h-openfmv-tool w-full items-center gap-2 rounded-openfmv-tool px-2 text-left transition hover:bg-white/[0.07] hover:text-white"
            >
              <Layers size={14} strokeWidth={ICON_STROKE} />
              <span className="truncate">{t('tracks.overlay')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-add-track="audio"
              disabled={readOnly}
              onClick={() => {
                addTrack('media', 'audio');
                setIsAddMenuOpen(false);
              }}
              className="flex h-openfmv-tool w-full items-center gap-2 rounded-openfmv-tool px-2 text-left transition hover:bg-white/[0.07] hover:text-white"
            >
              <Music2 size={14} strokeWidth={ICON_STROKE} />
              <span className="truncate">{t('tracks.audio')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-add-track="interaction"
              disabled={readOnly}
              onClick={() => {
                addTrack('interaction');
                setIsAddMenuOpen(false);
              }}
              className="flex h-openfmv-tool w-full items-center gap-2 rounded-openfmv-tool px-2 text-left transition hover:bg-white/[0.07] hover:text-white"
            >
              <MousePointerClick size={14} strokeWidth={ICON_STROKE} />
              <span className="truncate">{t('tracks.interaction')}</span>
            </button>
          </div>
        )}
      </div>

      <div
        ref={scrollRef}
        data-node-timeline-track-heads-scroll
        onScroll={(event) => onScroll?.(event.currentTarget.scrollTop)}
        className="min-h-0 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="flex flex-col p-1.5" style={{ gap: TIMELINE_TRACK_GAP_PX }}>
          {tracks.map((track) => {
            const Icon = getTrackIcon(track);
            const VisibilityIcon = track.hidden ? EyeOff : Eye;
            const AudioIcon = track.muted ? VolumeX : Volume2;
            const LockIcon = track.locked ? Lock : Unlock;
            const height = getNodeTimelineTrackHeight(track);
            const isSelected = selectedTrackId === track.id;
            const isCollapsed = track.collapsed === true;

            return (
              <div
                key={track.id}
                data-track-header={track.id}
                data-node-timeline-track-head-id={track.id}
                onClick={() => useTimelineView.getState().selectTrack(track.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  useTimelineView.getState().selectTrack(track.id);
                  setContextMenu({
                    trackId: track.id,
                    x: Math.min(event.clientX, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 210),
                    y: Math.min(event.clientY, (typeof window !== 'undefined' ? window.innerHeight : 768) - 240),
                  });
                }}
                style={{ height }}
                className={`flex items-center justify-end gap-0.5 rounded-openfmv-tool px-1.5 text-openfmv-sub transition ${
                  isSelected ? 'bg-white/[0.07] text-white' : 'hover:bg-white/[0.04]'
                } ${track.hidden ? 'opacity-55' : ''} ${track.locked ? 'bg-white/[0.06] text-white/75' : ''}`}
              >
                <button
                  type="button"
                  disabled={readOnly}
                  aria-label={isCollapsed ? t('timeline.toolbar.expandTrack') : t('timeline.toolbar.collapseTrack')}
                  title={isCollapsed ? t('timeline.toolbar.expandTrack') : t('timeline.toolbar.collapseTrack')}
                  onClick={(event) => {
                    event.stopPropagation();
                    updateTrack(track.id, { collapsed: !isCollapsed });
                  }}
                  className="grid h-6 w-6 place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-white/[0.07] hover:text-white disabled:opacity-40"
                >
                  <ChevronDown size={14} strokeWidth={ICON_STROKE} className={`transition ${isCollapsed ? '-rotate-90' : ''}`} />
                </button>

                {canTimelineTrackHaveAudio(track) && (
                  <button
                    type="button"
                    disabled={readOnly}
                    aria-label={track.muted ? t('timeline.toolbar.unmuteTrack') : t('timeline.toolbar.muteTrack')}
                    title={track.muted ? t('timeline.toolbar.unmuteTrack') : t('timeline.toolbar.muteTrack')}
                    onClick={(event) => {
                      event.stopPropagation();
                      updateTrack(track.id, { muted: !track.muted });
                    }}
                    className="grid h-6 w-6 place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-white/[0.07] hover:text-white disabled:opacity-40"
                  >
                    <AudioIcon size={14} strokeWidth={ICON_STROKE} className={track.muted ? 'text-rose-300' : ''} />
                  </button>
                )}

                {canTimelineTrackBeHidden(track) && (
                  <button
                    type="button"
                    disabled={readOnly}
                    aria-label={track.hidden ? t('timeline.toolbar.showTrack') : t('timeline.toolbar.hideTrack')}
                    title={track.hidden ? t('timeline.toolbar.showTrack') : t('timeline.toolbar.hideTrack')}
                    onClick={(event) => {
                      event.stopPropagation();
                      updateTrack(track.id, { hidden: !track.hidden });
                    }}
                    className="grid h-6 w-6 place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-white/[0.07] hover:text-white disabled:opacity-40"
                  >
                    <VisibilityIcon size={14} strokeWidth={ICON_STROKE} />
                  </button>
                )}

                <button
                  type="button"
                  disabled={readOnly}
                  aria-label={track.locked ? t('timeline.toolbar.unlockTrack') : t('timeline.toolbar.lockTrack')}
                  title={track.locked ? t('timeline.toolbar.unlockTrack') : t('timeline.toolbar.lockTrack')}
                  onClick={(event) => {
                    event.stopPropagation();
                    updateTrack(track.id, { locked: !track.locked });
                  }}
                  className={`grid h-6 w-6 place-items-center rounded-openfmv-tool transition hover:bg-white/[0.07] hover:text-white disabled:opacity-40 ${
                    track.locked ? 'bg-white/[0.06] text-white/75' : 'text-openfmv-muted'
                  }`}
                >
                  <LockIcon size={14} strokeWidth={ICON_STROKE} />
                </button>

                <span className="grid h-6 w-5 shrink-0 place-items-center text-openfmv-sub" title={track.name}>
                  <Icon size={14} strokeWidth={ICON_STROKE} />
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {contextMenu && contextTrack && (
        <div
          data-track-header-context-menu
          className="fixed z-50 w-[200px] overflow-hidden rounded-openfmv-tool border border-white/10 bg-[#1f1e1d] p-1.5 text-xs text-openfmv-sub shadow-[0_20px_70px_rgba(0,0,0,0.45)]"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          {canTimelineTrackHaveAudio(contextTrack) && (
            <button
              type="button"
              disabled={readOnly}
              onClick={() => {
                updateTrack(contextTrack.id, { muted: !contextTrack.muted });
                setContextMenu(null);
              }}
              className="flex h-openfmv-tool w-full items-center gap-2 rounded-openfmv-tool px-2 text-left transition hover:bg-white/[0.07] hover:text-white disabled:opacity-35"
            >
              {contextTrack.muted ? (
                <Volume2 size={14} strokeWidth={ICON_STROKE} />
              ) : (
                <VolumeX size={14} strokeWidth={ICON_STROKE} />
              )}
              <span className="truncate">{contextTrack.muted ? t('timeline.toolbar.unmuteTrack') : t('timeline.toolbar.muteTrack')}</span>
            </button>
          )}
          {canTimelineTrackBeHidden(contextTrack) && (
            <button
              type="button"
              disabled={readOnly}
              onClick={() => {
                updateTrack(contextTrack.id, { hidden: !contextTrack.hidden });
                setContextMenu(null);
              }}
              className="flex h-openfmv-tool w-full items-center gap-2 rounded-openfmv-tool px-2 text-left transition hover:bg-white/[0.07] hover:text-white disabled:opacity-35"
            >
              {contextTrack.hidden ? (
                <Eye size={14} strokeWidth={ICON_STROKE} />
              ) : (
                <EyeOff size={14} strokeWidth={ICON_STROKE} />
              )}
              <span className="truncate">{contextTrack.hidden ? t('timeline.toolbar.showTrack') : t('timeline.toolbar.hideTrack')}</span>
            </button>
          )}
          <button
            type="button"
            disabled={readOnly}
            onClick={() => {
              updateTrack(contextTrack.id, { locked: !contextTrack.locked });
              setContextMenu(null);
            }}
            className="flex h-openfmv-tool w-full items-center gap-2 rounded-openfmv-tool px-2 text-left transition hover:bg-white/[0.07] hover:text-white disabled:opacity-35"
          >
            {contextTrack.locked ? (
              <Unlock size={14} strokeWidth={ICON_STROKE} />
            ) : (
              <Lock size={14} strokeWidth={ICON_STROKE} />
            )}
            <span className="truncate">{contextTrack.locked ? t('timeline.toolbar.unlockTrack') : t('timeline.toolbar.lockTrack')}</span>
          </button>
          <button
            type="button"
            disabled={readOnly}
            onClick={() => {
              addTrack(contextTrack.type, contextTrack.type === 'media' ? getTrackMediaRole(contextTrack) : undefined, contextTrack.id);
              setContextMenu(null);
            }}
            className="flex h-openfmv-tool w-full items-center gap-2 rounded-openfmv-tool px-2 text-left transition hover:bg-white/[0.07] hover:text-white disabled:opacity-35"
          >
            <Plus size={14} strokeWidth={ICON_STROKE} />
            <span className="truncate">{t('timeline.toolbar.addTrack')}</span>
          </button>
          <button
            type="button"
            disabled={readOnly || contextTrackIndex <= 0}
            onClick={() => {
              moveTrack(contextTrack.id, 'up');
              setContextMenu(null);
            }}
            className="flex h-openfmv-tool w-full items-center gap-2 rounded-openfmv-tool px-2 text-left transition hover:bg-white/[0.07] hover:text-white disabled:opacity-35"
          >
            <ArrowUp size={14} strokeWidth={ICON_STROKE} />
            <span className="truncate">{t('timeline.toolbar.moveTrackUp')}</span>
          </button>
          <button
            type="button"
            disabled={readOnly || contextTrackIndex >= tracks.length - 1}
            onClick={() => {
              moveTrack(contextTrack.id, 'down');
              setContextMenu(null);
            }}
            className="flex h-openfmv-tool w-full items-center gap-2 rounded-openfmv-tool px-2 text-left transition hover:bg-white/[0.07] hover:text-white disabled:opacity-35"
          >
            <ArrowDown size={14} strokeWidth={ICON_STROKE} />
            <span className="truncate">{t('timeline.toolbar.moveTrackDown')}</span>
          </button>
          {canDeleteTimelineTrack(contextTrack) && (
            <>
              <div className="my-1 h-px bg-white/10" />
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  removeTrack(contextTrack.id);
                  setContextMenu(null);
                }}
                className="flex h-openfmv-tool w-full items-center gap-2 rounded-openfmv-tool px-2 text-left text-red-200 transition hover:bg-red-500/12 disabled:opacity-35"
              >
                <Trash2 size={14} strokeWidth={ICON_STROKE} />
                <span className="truncate">{t('timeline.context.deleteTrack')}</span>
              </button>
            </>
          )}
        </div>
      )}
    </aside>
  );
};

export default React.memo(TrackHeaders);
