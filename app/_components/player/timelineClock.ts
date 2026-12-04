import { isQteButtonClip, isTimelineClipActive } from '@/app/_core/schema';
import { TimelineInteractionClip } from '@/app/_types';
import { getTimelineClipEndTime, RuntimeEffect } from '@/app/_utils/graphRuntime';

type PlayMediaEffect = Extract<RuntimeEffect, { type: 'playMedia' }>;
type RuntimeVideoEffect = Extract<PlayMediaEffect, { mediaType: 'video' }>;

const RUNTIME_TIMELINE_EPSILON = 0.001;
const RUNTIME_TIMELINE_UPDATE_EPSILON = 0.02;

export const getRuntimeMediaPlaybackRate = (effect?: { playbackRate?: number } | null) => {
  const playbackRate = Number(effect?.playbackRate);
  if (!Number.isFinite(playbackRate) || playbackRate <= 0) return 1;
  return Math.max(0.01, Math.min(5, playbackRate));
};

export const getRuntimeVideoSourceTimelineEnd = (effect?: RuntimeVideoEffect | null) => {
  const sourceDuration = Number(effect?.sourceDuration);
  if (!effect || !Number.isFinite(sourceDuration) || sourceDuration <= 0) return null;
  return (Number(effect.timelineStartTime) || 0) + sourceDuration / getRuntimeMediaPlaybackRate(effect);
};

export const shouldUseRuntimeTimelineIntervalClock = ({
  timelineSyncVideoEffect: _timelineSyncVideoEffect,
  timelineTime: _timelineTime,
}: {
  timelineSyncVideoEffect?: RuntimeVideoEffect | null;
  timelineTime: number;
}) => true;

export const shouldDispatchRuntimeTimelineUpdate = (currentTime: number, nextTime: number) => (
  Number.isFinite(nextTime) && Math.abs(nextTime - currentTime) > RUNTIME_TIMELINE_UPDATE_EPSILON
);

export const shouldResetRuntimeTimelineTriggerState = ({
  previousNodeId,
  nextNodeId,
  previousTime,
  nextTime,
}: {
  previousNodeId?: string | null;
  nextNodeId?: string | null;
  previousTime: number;
  nextTime: number;
}) => {
  if (previousNodeId !== nextNodeId) return true;
  if (!Number.isFinite(previousTime) || !Number.isFinite(nextTime)) return false;
  return nextTime < previousTime - RUNTIME_TIMELINE_EPSILON;
};

export interface RuntimePauseAction {
  clipId: string;
  snapTime?: number;
}

export const collectRuntimePauseActions = ({
  clips,
  timelineTime,
  shownPauseClipIds,
}: {
  clips: TimelineInteractionClip[];
  timelineTime: number;
  shownPauseClipIds: Set<string>;
}): RuntimePauseAction[] => {
  const actions: RuntimePauseAction[] = [];
  for (const clip of clips) {
    if (!clip.pauseOnShow || shownPauseClipIds.has(clip.id)) continue;
    if (isQteButtonClip(clip)) {
      if (!isTimelineClipActive(clip, timelineTime)) continue;
      actions.push({ clipId: clip.id });
      continue;
    }
    const endTime = getTimelineClipEndTime(clip);
    if (timelineTime < endTime - RUNTIME_TIMELINE_EPSILON) continue;
    actions.push({
      clipId: clip.id,
      snapTime: Math.max(clip.startTime, endTime - RUNTIME_TIMELINE_EPSILON),
    });
  }
  return actions;
};
