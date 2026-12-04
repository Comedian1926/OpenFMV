import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  findPauseOnShowHit,
  formatTimecode,
  getTimelineMediaElementTime,
  getTimelineMediaPlaybackRate,
  getTimelineMediaSourceEnd,
  getTimelineMediaSourceTimelineEnd,
  hasTimelineMediaSourceEnded,
  shouldSyncTimelineToMediaElement,
  usePlayback,
} from '@/app/_components/timeline/usePlayback';
import {
  createButtonClip,
  createEmptyNodeTimeline,
  createMediaClip,
  insertTimelineClip,
} from '@/app/_core';

vi.stubGlobal('crypto', {
  randomUUID: vi.fn(() => `id-${Math.random().toString(36).slice(2)}`),
});

describe('node timeline media playback helpers and store', () => {
  beforeEach(() => {
    usePlayback.getState().reset(24);
    usePlayback.getState().setLoop(false);
  });

  it('clamps media element time to source out while the timeline can continue through the clip', () => {
    const clip = {
      ...createMediaClip({
        type: 'video',
        src: 'assets/short-source.mp4',
        startTime: 2,
        duration: 8,
        sourceDuration: 2,
      }),
      sourceStart: 1,
      playbackRate: 2,
    };

    expect(getTimelineMediaPlaybackRate(clip)).toBe(2);
    expect(getTimelineMediaSourceEnd(clip)).toBe(3);
    expect(getTimelineMediaSourceTimelineEnd(clip)).toBe(3);
    expect(getTimelineMediaElementTime(clip, 2.5)).toBe(2);
    expect(getTimelineMediaElementTime(clip, 4)).toBe(3);
    expect(hasTimelineMediaSourceEnded(clip, 2.99)).toBe(false);
    expect(hasTimelineMediaSourceEnded(clip, 3)).toBe(true);
    expect(shouldSyncTimelineToMediaElement(clip, 2.99)).toBe(true);
    expect(shouldSyncTimelineToMediaElement(clip, 3)).toBe(false);
    expect(shouldSyncTimelineToMediaElement(clip, 4)).toBe(false);
  });

  it('uses video element clock only while an unclamped non-freeze source is active', () => {
    const unclampedClip = createMediaClip({
      type: 'video',
      src: 'assets/full-source.mp4',
      startTime: 0,
      duration: 8,
    });
    const freezeClip = {
      ...unclampedClip,
      freezeFrameTime: 3,
    };
    const imageClip = createMediaClip({
      type: 'image',
      src: 'assets/card.png',
      startTime: 0,
      duration: 4,
    });

    expect(shouldSyncTimelineToMediaElement(unclampedClip, 4)).toBe(true);
    expect(getTimelineMediaElementTime(freezeClip, 6)).toBe(3);
    expect(shouldSyncTimelineToMediaElement(freezeClip, 1)).toBe(false);
    expect(shouldSyncTimelineToMediaElement(imageClip, 1)).toBe(false);
  });

  it('manages isolated playback state and clamps playhead time', () => {
    const store = usePlayback.getState();
    store.setDuration(10);
    store.seek(15);
    expect(usePlayback.getState().playheadTime).toBe(10);

    store.togglePlay();
    expect(usePlayback.getState().isPlaying).toBe(true);
    expect(usePlayback.getState().playheadTime).toBe(0);

    store.setPlayheadTime(4.25);
    expect(formatTimecode(usePlayback.getState().playheadTime)).toBe('00:04.25');

    store.reset();
    expect(usePlayback.getState().playheadTime).toBe(0);
    expect(usePlayback.getState().isPlaying).toBe(false);
  });

  it('detects pauseOnShow hits for QTE and normal button clips', () => {
    const qteClip = createButtonClip({
      id: 'qte-pause',
      mode: 'qte',
      startTime: 2,
      duration: 3,
      pauseOnShow: true,
    });
    const normalClip = createButtonClip({
      id: 'normal-pause',
      mode: 'normal',
      startTime: 6,
      duration: 2,
      pauseOnShow: true,
    });
    let timeline = insertTimelineClip({ timeline: createEmptyNodeTimeline(12), clip: qteClip });
    timeline = insertTimelineClip({ timeline, clip: normalClip });

    const triggered = new Set<string>();
    const qteHit = findPauseOnShowHit({
      timeline,
      previousTime: 1.9,
      nextTime: 2.05,
      triggeredClipIds: triggered,
    });
    expect(qteHit).toEqual({ clipId: 'qte-pause', pauseTime: 2 });

    triggered.add('qte-pause');
    expect(
      findPauseOnShowHit({
        timeline,
        previousTime: 1.9,
        nextTime: 2.05,
        triggeredClipIds: triggered,
      })
    ).toBeNull();

    const normalHit = findPauseOnShowHit({
      timeline,
      previousTime: 7.9,
      nextTime: 8.05,
      triggeredClipIds: triggered,
    });
    expect(normalHit?.clipId).toBe('normal-pause');
    expect(normalHit?.pauseTime).toBeCloseTo(7.995, 2);
  });
});
