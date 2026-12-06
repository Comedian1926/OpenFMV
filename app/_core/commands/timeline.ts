import { normalizeButtonStyleConfig } from '../rules/buttonStyle';
import {
  canDeleteTimelineTrack,
  canTimelineClipBeHidden,
  canTimelineClipHaveAudio,
  canTimelineTrackBeHidden,
  canTimelineTrackHaveAudio,
  DEFAULT_INTERACTION_CLIP_DURATION,
  DEFAULT_MEDIA_CLIP_DURATION,
  isDefaultTimelineTrackId,
  MEDIA_TRACK_ID,
  MIN_TIMELINE_CLIP_DURATION,
  NODE_TIMELINE_VERSION,
} from '../rules/constants';
import { resolveClipPlacement } from '../rules/placement';
import { syncTimelineOutputEdges } from '../rules/timelineOutputEdges';
import {
  ButtonChoiceClip,
  clampColorGradingConfig,
  clampOverlayRect,
  clampTimelineClipOpacity,
  clampTimelineClipRotation,
  clampTimelineKeyframeValue,
  clampTimelineMediaPlaybackRate,
  clampTimelineTime,
  createEmptyTimelineTrack,
  createMediaClip,
  createTimelineId,
  createTimelineTake,
  ensureNodeTimeline,
  getClipEndTime,
  getClipMediaTrackRole,
  getClipTrackType,
  getDefaultMediaTrackName,
  getDefaultTrackIdForType,
  getDefaultTrackName,
  getTimelineClipLocalTime,
  getTrackMediaRole,
  isTimelineKeyframeInterpolation,
  isTimelineKeyframeProperty,
  isVisualMediaClip,
  NodeData,
  NodeTimeline,
  normalizeButtonQteConfig,
  normalizeTimelineClip,
  OpenFMVProject,
  OverlayRect,
  resolveTimelineClipKeyframes,
  roundTimelineTime,
  TimelineBookmark,
  TimelineClip,
  TimelineClipKeyframe,
  TimelineKeyframeInterpolation,
  TimelineKeyframeProperty,
  TimelineMediaClip,
  TimelineTake,
  TimelineTrack,
  TimelineTrackType,
} from '../schema';
import type { CommandResult } from './project';

const BOOKMARK_TIME_EPSILON = 0.01;

const areTimelineRectsEqual = (first: TimelineMediaClip['rect'], second: TimelineMediaClip['rect']) => {
  if (!first || !second) return first === second;
  return first.x === second.x && first.y === second.y && first.width === second.width && first.height === second.height;
};

const getClipSourcePlaybackRate = (clip: TimelineClip) => (
  clip.type === 'video' || clip.type === 'audio' ? clampTimelineMediaPlaybackRate(clip.playbackRate) : 1
);

const getClipSourceDelta = (clip: TimelineClip, timelineDelta: number) => {
  return roundTimelineTime(timelineDelta * getClipSourcePlaybackRate(clip));
};

const getAdjustedSourceStart = (clip: TimelineClip, timelineDelta: number) => {
  if (clip.sourceStart === undefined) return undefined;
  return Math.max(0, roundTimelineTime((Number(clip.sourceStart) || 0) + getClipSourceDelta(clip, timelineDelta)));
};

const getAdjustedSourceDuration = (clip: TimelineClip, timelineDelta: number) => {
  if (clip.sourceDuration === undefined) return undefined;
  return Math.max(0, roundTimelineTime((Number(clip.sourceDuration) || 0) + getClipSourceDelta(clip, timelineDelta)));
};

const getSplitSourceDuration = (clip: TimelineClip, timelineDuration: number) => {
  if (clip.sourceDuration === undefined) return undefined;
  return Math.min(Number(clip.sourceDuration) || 0, Math.max(0, getClipSourceDelta(clip, timelineDuration)));
};

const getRemainingSourceDuration = (clip: TimelineClip, consumedSourceDuration: number | undefined) => {
  if (clip.sourceDuration === undefined || consumedSourceDuration === undefined) return undefined;
  return Math.max(0, roundTimelineTime((Number(clip.sourceDuration) || 0) - consumedSourceDuration));
};

const getUnchangedTimeline = (timeline: NodeTimeline | null | undefined, ensuredTimeline: NodeTimeline): NodeTimeline => (
  timeline?.version === NODE_TIMELINE_VERSION && Array.isArray(timeline.tracks) ? timeline : ensuredTimeline
);

const withSortedTracks = (timeline: NodeTimeline, options: { pruneEmptyTracks?: boolean } = {}): NodeTimeline => {
  const { takes, activeTakeId, takeClipId, ...rest } = timeline;
  const hasTakes = Array.isArray(takes) && takes.length > 0;
  const hasBoundClip = takeClipId && timeline.tracks.some((track) => track.clips.some((clip) => clip.id === takeClipId));
  return {
    ...rest,
    version: NODE_TIMELINE_VERSION,
    duration: Math.max(timeline.duration, ...timeline.tracks.flatMap((track) => track.clips.map(getClipEndTime)), MIN_TIMELINE_CLIP_DURATION),
    tracks: timeline.tracks
      .filter((track) => !options.pruneEmptyTracks || isDefaultTimelineTrackId(track.id) || track.clips.length > 0)
      .map((track) => ({
        ...track,
        clips: [...track.clips].sort((first, second) => first.startTime - second.startTime),
      })),
    ...(hasTakes ? { takes, takeClipId: hasBoundClip ? takeClipId : null } : {}),
    ...(hasTakes && activeTakeId ? { activeTakeId } : {}),
  };
};

export const pruneEmptyTimelineTracks = (timeline?: NodeTimeline | null): NodeTimeline => {
  return withSortedTracks(ensureNodeTimeline(timeline), { pruneEmptyTracks: true });
};

const mapTracks = (
  timeline: NodeTimeline,
  mapper: (track: TimelineTrack) => TimelineTrack,
  options: { pruneEmptyTracks?: boolean } = {}
): NodeTimeline => {
  return withSortedTracks({
    ...timeline,
    tracks: timeline.tracks.map(mapper),
  }, options);
};

export interface TimelineClipboardItem {
  clip: TimelineClip;
  trackId?: string | null;
}

export interface TimelineKeyframeClipboardItem {
  property: TimelineKeyframeProperty;
  timeOffset: number;
  value: number;
  interpolation?: TimelineKeyframeInterpolation;
}

export type SplitTimelineRetainSide = 'both' | 'left' | 'right';

export const findTimelineClip = (timeline: NodeTimeline | undefined | null, clipId: string | null) => {
  if (!clipId) return null;
  const ensuredTimeline = ensureNodeTimeline(timeline);
  for (const track of ensuredTimeline.tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (clip) return { track, clip };
  }
  return null;
};

export const insertTimelineClip = ({
  timeline,
  clip,
  trackId,
  forceNewTrack = false,
  newTrackInsertIndex,
}: {
  timeline?: NodeTimeline | null;
  clip: TimelineClip;
  trackId?: string | null;
  forceNewTrack?: boolean;
  newTrackInsertIndex?: number | null;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const normalizedClip = normalizeTimelineClip(clip) ?? clip;
  const placement = resolveClipPlacement({
    timeline: ensuredTimeline,
    clip: normalizedClip,
    preferredTrackId: trackId,
    forceNewTrack,
    newTrackInsertIndex,
  });
  const tracks = placement.tracks.map((track) => (
    track.id === placement.trackId
      ? { ...track, clips: [...track.clips, normalizedClip] }
      : track
  ));

  return withSortedTracks({
    ...ensuredTimeline,
    tracks,
  });
};

export const updateTimelineClip = ({
  timeline,
  clipId,
  update,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  update: (clip: TimelineClip) => TimelineClip;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  return mapTracks(ensuredTimeline, (track) => ({
    ...track,
    clips: track.clips.map((clip) => (clip.id === clipId ? update(clip) : clip)),
  }));
};

const applyClipPatch = (clip: TimelineClip, patch: Partial<TimelineClip>): TimelineClip => {
  const startTime = patch.startTime !== undefined ? Math.max(0, roundTimelineTime(Number(patch.startTime) || 0)) : clip.startTime;
  const duration = patch.duration !== undefined ? Math.max(MIN_TIMELINE_CLIP_DURATION, roundTimelineTime(Number(patch.duration) || clip.duration)) : clip.duration;
  const base: Partial<TimelineClip> = {
    startTime,
    duration,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.hidden !== undefined ? { hidden: Boolean(patch.hidden) } : {}),
    ...(patch.opacity !== undefined ? { opacity: clampTimelineClipOpacity(patch.opacity) } : {}),
    ...(patch.rotation !== undefined ? { rotation: clampTimelineClipRotation(patch.rotation) } : {}),
    ...(patch.sourceStart !== undefined ? { sourceStart: Math.max(0, roundTimelineTime(Number(patch.sourceStart) || 0)) } : {}),
    ...(patch.sourceDuration !== undefined ? { sourceDuration: Math.max(0, roundTimelineTime(Number(patch.sourceDuration) || 0)) } : {}),
    ...('linkGroupId' in patch ? { linkGroupId: patch.linkGroupId || undefined } : {}),
    ...(patch.keyframes !== undefined ? { keyframes: patch.keyframes } : {}),
  };

  if (clip.type === 'button') {
    const buttonPatch = patch as Partial<ButtonChoiceClip>;
    const nextMode = buttonPatch.mode !== undefined
      ? (buttonPatch.mode === 'qte' ? 'qte' : 'normal')
      : clip.mode;
    const nextStyle = 'style' in buttonPatch
      ? (buttonPatch.style ? normalizeButtonStyleConfig(buttonPatch.style, nextMode) : undefined)
      : clip.style;
    const nextButton: ButtonChoiceClip = {
      ...clip,
      ...base,
      type: 'button',
      mode: nextMode,
      label: buttonPatch.label !== undefined ? buttonPatch.label : clip.label,
      rect: buttonPatch.rect !== undefined ? clampOverlayRect(buttonPatch.rect) : clip.rect,
      pauseOnShow: buttonPatch.pauseOnShow !== undefined ? Boolean(buttonPatch.pauseOnShow) : clip.pauseOnShow,
    };
    if (nextMode === 'qte') {
      nextButton.qte = normalizeButtonQteConfig(buttonPatch.qte ?? clip.qte);
    } else {
      delete nextButton.qte;
    }
    if (nextStyle) {
      nextButton.style = nextStyle;
    } else {
      delete nextButton.style;
    }
    return nextButton;
  }

  const mediaPatch = patch as Partial<TimelineMediaClip>;
  const nextMedia: TimelineMediaClip = {
    ...clip,
    ...base,
    type: clip.type,
    src: typeof mediaPatch.src === 'string' && mediaPatch.src ? mediaPatch.src : clip.src,
    muted: mediaPatch.muted !== undefined ? Boolean(mediaPatch.muted) : clip.muted,
    volume: mediaPatch.volume !== undefined ? Math.max(0, Math.min(2, Number(mediaPatch.volume) || 0)) : clip.volume,
    playbackRate: mediaPatch.playbackRate !== undefined ? clampTimelineMediaPlaybackRate(mediaPatch.playbackRate) : clip.playbackRate,
    preservePitch: mediaPatch.preservePitch !== undefined ? Boolean(mediaPatch.preservePitch) : clip.preservePitch,
    fit: mediaPatch.fit !== undefined ? (mediaPatch.fit === 'cover' ? 'cover' : 'contain') : clip.fit,
    sourceAudioEnabled: mediaPatch.sourceAudioEnabled !== undefined ? Boolean(mediaPatch.sourceAudioEnabled) : clip.sourceAudioEnabled,
    ...('rect' in mediaPatch ? { rect: mediaPatch.rect ? clampOverlayRect(mediaPatch.rect) : undefined } : {}),
    ...('poster' in mediaPatch ? { poster: mediaPatch.poster } : {}),
    ...('assetId' in mediaPatch ? { assetId: mediaPatch.assetId } : {}),
    ...('playbackId' in mediaPatch ? { playbackId: mediaPatch.playbackId } : {}),
    ...('freezeFrameTime' in mediaPatch
      ? {
          freezeFrameTime: mediaPatch.freezeFrameTime !== undefined && Number.isFinite(Number(mediaPatch.freezeFrameTime))
            ? Math.max(0, roundTimelineTime(Number(mediaPatch.freezeFrameTime)))
            : undefined,
        }
      : {}),
    ...('colorGrading' in mediaPatch
      ? { colorGrading: mediaPatch.colorGrading ? clampColorGradingConfig(mediaPatch.colorGrading) : undefined }
      : {}),
  };
  return nextMedia;
};

export const updateTimelineClipRect = ({
  timeline,
  clipId,
  rect,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  rect: TimelineMediaClip['rect'];
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  if (!rect) return unchangedTimeline;
  const safeRect = clampOverlayRect(rect);
  let didChange = false;

  const nextTimeline = mapTracks(ensuredTimeline, (track) => {
    if (track.locked) return track;
    return {
      ...track,
      clips: track.clips.map((clip) => {
        if (clip.id !== clipId) return clip;
        if (clip.type === 'button') {
          if (areTimelineRectsEqual(clip.rect, safeRect)) return clip;
          didChange = true;
          return { ...clip, rect: safeRect };
        }
        if ((clip.type === 'video' || clip.type === 'image') && isVisualMediaClip(clip)) {
          if (areTimelineRectsEqual(clip.rect, safeRect)) return clip;
          didChange = true;
          return { ...clip, rect: safeRect };
        }
        return clip;
      }),
    };
  });
  return didChange ? nextTimeline : unchangedTimeline;
};

const canClipUseTimelineKeyframeProperty = (clip: TimelineClip, property: TimelineKeyframeProperty) => {
  if (property === 'volume') return clip.type === 'video' || clip.type === 'audio';
  if (property === 'x' || property === 'y' || property === 'width' || property === 'height') {
    return clip.type === 'video' || clip.type === 'image' || clip.type === 'button';
  }
  return true;
};

const getTimelineClipKeyframePropertyValue = (clip: TimelineClip, property: TimelineKeyframeProperty) => {
  if (property === 'opacity') return clip.opacity;
  if (property === 'rotation') return clip.rotation;
  if (property === 'volume' && (clip.type === 'video' || clip.type === 'audio')) return clip.volume;
  if ((property === 'x' || property === 'y' || property === 'width' || property === 'height') && 'rect' in clip) {
    const rect = clip.rect ?? (clip.type === 'video' || clip.type === 'image' ? { x: 0, y: 0, width: 1, height: 1 } : undefined);
    return rect?.[property] ?? (property === 'width' || property === 'height' ? 1 : 0);
  }
  return 0;
};

const setTimelineClipKeyframedBaseValue = (clip: TimelineClip, property: TimelineKeyframeProperty, value: number): TimelineClip => {
  const safeValue = clampTimelineKeyframeValue(property, value);
  if (property === 'opacity') return { ...clip, opacity: safeValue } as TimelineClip;
  if (property === 'rotation') return { ...clip, rotation: safeValue } as TimelineClip;
  if (property === 'volume' && (clip.type === 'video' || clip.type === 'audio')) {
    return { ...clip, volume: safeValue } as TimelineClip;
  }
  if ((property === 'x' || property === 'y' || property === 'width' || property === 'height') && 'rect' in clip) {
    const rect = clip.rect ?? (clip.type === 'video' || clip.type === 'image' ? { x: 0, y: 0, width: 1, height: 1 } : undefined);
    if (!rect) return clip;
    return {
      ...clip,
      rect: clampOverlayRect({
        ...rect,
        [property]: safeValue,
      }),
    } as TimelineClip;
  }
  return clip;
};

export const createTimelineKeyframeClipboardItems = (keyframes: TimelineClipKeyframe[]): TimelineKeyframeClipboardItem[] => {
  const validKeyframes = keyframes
    .filter((keyframe) => isTimelineKeyframeProperty(keyframe.property))
    .sort((first, second) => first.time - second.time || first.property.localeCompare(second.property));
  if (validKeyframes.length === 0) return [];

  const baseTime = Math.min(...validKeyframes.map((keyframe) => keyframe.time));
  return validKeyframes.map((keyframe) => ({
    property: keyframe.property,
    timeOffset: roundTimelineTime(keyframe.time - baseTime),
    value: keyframe.value,
    interpolation: keyframe.interpolation,
  }));
};

export const pasteTimelineClipKeyframes = ({
  timeline,
  clipId,
  items,
  time,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  items: TimelineKeyframeClipboardItem[];
  time: number;
}): { timeline: NodeTimeline; keyframeIds: string[] } => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  if (items.length === 0) return { timeline: unchangedTimeline, keyframeIds: [] };

  let pastedKeyframeIds: string[] = [];
  let didChange = false;
  const nextTimeline = mapTracks(ensuredTimeline, (track) => {
    if (track.locked) return track;
    return {
      ...track,
      clips: track.clips.map((clip) => {
        if (clip.id !== clipId) return clip;
        const baseTime = getTimelineClipLocalTime(clip, time);
        const nextKeyframes = [...clip.keyframes];

        for (const item of items) {
          if (!isTimelineKeyframeProperty(item.property) || !canClipUseTimelineKeyframeProperty(clip, item.property)) continue;
          const keyframeTime = roundTimelineTime(Math.max(0, Math.min(clip.duration, baseTime + item.timeOffset)));
          const keyframe: TimelineClipKeyframe = {
            id: createTimelineId(),
            property: item.property,
            time: keyframeTime,
            value: clampTimelineKeyframeValue(item.property, item.value),
            interpolation: isTimelineKeyframeInterpolation(item.interpolation) ? item.interpolation : 'linear',
          };
          const existingIndex = nextKeyframes.findIndex((candidate) => (
            candidate.property === keyframe.property &&
            Math.abs(candidate.time - keyframe.time) <= BOOKMARK_TIME_EPSILON
          ));
          if (existingIndex >= 0) {
            nextKeyframes[existingIndex] = keyframe;
          } else {
            nextKeyframes.push(keyframe);
          }
          pastedKeyframeIds = [...pastedKeyframeIds, keyframe.id];
          didChange = true;
        }

        if (!didChange) return clip;
        return {
          ...clip,
          keyframes: nextKeyframes.sort((first, second) => first.time - second.time || first.property.localeCompare(second.property)),
        } as TimelineClip;
      }),
    };
  });

  return {
    timeline: didChange ? nextTimeline : unchangedTimeline,
    keyframeIds: didChange ? pastedKeyframeIds : [],
  };
};

export const upsertTimelineClipKeyframe = ({
  timeline,
  clipId,
  property,
  time,
  value,
  interpolation,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  property: TimelineKeyframeProperty;
  time: number;
  value: number;
  interpolation?: TimelineKeyframeInterpolation;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  if (!isTimelineKeyframeProperty(property)) return unchangedTimeline;
  const safeInterpolation = isTimelineKeyframeInterpolation(interpolation) ? interpolation : undefined;

  let didChange = false;
  const nextTimeline = mapTracks(ensuredTimeline, (track) => {
    if (track.locked) return track;
    return {
      ...track,
      clips: track.clips.map((clip) => {
        if (clip.id !== clipId || !canClipUseTimelineKeyframeProperty(clip, property)) return clip;
        const keyframeTime = getTimelineClipLocalTime(clip, time);
        const keyframeValue = clampTimelineKeyframeValue(property, value);
        const keyframes = [...clip.keyframes];
        const existingIndex = keyframes.findIndex(
          (keyframe) => keyframe.property === property && Math.abs(keyframe.time - keyframeTime) <= BOOKMARK_TIME_EPSILON
        );
        if (existingIndex >= 0) {
          const existing = keyframes[existingIndex];
          const nextInterp = safeInterpolation ?? existing.interpolation;
          if (existing.value === keyframeValue && existing.time === keyframeTime && existing.interpolation === nextInterp) return clip;
          keyframes[existingIndex] = { ...existing, time: keyframeTime, value: keyframeValue, interpolation: nextInterp };
        } else {
          keyframes.push({
            id: createTimelineId(),
            property,
            time: keyframeTime,
            value: keyframeValue,
            interpolation: safeInterpolation ?? 'linear',
          });
        }
        didChange = true;
        return {
          ...clip,
          keyframes: keyframes.sort((first, second) => first.time - second.time || first.property.localeCompare(second.property)),
        } as TimelineClip;
      }),
    };
  });

  return didChange ? nextTimeline : unchangedTimeline;
};

export const setTimelineClipKeyframesInterpolation = ({
  timeline,
  clipId,
  keyframeIds,
  interpolation,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  keyframeIds: string[];
  interpolation: TimelineKeyframeInterpolation;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  if (!isTimelineKeyframeInterpolation(interpolation)) return unchangedTimeline;
  const keyframeIdSet = new Set(keyframeIds);
  if (keyframeIdSet.size === 0) return unchangedTimeline;

  let didChange = false;
  const nextTimeline = mapTracks(ensuredTimeline, (track) => {
    if (track.locked) return track;
    return {
      ...track,
      clips: track.clips.map((clip) => {
        if (clip.id !== clipId || clip.keyframes.length === 0) return clip;
        let clipChanged = false;
        const nextKeyframes = clip.keyframes.map((keyframe) => {
          if (!keyframeIdSet.has(keyframe.id) || keyframe.interpolation === interpolation) return keyframe;
          didChange = true;
          clipChanged = true;
          return { ...keyframe, interpolation };
        });
        return clipChanged ? ({ ...clip, keyframes: nextKeyframes } as TimelineClip) : clip;
      }),
    };
  });

  return didChange ? nextTimeline : unchangedTimeline;
};

export const moveTimelineClipKeyframes = ({
  timeline,
  clipId,
  keyframeIds,
  deltaTime,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  keyframeIds: string[];
  deltaTime: number;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  const keyframeIdSet = new Set(keyframeIds);
  if (keyframeIdSet.size === 0 || Math.abs(deltaTime) <= 0.0001) return unchangedTimeline;

  let didChange = false;
  const nextTimeline = mapTracks(ensuredTimeline, (track) => {
    if (track.locked) return track;
    return {
      ...track,
      clips: track.clips.map((clip) => {
        if (clip.id !== clipId || clip.keyframes.length === 0) return clip;
        const movingKeyframes = clip.keyframes.filter((keyframe) => keyframeIdSet.has(keyframe.id));
        if (movingKeyframes.length === 0) return clip;

        const minDelta = Math.max(...movingKeyframes.map((keyframe) => -keyframe.time));
        const maxDelta = Math.min(...movingKeyframes.map((keyframe) => clip.duration - keyframe.time));
        const boundedDelta = Math.max(minDelta, Math.min(maxDelta, deltaTime));
        if (Math.abs(boundedDelta) <= 0.0001) return clip;

        const nextKeyframes = clip.keyframes.filter((keyframe) => !keyframeIdSet.has(keyframe.id));
        for (const keyframe of movingKeyframes) {
          const movedKeyframe: TimelineClipKeyframe = {
            ...keyframe,
            time: roundTimelineTime(Math.max(0, Math.min(clip.duration, keyframe.time + boundedDelta))),
          };
          const existingIndex = nextKeyframes.findIndex((candidate) => (
            candidate.property === movedKeyframe.property &&
            Math.abs(candidate.time - movedKeyframe.time) <= BOOKMARK_TIME_EPSILON
          ));
          if (existingIndex >= 0) {
            nextKeyframes[existingIndex] = movedKeyframe;
          } else {
            nextKeyframes.push(movedKeyframe);
          }
        }

        didChange = true;
        return {
          ...clip,
          keyframes: nextKeyframes.sort((first, second) => first.time - second.time || first.property.localeCompare(second.property)),
        } as TimelineClip;
      }),
    };
  });

  return didChange ? nextTimeline : unchangedTimeline;
};

export const removeTimelineClipKeyframes = ({
  timeline,
  clipId,
  keyframeIds,
  valueAtTime,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  keyframeIds: string[];
  valueAtTime?: number;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  const keyframeIdSet = new Set(keyframeIds);
  if (keyframeIdSet.size === 0) return unchangedTimeline;

  let didChange = false;
  const nextTimeline = mapTracks(ensuredTimeline, (track) => {
    if (track.locked) return track;
    return {
      ...track,
      clips: track.clips.map((clip) => {
        if (clip.id !== clipId || clip.keyframes.length === 0) return clip;
        const removedKeyframes = clip.keyframes.filter((keyframe) => keyframeIdSet.has(keyframe.id));
        if (removedKeyframes.length === 0) return clip;

        const nextKeyframes = clip.keyframes.filter((keyframe) => !keyframeIdSet.has(keyframe.id));
        const removedProperties = Array.from(new Set(removedKeyframes.map((keyframe) => keyframe.property)));
        const resolvedClip = valueAtTime === undefined ? clip : resolveTimelineClipKeyframes(clip, valueAtTime);
        let nextClip: TimelineClip = {
          ...clip,
          keyframes: nextKeyframes,
        } as TimelineClip;

        for (const property of removedProperties) {
          if (nextKeyframes.some((keyframe) => keyframe.property === property)) continue;
          nextClip = setTimelineClipKeyframedBaseValue(nextClip, property, getTimelineClipKeyframePropertyValue(resolvedClip, property));
        }

        didChange = true;
        return nextClip;
      }),
    };
  });

  return didChange ? nextTimeline : unchangedTimeline;
};

export const setTimelineClipsEnabled = ({
  timeline,
  clipIds,
  enabled,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
  enabled: boolean;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipIdSet = new Set(clipIds);
  if (clipIdSet.size === 0) return ensuredTimeline;

  return mapTracks(ensuredTimeline, (track) => (
    track.locked
      ? track
      : {
          ...track,
          clips: track.clips.map((clip) => (clipIdSet.has(clip.id) ? ({ ...clip, enabled } as TimelineClip) : clip)),
        }
  ));
};

export const setTimelineClipsHidden = ({
  timeline,
  clipIds,
  hidden,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
  hidden: boolean;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipIdSet = new Set(clipIds);
  if (clipIdSet.size === 0) return ensuredTimeline;

  return mapTracks(ensuredTimeline, (track) => (
    track.locked
      ? track
      : {
          ...track,
          clips: track.clips.map((clip) => (
            clipIdSet.has(clip.id) && canTimelineClipBeHidden(clip)
              ? ({ ...clip, hidden } as TimelineClip)
              : clip
          )),
        }
  ));
};

export const setTimelineClipsMuted = ({
  timeline,
  clipIds,
  muted,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
  muted: boolean;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipIdSet = new Set(clipIds);
  if (clipIdSet.size === 0) return ensuredTimeline;

  return mapTracks(ensuredTimeline, (track) => (
    track.locked
      ? track
      : {
          ...track,
          clips: track.clips.map((clip) => (
            clipIdSet.has(clip.id) && canTimelineClipHaveAudio(clip)
              ? ({ ...clip, muted } as TimelineClip)
              : clip
          )),
        }
  ));
};

export const isTimelineSourceAudioSeparated = (
  clip?: TimelineClip | null
): clip is TimelineMediaClip & { type: 'video'; sourceAudioEnabled: false } => {
  return clip?.type === 'video' && clip.sourceAudioEnabled === false;
};

export const canToggleTimelineSourceAudio = (
  clip?: TimelineClip | null
): clip is TimelineMediaClip & { type: 'video' } => {
  return clip?.type === 'video';
};

const createSeparatedAudioClip = (
  sourceClip: TimelineMediaClip & { type: 'video' },
  linkGroupId: string
): TimelineMediaClip => ({
  id: createTimelineId(),
  type: 'audio',
  src: sourceClip.src,
  name: sourceClip.name ? `${sourceClip.name} audio` : 'Extracted audio',
  ...(sourceClip.assetId !== undefined ? { assetId: sourceClip.assetId } : {}),
  startTime: sourceClip.startTime,
  duration: sourceClip.duration,
  ...(sourceClip.sourceStart !== undefined ? { sourceStart: sourceClip.sourceStart } : {}),
  ...(sourceClip.sourceDuration !== undefined ? { sourceDuration: sourceClip.sourceDuration } : {}),
  enabled: sourceClip.enabled,
  hidden: sourceClip.hidden,
  opacity: sourceClip.opacity,
  rotation: sourceClip.rotation,
  keyframes: [],
  muted: sourceClip.muted,
  volume: sourceClip.volume,
  playbackRate: sourceClip.playbackRate,
  preservePitch: sourceClip.preservePitch,
  fit: 'contain',
  sourceAudioEnabled: true,
  sourceVideoClipId: sourceClip.id,
  linkGroupId,
});

export const toggleTimelineSourceAudioSeparation = ({
  timeline,
  clipId,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
}): { timeline: NodeTimeline; audioClipId: string | null; separated: boolean } => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipRef = findTimelineClip(ensuredTimeline, clipId);
  if (!clipRef || clipRef.track.locked || !canToggleTimelineSourceAudio(clipRef.clip)) {
    return { timeline: ensuredTimeline, audioClipId: null, separated: false };
  }

  if (isTimelineSourceAudioSeparated(clipRef.clip)) {
    const nextTimeline = mapTracks(ensuredTimeline, (track) => {
      if (track.locked) return track;
      return {
        ...track,
        clips: track.clips
          .filter((clip) => !(clip.type === 'audio' && clip.sourceVideoClipId === clipId))
          .map((clip) => (
            clip.id === clipId
              ? ({ ...clip, sourceAudioEnabled: true } as TimelineClip)
              : clip
          )),
      };
    }, { pruneEmptyTracks: true });

    return { timeline: nextTimeline, audioClipId: null, separated: false };
  }

  const linkGroupId = clipRef.clip.linkGroupId || createTimelineId();
  const audioClip = createSeparatedAudioClip(clipRef.clip, linkGroupId);
  const nextTimeline = mapTracks(ensuredTimeline, (track) => {
    if (track.locked) return track;
    return {
      ...track,
      clips: track.clips.map((clip) => (
        clip.id === clipId
          ? ({ ...clip, sourceAudioEnabled: false, linkGroupId } as TimelineClip)
          : clip
      )),
    };
  });

  return {
    timeline: insertTimelineClip({ timeline: nextTimeline, clip: audioClip }),
    audioClipId: audioClip.id,
    separated: true,
  };
};

export const linkTimelineClips = ({
  timeline,
  clipIds,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
}): { timeline: NodeTimeline; linkGroupId: string | null } => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipIdSet = new Set(clipIds);
  if (clipIdSet.size < 2) return { timeline: ensuredTimeline, linkGroupId: null };

  const editableLinkedClipIds = ensuredTimeline.tracks.flatMap((track) => (
    track.locked ? [] : track.clips.filter((clip) => clipIdSet.has(clip.id)).map((clip) => clip.id)
  ));
  if (editableLinkedClipIds.length < 2) return { timeline: ensuredTimeline, linkGroupId: null };

  const linkGroupId = createTimelineId();
  const editableClipIdSet = new Set(editableLinkedClipIds);
  return {
    linkGroupId,
    timeline: mapTracks(ensuredTimeline, (track) => (
      track.locked
        ? track
        : {
            ...track,
            clips: track.clips.map((clip) => (
              editableClipIdSet.has(clip.id) ? ({ ...clip, linkGroupId } as TimelineClip) : clip
            )),
          }
    )),
  };
};

export const unlinkTimelineClips = ({
  timeline,
  clipIds,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const selectedClipIdSet = new Set(clipIds);
  if (selectedClipIdSet.size === 0) return ensuredTimeline;

  const linkGroupIds = new Set(
    ensuredTimeline.tracks.flatMap((track) => (
      track.locked
        ? []
        : track.clips
            .filter((clip) => selectedClipIdSet.has(clip.id) && clip.linkGroupId)
            .map((clip) => clip.linkGroupId as string)
    ))
  );
  if (linkGroupIds.size === 0) return ensuredTimeline;

  return mapTracks(ensuredTimeline, (track) => (
    track.locked
      ? track
      : {
          ...track,
          clips: track.clips.map((clip) => {
            if (!clip.linkGroupId || !linkGroupIds.has(clip.linkGroupId)) return clip;
            const nextClip = { ...clip };
            delete nextClip.linkGroupId;
            return nextClip as TimelineClip;
          }),
        }
  ));
};

export const getLinkedTimelineClipIds = ({
  timeline,
  clipIds,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
}): string[] => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipIdSet = new Set(clipIds);
  if (clipIdSet.size === 0) return [];

  const linkGroupIds = new Set(
    ensuredTimeline.tracks.flatMap((track) => (
      track.clips
        .filter((clip) => clipIdSet.has(clip.id) && clip.linkGroupId)
        .map((clip) => clip.linkGroupId as string)
    ))
  );
  if (linkGroupIds.size === 0) return Array.from(clipIdSet);

  return ensuredTimeline.tracks.flatMap((track) => (
    track.clips
      .filter((clip) => clipIdSet.has(clip.id) || Boolean(clip.linkGroupId && linkGroupIds.has(clip.linkGroupId)))
      .map((clip) => clip.id)
  ));
};

export const deleteTimelineClip = ({
  timeline,
  clipId,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  return mapTracks(ensuredTimeline, (track) => ({
    ...track,
    clips: track.clips.filter((clip) => clip.id !== clipId),
  }), { pruneEmptyTracks: true });
};

export const deleteTimelineClips = ({
  timeline,
  clipIds,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipIdSet = new Set(clipIds);
  if (clipIdSet.size === 0) return ensuredTimeline;

  return mapTracks(ensuredTimeline, (track) => (
    track.locked
      ? track
      : { ...track, clips: track.clips.filter((clip) => !clipIdSet.has(clip.id)) }
  ), { pruneEmptyTracks: true });
};

const getDeletedTimeRangesByTrack = (timeline: NodeTimeline, clipIdSet: Set<string>) => {
  return timeline.tracks
    .filter((track) => !track.locked)
    .map((track) => ({
      trackId: track.id,
      ranges: track.clips
        .filter((clip) => clipIdSet.has(clip.id))
        .map((clip) => ({ startTime: clip.startTime, endTime: getClipEndTime(clip) }))
        .sort((first, second) => first.startTime - second.startTime),
    }))
    .filter((item) => item.ranges.length > 0);
};

const getRippleOffsetAtTime = (ranges: Array<{ startTime: number; endTime: number }>, time: number) => {
  return ranges.reduce((offset, range) => (
    time >= range.endTime ? offset + Math.max(0, range.endTime - range.startTime) : offset
  ), 0);
};

export const deleteTimelineClipsWithRipple = ({
  timeline,
  clipIds,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipIdSet = new Set(clipIds);
  if (clipIdSet.size === 0) return ensuredTimeline;

  const rangesByTrack = getDeletedTimeRangesByTrack(ensuredTimeline, clipIdSet);
  if (rangesByTrack.length === 0) return ensuredTimeline;
  const rangesByTrackId = new Map(rangesByTrack.map((item) => [item.trackId, item.ranges]));

  return withSortedTracks({
    ...ensuredTimeline,
    tracks: ensuredTimeline.tracks.map((track) => {
      if (track.locked) return track;
      const ranges = rangesByTrackId.get(track.id) || [];
      return {
        ...track,
        clips: track.clips
          .filter((clip) => !clipIdSet.has(clip.id))
          .map((clip) => {
            const offset = getRippleOffsetAtTime(ranges, clip.startTime);
            return offset > 0 ? ({ ...clip, startTime: roundTimelineTime(Math.max(0, clip.startTime - offset)) } as TimelineClip) : clip;
          }),
      };
    }),
  }, { pruneEmptyTracks: true });
};

export const cloneTimelineClip = ({
  clip,
  startTime,
  nameSuffix,
  preserveLinkFields = false,
}: {
  clip: TimelineClip;
  startTime?: number;
  nameSuffix?: string;
  preserveLinkFields?: boolean;
}): TimelineClip => {
  const nextClip = JSON.parse(JSON.stringify(clip)) as TimelineClip;
  const clonedClip = {
    ...nextClip,
    id: createTimelineId(),
    startTime: Math.max(0, roundTimelineTime(startTime ?? nextClip.startTime)),
    name: nextClip.name && nameSuffix ? `${nextClip.name}${nameSuffix}` : nextClip.name,
  } as TimelineClip;
  if (!preserveLinkFields) {
    delete clonedClip.linkGroupId;
    if (clonedClip.type === 'video') clonedClip.sourceAudioEnabled = true;
    if (clonedClip.type === 'audio') delete clonedClip.sourceVideoClipId;
  }
  return clonedClip;
};

export const pasteTimelineClip = ({
  timeline,
  clip,
  startTime,
  trackId,
}: {
  timeline?: NodeTimeline | null;
  clip: TimelineClip;
  startTime: number;
  trackId?: string | null;
}): { timeline: NodeTimeline; clip: TimelineClip } => {
  const nextClip = cloneTimelineClip({ clip, startTime });
  return {
    timeline: insertTimelineClip({ timeline, clip: nextClip, trackId }),
    clip: nextClip,
  };
};

export const pasteTimelineClips = ({
  timeline,
  items,
  startTime,
  nameSuffix,
}: {
  timeline?: NodeTimeline | null;
  items: TimelineClipboardItem[];
  startTime: number;
  nameSuffix?: string;
}): { timeline: NodeTimeline; clips: TimelineClip[] } => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const validItems = items.filter((item) => item.clip);
  if (validItems.length === 0) return { timeline: ensuredTimeline, clips: [] };

  const anchorStart = Math.min(...validItems.map((item) => item.clip.startTime));
  let nextTimeline = ensuredTimeline;
  const clips: TimelineClip[] = [];
  const linkGroupItemCounts = new Map<string, number>();

  for (const item of validItems) {
    if (!item.clip.linkGroupId) continue;
    linkGroupItemCounts.set(item.clip.linkGroupId, (linkGroupItemCounts.get(item.clip.linkGroupId) ?? 0) + 1);
  }

  const sortedItems = [...validItems].sort((first, second) => first.clip.startTime - second.clip.startTime);
  const clonedItems = sortedItems.map((item) => {
    const shouldPreserveLinkFields = item.clip.linkGroupId ? (linkGroupItemCounts.get(item.clip.linkGroupId) ?? 0) > 1 : false;
    return {
      sourceItem: item,
      clip: cloneTimelineClip({
        clip: item.clip,
        startTime: roundTimelineTime(startTime + item.clip.startTime - anchorStart),
        nameSuffix,
        preserveLinkFields: shouldPreserveLinkFields,
      }),
    };
  });
  const clonedClipIdBySourceId = new Map(clonedItems.map((item) => [item.sourceItem.clip.id, item.clip.id]));
  const clonedLinkGroupIdBySourceId = new Map<string, string>();

  for (const item of clonedItems) {
    const sourceClip = item.sourceItem.clip;
    const sourceLinkGroupId = sourceClip.linkGroupId;
    if (sourceLinkGroupId && (linkGroupItemCounts.get(sourceLinkGroupId) ?? 0) > 1) {
      const nextLinkGroupId = clonedLinkGroupIdBySourceId.get(sourceLinkGroupId) ?? createTimelineId();
      clonedLinkGroupIdBySourceId.set(sourceLinkGroupId, nextLinkGroupId);
      item.clip.linkGroupId = nextLinkGroupId;
    } else {
      delete item.clip.linkGroupId;
    }

    if (item.clip.type === 'audio' && sourceClip.type === 'audio') {
      const mapped = sourceClip.sourceVideoClipId ? clonedClipIdBySourceId.get(sourceClip.sourceVideoClipId) : undefined;
      if (mapped) {
        item.clip.sourceVideoClipId = mapped;
      } else {
        delete item.clip.sourceVideoClipId;
      }
    }

    if (item.clip.type === 'video' && sourceClip.type === 'video' && sourceClip.sourceAudioEnabled === false) {
      const hasSourceAudioClone = clonedItems.some((candidate) => (
        candidate.sourceItem.clip.type === 'audio' &&
        candidate.sourceItem.clip.sourceVideoClipId === sourceClip.id
      ));
      item.clip.sourceAudioEnabled = hasSourceAudioClone ? false : true;
    }
  }

  const itemsByTrackId = new Map<string, typeof clonedItems>();
  for (const item of clonedItems) {
    const groupKey = item.sourceItem.trackId || item.sourceItem.clip.id;
    itemsByTrackId.set(groupKey, [...(itemsByTrackId.get(groupKey) ?? []), item]);
  }

  for (const groupItems of Array.from(itemsByTrackId.values())) {
    const nextClips = groupItems.map((item) => item.clip);
    const anchorClip = nextClips[0];
    if (!anchorClip) continue;
    const sourceTrackId = groupItems[0].sourceItem.trackId;

    const placement = resolveClipPlacement({
      timeline: nextTimeline,
      clip: anchorClip,
      preferredTrackId: sourceTrackId,
      startTime: anchorClip.startTime,
      strategy: { type: 'aboveSource', sourceTrackId },
      timeSpans: nextClips.map((clip) => ({ startTime: clip.startTime, duration: clip.duration })),
    });

    nextTimeline = { ...nextTimeline, tracks: placement.tracks };
    for (const clip of nextClips) {
      nextTimeline = insertTimelineClip({ timeline: nextTimeline, clip, trackId: placement.trackId });
      clips.push(clip);
    }
  }

  return { timeline: nextTimeline, clips };
};

export const duplicateTimelineClip = ({
  timeline,
  clipId,
  startTime,
  trackId,
  nameSuffix = ' copy',
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  startTime?: number;
  trackId?: string | null;
  nameSuffix?: string;
}): { timeline: NodeTimeline; clip: TimelineClip | null } => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipRef = findTimelineClip(ensuredTimeline, clipId);
  if (!clipRef || clipRef.track.locked) return { timeline: ensuredTimeline, clip: null };

  const nextClip = cloneTimelineClip({
    clip: clipRef.clip,
    startTime: startTime ?? getClipEndTime(clipRef.clip),
    nameSuffix,
  });
  return {
    timeline: insertTimelineClip({ timeline: ensuredTimeline, clip: nextClip, trackId: trackId ?? clipRef.track.id }),
    clip: nextClip,
  };
};

export const duplicateTimelineClips = ({
  timeline,
  clipIds,
  startTime,
  nameSuffix = ' copy',
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
  startTime?: number;
  nameSuffix?: string;
}): { timeline: NodeTimeline; clips: TimelineClip[] } => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipIdSet = new Set(clipIds);
  const items = ensuredTimeline.tracks.flatMap((track) => (
    track.locked
      ? []
      : track.clips
          .filter((clip) => clipIdSet.has(clip.id))
          .map((clip) => ({ clip, trackId: track.id }))
  ));
  if (items.length === 0) return { timeline: ensuredTimeline, clips: [] };

  const duplicateStart = startTime ?? Math.max(...items.map((item) => getClipEndTime(item.clip)));
  return pasteTimelineClips({
    timeline: ensuredTimeline,
    items,
    startTime: duplicateStart,
    nameSuffix,
  });
};

export const getTimelineSplitTargetClipIds = ({
  timeline,
  time,
  clipIds,
}: {
  timeline?: NodeTimeline | null;
  time: number;
  clipIds?: string[] | null;
}) => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const splitTime = roundTimelineTime(time);
  const uniqueClipIds = clipIds?.length ? Array.from(new Set(clipIds)) : null;
  const candidateRefs = uniqueClipIds
    ? uniqueClipIds
        .map((clipId) => findTimelineClip(ensuredTimeline, clipId))
        .filter((clipRef): clipRef is NonNullable<ReturnType<typeof findTimelineClip>> => Boolean(clipRef))
    : ensuredTimeline.tracks.flatMap((track) => (
      track.locked
        ? []
        : track.clips.map((clip) => ({ track, clip }))
    ));

  return candidateRefs
    .filter(({ track }) => !track.locked)
    .filter(({ clip }) => (
      splitTime > clip.startTime + MIN_TIMELINE_CLIP_DURATION &&
      splitTime < getClipEndTime(clip) - MIN_TIMELINE_CLIP_DURATION
    ))
    .map(({ clip }) => clip.id);
};

export const splitTimelineClip = ({
  timeline,
  clipId,
  time,
  retainSide = 'both',
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  time: number;
  retainSide?: SplitTimelineRetainSide;
}): { timeline: NodeTimeline; clipIds: string[] } => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipRef = findTimelineClip(ensuredTimeline, clipId);
  if (!clipRef || clipRef.track.locked) return { timeline: ensuredTimeline, clipIds: [] };

  const splitTime = roundTimelineTime(time);
  const clipEndTime = getClipEndTime(clipRef.clip);
  const canSplitAtTime = (
    splitTime > clipRef.clip.startTime + MIN_TIMELINE_CLIP_DURATION &&
    splitTime < clipEndTime - MIN_TIMELINE_CLIP_DURATION
  );
  if (!canSplitAtTime) return { timeline: ensuredTimeline, clipIds: [] };

  const leftDuration = roundTimelineTime(splitTime - clipRef.clip.startTime);
  const rightDuration = roundTimelineTime(clipEndTime - splitTime);
  const leftSourceDuration = getSplitSourceDuration(clipRef.clip, leftDuration);
  const nextRightSourceStart = getAdjustedSourceStart(clipRef.clip, leftDuration);
  const nextRightSourceDuration = getRemainingSourceDuration(clipRef.clip, leftSourceDuration);

  const rightClip = {
    ...clipRef.clip,
    id: createTimelineId(),
    startTime: splitTime,
    duration: rightDuration,
    ...(nextRightSourceStart !== undefined ? { sourceStart: nextRightSourceStart } : {}),
    ...(nextRightSourceDuration !== undefined ? { sourceDuration: nextRightSourceDuration } : {}),
  } as TimelineClip;

  if (retainSide === 'right') {
    const withoutOriginal = {
      ...ensuredTimeline,
      tracks: ensuredTimeline.tracks.map((track) => (
        track.id === clipRef.track.id
          ? { ...track, clips: track.clips.filter((clip) => clip.id !== clipRef.clip.id) }
          : track
      )),
    };
    return {
      timeline: insertTimelineClip({ timeline: withoutOriginal, clip: rightClip, trackId: clipRef.track.id }),
      clipIds: [rightClip.id],
    };
  }

  const leftTimeline = updateTimelineClip({
    timeline: ensuredTimeline,
    clipId: clipRef.clip.id,
    update: (clip) => ({
      ...clip,
      duration: leftDuration,
      ...(leftSourceDuration !== undefined ? { sourceDuration: leftSourceDuration } : {}),
    }),
  });

  if (retainSide === 'left') {
    return { timeline: leftTimeline, clipIds: [clipRef.clip.id] };
  }

  return {
    timeline: insertTimelineClip({ timeline: leftTimeline, clip: rightClip, trackId: clipRef.track.id }),
    clipIds: [rightClip.id],
  };
};

export const splitTimelineClips = ({
  timeline,
  clipIds,
  time,
  retainSide = 'both',
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
  time: number;
  retainSide?: SplitTimelineRetainSide;
}): { timeline: NodeTimeline; clipIds: string[] } => {
  const uniqueClipIds = Array.from(new Set(clipIds));
  let nextTimeline = ensureNodeTimeline(timeline);
  const resultClipIds: string[] = [];

  for (const clipId of uniqueClipIds) {
    const result = splitTimelineClip({
      timeline: nextTimeline,
      clipId,
      time,
      retainSide,
    });
    nextTimeline = result.timeline;
    resultClipIds.push(...result.clipIds);
  }

  return {
    timeline: nextTimeline,
    clipIds: resultClipIds,
  };
};

export const freezeTimelineVideoClipAtTime = ({
  timeline,
  clipId,
  time,
  duration = 2,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  time: number;
  duration?: number;
}): { timeline: NodeTimeline; clip: TimelineMediaClip | null } => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const clipRef = findTimelineClip(ensuredTimeline, clipId);
  if (!clipRef || clipRef.track.locked || clipRef.clip.type !== 'video') return { timeline: ensuredTimeline, clip: null };

  const splitTime = roundTimelineTime(time);
  const clipEndTime = getClipEndTime(clipRef.clip);
  const canFreezeAtTime = (
    splitTime > clipRef.clip.startTime + MIN_TIMELINE_CLIP_DURATION &&
    splitTime < clipEndTime - MIN_TIMELINE_CLIP_DURATION
  );
  if (!canFreezeAtTime) return { timeline: ensuredTimeline, clip: null };

  const freezeDuration = Math.max(MIN_TIMELINE_CLIP_DURATION, roundTimelineTime(duration));
  const leftDuration = roundTimelineTime(splitTime - clipRef.clip.startTime);
  const rightDuration = roundTimelineTime(clipEndTime - splitTime);
  const playbackRate = clampTimelineMediaPlaybackRate(clipRef.clip.playbackRate);
  const sourceStart = Number(clipRef.clip.sourceStart) || 0;
  const freezeFrameTime = roundTimelineTime(
    Number.isFinite(Number(clipRef.clip.freezeFrameTime))
      ? Number(clipRef.clip.freezeFrameTime)
      : sourceStart + leftDuration * playbackRate
  );
  const rightStartTime = roundTimelineTime(splitTime + freezeDuration);
  const leftSourceDuration = getSplitSourceDuration(clipRef.clip, leftDuration);
  const rightSourceDuration = getRemainingSourceDuration(clipRef.clip, leftSourceDuration);

  const freezeClip: TimelineMediaClip = {
    ...clipRef.clip,
    id: createTimelineId(),
    name: clipRef.clip.name ? `${clipRef.clip.name} freeze` : 'Freeze frame',
    startTime: splitTime,
    duration: freezeDuration,
    sourceStart: freezeFrameTime,
    muted: true,
    sourceAudioEnabled: false,
    freezeFrameTime,
  };
  delete freezeClip.sourceDuration;
  delete freezeClip.linkGroupId;

  const rightClip: TimelineMediaClip = {
    ...clipRef.clip,
    id: createTimelineId(),
    startTime: rightStartTime,
    duration: rightDuration,
    sourceStart: freezeFrameTime,
    ...(rightSourceDuration !== undefined ? { sourceDuration: rightSourceDuration } : {}),
  };
  delete rightClip.freezeFrameTime;

  const leftClip: TimelineMediaClip = {
    ...clipRef.clip,
    duration: leftDuration,
    ...(leftSourceDuration !== undefined ? { sourceDuration: leftSourceDuration } : {}),
  };
  delete leftClip.freezeFrameTime;

  const nextTimeline = withSortedTracks({
    ...ensuredTimeline,
    tracks: ensuredTimeline.tracks.map((track) => {
      if (track.id !== clipRef.track.id) return track;
      const nextClips = track.clips.flatMap((clip) => {
        if (clip.id === clipRef.clip.id) {
          return [leftClip as TimelineClip, freezeClip as TimelineClip, rightClip as TimelineClip];
        }
        if (clip.startTime >= splitTime) {
          return [{ ...clip, startTime: roundTimelineTime(clip.startTime + freezeDuration) } as TimelineClip];
        }
        return [clip];
      });
      return { ...track, clips: nextClips };
    }),
  }, { pruneEmptyTracks: true });

  return { timeline: nextTimeline, clip: freezeClip };
};

export const moveTimelineClip = ({
  timeline,
  clipId,
  startTime,
  trackId,
  forceNewTrack = false,
  newTrackInsertIndex,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  startTime: number;
  trackId?: string | null;
  forceNewTrack?: boolean;
  newTrackInsertIndex?: number | null;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  const sourceTrack = ensuredTimeline.tracks.find((track) => track.clips.some((clip) => clip.id === clipId));
  const sourceClip = sourceTrack?.clips.find((clip) => clip.id === clipId);
  if (!sourceTrack || !sourceClip || sourceTrack.locked) return unchangedTimeline;

  const safeStart = Math.max(0, roundTimelineTime(startTime));
  const movedClip = { ...sourceClip, startTime: safeStart };
  const placement = resolveClipPlacement({
    timeline: ensuredTimeline,
    clip: movedClip,
    preferredTrackId: trackId || sourceTrack.id,
    startTime: safeStart,
    excludeClipId: clipId,
    forceNewTrack,
    newTrackInsertIndex,
  });
  if (placement.trackId === sourceTrack.id && safeStart === sourceClip.startTime) return unchangedTimeline;

  const tracks = placement.tracks.map((track) => {
    const withoutClip = track.clips.filter((clip) => clip.id !== clipId);
    if (track.id !== placement.trackId) return { ...track, clips: withoutClip };
    return { ...track, clips: [...withoutClip, movedClip] };
  });

  return withSortedTracks({ ...ensuredTimeline, tracks }, { pruneEmptyTracks: true });
};

export const moveTimelineClipsByDelta = ({
  timeline,
  clipIds,
  deltaTime,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
  deltaTime: number;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  const clipIdSet = new Set(clipIds);
  if (clipIdSet.size === 0 || !Number.isFinite(deltaTime)) return unchangedTimeline;

  const items = ensuredTimeline.tracks.flatMap((track) => (
    track.locked
      ? []
      : track.clips
          .filter((clip) => clipIdSet.has(clip.id))
          .map((clip) => ({ clip, trackId: track.id }))
  ));
  if (items.length === 0) return unchangedTimeline;

  const minStartTime = Math.min(...items.map((item) => item.clip.startTime));
  const safeDelta = roundTimelineTime(Math.max(-minStartTime, deltaTime));
  if (safeDelta === 0) return unchangedTimeline;

  const strippedTimeline = {
    ...ensuredTimeline,
    tracks: ensuredTimeline.tracks.map((track) => (
      track.locked
        ? track
        : { ...track, clips: track.clips.filter((clip) => !clipIdSet.has(clip.id)) }
    )),
  };

  let nextTimeline = strippedTimeline;
  for (const item of items) {
    nextTimeline = insertTimelineClip({
      timeline: nextTimeline,
      trackId: item.trackId,
      clip: {
        ...item.clip,
        startTime: roundTimelineTime(item.clip.startTime + safeDelta),
      } as TimelineClip,
    });
  }

  return withSortedTracks(nextTimeline, { pruneEmptyTracks: true });
};

export const moveLinkedTimelineClipsByDelta = ({
  timeline,
  clipIds,
  deltaTime,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
  deltaTime: number;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const linkedClipIds = getLinkedTimelineClipIds({ timeline: ensuredTimeline, clipIds });
  return moveTimelineClipsByDelta({ timeline: ensuredTimeline, clipIds: linkedClipIds, deltaTime });
};

const createAdditionalTrack = (tracks: TimelineTrack[], type: TimelineTrack['type']) => {
  const baseTrackId = getDefaultTrackIdForType(type);
  let nextIndex = tracks.filter((track) => track.type === type).length + 1;
  let nextTrackId = `${baseTrackId}-${nextIndex}`;
  while (tracks.some((track) => track.id === nextTrackId)) {
    nextIndex += 1;
    nextTrackId = `${baseTrackId}-${nextIndex}`;
  }
  return {
    ...createEmptyTimelineTrack(type, nextTrackId),
    name: `${getDefaultTrackName(type)} ${nextIndex}`,
  };
};

const ensureTrackAtTypeIndex = (tracks: TimelineTrack[], type: TimelineTrack['type'], typeIndex: number) => {
  const nextTracks = [...tracks];
  while (nextTracks.filter((track) => track.type === type).length <= typeIndex) {
    nextTracks.push(createAdditionalTrack(nextTracks, type));
  }
  return nextTracks;
};

export const moveTimelineClipGroup = ({
  timeline,
  clipIds,
  anchorClipId,
  startTime,
  trackId,
  forceNewTrack = false,
  newTrackInsertIndex,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
  anchorClipId: string;
  startTime: number;
  trackId?: string | null;
  forceNewTrack?: boolean;
  newTrackInsertIndex?: number | null;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  const uniqueClipIds = Array.from(new Set(clipIds));
  const anchorRef = findTimelineClip(ensuredTimeline, anchorClipId);
  if (!anchorRef || anchorRef.track.locked) return unchangedTimeline;

  const items = ensuredTimeline.tracks.flatMap((track) => (
    track.locked
      ? []
      : track.clips
          .filter((clip) => uniqueClipIds.includes(clip.id))
          .map((clip) => ({ clip, track }))
  ));
  if (items.length === 0) return unchangedTimeline;

  const minStartTime = Math.min(...items.map((item) => item.clip.startTime));
  const safeDelta = roundTimelineTime(Math.max(-minStartTime, startTime - anchorRef.clip.startTime));
  const sameTrackType = items.every((item) => item.track.type === anchorRef.track.type);
  const targetTrack = trackId ? ensuredTimeline.tracks.find((track) => track.id === trackId) : null;

  if (forceNewTrack) {
    let nextTimeline = {
      ...ensuredTimeline,
      tracks: ensuredTimeline.tracks.map((track) => (
        track.locked
          ? track
          : { ...track, clips: track.clips.filter((clip) => !uniqueClipIds.includes(clip.id)) }
      )),
    };
    const destinationTrackBySource = new Map<string, string>();
    let nextNewTrackInsertIndex = newTrackInsertIndex;

    for (const item of items) {
      const movedClip = {
        ...item.clip,
        startTime: roundTimelineTime(item.clip.startTime + safeDelta),
      } as TimelineClip;
      const destinationTrackId = destinationTrackBySource.get(item.track.id);
      nextTimeline = insertTimelineClip({
        timeline: nextTimeline,
        clip: movedClip,
        trackId: destinationTrackId,
        forceNewTrack: !destinationTrackId,
        newTrackInsertIndex: destinationTrackId ? undefined : nextNewTrackInsertIndex,
      });
      const movedClipRef = findTimelineClip(nextTimeline, item.clip.id);
      if (movedClipRef) {
        if (!destinationTrackBySource.has(item.track.id)) {
          nextNewTrackInsertIndex = nextTimeline.tracks.findIndex((track) => track.id === movedClipRef.track.id) + 1;
        }
        destinationTrackBySource.set(item.track.id, movedClipRef.track.id);
      }
    }

    return withSortedTracks(nextTimeline, { pruneEmptyTracks: true });
  }

  if (!sameTrackType || !targetTrack || targetTrack.locked || targetTrack.type !== anchorRef.track.type) {
    const movedTimeline = moveTimelineClipsByDelta({ timeline: ensuredTimeline, clipIds: uniqueClipIds, deltaTime: safeDelta });
    return movedTimeline === ensuredTimeline ? unchangedTimeline : movedTimeline;
  }

  const typeTracks = ensuredTimeline.tracks.filter((track) => track.type === anchorRef.track.type);
  const anchorTypeIndex = typeTracks.findIndex((track) => track.id === anchorRef.track.id);
  const targetTypeIndex = typeTracks.findIndex((track) => track.id === targetTrack.id);
  if (anchorTypeIndex < 0 || targetTypeIndex < 0) {
    const movedTimeline = moveTimelineClipsByDelta({ timeline: ensuredTimeline, clipIds: uniqueClipIds, deltaTime: safeDelta });
    return movedTimeline === ensuredTimeline ? unchangedTimeline : movedTimeline;
  }

  const trackIndexDelta = targetTypeIndex - anchorTypeIndex;
  if (safeDelta === 0 && trackIndexDelta === 0) return unchangedTimeline;
  let nextTracks = ensuredTimeline.tracks.map((track) => (
    track.locked
      ? track
      : { ...track, clips: track.clips.filter((clip) => !uniqueClipIds.includes(clip.id)) }
  ));

  for (const item of items) {
    const itemTypeTracks = ensuredTimeline.tracks.filter((track) => track.type === item.track.type);
    const sourceTypeIndex = itemTypeTracks.findIndex((track) => track.id === item.track.id);
    const nextTypeIndex = Math.max(0, sourceTypeIndex + trackIndexDelta);
    nextTracks = ensureTrackAtTypeIndex(nextTracks, item.track.type, nextTypeIndex);
    const destinationTrack = nextTracks.filter((track) => track.type === item.track.type)[nextTypeIndex];
    if (!destinationTrack) continue;

    const nextTimeline = insertTimelineClip({
      timeline: { ...ensuredTimeline, tracks: nextTracks },
      trackId: destinationTrack.id,
      clip: {
        ...item.clip,
        startTime: roundTimelineTime(item.clip.startTime + safeDelta),
      } as TimelineClip,
    });
    nextTracks = nextTimeline.tracks;
  }

  return withSortedTracks({ ...ensuredTimeline, tracks: nextTracks }, { pruneEmptyTracks: true });
};

export const selectTimelineClipIdsInRange = ({
  timeline,
  startTime,
  endTime,
  trackIds,
  includeLockedTracks = false,
}: {
  timeline?: NodeTimeline | null;
  startTime: number;
  endTime: number;
  trackIds?: string[];
  includeLockedTracks?: boolean;
}): string[] => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const minTime = Math.min(startTime, endTime);
  const maxTime = Math.max(startTime, endTime);
  const trackIdSet = trackIds ? new Set(trackIds) : null;

  return ensuredTimeline.tracks.flatMap((track) => {
    if (!includeLockedTracks && track.locked) return [];
    if (trackIdSet && !trackIdSet.has(track.id)) return [];

    return track.clips
      .filter((clip) => clip.startTime < maxTime && getClipEndTime(clip) > minTime)
      .map((clip) => clip.id);
  });
};

export const trimTimelineClip = ({
  timeline,
  clipId,
  side,
  time,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  side: 'left' | 'right';
  time: number;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  const clipRef = findTimelineClip(ensuredTimeline, clipId);
  if (!clipRef || clipRef.track.locked) return unchangedTimeline;

  let didChange = false;
  const nextTimeline = updateTimelineClip({
    timeline: ensuredTimeline,
    clipId,
    update: (clip) => {
      if (side === 'left') {
        const endTime = getClipEndTime(clip);
        const nextStart = clampTimelineTime(Math.min(time, endTime - MIN_TIMELINE_CLIP_DURATION), ensuredTimeline.duration);
        const delta = roundTimelineTime(nextStart - clip.startTime);
        const nextDuration = roundTimelineTime(endTime - nextStart);
        const nextSourceStart = getAdjustedSourceStart(clip, delta);
        const nextSourceDuration = getAdjustedSourceDuration(clip, -delta);
        if (nextStart === clip.startTime && nextDuration === clip.duration && nextSourceStart === clip.sourceStart && nextSourceDuration === clip.sourceDuration) {
          return clip;
        }
        didChange = true;
        return {
          ...clip,
          startTime: nextStart,
          duration: nextDuration,
          ...(nextSourceStart !== undefined ? { sourceStart: nextSourceStart } : {}),
          ...(nextSourceDuration !== undefined ? { sourceDuration: nextSourceDuration } : {}),
        };
      }

      const nextEnd = Math.max(clip.startTime + MIN_TIMELINE_CLIP_DURATION, roundTimelineTime(time));
      const nextDuration = roundTimelineTime(nextEnd - clip.startTime);
      const nextSourceDuration = getAdjustedSourceDuration(clip, roundTimelineTime(nextDuration - clip.duration));
      if (nextDuration === clip.duration && nextSourceDuration === clip.sourceDuration) return clip;
      didChange = true;
      return {
        ...clip,
        duration: nextDuration,
        ...(nextSourceDuration !== undefined ? { sourceDuration: nextSourceDuration } : {}),
      };
    },
  });
  return didChange ? nextTimeline : unchangedTimeline;
};

export const trimTimelineClipWithRipple = ({
  timeline,
  clipId,
  side,
  time,
}: {
  timeline?: NodeTimeline | null;
  clipId: string;
  side: 'left' | 'right';
  time: number;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  const clipRef = findTimelineClip(ensuredTimeline, clipId);
  if (!clipRef || clipRef.track.locked) return unchangedTimeline;

  const previousEndTime = getClipEndTime(clipRef.clip);
  const nextTimeline = trimTimelineClip({ timeline: ensuredTimeline, clipId, side, time });
  if (nextTimeline === unchangedTimeline || nextTimeline === ensuredTimeline) return unchangedTimeline;
  const nextClipRef = findTimelineClip(nextTimeline, clipId);
  if (!nextClipRef) return nextTimeline;

  const nextEndTime = getClipEndTime(nextClipRef.clip);
  const delta = roundTimelineTime(nextEndTime - previousEndTime);
  if (delta === 0) return nextTimeline;

  return withSortedTracks({
    ...nextTimeline,
    tracks: nextTimeline.tracks.map((track) => {
      if (track.locked || track.id !== clipRef.track.id) return track;
      return {
        ...track,
        clips: track.clips.map((clip) => {
          if (clip.id === clipId || clip.startTime < previousEndTime) return clip;
          return { ...clip, startTime: roundTimelineTime(Math.max(0, clip.startTime + delta)) } as TimelineClip;
        }),
      };
    }),
  });
};

export const trimTimelineClipGroup = ({
  timeline,
  clipIds,
  anchorClipId,
  side,
  time,
}: {
  timeline?: NodeTimeline | null;
  clipIds: string[];
  anchorClipId: string;
  side: 'left' | 'right';
  time: number;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  const anchorRef = findTimelineClip(ensuredTimeline, anchorClipId);
  if (!anchorRef || anchorRef.track.locked) return unchangedTimeline;

  const requestedClipIds = new Set(clipIds.length > 0 ? clipIds : [anchorClipId]);
  requestedClipIds.add(anchorClipId);
  const items = ensuredTimeline.tracks.flatMap((track) => (
    track.locked
      ? []
      : track.clips
          .filter((clip) => requestedClipIds.has(clip.id))
          .map((clip) => ({ clip, trackId: track.id }))
  ));
  if (items.length === 0) return unchangedTimeline;

  const anchorEdgeTime = side === 'left' ? anchorRef.clip.startTime : getClipEndTime(anchorRef.clip);
  const requestedDelta = roundTimelineTime(time - anchorEdgeTime);
  let minDelta = Number.NEGATIVE_INFINITY;
  let maxDelta = Number.POSITIVE_INFINITY;

  for (const { clip } of items) {
    if (side === 'left') {
      minDelta = Math.max(minDelta, -clip.startTime);
      maxDelta = Math.min(maxDelta, clip.duration - MIN_TIMELINE_CLIP_DURATION);
    } else {
      minDelta = Math.max(minDelta, MIN_TIMELINE_CLIP_DURATION - clip.duration);
    }
  }

  const delta = roundTimelineTime(Math.max(minDelta, Math.min(maxDelta, requestedDelta)));
  if (delta === 0) return unchangedTimeline;

  const editableClipIdSet = new Set(items.map((item) => item.clip.id));
  return withSortedTracks({
    ...ensuredTimeline,
    tracks: ensuredTimeline.tracks.map((track) => {
      if (track.locked) return track;
      return {
        ...track,
        clips: track.clips.map((clip) => {
          if (!editableClipIdSet.has(clip.id)) return clip;

          if (side === 'left') {
            const endTime = getClipEndTime(clip);
            const nextStartTime = roundTimelineTime(Math.max(0, Math.min(clip.startTime + delta, endTime - MIN_TIMELINE_CLIP_DURATION)));
            const sourceDelta = roundTimelineTime(nextStartTime - clip.startTime);
            const nextSourceStart = getAdjustedSourceStart(clip, sourceDelta);
            const nextSourceDuration = getAdjustedSourceDuration(clip, -sourceDelta);
            return {
              ...clip,
              startTime: nextStartTime,
              duration: roundTimelineTime(endTime - nextStartTime),
              ...(nextSourceStart !== undefined ? { sourceStart: nextSourceStart } : {}),
              ...(nextSourceDuration !== undefined ? { sourceDuration: nextSourceDuration } : {}),
            } as TimelineClip;
          }

          const nextEndTime = roundTimelineTime(Math.max(clip.startTime + MIN_TIMELINE_CLIP_DURATION, getClipEndTime(clip) + delta));
          const nextSourceDuration = getAdjustedSourceDuration(clip, roundTimelineTime(nextEndTime - getClipEndTime(clip)));
          return {
            ...clip,
            duration: roundTimelineTime(nextEndTime - clip.startTime),
            ...(nextSourceDuration !== undefined ? { sourceDuration: nextSourceDuration } : {}),
          } as TimelineClip;
        }),
      };
    }),
  });
};

export const updateTimelineTrack = ({
  timeline,
  trackId,
  patch,
}: {
  timeline?: NodeTimeline | null;
  trackId: string;
  patch: Partial<Pick<TimelineTrack, 'hidden' | 'locked' | 'muted' | 'name' | 'collapsed'>>;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  return mapTracks(ensuredTimeline, (track) => {
    if (track.id !== trackId) return track;
    const nextPatch = { ...patch };
    if ('muted' in nextPatch && !canTimelineTrackHaveAudio(track)) delete nextPatch.muted;
    if ('hidden' in nextPatch && !canTimelineTrackBeHidden(track)) delete nextPatch.hidden;
    return { ...track, ...nextPatch };
  });
};

export const deleteTimelineTrack = ({
  timeline,
  trackId,
}: {
  timeline?: NodeTimeline | null;
  trackId: string;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const unchangedTimeline = getUnchangedTimeline(timeline, ensuredTimeline);
  const track = ensuredTimeline.tracks.find((item) => item.id === trackId);
  if (!track || !canDeleteTimelineTrack(track)) return unchangedTimeline;

  return withSortedTracks({
    ...ensuredTimeline,
    tracks: ensuredTimeline.tracks.filter((item) => item.id !== trackId),
  });
};

export const addTimelineTrack = ({
  timeline,
  type,
  afterTrackId,
  mediaRole,
  name,
}: {
  timeline?: NodeTimeline | null;
  type: TimelineTrack['type'];
  afterTrackId?: string | null;
  mediaRole?: TimelineTrack['mediaRole'];
  name?: string;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const sameTypeCount = ensuredTimeline.tracks.filter((track) => track.type === type).length;
  const baseTrackId = getDefaultTrackIdForType(type);
  let nextIndex = sameTypeCount + 1;
  let nextTrackId = `${baseTrackId}-${nextIndex}`;
  while (ensuredTimeline.tracks.some((track) => track.id === nextTrackId)) {
    nextIndex += 1;
    nextTrackId = `${baseTrackId}-${nextIndex}`;
  }

  const resolvedRole = type === 'media' ? (mediaRole || 'overlay') : undefined;
  const resolvedName = name || (
    type === 'media'
      ? `${getDefaultMediaTrackName(resolvedRole)}${nextIndex > 1 ? ` ${nextIndex}` : ''}`
      : sameTypeCount === 0 ? getDefaultTrackName(type) : `${getDefaultTrackName(type)} ${nextIndex}`
  );

  const nextTrack = createEmptyTimelineTrack(type, nextTrackId, {
    mediaRole: resolvedRole,
    name: resolvedName,
  });
  const explicitIndex = afterTrackId ? ensuredTimeline.tracks.findIndex((track) => track.id === afterTrackId) : -1;
  const lastSameTypeIndex = ensuredTimeline.tracks.reduce((index, track, currentIndex) => (track.type === type ? currentIndex : index), -1);
  const insertIndex = explicitIndex >= 0 ? explicitIndex + 1 : lastSameTypeIndex >= 0 ? lastSameTypeIndex + 1 : ensuredTimeline.tracks.length;
  const tracks = [...ensuredTimeline.tracks];
  tracks.splice(insertIndex, 0, nextTrack);

  return withSortedTracks({
    ...ensuredTimeline,
    tracks,
  });
};

export const reorderTimelineTrack = ({
  timeline,
  trackId,
  targetIndex,
}: {
  timeline?: NodeTimeline | null;
  trackId: string;
  targetIndex: number;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const currentIndex = ensuredTimeline.tracks.findIndex((track) => track.id === trackId);
  if (currentIndex < 0) return ensuredTimeline;

  const nextIndex = Math.max(0, Math.min(ensuredTimeline.tracks.length - 1, Math.round(targetIndex)));
  if (nextIndex === currentIndex) return ensuredTimeline;

  const tracks = [...ensuredTimeline.tracks];
  const [track] = tracks.splice(currentIndex, 1);
  tracks.splice(nextIndex, 0, track);

  return withSortedTracks({
    ...ensuredTimeline,
    tracks,
  });
};

export const canClipLiveOnTrack = (clip: TimelineClip, track: TimelineTrack) => {
  if (getClipTrackType(clip) !== track.type) return false;
  if (track.type !== 'media') return true;
  const clipRole = getClipMediaTrackRole(clip);
  const trackRole = getTrackMediaRole(track);
  if (clipRole === 'audio') return trackRole === 'audio';
  return trackRole !== 'audio';
};

export const findTimelineBookmarkAtTime = (timeline: NodeTimeline | undefined | null, time: number) => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const safeTime = roundTimelineTime(time);
  return ensuredTimeline.bookmarks.find((bookmark) => Math.abs(bookmark.time - safeTime) <= BOOKMARK_TIME_EPSILON) ?? null;
};

export const toggleTimelineBookmark = ({
  timeline,
  time,
  label,
}: {
  timeline?: NodeTimeline | null;
  time: number;
  label?: string;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const safeTime = clampTimelineTime(time, ensuredTimeline.duration);
  const existingBookmark = findTimelineBookmarkAtTime(ensuredTimeline, safeTime);

  if (existingBookmark) {
    return {
      ...ensuredTimeline,
      bookmarks: ensuredTimeline.bookmarks.filter((bookmark) => bookmark.id !== existingBookmark.id),
    };
  }

  return {
    ...ensuredTimeline,
    bookmarks: [
      ...ensuredTimeline.bookmarks,
      {
        id: createTimelineId(),
        time: safeTime,
        ...(label !== undefined ? { label } : {}),
      },
    ].sort((first, second) => first.time - second.time),
  };
};

export const updateTimelineBookmark = ({
  timeline,
  bookmarkId,
  patch,
}: {
  timeline?: NodeTimeline | null;
  bookmarkId: string;
  patch: Partial<Pick<TimelineBookmark, 'time' | 'label' | 'color'>>;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  return {
    ...ensuredTimeline,
    bookmarks: ensuredTimeline.bookmarks
      .map((bookmark) => (
        bookmark.id === bookmarkId
          ? {
              ...bookmark,
              ...patch,
              time: patch.time !== undefined ? clampTimelineTime(patch.time, ensuredTimeline.duration) : bookmark.time,
            }
          : bookmark
      ))
      .sort((first, second) => first.time - second.time),
  };
};

export const deleteTimelineBookmark = ({
  timeline,
  bookmarkId,
}: {
  timeline?: NodeTimeline | null;
  bookmarkId: string;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  return {
    ...ensuredTimeline,
    bookmarks: ensuredTimeline.bookmarks.filter((bookmark) => bookmark.id !== bookmarkId),
  };
};

const findMainMediaTrackIndex = (tracks: TimelineTrack[]): number => {
  const byId = tracks.findIndex((track) => track.id === MEDIA_TRACK_ID);
  if (byId >= 0) return byId;
  return tracks.findIndex((track) => track.type === 'media' && getTrackMediaRole(track) === 'main');
};

const ensureMainMediaTrack = (tracks: TimelineTrack[]): { tracks: TimelineTrack[]; mainTrackIndex: number } => {
  const existingIndex = findMainMediaTrackIndex(tracks);
  if (existingIndex >= 0) {
    return { tracks, mainTrackIndex: existingIndex };
  }
  const mainTrack = createEmptyTimelineTrack('media', MEDIA_TRACK_ID, { mediaRole: 'main' });
  return { tracks: [mainTrack, ...tracks], mainTrackIndex: 0 };
};

const getTakeClipTarget = (timeline: NodeTimeline) => {
  const { tracks, mainTrackIndex } = ensureMainMediaTrack(timeline.tracks);
  const boundTrackIndex = timeline.takeClipId
    ? tracks.findIndex((track) => track.clips.some((clip) => (
        clip.id === timeline.takeClipId && (clip.type === 'video' || clip.type === 'image')
      )))
    : -1;
  const trackIndex = boundTrackIndex >= 0 ? boundTrackIndex : mainTrackIndex;
  const track = tracks[trackIndex];
  const clipIndex = boundTrackIndex >= 0
    ? track.clips.findIndex((clip) => clip.id === timeline.takeClipId)
    : timeline.takes?.length ? -1 : track.clips.findIndex((clip) => clip.type === 'video' || clip.type === 'image');
  return {
    tracks,
    trackIndex,
    clipIndex,
    existingClip: clipIndex >= 0 ? track.clips[clipIndex] as TimelineMediaClip : undefined,
    startTime: timeline.takes?.length ? Math.max(0, ...track.clips.map(getClipEndTime)) : 0,
  };
};

const computeTimelineDurationFromTracks = (tracks: TimelineTrack[]): number => {
  return roundTimelineTime(
    Math.max(
      DEFAULT_INTERACTION_CLIP_DURATION,
      ...tracks.flatMap((track) => track.clips.map(getClipEndTime))
    )
  );
};

const createTakeFromPrimaryClip = (
  clip: TimelineMediaClip,
  options: { id?: string; name?: string } = {}
): TimelineTake => {
  const mediaType: 'video' | 'image' = clip.type === 'image' ? 'image' : 'video';
  return createTimelineTake({
    id: options.id,
    name: options.name?.trim() || clip.name?.trim() || 'Take 1',
    src: clip.src,
    mediaType,
    assetId: clip.assetId,
    poster: clip.poster,
    duration: clip.duration,
    sourceStart: clip.sourceStart,
    sourceDuration: clip.sourceDuration,
    muted: clip.muted,
    volume: clip.volume,
    playbackRate: clip.playbackRate,
    fit: clip.fit,
    colorGrading: clip.colorGrading,
  });
};

const buildPrimaryClipFromTake = (
  take: TimelineTake,
  existingClip: TimelineMediaClip | undefined,
  startTime: number
): TimelineMediaClip => {
  const duration = take.duration ?? existingClip?.duration ?? DEFAULT_MEDIA_CLIP_DURATION;
  return createMediaClip({
    id: existingClip?.id,
    type: take.mediaType,
    src: take.src,
    name: take.name,
    assetId: take.assetId,
    poster: take.poster,
    startTime: existingClip?.startTime ?? startTime,
    duration,
    sourceStart: take.sourceStart ?? 0,
    sourceDuration: take.mediaType === 'video' ? take.sourceDuration : undefined,
    muted: take.muted ?? false,
    volume: take.volume ?? 1,
    playbackRate: take.playbackRate ?? 1,
    preservePitch: existingClip?.preservePitch ?? true,
    fit: take.fit ?? 'contain',
    rect: existingClip?.rect,
    sourceAudioEnabled: take.mediaType === 'video' ? (existingClip?.sourceAudioEnabled ?? true) : true,
    colorGrading: take.colorGrading,
    enabled: existingClip?.enabled ?? true,
    hidden: existingClip?.hidden ?? false,
    opacity: existingClip?.opacity ?? 1,
    rotation: existingClip?.rotation ?? 0,
    linkGroupId: existingClip?.linkGroupId,
    keyframes: existingClip?.keyframes ?? [],
  });
};

const replacePrimaryVisualClipOnTracks = (
  tracks: TimelineTrack[],
  trackIndex: number,
  clipIndex: number,
  nextPrimaryClip: TimelineMediaClip
): TimelineTrack[] => {
  return tracks.map((track, index) => {
    if (index !== trackIndex) return track;
    if (clipIndex >= 0) {
      return {
        ...track,
        clips: track.clips.map((clip, index) => (index === clipIndex ? nextPrimaryClip : clip)),
      };
    }
    return {
      ...track,
      clips: [nextPrimaryClip, ...track.clips],
    };
  });
};

export const addTimelineTake = ({
  timeline,
  take,
  activate = true,
}: {
  timeline?: NodeTimeline | null;
  take: Partial<TimelineTake> & { src: string; mediaType: 'video' | 'image' };
  activate?: boolean;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const { tracks, trackIndex, clipIndex, existingClip: existingPrimaryClip, startTime } = getTakeClipTarget(ensuredTimeline);

  let nextTakes = [...(ensuredTimeline.takes ?? [])];
  if (nextTakes.length === 0 && existingPrimaryClip) {
    nextTakes.push(createTakeFromPrimaryClip(existingPrimaryClip, { name: existingPrimaryClip.name?.trim() || 'Take 1' }));
  } else if (nextTakes.length > 0 && ensuredTimeline.activeTakeId && existingPrimaryClip && activate !== false) {
    nextTakes = nextTakes.map((item) => (
      item.id === ensuredTimeline.activeTakeId
        ? createTakeFromPrimaryClip(existingPrimaryClip, { id: item.id, name: item.name })
        : item
    ));
  }

  const nextTake = createTimelineTake({
    ...take,
    name: take.name?.trim() || `Take ${nextTakes.length + 1}`,
  });
  nextTakes.push(nextTake);

  if (activate === false) {
    const activeTakeId = ensuredTimeline.activeTakeId && nextTakes.some((item) => item.id === ensuredTimeline.activeTakeId)
      ? ensuredTimeline.activeTakeId
      : nextTakes[0].id;
    return withSortedTracks({
      ...ensuredTimeline,
      tracks,
      takes: nextTakes,
      activeTakeId,
      takeClipId: existingPrimaryClip?.id ?? null,
    });
  }

  const nextPrimaryClip = buildPrimaryClipFromTake(nextTake, existingPrimaryClip, startTime);
  const nextTracks = replacePrimaryVisualClipOnTracks(tracks, trackIndex, clipIndex, nextPrimaryClip);
  const nextDuration = computeTimelineDurationFromTracks(nextTracks);

  return withSortedTracks({
    ...ensuredTimeline,
    duration: nextDuration,
    tracks: nextTracks,
    takes: nextTakes,
    activeTakeId: nextTake.id,
    takeClipId: nextPrimaryClip.id,
  });
};

export const selectTimelineTake = ({
  timeline,
  takeId,
}: {
  timeline?: NodeTimeline | null;
  takeId: string;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const currentTakes = ensuredTimeline.takes ?? [];
  if (!currentTakes.some((item) => item.id === takeId)) {
    return ensuredTimeline;
  }

  const { tracks, trackIndex, clipIndex, existingClip: existingPrimaryClip, startTime } = getTakeClipTarget(ensuredTimeline);

  const syncedTakes = ensuredTimeline.activeTakeId && existingPrimaryClip
    ? currentTakes.map((item) => (
        item.id === ensuredTimeline.activeTakeId
          ? createTakeFromPrimaryClip(existingPrimaryClip, { id: item.id, name: item.name })
          : item
      ))
    : [...currentTakes];

  const chosenTake = syncedTakes.find((item) => item.id === takeId);
  if (!chosenTake) {
    return ensuredTimeline;
  }

  const nextPrimaryClip = buildPrimaryClipFromTake(chosenTake, existingPrimaryClip, startTime);
  const nextTracks = replacePrimaryVisualClipOnTracks(tracks, trackIndex, clipIndex, nextPrimaryClip);
  const nextDuration = computeTimelineDurationFromTracks(nextTracks);

  return withSortedTracks({
    ...ensuredTimeline,
    duration: nextDuration,
    tracks: nextTracks,
    takes: syncedTakes,
    activeTakeId: chosenTake.id,
    takeClipId: nextPrimaryClip.id,
  });
};

export const removeTimelineTake = ({
  timeline,
  takeId,
}: {
  timeline?: NodeTimeline | null;
  takeId: string;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const currentTakes = ensuredTimeline.takes ?? [];
  if (!currentTakes.some((item) => item.id === takeId)) {
    return ensuredTimeline;
  }

  const remaining = currentTakes.filter((item) => item.id !== takeId);
  if (remaining.length === 0) {
    const { takes: _removedTakes, activeTakeId: _removedActiveTakeId, takeClipId: _removedTakeClipId, ...rest } = ensuredTimeline;
    return withSortedTracks(rest);
  }

  if (ensuredTimeline.activeTakeId === takeId) {
    const nextActiveTake = remaining[0];
    const { tracks, trackIndex, clipIndex, existingClip, startTime } = getTakeClipTarget(ensuredTimeline);
    if (!existingClip) {
      return { ...ensuredTimeline, takes: remaining, activeTakeId: nextActiveTake.id, takeClipId: null };
    }
    const nextPrimaryClip = buildPrimaryClipFromTake(nextActiveTake, existingClip, startTime);
    const nextTracks = replacePrimaryVisualClipOnTracks(tracks, trackIndex, clipIndex, nextPrimaryClip);
    const nextDuration = computeTimelineDurationFromTracks(nextTracks);

    return withSortedTracks({
      ...ensuredTimeline,
      duration: nextDuration,
      tracks: nextTracks,
      takes: remaining,
      activeTakeId: nextActiveTake.id,
    });
  }

  const nextActiveTakeId = ensuredTimeline.activeTakeId && remaining.some((item) => item.id === ensuredTimeline.activeTakeId)
    ? ensuredTimeline.activeTakeId
    : remaining[0].id;

  return withSortedTracks({
    ...ensuredTimeline,
    takes: remaining,
    activeTakeId: nextActiveTakeId,
  });
};

export const replaceTimelinePrimaryMedia = ({
  timeline,
  src,
  mediaType,
  name,
  assetId,
  poster,
  duration,
}: {
  timeline?: NodeTimeline | null;
  src: string;
  mediaType: 'video' | 'image';
  name?: string;
  assetId?: string;
  poster?: string;
  duration?: number;
}): NodeTimeline => {
  const ensuredTimeline = ensureNodeTimeline(timeline);
  const { tracks, trackIndex, clipIndex, existingClip: existingPrimaryClip, startTime } = getTakeClipTarget(ensuredTimeline);
  const resolvedName = name?.trim() || src.split(/[\\/]/).pop() || mediaType;

  const nextPrimaryClip = existingPrimaryClip
    ? createMediaClip({
        id: existingPrimaryClip.id,
        type: mediaType,
        src,
        name: resolvedName,
        assetId,
        poster,
        startTime: existingPrimaryClip.startTime,
        duration: duration !== undefined ? duration : existingPrimaryClip.duration,
        sourceStart: 0,
        sourceDuration: mediaType === 'video' && duration !== undefined ? duration : undefined,
        muted: existingPrimaryClip.muted,
        volume: existingPrimaryClip.volume,
        playbackRate: existingPrimaryClip.playbackRate,
        preservePitch: existingPrimaryClip.preservePitch,
        fit: existingPrimaryClip.fit,
        rect: existingPrimaryClip.rect,
        sourceAudioEnabled: mediaType === 'video' ? existingPrimaryClip.sourceAudioEnabled : true,
        colorGrading: existingPrimaryClip.colorGrading,
        enabled: existingPrimaryClip.enabled,
        hidden: existingPrimaryClip.hidden,
        opacity: existingPrimaryClip.opacity,
        rotation: existingPrimaryClip.rotation,
        linkGroupId: existingPrimaryClip.linkGroupId,
        keyframes: existingPrimaryClip.keyframes,
      })
    : createMediaClip({
        type: mediaType,
        src,
        name: resolvedName,
        assetId,
        poster,
        startTime,
        duration,
        sourceStart: 0,
        sourceDuration: mediaType === 'video' && duration !== undefined ? duration : undefined,
      });

  const nextTracks = replacePrimaryVisualClipOnTracks(tracks, trackIndex, clipIndex, nextPrimaryClip);
  const nextDuration = computeTimelineDurationFromTracks(nextTracks);

  const currentTakes = ensuredTimeline.takes;
  const activeTakeId = ensuredTimeline.activeTakeId;
  const syncedTakes = currentTakes && currentTakes.length > 0 && activeTakeId
    ? currentTakes.map((item) => (
        item.id === activeTakeId
          ? createTakeFromPrimaryClip(nextPrimaryClip, { id: item.id, name: name?.trim() || item.name })
          : item
      ))
    : currentTakes;

  return withSortedTracks({
    ...ensuredTimeline,
    duration: nextDuration,
    tracks: nextTracks,
    ...(syncedTakes && syncedTakes.length > 0 ? { takes: syncedTakes, activeTakeId, takeClipId: nextPrimaryClip.id } : {}),
  });
};

export type TimelineCommand =
  | { type: 'timeline.addTrack'; payload: { nodeId: string; trackType: TimelineTrackType; afterTrackId?: string | null; mediaRole?: TimelineTrack['mediaRole']; name?: string } }
  | { type: 'timeline.updateTrack'; payload: { nodeId: string; trackId: string; patch: Partial<Pick<TimelineTrack, 'hidden' | 'locked' | 'muted' | 'name' | 'collapsed'>> } }
  | { type: 'timeline.removeTrack'; payload: { nodeId: string; trackId: string } }
  | { type: 'timeline.reorderTrack'; payload: { nodeId: string; trackId: string; targetIndex: number } }
  | { type: 'timeline.addClip'; payload: { nodeId: string; clip: TimelineClip; trackId?: string | null; forceNewTrack?: boolean; newTrackInsertIndex?: number | null } }
  | { type: 'timeline.updateClip'; payload: { nodeId: string; clipId: string; patch: Partial<TimelineClip> } }
  | { type: 'timeline.updateClipRect'; payload: { nodeId: string; clipId: string; rect: OverlayRect } }
  | { type: 'timeline.moveClip'; payload: { nodeId: string; clipId: string; startTime: number; trackId?: string | null; forceNewTrack?: boolean; newTrackInsertIndex?: number | null } }
  | { type: 'timeline.moveClips'; payload: { nodeId: string; clipIds: string[]; deltaTime?: number; anchorClipId?: string; startTime?: number; trackId?: string | null; forceNewTrack?: boolean; newTrackInsertIndex?: number | null; includeLinked?: boolean } }
  | { type: 'timeline.trimClip'; payload: { nodeId: string; clipId: string; side: 'left' | 'right'; time: number; clipIds?: string[] } }
  | { type: 'timeline.trimClipRipple'; payload: { nodeId: string; clipId: string; side: 'left' | 'right'; time: number } }
  | { type: 'timeline.splitClip'; payload: { nodeId: string; clipId: string; time: number; retainSide?: SplitTimelineRetainSide } }
  | { type: 'timeline.splitClips'; payload: { nodeId: string; clipIds: string[]; time: number; retainSide?: SplitTimelineRetainSide } }
  | { type: 'timeline.removeClips'; payload: { nodeId: string; clipIds: string[] } }
  | { type: 'timeline.removeClipsRipple'; payload: { nodeId: string; clipIds: string[] } }
  | { type: 'timeline.duplicateClips'; payload: { nodeId: string; clipIds: string[]; startTime?: number; nameSuffix?: string } }
  | { type: 'timeline.pasteClips'; payload: { nodeId: string; items: TimelineClipboardItem[]; startTime: number; nameSuffix?: string } }
  | { type: 'timeline.setClipsEnabled'; payload: { nodeId: string; clipIds: string[]; enabled: boolean } }
  | { type: 'timeline.setClipsHidden'; payload: { nodeId: string; clipIds: string[]; hidden: boolean } }
  | { type: 'timeline.setClipsMuted'; payload: { nodeId: string; clipIds: string[]; muted: boolean } }
  | { type: 'timeline.toggleSourceAudioSeparation'; payload: { nodeId: string; clipId: string } }
  | { type: 'timeline.freezeVideoFrame'; payload: { nodeId: string; clipId: string; time: number; duration?: number } }
  | { type: 'timeline.linkClips'; payload: { nodeId: string; clipIds: string[] } }
  | { type: 'timeline.unlinkClips'; payload: { nodeId: string; clipIds: string[] } }
  | { type: 'timeline.upsertKeyframe'; payload: { nodeId: string; clipId: string; property: TimelineKeyframeProperty; time: number; value: number; interpolation?: TimelineKeyframeInterpolation } }
  | { type: 'timeline.moveKeyframes'; payload: { nodeId: string; clipId: string; keyframeIds: string[]; deltaTime: number } }
  | { type: 'timeline.removeKeyframes'; payload: { nodeId: string; clipId: string; keyframeIds: string[]; valueAtTime?: number } }
  | { type: 'timeline.setKeyframeInterpolation'; payload: { nodeId: string; clipId: string; keyframeIds: string[]; interpolation: TimelineKeyframeInterpolation } }
  | { type: 'timeline.pasteKeyframes'; payload: { nodeId: string; clipId: string; items: TimelineKeyframeClipboardItem[]; time: number } }
  | { type: 'timeline.toggleBookmark'; payload: { nodeId: string; time: number; label?: string } }
  | { type: 'timeline.updateBookmark'; payload: { nodeId: string; bookmarkId: string; patch: Partial<Pick<TimelineBookmark, 'time' | 'label' | 'color'>> } }
  | { type: 'timeline.removeBookmark'; payload: { nodeId: string; bookmarkId: string } }
  | { type: 'timeline.addTake'; payload: { nodeId: string; take: Partial<TimelineTake> & { src: string; mediaType: 'video' | 'image' }; activate?: boolean } }
  | { type: 'timeline.selectTake'; payload: { nodeId: string; takeId: string } }
  | { type: 'timeline.removeTake'; payload: { nodeId: string; takeId: string } }
  | { type: 'timeline.replacePrimaryMedia'; payload: { nodeId: string; src: string; mediaType: 'video' | 'image'; name?: string; assetId?: string; poster?: string; duration?: number } };

const applyNodeTimelineMutation = (
  project: OpenFMVProject,
  nodeId: string,
  mutator: (timeline: NodeTimeline) => { ok: true; timeline: NodeTimeline } | { ok: false; error: string }
): CommandResult => {
  const targetNode = project.graphData.nodes.find((node) => node.id === nodeId);
  if (!targetNode) {
    return { ok: false, error: `Node "${nodeId}" not found` };
  }

  const currentTimeline = ensureNodeTimeline(targetNode.data.timeline);
  const result = mutator(currentTimeline);
  if (!result.ok) {
    return result;
  }

  const nextNodes = project.graphData.nodes.map((node) => (
    node.id === nodeId
      ? {
          ...node,
          data: {
            ...node.data,
            timeline: result.timeline,
          } as NodeData,
        }
      : node
  ));

  const nextEdges = syncTimelineOutputEdges(nextNodes, project.graphData.edges);

  return {
    ok: true,
    project: {
      ...project,
      graphData: {
        nodes: nextNodes,
        edges: nextEdges,
      },
    },
  };
};

export const executeTimelineCommand = (
  project: OpenFMVProject,
  command: TimelineCommand
): CommandResult => {
  const { nodeId } = command.payload;

  return applyNodeTimelineMutation(project, nodeId, (timeline) => {
    switch (command.type) {
      case 'timeline.addTrack':
        return {
          ok: true,
          timeline: addTimelineTrack({
            timeline,
            type: command.payload.trackType,
            afterTrackId: command.payload.afterTrackId,
            mediaRole: command.payload.mediaRole,
            name: command.payload.name,
          }),
        };

      case 'timeline.updateTrack': {
        const exists = timeline.tracks.some((track) => track.id === command.payload.trackId);
        if (!exists) return { ok: false, error: `Track "${command.payload.trackId}" not found` };
        return {
          ok: true,
          timeline: updateTimelineTrack({
            timeline,
            trackId: command.payload.trackId,
            patch: command.payload.patch,
          }),
        };
      }

      case 'timeline.removeTrack': {
        const track = timeline.tracks.find((item) => item.id === command.payload.trackId);
        if (!track) return { ok: false, error: `Track "${command.payload.trackId}" not found` };
        if (!canDeleteTimelineTrack(track)) {
          return { ok: false, error: `Default track "${command.payload.trackId}" cannot be removed` };
        }
        return {
          ok: true,
          timeline: deleteTimelineTrack({ timeline, trackId: command.payload.trackId }),
        };
      }

      case 'timeline.reorderTrack': {
        const exists = timeline.tracks.some((track) => track.id === command.payload.trackId);
        if (!exists) return { ok: false, error: `Track "${command.payload.trackId}" not found` };
        return {
          ok: true,
          timeline: reorderTimelineTrack({
            timeline,
            trackId: command.payload.trackId,
            targetIndex: command.payload.targetIndex,
          }),
        };
      }

      case 'timeline.addClip': {
        const normalized = normalizeTimelineClip(command.payload.clip);
        if (!normalized) return { ok: false, error: 'Invalid timeline clip' };
        return {
          ok: true,
          timeline: insertTimelineClip({
            timeline,
            clip: normalized,
            trackId: command.payload.trackId,
            forceNewTrack: command.payload.forceNewTrack,
            newTrackInsertIndex: command.payload.newTrackInsertIndex,
          }),
        };
      }

      case 'timeline.updateClip': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        if (clipRef.track.locked) return { ok: false, error: `Track "${clipRef.track.id}" is locked` };
        return {
          ok: true,
          timeline: updateTimelineClip({
            timeline,
            clipId: command.payload.clipId,
            update: (clip) => applyClipPatch(clip, command.payload.patch),
          }),
        };
      }

      case 'timeline.updateClipRect': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        return {
          ok: true,
          timeline: updateTimelineClipRect({
            timeline,
            clipId: command.payload.clipId,
            rect: command.payload.rect,
          }),
        };
      }

      case 'timeline.moveClip': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        return {
          ok: true,
          timeline: moveTimelineClip({
            timeline,
            clipId: command.payload.clipId,
            startTime: command.payload.startTime,
            trackId: command.payload.trackId,
            forceNewTrack: command.payload.forceNewTrack,
            newTrackInsertIndex: command.payload.newTrackInsertIndex,
          }),
        };
      }

      case 'timeline.moveClips': {
        if (command.payload.anchorClipId && command.payload.startTime !== undefined) {
          return {
            ok: true,
            timeline: moveTimelineClipGroup({
              timeline,
              clipIds: command.payload.clipIds,
              anchorClipId: command.payload.anchorClipId,
              startTime: command.payload.startTime,
              trackId: command.payload.trackId,
              forceNewTrack: command.payload.forceNewTrack,
              newTrackInsertIndex: command.payload.newTrackInsertIndex,
            }),
          };
        }
        const deltaTime = command.payload.deltaTime ?? 0;
        const nextTimeline = command.payload.includeLinked
          ? moveLinkedTimelineClipsByDelta({ timeline, clipIds: command.payload.clipIds, deltaTime })
          : moveTimelineClipsByDelta({ timeline, clipIds: command.payload.clipIds, deltaTime });
        return { ok: true, timeline: nextTimeline };
      }

      case 'timeline.trimClip': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        const nextTimeline = command.payload.clipIds && command.payload.clipIds.length > 1
          ? trimTimelineClipGroup({
              timeline,
              clipIds: command.payload.clipIds,
              anchorClipId: command.payload.clipId,
              side: command.payload.side,
              time: command.payload.time,
            })
          : trimTimelineClip({
              timeline,
              clipId: command.payload.clipId,
              side: command.payload.side,
              time: command.payload.time,
            });
        return { ok: true, timeline: nextTimeline };
      }

      case 'timeline.trimClipRipple': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        return {
          ok: true,
          timeline: trimTimelineClipWithRipple({
            timeline,
            clipId: command.payload.clipId,
            side: command.payload.side,
            time: command.payload.time,
          }),
        };
      }

      case 'timeline.splitClip': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        const result = splitTimelineClip({
          timeline,
          clipId: command.payload.clipId,
          time: command.payload.time,
          retainSide: command.payload.retainSide,
        });
        return { ok: true, timeline: result.timeline };
      }

      case 'timeline.splitClips': {
        const result = splitTimelineClips({
          timeline,
          clipIds: command.payload.clipIds,
          time: command.payload.time,
          retainSide: command.payload.retainSide,
        });
        return { ok: true, timeline: result.timeline };
      }

      case 'timeline.removeClips':
        return {
          ok: true,
          timeline: deleteTimelineClips({ timeline, clipIds: command.payload.clipIds }),
        };

      case 'timeline.removeClipsRipple':
        return {
          ok: true,
          timeline: deleteTimelineClipsWithRipple({ timeline, clipIds: command.payload.clipIds }),
        };

      case 'timeline.duplicateClips':
        return {
          ok: true,
          timeline: duplicateTimelineClips({
            timeline,
            clipIds: command.payload.clipIds,
            startTime: command.payload.startTime,
            nameSuffix: command.payload.nameSuffix,
          }).timeline,
        };

      case 'timeline.pasteClips':
        return {
          ok: true,
          timeline: pasteTimelineClips({
            timeline,
            items: command.payload.items,
            startTime: command.payload.startTime,
            nameSuffix: command.payload.nameSuffix,
          }).timeline,
        };

      case 'timeline.setClipsEnabled':
        return {
          ok: true,
          timeline: setTimelineClipsEnabled({
            timeline,
            clipIds: command.payload.clipIds,
            enabled: command.payload.enabled,
          }),
        };

      case 'timeline.setClipsHidden':
        return {
          ok: true,
          timeline: setTimelineClipsHidden({
            timeline,
            clipIds: command.payload.clipIds,
            hidden: command.payload.hidden,
          }),
        };

      case 'timeline.setClipsMuted':
        return {
          ok: true,
          timeline: setTimelineClipsMuted({
            timeline,
            clipIds: command.payload.clipIds,
            muted: command.payload.muted,
          }),
        };

      case 'timeline.toggleSourceAudioSeparation': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        return {
          ok: true,
          timeline: toggleTimelineSourceAudioSeparation({
            timeline,
            clipId: command.payload.clipId,
          }).timeline,
        };
      }

      case 'timeline.freezeVideoFrame': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        return {
          ok: true,
          timeline: freezeTimelineVideoClipAtTime({
            timeline,
            clipId: command.payload.clipId,
            time: command.payload.time,
            duration: command.payload.duration,
          }).timeline,
        };
      }

      case 'timeline.linkClips':
        return {
          ok: true,
          timeline: linkTimelineClips({ timeline, clipIds: command.payload.clipIds }).timeline,
        };

      case 'timeline.unlinkClips':
        return {
          ok: true,
          timeline: unlinkTimelineClips({ timeline, clipIds: command.payload.clipIds }),
        };

      case 'timeline.upsertKeyframe': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        return {
          ok: true,
          timeline: upsertTimelineClipKeyframe({
            timeline,
            clipId: command.payload.clipId,
            property: command.payload.property,
            time: command.payload.time,
            value: command.payload.value,
            interpolation: command.payload.interpolation,
          }),
        };
      }

      case 'timeline.moveKeyframes': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        return {
          ok: true,
          timeline: moveTimelineClipKeyframes({
            timeline,
            clipId: command.payload.clipId,
            keyframeIds: command.payload.keyframeIds,
            deltaTime: command.payload.deltaTime,
          }),
        };
      }

      case 'timeline.removeKeyframes': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        return {
          ok: true,
          timeline: removeTimelineClipKeyframes({
            timeline,
            clipId: command.payload.clipId,
            keyframeIds: command.payload.keyframeIds,
            valueAtTime: command.payload.valueAtTime,
          }),
        };
      }

      case 'timeline.setKeyframeInterpolation': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        return {
          ok: true,
          timeline: setTimelineClipKeyframesInterpolation({
            timeline,
            clipId: command.payload.clipId,
            keyframeIds: command.payload.keyframeIds,
            interpolation: command.payload.interpolation,
          }),
        };
      }

      case 'timeline.pasteKeyframes': {
        const clipRef = findTimelineClip(timeline, command.payload.clipId);
        if (!clipRef) return { ok: false, error: `Clip "${command.payload.clipId}" not found` };
        return {
          ok: true,
          timeline: pasteTimelineClipKeyframes({
            timeline,
            clipId: command.payload.clipId,
            items: command.payload.items,
            time: command.payload.time,
          }).timeline,
        };
      }

      case 'timeline.toggleBookmark':
        return {
          ok: true,
          timeline: toggleTimelineBookmark({
            timeline,
            time: command.payload.time,
            label: command.payload.label,
          }),
        };

      case 'timeline.updateBookmark': {
        const exists = timeline.bookmarks.some((bookmark) => bookmark.id === command.payload.bookmarkId);
        if (!exists) return { ok: false, error: `Bookmark "${command.payload.bookmarkId}" not found` };
        return {
          ok: true,
          timeline: updateTimelineBookmark({
            timeline,
            bookmarkId: command.payload.bookmarkId,
            patch: command.payload.patch,
          }),
        };
      }

      case 'timeline.removeBookmark': {
        const exists = timeline.bookmarks.some((bookmark) => bookmark.id === command.payload.bookmarkId);
        if (!exists) return { ok: false, error: `Bookmark "${command.payload.bookmarkId}" not found` };
        return {
          ok: true,
          timeline: deleteTimelineBookmark({
            timeline,
            bookmarkId: command.payload.bookmarkId,
          }),
        };
      }

      case 'timeline.addTake': {
        if (!command.payload.take?.src?.trim()) {
          return { ok: false, error: 'Take media src is required' };
        }
        return {
          ok: true,
          timeline: addTimelineTake({
            timeline,
            take: command.payload.take,
            activate: command.payload.activate,
          }),
        };
      }

      case 'timeline.selectTake': {
        const exists = (timeline.takes ?? []).some((take) => take.id === command.payload.takeId);
        if (!exists) return { ok: false, error: `Take "${command.payload.takeId}" not found` };
        return {
          ok: true,
          timeline: selectTimelineTake({
            timeline,
            takeId: command.payload.takeId,
          }),
        };
      }

      case 'timeline.removeTake': {
        const exists = (timeline.takes ?? []).some((take) => take.id === command.payload.takeId);
        if (!exists) return { ok: false, error: `Take "${command.payload.takeId}" not found` };
        return {
          ok: true,
          timeline: removeTimelineTake({
            timeline,
            takeId: command.payload.takeId,
          }),
        };
      }

      case 'timeline.replacePrimaryMedia': {
        if (!command.payload.src?.trim()) {
          return { ok: false, error: 'Primary media src is required' };
        }
        return {
          ok: true,
          timeline: replaceTimelinePrimaryMedia({
            timeline,
            src: command.payload.src,
            mediaType: command.payload.mediaType,
            name: command.payload.name,
            assetId: command.payload.assetId,
            poster: command.payload.poster,
            duration: command.payload.duration,
          }),
        };
      }
    }
  });
};
