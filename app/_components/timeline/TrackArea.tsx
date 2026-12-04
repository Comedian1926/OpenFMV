'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, EyeOff, Film, Image as ImageIcon, MousePointerClick, Music, VolumeX, Zap } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import {
  buildAudioWaveformPeaks,
  buildTimelineSnapPoints,
  getClipEndTime,
  getNodeTimelineTrackHeight,
  getSnapAdjustedClipStart,
  getTimelineClipLabel,
  getTimelineRulerTicks,
  isQteButtonClip,
  MIN_TIMELINE_CLIP_DURATION,
  NodeTimeline,
  OpenFMVAsset,
  resolveTimelineSnap,
  roundTimelineTime,
  TIMELINE_CLIP_HEIGHT_PX,
  TIMELINE_COLLAPSED_CLIP_HEIGHT_PX,
  TIMELINE_TRACK_GAP_PX,
  TimelineClip,
  TimelineTrack,
  useProjectStore,
} from '@/app/_core';

import { createMediaClipFromTimelineAsset } from './assetHelpers';
import { usePlayback } from './usePlayback';
import { useTimelineView } from './useTimelineView';

export interface TrackAreaProps {
  nodeId: string;
  timeline: NodeTimeline;
  readOnly?: boolean;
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
      className="pointer-events-none absolute bottom-0 top-0 z-30 w-px bg-openfmv-accent"
      style={{ transform: `translateX(${x}px)` }}
    >
      <div className="-ml-[5px] h-2.5 w-2.5 rotate-45 rounded-[1px] bg-openfmv-accent shadow-[0_0_8px_rgba(249,115,22,0.8)]" />
    </div>
  );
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

const getClipColorClass = (clip: TimelineClip, isSelected: boolean) => {
  const ring = isSelected ? 'ring-2 ring-white/90 border-white/80' : 'border-white/15';
  if (clip.type === 'button') {
    if (isQteButtonClip(clip)) {
      return `${ring} bg-cyan-500/30 text-cyan-100 hover:bg-cyan-500/40`;
    }
    return `${ring} bg-openfmv-accent/30 text-orange-100 hover:bg-openfmv-accent/40`;
  }
  if (clip.type === 'audio') {
    return `${ring} bg-emerald-500/25 text-emerald-100 hover:bg-emerald-500/35`;
  }
  if (clip.type === 'image') {
    return `${ring} bg-violet-500/25 text-violet-100 hover:bg-violet-500/35`;
  }
  return `${ring} bg-sky-500/25 text-sky-100 hover:bg-sky-500/35`;
};

const getClipBadgeIcon = (clip: TimelineClip) => {
  if (clip.type === 'button') return isQteButtonClip(clip) ? Zap : MousePointerClick;
  if (clip.type === 'audio') return Music;
  if (clip.type === 'image') return ImageIcon;
  return Film;
};

export const TrackArea: React.FC<TrackAreaProps> = ({ nodeId, timeline, readOnly = false }) => {
  const { zoom, selectedClipIds, activeTool, snapEnabled } = useTimelineView(
    useShallow((state) => ({
      zoom: state.zoom,
      selectedClipIds: state.selectedClipIds,
      activeTool: state.activeTool,
      snapEnabled: state.snapEnabled,
    }))
  );

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [dragPreview, setDragPreview] = useState<ClipDragPreview | null>(null);
  const dragPreviewRef = useRef<ClipDragPreview | null>(null);

  useEffect(() => {
    dragPreviewRef.current = dragPreview;
  }, [dragPreview]);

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
          const hoveredTrack = timeline.tracks.find((t) => t.id === hoveredTrackId);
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
          type: 'timeline.trimClip',
          payload: {
            nodeId,
            clipId: finalPreview.clipId,
            side: 'left',
            time: finalPreview.previewStartTime,
          },
        });
      } else {
        useProjectStore.getState().dispatch({
          type: 'timeline.trimClip',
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
  }, [activeTool, clientXToTimelineTime, nodeId, pixelsPerSecond, readOnly, snapEnabled, timeline]);

  const handleTrackDrop = useCallback((event: React.DragEvent, track: TimelineTrack) => {
    event.preventDefault();
    if (readOnly || track.locked) return;
    const rawAsset = event.dataTransfer.getData('application/x-openfmv-asset');
    if (!rawAsset) return;
    try {
      const asset = JSON.parse(rawAsset) as OpenFMVAsset;
      if (asset.type !== 'video' && asset.type !== 'image' && asset.type !== 'audio') return;
      const dropTime = clientXToTimelineTime(event.clientX);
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
  }, [clientXToTimelineTime, nodeId, readOnly]);

  return (
    <div
      ref={scrollContainerRef}
      data-testid="timeline-track-area"
      onScroll={(event) => useTimelineView.getState().setScrollLeft(event.currentTarget.scrollLeft)}
      className="relative flex-1 overflow-auto bg-[#090b10] select-none"
    >
      <div className="relative min-h-full" style={{ width: contentWidth }}>
        <div
          data-testid="timeline-ruler"
          onPointerDown={handleRulerPointerDown}
          className="sticky top-0 z-20 h-8 cursor-ew-resize border-b border-white/10 bg-[#0d1017]/95 backdrop-blur-sm"
        >
          {rulerTicks.map((tick) => {
            const left = tick.time * pixelsPerSecond;
            return (
              <div
                key={`${tick.time}-${tick.label ?? 'minor'}`}
                className="pointer-events-none absolute bottom-0 top-0"
                style={{ left }}
              >
                <div className={`w-px ${tick.label ? 'h-3.5 bg-white/30' : 'h-2 bg-white/15'} mt-auto`} />
                {tick.label && (
                  <span className="absolute left-1 top-1 font-mono text-[10px] text-openfmv-muted">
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
              title={bookmark.label || `Bookmark ${bookmark.time.toFixed(2)}s`}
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
              className="absolute bottom-0.5 -ml-2 flex h-4 w-4 items-center justify-center rounded-sm text-amber-400 transition hover:scale-110"
            >
              <Bookmark size={11} fill="currentColor" />
            </button>
          ))}
        </div>

        <div
          className="relative px-0 py-2"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) {
              useTimelineView.getState().clearSelection();
            }
          }}
        >
          <div className="flex flex-col" style={{ gap: TIMELINE_TRACK_GAP_PX }}>
            {timeline.tracks.map((track) => {
              const trackHeight = getNodeTimelineTrackHeight(track);
              const clipHeight = track.collapsed ? TIMELINE_COLLAPSED_CLIP_HEIGHT_PX : TIMELINE_CLIP_HEIGHT_PX;

              return (
                <div
                  key={track.id}
                  data-track-lane={track.id}
                  onDragOver={(event) => {
                    if (!readOnly && !track.locked) event.preventDefault();
                  }}
                  onDrop={(event) => handleTrackDrop(event, track)}
                  style={{ height: trackHeight }}
                  className={`relative border-y border-white/[0.05] bg-white/[0.02] ${
                    track.hidden ? 'opacity-45' : ''
                  } ${track.locked ? 'bg-amber-950/10' : ''}`}
                >
                  {track.clips.map((clip) => {
                    const isDraggingThis = dragPreview?.clipId === clip.id;
                    const displayStart = isDraggingThis ? dragPreview.previewStartTime : clip.startTime;
                    const displayDuration = isDraggingThis ? dragPreview.previewDuration : clip.duration;
                    const left = displayStart * pixelsPerSecond;
                    const width = Math.max(18, displayDuration * pixelsPerSecond);
                    const isSelected = selectedSet.has(clip.id);
                    const BadgeIcon = getClipBadgeIcon(clip);
                    const showWaveform = !track.collapsed && (clip.type === 'audio' || clip.type === 'video');
                    const waveformBars = showWaveform ? generateDeterministicWaveform(clip.id, Math.floor(width / 5)) : [];

                    return (
                      <div
                        key={clip.id}
                        data-clip-bar={clip.id}
                        data-clip-type={clip.type}
                        data-selected={isSelected ? 'true' : 'false'}
                        onPointerDown={(event) => startClipDrag(event, clip, track, 'move')}
                        style={{
                          left,
                          width,
                          height: clipHeight,
                          top: Math.max(2, (trackHeight - clipHeight) / 2),
                        }}
                        className={`group absolute flex items-center overflow-hidden rounded-md border px-2 transition-colors ${
                          activeTool === 'split' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                        } ${getClipColorClass(clip, isSelected)} ${!clip.enabled || clip.hidden ? 'opacity-45' : ''}`}
                      >
                        {showWaveform && waveformBars.length > 0 && (
                          <div className="pointer-events-none absolute inset-x-1 bottom-0.5 flex h-4 items-end gap-[2px] opacity-30">
                            {waveformBars.map((fraction, idx) => (
                              <span
                                key={idx}
                                className="flex-1 rounded-t bg-current"
                                style={{ height: `${Math.max(12, Math.round(fraction * 100))}%` }}
                              />
                            ))}
                          </div>
                        )}

                        <div className="relative z-10 flex min-w-0 items-center gap-1.5 text-[11px] font-medium">
                          <BadgeIcon size={12} className="shrink-0 opacity-85" />
                          <span className="truncate">{getTimelineClipLabel(clip)}</span>
                          {clip.hidden && <EyeOff size={10} className="shrink-0 opacity-70" />}
                          {clip.type !== 'button' && clip.muted && <VolumeX size={10} className="shrink-0 opacity-70" />}
                          {clip.type === 'button' && clip.pauseOnShow && (
                            <span className="shrink-0 rounded bg-black/35 px-1 py-0.2 text-[9px] uppercase">Pause</span>
                          )}
                        </div>

                        {clip.keyframes.map((keyframe) => {
                          const kfLeft = (keyframe.time / Math.max(0.01, clip.duration)) * 100;
                          return (
                            <button
                              key={keyframe.id}
                              type="button"
                              title={`${keyframe.property} @ ${keyframe.time.toFixed(2)}s (${keyframe.interpolation})`}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => {
                                event.stopPropagation();
                                usePlayback.getState().seek(clip.startTime + keyframe.time);
                              }}
                              style={{ left: `${Math.max(2, Math.min(98, kfLeft))}%` }}
                              className="absolute bottom-1 z-20 -ml-1 h-2 w-2 rotate-45 border border-black/60 bg-amber-300 transition hover:scale-125"
                            />
                          );
                        })}

                        {!readOnly && !track.locked && activeTool === 'select' && (
                          <>
                            <div
                              data-trim-handle="left"
                              onPointerDown={(event) => startClipDrag(event, clip, track, 'trim-left')}
                              className="absolute bottom-0 left-0 top-0 z-20 w-2 cursor-ew-resize bg-white/0 transition hover:bg-white/30"
                            />
                            <div
                              data-trim-handle="right"
                              onPointerDown={(event) => startClipDrag(event, clip, track, 'trim-right')}
                              className="absolute bottom-0 right-0 top-0 z-20 w-2 cursor-ew-resize bg-white/0 transition hover:bg-white/30"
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
              className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-cyan-400/90"
              style={{ left: dragPreview.snapTime * pixelsPerSecond }}
            />
          )}
        </div>

        <PlayheadCursor pixelsPerSecond={pixelsPerSecond} />
      </div>
    </div>
  );
};

export default React.memo(TrackArea);
