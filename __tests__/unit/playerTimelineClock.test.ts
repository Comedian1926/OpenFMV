import { describe, expect, it } from 'vitest';

import {
  collectRuntimePauseActions,
  getRuntimeMediaPlaybackRate,
  getRuntimeVideoSourceTimelineEnd,
  shouldDispatchRuntimeTimelineUpdate,
  shouldResetRuntimeTimelineTriggerState,
  shouldUseRuntimeTimelineIntervalClock,
} from '@/app/_components/player/timelineClock';
import { createButtonClip } from '@/app/_core/schema';
import { RuntimeEffect } from '@/app/_utils/graphRuntime';

type PlayMediaEffect = Extract<RuntimeEffect, { type: 'playMedia' }>;
type RuntimeVideoEffect = Extract<PlayMediaEffect, { mediaType: 'video' }>;

const videoEffect = (patch: Partial<RuntimeVideoEffect> = {}): RuntimeVideoEffect => ({
  type: 'playMedia',
  mediaType: 'video',
  src: 'assets/clip.mp4',
  timelineStartTime: 2,
  sourceStart: 4,
  sourceDuration: 3,
  duration: 8,
  playbackRate: 1.5,
  ...patch,
});

describe('player timeline clock helpers', () => {
  it('clamps runtime media playback rate', () => {
    expect(getRuntimeMediaPlaybackRate({ playbackRate: 0 })).toBe(1);
    expect(getRuntimeMediaPlaybackRate({ playbackRate: -1 })).toBe(1);
    expect(getRuntimeMediaPlaybackRate({ playbackRate: 12 })).toBe(5);
    expect(getRuntimeMediaPlaybackRate({ playbackRate: 0.001 })).toBe(0.01);
  });

  it('computes the timeline time where a source range ends', () => {
    expect(getRuntimeVideoSourceTimelineEnd(videoEffect())).toBe(4);
    expect(getRuntimeVideoSourceTimelineEnd(videoEffect({ sourceDuration: undefined }))).toBeNull();
  });

  it('uses the interval clock as the runtime timeline master', () => {
    expect(shouldUseRuntimeTimelineIntervalClock({ timelineSyncVideoEffect: null, timelineTime: 0 })).toBe(true);
    expect(shouldUseRuntimeTimelineIntervalClock({ timelineSyncVideoEffect: videoEffect({ freezeFrameTime: 5 }), timelineTime: 2.5 })).toBe(true);
    expect(shouldUseRuntimeTimelineIntervalClock({ timelineSyncVideoEffect: videoEffect(), timelineTime: 3.9 })).toBe(true);
    expect(shouldUseRuntimeTimelineIntervalClock({ timelineSyncVideoEffect: videoEffect(), timelineTime: 4 })).toBe(true);
    expect(shouldUseRuntimeTimelineIntervalClock({ timelineSyncVideoEffect: videoEffect({ sourceDuration: undefined }), timelineTime: 7 })).toBe(true);
  });

  it('resets timeline trigger state when nodes change or timeline time rewinds', () => {
    expect(shouldResetRuntimeTimelineTriggerState({
      previousNodeId: 'intro',
      nextNodeId: 'choice',
      previousTime: 3,
      nextTime: 0,
    })).toBe(true);
    expect(shouldResetRuntimeTimelineTriggerState({
      previousNodeId: 'intro',
      nextNodeId: 'intro',
      previousTime: 3,
      nextTime: 0,
    })).toBe(true);
    expect(shouldResetRuntimeTimelineTriggerState({
      previousNodeId: 'intro',
      nextNodeId: 'intro',
      previousTime: 3,
      nextTime: 3.0005,
    })).toBe(false);
    expect(shouldResetRuntimeTimelineTriggerState({
      previousNodeId: 'intro',
      nextNodeId: 'intro',
      previousTime: 3,
      nextTime: 2.9995,
    })).toBe(false);
    expect(shouldResetRuntimeTimelineTriggerState({
      previousNodeId: 'intro',
      nextNodeId: 'intro',
      previousTime: 3,
      nextTime: 3.5,
    })).toBe(false);
  });

  it('evaluates timeline update threshold and pauseOnShow trigger actions for v3 clips', () => {
    expect(shouldDispatchRuntimeTimelineUpdate(1, 1.01)).toBe(false);
    expect(shouldDispatchRuntimeTimelineUpdate(1, 1.05)).toBe(true);

    const qteClip = createButtonClip({
      id: 'qte-pause',
      mode: 'qte',
      startTime: 1,
      duration: 2,
      pauseOnShow: true,
    });
    const buttonClip = createButtonClip({
      id: 'btn-pause',
      mode: 'normal',
      startTime: 2,
      duration: 2,
      pauseOnShow: true,
    });

    expect(collectRuntimePauseActions({
      clips: [qteClip, buttonClip],
      timelineTime: 1.2,
      shownPauseClipIds: new Set(),
    })).toEqual([{ clipId: 'qte-pause' }]);

    expect(collectRuntimePauseActions({
      clips: [qteClip, buttonClip],
      timelineTime: 4,
      shownPauseClipIds: new Set(['qte-pause']),
    })).toEqual([{ clipId: 'btn-pause', snapTime: 3.999 }]);
  });
});
