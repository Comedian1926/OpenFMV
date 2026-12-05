'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  AlignLeft,
  AlignRight,
  Bookmark,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Lock,
  MousePointerClick,
  Music2,
  Plus,
  Scissors,
  Snowflake,
  Trash2,
  Unlock,
  Upload,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import {
  buildAudioWaveformPeaks,
  buildTimelineSnapPoints,
  canDeleteTimelineTrack,
  canTimelineClipHaveAudio,
  canTimelineTrackBeHidden,
  canTimelineTrackHaveAudio,
  canToggleTimelineSourceAudio,
  createButtonClip,
  findTimelineClip,
  getClipEndTime,
  getNodeTimelineTrackHeight,
  getSnapAdjustedClipStart,
  getTimelineClipLabel,
  getTimelineRulerTicks,
  getTrackMediaRole,
  isQteButtonClip,
  isTimelineSourceAudioSeparated,
  MIN_TIMELINE_CLIP_DURATION,
  NodeTimeline,
  OpenFMVAsset,
  resolveTimelineSnap,
  roundTimelineTime,
  TIMELINE_CLIP_HEIGHT_PX,
  TIMELINE_COLLAPSED_CLIP_HEIGHT_PX,
  TIMELINE_TRACK_GAP_PX,
  TimelineClip,
  TimelineMediaClip,
  TimelineTrack,
  useProjectStore,
} from '@/app/_core';
import { useResolvedMediaSrc } from '@/app/_hooks/useResolvedMediaSrc';

import { createMediaClipFromTimelineAsset } from './assetHelpers';
import { usePlayback } from './usePlayback';
import { useTimelineView } from './useTimelineView';

export interface TrackAreaProps {
  nodeId: string;
  timeline: NodeTimeline;
  readOnly?: boolean;
  rippleEnabled?: boolean;
  onScrollElementChange?: (element: HTMLDivElement | null) => void;
  onVerticalScroll?: (scrollTop: number) => void;
  onRequestMediaClip?: (trackId: string, startTime?: number) => void;
}

interface ClipDragPreview {
  kind: 'move' | 'trim-left' | 'trim-right';
  clipId: string;
  trackId: string;
  originStartTime: number;
  originDuration: number;
  previewStartTime: number;
  previewDuration: number;
  previewTrackId: string;
  snapTime: number | null;
}

interface TimelineContextMenuState {
  kind: 'clip' | 'track';
  x: number;
  y: number;
  time: number;
  trackId: string;
  clipId?: string;
}

const PlayheadCursor = React.memo(function PlayheadCursor({
  pixelsPerSecond,
}: {
  pixelsPerSecond: number;
}) {
  const playheadTime = usePlayback((state) => state.playheadTime);
  const x = Math.max(0, playheadTime * pixelsPerSecond);

  return (
    <div
      data-testid="timeline-playhead-cursor"
      className="pointer-events-none absolute bottom-0 top-0 z-40 w-px bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.35)]"
      style={{ transform: `translateX(${x}px)` }}
    />
  );
});

const MediaClipThumbnail = React.memo(function MediaClipThumbnail({ clip }: { clip: TimelineMediaClip }) {
  const resolvedSrc = useResolvedMediaSrc(clip.src);
  const resolvedPoster = useResolvedMediaSrc(clip.poster);

  if (clip.type === 'image') {
    return (
      <span aria-hidden="true" data-node-media-thumbnail className="pointer-events-none absolute inset-0 z-0">
        {resolvedSrc && <img src={resolvedSrc} alt="" className="h-full w-full object-cover opacity-70" />}
        <span className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/20 to-black/45" />
      </span>
    );
  }

  if (clip.type === 'video') {
    return (
      <span aria-hidden="true" data-node-media-thumbnail className="pointer-events-none absolute inset-0 z-0">
        {resolvedPoster ? (
          <img src={resolvedPoster} alt="" className="h-full w-full object-cover opacity-70" />
        ) : resolvedSrc ? (
          <video src={resolvedSrc} className="h-full w-full object-cover opacity-65" muted playsInline preload="metadata" />
        ) : null}
        <span className="absolute inset-0 bg-gradient-to-r from-black/72 via-black/24 to-black/48" />
      </span>
    );
  }

  return null;
});

const generateDeterministicWaveform = (clipId: string, barCount: number) => {
  const safeCount = Math.max(4, Math.min(48, barCount));
  const samples = new Float32Array(safeCount * 4);
  let seed = 0;
  for (let i = 0; i < clipId.length; i += 1) {
    seed = (seed * 31 + clipId.charCodeAt(i)) % 100000;
  }
  for (let i = 0; i < samples.length; i += 1) {
    seed = (seed * 16807) % 2147483647;
    const normalized = (seed % 1000) / 1000;
    samples[i] = 0.08 + normalized * 0.85;
  }
  return buildAudioWaveformPeaks({ channels: [samples], barCount: safeCount });
};

const ICON_STROKE = 1.75;

const getClipTone = (clip: TimelineClip, selected: boolean) => {
  const base = 'group absolute flex min-w-10 select-none items-center overflow-hidden rounded-openfmv-tool border px-2 text-left text-xs font-semibold shadow-[0_12px_28px_rgba(0,0,0,0.28)] transition';
  const ring = selected ? 'ring-2 ring-white/90' : 'hover:ring-1 hover:ring-white/50';
  const disabled = clip.enabled === false || clip.hidden ? 'opacity-45 grayscale' : '';
  const muted = canTimelineClipHaveAudio(clip) && clip.muted ? 'saturate-50' : '';
  const linked = clip.linkGroupId ? 'outline outline-1 outline-offset-[-3px] outline-white/45' : '';
  if (clip.type === 'video') return `${base} ${ring} ${disabled} ${muted} ${linked} border-slate-400/35 bg-[#202938] text-slate-100`;
  if (clip.type === 'image') return `${base} ${ring} ${disabled} ${muted} ${linked} border-indigo-400/35 bg-[#1f2847] text-indigo-50`;
  if (clip.type === 'audio') return `${base} ${ring} ${disabled} ${muted} ${linked} border-emerald-400/35 bg-[#133930] text-emerald-50`;
  if (clip.type === 'button' && isQteButtonClip(clip)) return `${base} ${ring} ${disabled} ${muted} ${linked} border-[#e86f42]/55 bg-[#3b2018] text-[#fce0d4]`;
  if (clip.type === 'button') return `${base} ${ring} ${disabled} ${muted} ${linked} border-sky-400/45 bg-[#17314a] text-sky-50`;
  return `${base} ${ring} ${disabled} ${muted} ${linked} border-white/20 bg-white/12 text-white`;
};

const getClipBadgeIcon = (clip: TimelineClip) => {
  if (clip.type === 'button') return isQteButtonClip(clip) ? Zap : MousePointerClick;
  if (clip.type === 'audio') return Music2;
  if (clip.type === 'image') return ImageIcon;
  return Film;
};

function ContextMenuButton({
  icon: Icon,
  label,
  disabled,
  danger,
  onClick,
}: {
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex h-openfmv-tool w-full items-center gap-2 rounded-openfmv-tool px-2 text-left text-xs transition hover:bg-white/[0.07] hover:text-white disabled:pointer-events-none disabled:opacity-35 ${
        danger ? 'text-red-200 hover:bg-red-500/12' : ''
      }`}
    >
      <Icon size={14} strokeWidth={ICON_STROKE} />
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}

export const TrackArea: React.FC<TrackAreaProps> = ({
  nodeId,
  timeline,
  readOnly = false,
  rippleEnabled = false,
  onScrollElementChange,
  onVerticalScroll,
  onRequestMediaClip,
}) => {
  const t = useTranslations('nodeTimeline');
  const { zoom, selectedClipIds, activeTool, snapEnabled, clipboard } = useTimelineView(
    useShallow((state) => ({
      zoom: state.zoom,
      selectedClipIds: state.selectedClipIds,
      activeTool: state.activeTool,
      snapEnabled: state.snapEnabled,
      clipboard: state.clipboard,
    }))
  );

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [dragPreview, setDragPreview] = useState<ClipDragPreview | null>(null);
  const dragPreviewRef = useRef<ClipDragPreview | null>(null);
  const [dragOverTrackId, setDragOverTrackId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<TimelineContextMenuState | null>(null);

  useEffect(() => {
    onScrollElementChange?.(scrollContainerRef.current);
    return () => {
      onScrollElementChange?.(null);
    };
  }, [onScrollElementChange]);

  useEffect(() => {
    dragPreviewRef.current = dragPreview;
  }, [dragPreview]);

  useEffect(() => {
    if (!contextMenu) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-node-timeline-context-menu]')) {
        setContextMenu(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu]);

  const selectedSet = useMemo(() => new Set(selectedClipIds), [selectedClipIds]);
  const pixelsPerSecond = zoom;
  const contentWidth = Math.max(640, Math.ceil((timeline.duration + 2) * pixelsPerSecond));

  const rulerTicks = useMemo(
    () => getTimelineRulerTicks({ duration: timeline.duration, zoom: pixelsPerSecond }),
    [pixelsPerSecond, timeline.duration]
  );

  const clientXToTimelineTime = useCallback((clientX: number) => {
    const container = scrollContainerRef.current;
    if (!container) return 0;
    const rect = container.getBoundingClientRect();
    const x = clientX - rect.left + container.scrollLeft;
    return roundTimelineTime(Math.max(0, Math.min(timeline.duration, x / pixelsPerSecond)));
  }, [pixelsPerSecond, timeline.duration]);

  const handleRulerPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    usePlayback.getState().setPlayheadTime(clientXToTimelineTime(event.clientX));

    const handleMove = (moveEvent: PointerEvent) => {
      usePlayback.getState().setPlayheadTime(clientXToTimelineTime(moveEvent.clientX));
    };
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  }, [clientXToTimelineTime]);

  const startClipDrag = useCallback((
    event: React.PointerEvent,
    clip: TimelineClip,
    track: TimelineTrack,
    kind: ClipDragPreview['kind']
  ) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    setContextMenu(null);

    if (activeTool === 'split' && kind === 'move') {
      if (readOnly || track.locked) return;
      const splitTime = clientXToTimelineTime(event.clientX);
      useProjectStore.getState().dispatch({
        type: 'timeline.splitClip',
        payload: { nodeId, clipId: clip.id, time: splitTime },
      });
      return;
    }

    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    useTimelineView.getState().selectClips([clip.id], additive);
    useTimelineView.getState().selectTrack(track.id);

    if (readOnly || track.locked) return;

    event.preventDefault();
    const originClientX = event.clientX;
    const snapPoints = snapEnabled
      ? buildTimelineSnapPoints({
          timeline,
          playheadTime: usePlayback.getState().playheadTime,
          excludeClipId: clip.id,
        })
      : [];
    const maxSnapDistance = Math.max(0.05, 10 / pixelsPerSecond);

    const initial: ClipDragPreview = {
      kind,
      clipId: clip.id,
      trackId: track.id,
      originStartTime: clip.startTime,
      originDuration: clip.duration,
      previewStartTime: clip.startTime,
      previewDuration: clip.duration,
      previewTrackId: track.id,
      snapTime: null,
    };
    dragPreviewRef.current = initial;
    setDragPreview(initial);

    let moved = false;

    const handleMove = (moveEvent: PointerEvent) => {
      const current = dragPreviewRef.current;
      if (!current) return;

      const deltaPx = moveEvent.clientX - originClientX;
      if (Math.abs(deltaPx) > 2) moved = true;
      const deltaSec = deltaPx / pixelsPerSecond;

      if (current.kind === 'move') {
        const rawStart = Math.max(0, roundTimelineTime(current.originStartTime + deltaSec));
        const snappedStart = snapEnabled
          ? getSnapAdjustedClipStart({
              clip,
              targetStartTime: rawStart,
              snapPoints,
              maxSnapDistance,
            })
          : rawStart;
        const snapTime = snappedStart !== rawStart ? snappedStart : null;

        let targetTrackId = current.trackId;
        const hovered = document.elementFromPoint?.(moveEvent.clientX, moveEvent.clientY);
        const laneEl = hovered?.closest?.('[data-track-lane]') as HTMLElement | null;
        const hoveredTrackId = laneEl?.dataset?.trackLane;
        if (hoveredTrackId) {
          const hoveredTrack = timeline.tracks.find((item) => item.id === hoveredTrackId);
          if (hoveredTrack && hoveredTrack.type === track.type && !hoveredTrack.locked) {
            targetTrackId = hoveredTrack.id;
          }
        }

        const next: ClipDragPreview = {
          ...current,
          previewStartTime: Math.max(0, roundTimelineTime(snappedStart)),
          previewTrackId: targetTrackId,
          snapTime,
        };
        dragPreviewRef.current = next;
        setDragPreview(next);
        return;
      }

      if (current.kind === 'trim-left') {
        const originEnd = current.originStartTime + current.originDuration;
        const rawStart = Math.max(
          0,
          Math.min(originEnd - MIN_TIMELINE_CLIP_DURATION, roundTimelineTime(current.originStartTime + deltaSec))
        );
        const snapRes = snapEnabled
          ? resolveTimelineSnap({ targetTime: rawStart, snapPoints, maxSnapDistance })
          : { snappedTime: rawStart, snapPoint: null };
        const clampedStart = Math.max(
          0,
          Math.min(originEnd - MIN_TIMELINE_CLIP_DURATION, roundTimelineTime(snapRes.snappedTime))
        );

        const next: ClipDragPreview = {
          ...current,
          previewStartTime: clampedStart,
          previewDuration: roundTimelineTime(originEnd - clampedStart),
          snapTime: snapRes.snapPoint ? clampedStart : null,
        };
        dragPreviewRef.current = next;
        setDragPreview(next);
        return;
      }

      const rawEnd = Math.max(
        current.originStartTime + MIN_TIMELINE_CLIP_DURATION,
        roundTimelineTime(current.originStartTime + current.originDuration + deltaSec)
      );
      const snapRes = snapEnabled
        ? resolveTimelineSnap({ targetTime: rawEnd, snapPoints, maxSnapDistance })
        : { snappedTime: rawEnd, snapPoint: null };
      const clampedEnd = Math.max(
        current.originStartTime + MIN_TIMELINE_CLIP_DURATION,
        roundTimelineTime(snapRes.snappedTime)
      );

      const next: ClipDragPreview = {
        ...current,
        previewDuration: roundTimelineTime(clampedEnd - current.originStartTime),
        snapTime: snapRes.snapPoint ? clampedEnd : null,
      };
      dragPreviewRef.current = next;
      setDragPreview(next);
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      const finalPreview = dragPreviewRef.current;
      dragPreviewRef.current = null;
      setDragPreview(null);

      if (!finalPreview || !moved) return;

      if (finalPreview.kind === 'move') {
        useProjectStore.getState().dispatch({
          type: 'timeline.moveClip',
          payload: {
            nodeId,
            clipId: finalPreview.clipId,
            startTime: finalPreview.previewStartTime,
            trackId: finalPreview.previewTrackId,
          },
        });
      } else if (finalPreview.kind === 'trim-left') {
        useProjectStore.getState().dispatch({
          type: rippleEnabled ? 'timeline.trimClipRipple' : 'timeline.trimClip',
          payload: {
            nodeId,
            clipId: finalPreview.clipId,
            side: 'left',
            time: finalPreview.previewStartTime,
          },
        });
      } else {
        useProjectStore.getState().dispatch({
          type: rippleEnabled ? 'timeline.trimClipRipple' : 'timeline.trimClip',
          payload: {
            nodeId,
            clipId: finalPreview.clipId,
            side: 'right',
            time: roundTimelineTime(finalPreview.previewStartTime + finalPreview.previewDuration),
          },
        });
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  }, [activeTool, clientXToTimelineTime, nodeId, pixelsPerSecond, readOnly, rippleEnabled, snapEnabled, timeline]);

  const handleTrackDrop = useCallback((event: React.DragEvent, track: TimelineTrack) => {
    event.preventDefault();
    setDragOverTrackId(null);
    if (readOnly || track.locked) return;

    const dropTime = clientXToTimelineTime(event.clientX);
    const interactionTemplate = event.dataTransfer.getData('application/x-openfmv-interaction');
    if (interactionTemplate && track.type === 'interaction') {
      const clip = interactionTemplate === 'pause'
        ? createButtonClip({
            startTime: dropTime,
            timelineDuration: timeline.duration,
            mode: 'normal',
            label: t('actions.continue'),
            name: t('fields.pauseWait'),
            pauseOnShow: true,
          })
        : interactionTemplate === 'qte-click'
          ? createButtonClip({
              startTime: dropTime,
              timelineDuration: timeline.duration,
              mode: 'qte',
              label: `${t('fields.buttonModeQte')} · ${t('fields.qteInputClick')}`,
              name: `${t('fields.buttonModeQte')} · ${t('fields.qteInputClick')}`,
              qte: { input: 'click', clickCount: 3, prompt: t('fields.qtePromptClickPlaceholder'), showCountdown: true, showCueLabel: true },
            })
          : interactionTemplate === 'qte-space'
            ? createButtonClip({
                startTime: dropTime,
                timelineDuration: timeline.duration,
                mode: 'qte',
                label: `${t('fields.buttonModeQte')} · ${t('fields.qteInputSpace')}`,
                name: `${t('fields.buttonModeQte')} · ${t('fields.qteInputSpace')}`,
                qte: { input: 'space', keyLabel: 'Space', prompt: t('fields.qtePromptSpacePlaceholder'), showCountdown: true, showCueLabel: true },
              })
            : createButtonClip({
                startTime: dropTime,
                timelineDuration: timeline.duration,
                mode: 'normal',
                label: t('clipTypes.button'),
                name: t('clipTypes.button'),
              });

      useProjectStore.getState().dispatch({
        type: 'timeline.addClip',
        payload: { nodeId, clip, trackId: track.id },
      });
      useTimelineView.getState().selectClips([clip.id]);
      return;
    }

    const rawAsset = event.dataTransfer.getData('application/x-openfmv-asset');
    if (!rawAsset) return;
    try {
      const asset = JSON.parse(rawAsset) as OpenFMVAsset;
      if (asset.type !== 'video' && asset.type !== 'image' && asset.type !== 'audio') return;
      const clip = createMediaClipFromTimelineAsset({
        type: asset.type,
        src: asset.relativePath || asset.path,
        name: asset.name,
        assetId: asset.id,
        startTime: dropTime,
        metadata: asset.metadata,
      });
      useProjectStore.getState().dispatch({
        type: 'timeline.addClip',
        payload: { nodeId, clip, trackId: track.type === 'media' ? track.id : undefined },
      });
      useTimelineView.getState().selectClips([clip.id]);
    } catch {
      // Ignore malformed drop payload
    }
  }, [clientXToTimelineTime, nodeId, readOnly, t, timeline.duration]);

  const openContextMenu = (
    event: React.MouseEvent,
    payload: Omit<TimelineContextMenuState, 'x' | 'y' | 'time'>
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const time = clientXToTimelineTime(event.clientX);
    const maxX = (typeof window !== 'undefined' ? window.innerWidth : 1280) - 230;
    const maxY = (typeof window !== 'undefined' ? window.innerHeight : 768) - 320;
    setContextMenu({
      ...payload,
      time,
      x: Math.max(8, Math.min(event.clientX, maxX)),
      y: Math.max(8, Math.min(event.clientY, maxY)),
    });
  };

  const contextTrack = contextMenu ? timeline.tracks.find((item) => item.id === contextMenu.trackId) ?? null : null;
  const contextClipRef = contextMenu?.clipId ? findTimelineClip(timeline, contextMenu.clipId) : null;
  const contextBookmark = contextMenu
    ? timeline.bookmarks.find((item) => Math.abs(item.time - contextMenu.time) <= 0.05) ?? null
    : null;

  const runContextAction = (fn: () => void) => {
    setContextMenu(null);
    fn();
  };

  return (
    <div
      ref={scrollContainerRef}
      data-testid="timeline-track-area"
      onScroll={(event) => {
        useTimelineView.getState().setScrollLeft(event.currentTarget.scrollLeft);
        onVerticalScroll?.(event.currentTarget.scrollTop);
      }}
      onWheel={(event) => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.15 : 0.87;
        useTimelineView.getState().setZoom(zoom * factor);
      }}
      className="relative min-w-0 flex-1 overflow-auto bg-[#171719] select-none"
    >
      <div className="relative min-h-full min-w-full" style={{ width: contentWidth }}>
        <div
          data-testid="timeline-ruler"
          onPointerDown={handleRulerPointerDown}
          className="sticky top-0 z-20 h-9 cursor-crosshair border-b border-white/[0.08] bg-[#141416]"
        >
          {rulerTicks.map((tick) => {
            const left = tick.time * pixelsPerSecond;
            return (
              <div
                key={`${tick.time}-${tick.label ?? 'minor'}`}
                className={`pointer-events-none absolute top-0 ${
                  tick.label ? 'h-full border-l border-white/10' : 'h-2 border-l border-white/12'
                }`}
                style={{ left }}
              >
                {tick.label && (
                  <span className="absolute left-1.5 top-1.5 rounded-[3px] bg-[#141416] px-1 font-mono text-[10px] leading-4 text-openfmv-sub shadow-[0_0_0_1px_rgba(255,255,255,0.04)]">
                    {tick.label}
                  </span>
                )}
              </div>
            );
          })}

          {timeline.bookmarks.map((bookmark) => (
            <button
              key={bookmark.id}
              type="button"
              data-bookmark-id={bookmark.id}
              title={bookmark.label || t('timeline.markerAt', { time: bookmark.time.toFixed(2) })}
              aria-label={bookmark.label || t('timeline.markerAt', { time: bookmark.time.toFixed(2) })}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => usePlayback.getState().seek(bookmark.time)}
              onDoubleClick={() => {
                if (readOnly) return;
                useProjectStore.getState().dispatch({
                  type: 'timeline.removeBookmark',
                  payload: { nodeId, bookmarkId: bookmark.id },
                });
              }}
              style={{ left: bookmark.time * pixelsPerSecond }}
              className="absolute top-1 z-30 -ml-2 grid h-7 w-4 cursor-pointer place-items-center text-[#e86f42] transition hover:text-[#f9d0bf]"
            >
              <Bookmark size={13} strokeWidth={ICON_STROKE} fill="currentColor" />
            </button>
          ))}
        </div>

        <div
          className="relative z-10 p-1.5 pt-1"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) {
              useTimelineView.getState().clearSelection();
              usePlayback.getState().setPlayheadTime(clientXToTimelineTime(event.clientX));
            }
          }}
        >
          <div className="flex flex-col" style={{ gap: TIMELINE_TRACK_GAP_PX }}>
            {timeline.tracks.map((track) => {
              const trackHeight = getNodeTimelineTrackHeight(track);
              const clipHeight = track.collapsed ? TIMELINE_COLLAPSED_CLIP_HEIGHT_PX : TIMELINE_CLIP_HEIGHT_PX;
              const clipTop = Math.max(0, (trackHeight - clipHeight) / 2);
              const isDragTarget = dragOverTrackId === track.id;

              return (
                <div
                  key={track.id}
                  data-track-lane={track.id}
                  data-node-timeline-track-id={track.id}
                  onDragOver={(event) => {
                    if (readOnly || track.locked) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'copy';
                    setDragOverTrackId(track.id);
                  }}
                  onDragLeave={() => setDragOverTrackId((current) => (current === track.id ? null : current))}
                  onDrop={(event) => handleTrackDrop(event, track)}
                  onContextMenu={(event) => openContextMenu(event, { kind: 'track', trackId: track.id })}
                  onPointerDown={(event) => {
                    if (event.target === event.currentTarget && event.button === 0) {
                      useTimelineView.getState().clearSelection();
                      useTimelineView.getState().selectTrack(track.id);
                      usePlayback.getState().setPlayheadTime(clientXToTimelineTime(event.clientX));
                    }
                  }}
                  style={{ height: trackHeight }}
                  className={`relative border border-white/[0.06] bg-white/[0.02] transition ${
                    isDragTarget ? 'border-[#e86f42]/45 bg-[#e86f42]/[0.08]' : ''
                  } ${track.hidden ? 'opacity-45' : ''} ${track.locked ? 'bg-white/[0.04]' : ''}`}
                >
                  {track.type === 'media' && track.clips.length === 0 && onRequestMediaClip && (
                    <button
                      type="button"
                      disabled={readOnly || track.locked}
                      onClick={(event) => {
                        event.stopPropagation();
                        onRequestMediaClip(track.id);
                      }}
                      style={{ top: Math.max(2, (trackHeight - 28) / 2) }}
                      className="absolute left-3 inline-flex h-7 items-center gap-1.5 rounded-openfmv-tool border border-dashed border-white/15 px-2 text-xs text-openfmv-muted transition hover:border-[#e86f42]/40 hover:text-white disabled:pointer-events-none disabled:opacity-40"
                    >
                      <Plus size={13} strokeWidth={ICON_STROKE} />
                      {t('timeline.addMedia')}
                    </button>
                  )}

                  {track.clips.map((clip) => {
                    const isDraggingThis = dragPreview?.clipId === clip.id;
                    const displayStart = isDraggingThis ? dragPreview.previewStartTime : clip.startTime;
                    const displayDuration = isDraggingThis ? dragPreview.previewDuration : clip.duration;
                    const left = displayStart * pixelsPerSecond;
                    const width = Math.max(24, displayDuration * pixelsPerSecond);
                    const isSelected = selectedSet.has(clip.id);
                    const BadgeIcon = getClipBadgeIcon(clip);
                    const isVisualMedia = clip.type === 'video' || clip.type === 'image';
                    const showWaveform = !track.collapsed && clip.type === 'audio';
                    const waveformBars = showWaveform ? generateDeterministicWaveform(clip.id, Math.floor(width / 4)) : [];

                    return (
                      <div
                        key={clip.id}
                        data-clip-bar={clip.id}
                        data-node-timeline-clip-id={clip.id}
                        data-clip-type={clip.type}
                        data-selected={isSelected ? 'true' : 'false'}
                        onPointerDown={(event) => startClipDrag(event, clip, track, 'move')}
                        onContextMenu={(event) => {
                          if (!selectedSet.has(clip.id)) {
                            useTimelineView.getState().selectClips([clip.id]);
                          }
                          openContextMenu(event, { kind: 'clip', trackId: track.id, clipId: clip.id });
                        }}
                        style={{
                          left,
                          width,
                          height: clipHeight,
                          top: clipTop,
                        }}
                        className={`${getClipTone(clip, isSelected)} ${
                          activeTool === 'split' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                        }`}
                      >
                        {isVisualMedia && <MediaClipThumbnail clip={clip} />}

                        {showWaveform && waveformBars.length > 0 && (
                          <span
                            aria-hidden="true"
                            data-node-audio-waveform
                            className="pointer-events-none absolute inset-x-1 bottom-1 top-1 z-0 flex items-center gap-px opacity-45"
                          >
                            {waveformBars.map((fraction, idx) => (
                              <span
                                key={idx}
                                className="min-w-px flex-1 rounded-full bg-emerald-200/70"
                                style={{ height: `${Math.max(10, Math.round(fraction * 100))}%` }}
                              />
                            ))}
                          </span>
                        )}

                        <span className="relative z-10 flex min-w-0 items-center gap-1.5 px-1 drop-shadow-[0_1px_3px_rgba(0,0,0,0.7)]">
                          <BadgeIcon size={13} strokeWidth={ICON_STROKE} className="shrink-0" />
                          <span className="truncate">{getTimelineClipLabel(clip)}</span>
                          {clip.hidden && <EyeOff size={12} strokeWidth={ICON_STROKE} className="shrink-0 opacity-80" />}
                          {clip.type !== 'button' && clip.muted && <VolumeX size={12} strokeWidth={ICON_STROKE} className="shrink-0 opacity-80" />}
                          {clip.type === 'button' && clip.pauseOnShow && (
                            <span className="shrink-0 rounded bg-black/35 px-1 text-[9px] font-semibold">
                              {t('fields.pauseShort')}
                            </span>
                          )}
                        </span>

                        {clip.keyframes.map((keyframe) => {
                          const kfLeft = (keyframe.time / Math.max(0.01, clip.duration)) * 100;
                          return (
                            <button
                              key={keyframe.id}
                              type="button"
                              title={t('timeline.keyframeAt', { time: (clip.startTime + keyframe.time).toFixed(2) })}
                              aria-label={t('timeline.keyframeAt', { time: (clip.startTime + keyframe.time).toFixed(2) })}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => {
                                event.stopPropagation();
                                usePlayback.getState().seek(clip.startTime + keyframe.time);
                              }}
                              style={{ left: `${Math.max(3, Math.min(97, kfLeft))}%` }}
                              className="absolute bottom-1 z-20 -ml-1.5 h-2.5 w-2.5 rotate-45 rounded-[2px] border border-[#fce0d4] bg-[#e86f42] shadow-[0_1px_5px_rgba(0,0,0,0.45)] transition hover:scale-125"
                            />
                          );
                        })}

                        {!readOnly && !track.locked && activeTool === 'select' && (
                          <>
                            <div
                              data-trim-handle="left"
                              onPointerDown={(event) => startClipDrag(event, clip, track, 'trim-left')}
                              className={`absolute inset-y-0 left-0 z-20 w-2 cursor-w-resize transition ${
                                isSelected ? 'bg-white/20 hover:bg-white/35' : 'bg-white/0 hover:bg-white/25'
                              }`}
                            />
                            <div
                              data-trim-handle="right"
                              onPointerDown={(event) => startClipDrag(event, clip, track, 'trim-right')}
                              className={`absolute inset-y-0 right-0 z-20 w-2 cursor-e-resize transition ${
                                isSelected ? 'bg-white/20 hover:bg-white/35' : 'bg-white/0 hover:bg-white/25'
                              }`}
                            />
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>

          {dragPreview?.snapTime !== null && dragPreview?.snapTime !== undefined && (
            <div
              data-testid="timeline-snap-guide"
              className="pointer-events-none absolute bottom-0 top-0 z-30 w-px bg-[#e86f42]"
              style={{ left: dragPreview.snapTime * pixelsPerSecond }}
            />
          )}
        </div>

        <PlayheadCursor pixelsPerSecond={pixelsPerSecond} />
      </div>

      {contextMenu && (
        <div
          data-node-timeline-context-menu
          className="fixed z-50 w-[220px] overflow-hidden rounded-openfmv-tool border border-white/10 bg-[#1c1c1f] p-1.5 text-sm text-openfmv-sub shadow-[0_20px_70px_rgba(0,0,0,0.45)]"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          {contextMenu.kind === 'clip' && contextClipRef ? (
            <>
              <ContextMenuButton
                icon={Copy}
                label={t('timeline.context.copy')}
                onClick={() => runContextAction(() => {
                  useTimelineView.getState().setClipboard([
                    { clip: JSON.parse(JSON.stringify(contextClipRef.clip)), trackId: contextClipRef.track.id },
                  ]);
                })}
              />
              <ContextMenuButton
                icon={ClipboardPaste}
                label={t('timeline.context.paste')}
                disabled={readOnly || clipboard.length === 0}
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.pasteClips',
                    payload: { nodeId, items: clipboard, startTime: contextMenu.time },
                  });
                })}
              />
              <ContextMenuButton
                icon={Copy}
                label={t('timeline.context.duplicate')}
                disabled={readOnly || contextClipRef.track.locked}
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.duplicateClips',
                    payload: { nodeId, clipIds: [contextClipRef.clip.id] },
                  });
                })}
              />
              <ContextMenuButton
                icon={Scissors}
                label={t('timeline.context.split')}
                disabled={
                  readOnly
                  || contextClipRef.track.locked
                  || contextMenu.time <= contextClipRef.clip.startTime
                  || contextMenu.time >= getClipEndTime(contextClipRef.clip)
                }
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.splitClip',
                    payload: { nodeId, clipId: contextClipRef.clip.id, time: contextMenu.time, retainSide: 'both' },
                  });
                })}
              />
              <ContextMenuButton
                icon={AlignLeft}
                label={t('timeline.context.splitLeft')}
                disabled={
                  readOnly
                  || contextClipRef.track.locked
                  || contextMenu.time <= contextClipRef.clip.startTime
                  || contextMenu.time >= getClipEndTime(contextClipRef.clip)
                }
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.splitClip',
                    payload: { nodeId, clipId: contextClipRef.clip.id, time: contextMenu.time, retainSide: 'right' },
                  });
                })}
              />
              <ContextMenuButton
                icon={AlignRight}
                label={t('timeline.context.splitRight')}
                disabled={
                  readOnly
                  || contextClipRef.track.locked
                  || contextMenu.time <= contextClipRef.clip.startTime
                  || contextMenu.time >= getClipEndTime(contextClipRef.clip)
                }
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.splitClip',
                    payload: { nodeId, clipId: contextClipRef.clip.id, time: contextMenu.time, retainSide: 'left' },
                  });
                })}
              />
              <ContextMenuButton
                icon={contextClipRef.clip.hidden ? Eye : EyeOff}
                label={contextClipRef.clip.hidden ? t('timeline.context.showClips') : t('timeline.context.hideClips')}
                disabled={readOnly || contextClipRef.track.locked}
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.setClipsHidden',
                    payload: { nodeId, clipIds: [contextClipRef.clip.id], hidden: !contextClipRef.clip.hidden },
                  });
                })}
              />
              {canTimelineClipHaveAudio(contextClipRef.clip) && (
                <ContextMenuButton
                  icon={contextClipRef.clip.muted ? Volume2 : VolumeX}
                  label={contextClipRef.clip.muted ? t('timeline.context.unmuteClips') : t('timeline.context.muteClips')}
                  disabled={readOnly || contextClipRef.track.locked}
                  onClick={() => runContextAction(() => {
                    useProjectStore.getState().dispatch({
                      type: 'timeline.setClipsMuted',
                      payload: {
                        nodeId,
                        clipIds: [contextClipRef.clip.id],
                        muted: !(canTimelineClipHaveAudio(contextClipRef.clip) && contextClipRef.clip.muted),
                      },
                    });
                  })}
                />
              )}
              {canToggleTimelineSourceAudio(contextClipRef.clip) && (
                <ContextMenuButton
                  icon={Music2}
                  label={isTimelineSourceAudioSeparated(contextClipRef.clip) ? t('timeline.context.recoverAudio') : t('timeline.context.extractAudio')}
                  disabled={readOnly || contextClipRef.track.locked}
                  onClick={() => runContextAction(() => {
                    useProjectStore.getState().dispatch({
                      type: 'timeline.toggleSourceAudioSeparation',
                      payload: { nodeId, clipId: contextClipRef.clip.id },
                    });
                  })}
                />
              )}
              {contextClipRef.clip.type === 'video' && (
                <ContextMenuButton
                  icon={Snowflake}
                  label={t('timeline.context.freeze')}
                  disabled={readOnly || contextClipRef.track.locked}
                  onClick={() => runContextAction(() => {
                    useProjectStore.getState().dispatch({
                      type: 'timeline.freezeVideoFrame',
                      payload: { nodeId, clipId: contextClipRef.clip.id, time: contextMenu.time },
                    });
                  })}
                />
              )}
              <ContextMenuButton
                icon={Bookmark}
                label={contextBookmark ? t('timeline.context.removeMarker') : t('timeline.context.addMarker')}
                disabled={readOnly}
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.toggleBookmark',
                    payload: { nodeId, time: contextMenu.time },
                  });
                })}
              />
              <div className="my-1 h-px bg-white/10" />
              <ContextMenuButton
                icon={Trash2}
                label={t('timeline.context.delete')}
                disabled={readOnly || contextClipRef.track.locked}
                danger
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: rippleEnabled ? 'timeline.removeClipsRipple' : 'timeline.removeClips',
                    payload: { nodeId, clipIds: [contextClipRef.clip.id] },
                  });
                  useTimelineView.getState().clearSelection();
                })}
              />
            </>
          ) : contextTrack ? (
            <>
              <ContextMenuButton
                icon={ClipboardPaste}
                label={t('timeline.context.paste')}
                disabled={readOnly || clipboard.length === 0}
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.pasteClips',
                    payload: { nodeId, items: clipboard, startTime: contextMenu.time },
                  });
                })}
              />
              <ContextMenuButton
                icon={Bookmark}
                label={contextBookmark ? t('timeline.context.removeMarker') : t('timeline.context.addMarker')}
                disabled={readOnly}
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.toggleBookmark',
                    payload: { nodeId, time: contextMenu.time },
                  });
                })}
              />
              {contextTrack.type === 'media' && onRequestMediaClip && (
                <ContextMenuButton
                  icon={Upload}
                  label={t('timeline.context.addMedia')}
                  disabled={readOnly || contextTrack.locked}
                  onClick={() => runContextAction(() => onRequestMediaClip(contextTrack.id, contextMenu.time))}
                />
              )}
              {contextTrack.type === 'interaction' && (
                <ContextMenuButton
                  icon={MousePointerClick}
                  label={t('clipTypes.button')}
                  disabled={readOnly || contextTrack.locked}
                  onClick={() => runContextAction(() => {
                    const clip = createButtonClip({
                      startTime: contextMenu.time,
                      timelineDuration: timeline.duration,
                      mode: 'normal',
                      label: t('clipTypes.button'),
                      name: t('clipTypes.button'),
                    });
                    useProjectStore.getState().dispatch({
                      type: 'timeline.addClip',
                      payload: { nodeId, clip, trackId: contextTrack.id },
                    });
                    useTimelineView.getState().selectClips([clip.id]);
                  })}
                />
              )}
              <div className="my-1 h-px bg-white/10" />
              {canTimelineTrackHaveAudio(contextTrack) && (
                <ContextMenuButton
                  icon={contextTrack.muted ? Volume2 : VolumeX}
                  label={contextTrack.muted ? t('timeline.toolbar.unmuteTrack') : t('timeline.toolbar.muteTrack')}
                  disabled={readOnly}
                  onClick={() => runContextAction(() => {
                    useProjectStore.getState().dispatch({
                      type: 'timeline.updateTrack',
                      payload: { nodeId, trackId: contextTrack.id, patch: { muted: !contextTrack.muted } },
                    });
                  })}
                />
              )}
              {canTimelineTrackBeHidden(contextTrack) && (
                <ContextMenuButton
                  icon={contextTrack.hidden ? Eye : EyeOff}
                  label={contextTrack.hidden ? t('timeline.toolbar.showTrack') : t('timeline.toolbar.hideTrack')}
                  disabled={readOnly}
                  onClick={() => runContextAction(() => {
                    useProjectStore.getState().dispatch({
                      type: 'timeline.updateTrack',
                      payload: { nodeId, trackId: contextTrack.id, patch: { hidden: !contextTrack.hidden } },
                    });
                  })}
                />
              )}
              <ContextMenuButton
                icon={contextTrack.locked ? Unlock : Lock}
                label={contextTrack.locked ? t('timeline.toolbar.unlockTrack') : t('timeline.toolbar.lockTrack')}
                disabled={readOnly}
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.updateTrack',
                    payload: { nodeId, trackId: contextTrack.id, patch: { locked: !contextTrack.locked } },
                  });
                })}
              />
              <ContextMenuButton
                icon={Plus}
                label={t('timeline.toolbar.addTrack')}
                disabled={readOnly}
                onClick={() => runContextAction(() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.addTrack',
                    payload: {
                      nodeId,
                      trackType: contextTrack.type,
                      mediaRole: contextTrack.type === 'media' ? getTrackMediaRole(contextTrack) : undefined,
                      afterTrackId: contextTrack.id,
                    },
                  });
                })}
              />
              {canDeleteTimelineTrack(contextTrack) && (
                <>
                  <div className="my-1 h-px bg-white/10" />
                  <ContextMenuButton
                    icon={Trash2}
                    label={t('timeline.context.deleteTrack')}
                    disabled={readOnly}
                    danger
                    onClick={() => runContextAction(() => {
                      useProjectStore.getState().dispatch({
                        type: 'timeline.removeTrack',
                        payload: { nodeId, trackId: contextTrack.id },
                      });
                    })}
                  />
                </>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
};

export default React.memo(TrackArea);
