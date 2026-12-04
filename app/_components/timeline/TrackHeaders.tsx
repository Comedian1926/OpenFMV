'use client';

import React from 'react';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Film,
  Layers,
  Lock,
  MousePointerClick,
  Music,
  Plus,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';

import {
  canDeleteTimelineTrack,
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
}

const getTrackIcon = (track: TimelineTrack) => {
  if (track.type === 'interaction') return MousePointerClick;
  const role = getTrackMediaRole(track);
  if (role === 'audio') return Music;
  if (role === 'overlay') return Layers;
  return Film;
};

export const TrackHeaders: React.FC<TrackHeadersProps> = ({ nodeId, tracks, readOnly = false }) => {
  const selectedTrackId = useTimelineView((state) => state.selectedTrackId);

  const updateTrack = (trackId: string, patch: Partial<Pick<TimelineTrack, 'locked' | 'hidden' | 'muted' | 'collapsed'>>) => {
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

  const addTrack = (trackType: TimelineTrack['type'], mediaRole?: TimelineTrack['mediaRole']) => {
    if (readOnly) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.addTrack',
      payload: { nodeId, trackType, mediaRole },
    });
  };

  return (
    <aside
      data-testid="timeline-track-headers"
      className="flex h-full w-56 shrink-0 flex-col border-r border-white/10 bg-[#0d1017] select-none"
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-white/10 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-openfmv-muted">
        <span>Tracks</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={readOnly}
            onClick={() => addTrack('media', 'overlay')}
            title="Add overlay media track"
            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium normal-case text-openfmv-sub transition hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <Plus size={10} />
            Overlay
          </button>
          <button
            type="button"
            disabled={readOnly}
            onClick={() => addTrack('media', 'audio')}
            title="Add audio track"
            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium normal-case text-openfmv-sub transition hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <Plus size={10} />
            Audio
          </button>
          <button
            type="button"
            disabled={readOnly}
            onClick={() => addTrack('interaction')}
            title="Add interaction track"
            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium normal-case text-openfmv-sub transition hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <Plus size={10} />
            UI
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2">
        <div className="flex flex-col" style={{ gap: TIMELINE_TRACK_GAP_PX }}>
          {tracks.map((track) => {
            const Icon = getTrackIcon(track);
            const height = getNodeTimelineTrackHeight(track);
            const isSelected = selectedTrackId === track.id;
            const hasAudio = canTimelineTrackHaveAudio(track);
            const canDelete = canDeleteTimelineTrack(track);

            return (
              <div
                key={track.id}
                data-track-header={track.id}
                onClick={() => useTimelineView.getState().selectTrack(track.id)}
                style={{ height }}
                className={`flex items-center justify-between gap-1 rounded-md border px-2 transition ${
                  isSelected
                    ? 'border-openfmv-accent/60 bg-white/[0.08]'
                    : 'border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.05]'
                } ${track.hidden ? 'opacity-50' : ''}`}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={track.collapsed ? 'Expand track' : 'Collapse track'}
                    onClick={(event) => {
                      event.stopPropagation();
                      updateTrack(track.id, { collapsed: !track.collapsed });
                    }}
                    className="grid h-5 w-5 shrink-0 place-items-center rounded text-openfmv-muted hover:bg-white/10 hover:text-white"
                  >
                    {track.collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                  </button>
                  <Icon size={13} className={track.type === 'interaction' ? 'shrink-0 text-openfmv-accent' : 'shrink-0 text-sky-400'} />
                  <span className="truncate text-xs font-medium text-openfmv-text" title={track.name}>
                    {track.name}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    disabled={readOnly}
                    aria-label={track.locked ? 'Unlock track' : 'Lock track'}
                    title={track.locked ? 'Unlock track' : 'Lock track'}
                    onClick={(event) => {
                      event.stopPropagation();
                      updateTrack(track.id, { locked: !track.locked });
                    }}
                    className={`grid h-6 w-6 place-items-center rounded transition ${
                      track.locked ? 'bg-amber-500/20 text-amber-300' : 'text-openfmv-muted hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {track.locked ? <Lock size={12} /> : <Unlock size={12} />}
                  </button>

                  <button
                    type="button"
                    disabled={readOnly}
                    aria-label={track.hidden ? 'Show track' : 'Hide track'}
                    title={track.hidden ? 'Show track' : 'Hide track'}
                    onClick={(event) => {
                      event.stopPropagation();
                      updateTrack(track.id, { hidden: !track.hidden });
                    }}
                    className={`grid h-6 w-6 place-items-center rounded transition ${
                      track.hidden ? 'bg-white/10 text-white' : 'text-openfmv-muted hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {track.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>

                  {hasAudio && (
                    <button
                      type="button"
                      disabled={readOnly}
                      aria-label={track.muted ? 'Unmute track' : 'Mute track'}
                      title={track.muted ? 'Unmute track' : 'Mute track'}
                      onClick={(event) => {
                        event.stopPropagation();
                        updateTrack(track.id, { muted: !track.muted });
                      }}
                      className={`grid h-6 w-6 place-items-center rounded transition ${
                        track.muted ? 'bg-rose-500/20 text-rose-300' : 'text-openfmv-muted hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                    </button>
                  )}

                  {canDelete && (
                    <button
                      type="button"
                      disabled={readOnly}
                      aria-label="Delete track"
                      title="Delete track"
                      onClick={(event) => {
                        event.stopPropagation();
                        removeTrack(track.id);
                      }}
                      className="grid h-6 w-6 place-items-center rounded text-openfmv-muted transition hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
};

export default React.memo(TrackHeaders);
