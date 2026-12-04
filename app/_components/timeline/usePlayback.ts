'use client';

import { useEffect, useRef } from 'react';
import { create } from 'zustand';

import {
  clampTimelineMediaPlaybackRate,
  DEFAULT_NODE_TIMELINE_DURATION,
  getClipEndTime,
  isQteButtonClip,
  NodeTimeline,
  roundTimelineTime,
  TimelineInteractionClip,
  TimelineMediaClip,
} from '@/app/_core';

const MEDIA_CLOCK_EPSILON = 0.001;
const PAUSE_ON_SHOW_EPSILON = 0.005;

export interface PlaybackState {
  playheadTime: number;
  isPlaying: boolean;
  duration: number;
  loop: boolean;

  setPlayheadTime: (time: number) => void;
  setIsPlaying: (isPlaying: boolean) => void;
  togglePlay: () => void;
  setDuration: (duration: number) => void;
  setLoop: (loop: boolean) => void;
  seek: (time: number) => void;
  reset: (duration?: number) => void;
}

const clampPlayhead = (time: number, duration: number) => {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : DEFAULT_NODE_TIMELINE_DURATION;
  if (!Number.isFinite(time)) return 0;
  return roundTimelineTime(Math.max(0, Math.min(safeDuration, time)));
};

export const usePlayback = create<PlaybackState>()((set, get) => ({
  playheadTime: 0,
  isPlaying: false,
  duration: DEFAULT_NODE_TIMELINE_DURATION,
  loop: false,

  setPlayheadTime: (time) => {
    const clamped = clampPlayhead(time, get().duration);
    if (clamped === get().playheadTime) return;
    set({ playheadTime: clamped });
  },

  setIsPlaying: (isPlaying) => {
    const state = get();
    if (isPlaying && state.playheadTime >= state.duration - MEDIA_CLOCK_EPSILON) {
      set({ playheadTime: 0, isPlaying: true });
      return;
    }
    if (state.isPlaying === isPlaying) return;
    set({ isPlaying });
  },

  togglePlay: () => {
    const state = get();
    if (state.isPlaying) {
      set({ isPlaying: false });
      return;
    }
    const nextTime = state.playheadTime >= state.duration - MEDIA_CLOCK_EPSILON ? 0 : state.playheadTime;
    set({ playheadTime: nextTime, isPlaying: true });
  },

  setDuration: (duration) => {
    const safeDuration = Number.isFinite(duration) && duration > 0
      ? roundTimelineTime(duration)
      : DEFAULT_NODE_TIMELINE_DURATION;
    const state = get();
    const clampedPlayhead = clampPlayhead(state.playheadTime, safeDuration);
    if (state.duration === safeDuration && state.playheadTime === clampedPlayhead) return;
    set({ duration: safeDuration, playheadTime: clampedPlayhead });
  },

  setLoop: (loop) => set({ loop }),

  seek: (time) => {
    const clamped = clampPlayhead(time, get().duration);
    set({ playheadTime: clamped });
  },

  reset: (duration) => {
    const nextDuration = duration !== undefined && Number.isFinite(duration) && duration > 0
      ? roundTimelineTime(duration)
      : get().duration;
    set({
      playheadTime: 0,
      isPlaying: false,
      duration: nextDuration,
    });
  },
}));

export const getTimelineMediaPlaybackRate = (clip?: Pick<TimelineMediaClip, 'playbackRate'> | null) => {
  return clampTimelineMediaPlaybackRate(clip?.playbackRate);
};

export const getTimelineMediaSourceEnd = (clip?: Pick<TimelineMediaClip, 'sourceStart' | 'sourceDuration'> | null) => {
  const sourceDuration = Number(clip?.sourceDuration);
  if (!Number.isFinite(sourceDuration) || sourceDuration <= 0) return null;
  return Math.max(0, Number(clip?.sourceStart) || 0) + sourceDuration;
};

export const getTimelineMediaElementTime = (clip: TimelineMediaClip, timelineTime: number) => {
  const playbackRate = getTimelineMediaPlaybackRate(clip);
  const sourceStart = Math.max(0, Number(clip.sourceStart) || 0);
  const sourceEnd = getTimelineMediaSourceEnd(clip);
  const freezeFrameTime = clip.type === 'video' && Number.isFinite(Number(clip.freezeFrameTime))
    ? Math.max(0, Number(clip.freezeFrameTime))
    : null;
  const unclampedLocalTime = Math.max(0, sourceStart + Math.max(0, timelineTime - clip.startTime) * playbackRate);

  return freezeFrameTime ?? (sourceEnd === null ? unclampedLocalTime : Math.min(unclampedLocalTime, sourceEnd));
};

export const getTimelineMediaSourceTimelineEnd = (clip?: TimelineMediaClip | null) => {
  const sourceDuration = Number(clip?.sourceDuration);
  if (!clip || !Number.isFinite(sourceDuration) || sourceDuration <= 0) return null;
  return clip.startTime + sourceDuration / getTimelineMediaPlaybackRate(clip);
};

export const hasTimelineMediaSourceEnded = (clip: TimelineMediaClip, timelineTime: number) => {
  const sourceTimelineEnd = getTimelineMediaSourceTimelineEnd(clip);
  return sourceTimelineEnd !== null && timelineTime >= sourceTimelineEnd - MEDIA_CLOCK_EPSILON;
};

export const shouldSyncTimelineToMediaElement = (clip?: TimelineMediaClip | null, timelineTime = 0) => {
  if (!clip || clip.type !== 'video') return false;
  if (Number.isFinite(Number(clip.freezeFrameTime))) return false;

  const sourceTimelineEnd = getTimelineMediaSourceTimelineEnd(clip);
  return sourceTimelineEnd === null || timelineTime < sourceTimelineEnd - MEDIA_CLOCK_EPSILON;
};

export const formatTimecode = (timeInSeconds: number) => {
  const safe = Number.isFinite(timeInSeconds) ? Math.max(0, timeInSeconds) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = Math.floor(safe % 60);
  const centiseconds = Math.floor((safe - Math.floor(safe)) * 100);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}`;
};

export const getPauseOnShowTriggerTime = (clip: TimelineInteractionClip): number => {
  if (isQteButtonClip(clip)) return clip.startTime;
  return Math.max(clip.startTime, roundTimelineTime(getClipEndTime(clip) - PAUSE_ON_SHOW_EPSILON));
};

export const findPauseOnShowHit = ({
  timeline,
  previousTime,
  nextTime,
  triggeredClipIds,
}: {
  timeline?: NodeTimeline | null;
  previousTime: number;
  nextTime: number;
  triggeredClipIds: Set<string>;
}): { clipId: string; pauseTime: number } | null => {
  if (!timeline || nextTime <= previousTime) return null;

  let earliestHit: { clipId: string; pauseTime: number } | null = null;
  for (const track of timeline.tracks) {
    if (track.hidden || track.type !== 'interaction') continue;
    for (const clip of track.clips) {
      if (clip.type !== 'button' || !clip.enabled || clip.hidden || !clip.pauseOnShow) continue;
      if (triggeredClipIds.has(clip.id)) continue;

      const triggerTime = getPauseOnShowTriggerTime(clip);
      if (previousTime < triggerTime && nextTime >= triggerTime) {
        if (!earliestHit || triggerTime < earliestHit.pauseTime) {
          earliestHit = { clipId: clip.id, pauseTime: triggerTime };
        }
      }
    }
  }

  return earliestHit;
};

export const usePlaybackTicker = (timeline?: NodeTimeline | null) => {
  const isPlaying = usePlayback((state) => state.isPlaying);
  const timelineRef = useRef<NodeTimeline | null | undefined>(timeline);
  const pausedClipIdsRef = useRef<Set<string>>(new Set());
  const lastObservedTimeRef = useRef<number>(usePlayback.getState().playheadTime);

  useEffect(() => {
    timelineRef.current = timeline;
  }, [timeline]);

  useEffect(() => {
    const unsubscribe = usePlayback.subscribe((state) => {
      if (state.playheadTime < lastObservedTimeRef.current - PAUSE_ON_SHOW_EPSILON) {
        pausedClipIdsRef.current.clear();
      }
      lastObservedTimeRef.current = state.playheadTime;
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!isPlaying) return;

    let rafId: number | null = null;
    let lastFrameMs: number | null = null;

    const tick = (nowMs: number) => {
      const state = usePlayback.getState();
      if (!state.isPlaying) return;

      if (lastFrameMs === null) {
        lastFrameMs = nowMs;
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      const deltaSec = Math.min(0.1, Math.max(0, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      if (deltaSec > 0) {
        const prevTime = state.playheadTime;
        const candidateTime = roundTimelineTime(prevTime + deltaSec);
        const pauseHit = findPauseOnShowHit({
          timeline: timelineRef.current,
          previousTime: prevTime,
          nextTime: candidateTime,
          triggeredClipIds: pausedClipIdsRef.current,
        });

        if (pauseHit) {
          pausedClipIdsRef.current.add(pauseHit.clipId);
          lastObservedTimeRef.current = pauseHit.pauseTime;
          usePlayback.setState({
            playheadTime: clampPlayhead(pauseHit.pauseTime, state.duration),
            isPlaying: false,
          });
          return;
        }

        if (candidateTime >= state.duration) {
          if (state.loop) {
            pausedClipIdsRef.current.clear();
            lastObservedTimeRef.current = 0;
            usePlayback.setState({ playheadTime: 0 });
          } else {
            lastObservedTimeRef.current = state.duration;
            usePlayback.setState({ playheadTime: state.duration, isPlaying: false });
            return;
          }
        } else {
          lastObservedTimeRef.current = candidateTime;
          usePlayback.setState({ playheadTime: candidateTime });
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying]);
};
