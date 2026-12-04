'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { getButtonClipInlineStyle } from '@/app/_core/rules/buttonStyle';
import {
  getClipEndTime,
  getTimelineQteDisplayName,
  isQteButtonClip,
  isTimelineClipActive,
  normalizeButtonQteConfig,
  resolveTimelineClipKeyframes,
} from '@/app/_core/schema';
import { ButtonQteConfig, OverlayRect, TimelineInteractionClip } from '@/app/_types';

import { shouldResetRuntimeTimelineTriggerState } from './timelineClock';

export interface InteractionLayerProps {
  clips: TimelineInteractionClip[];
  timelineTime: number;
  mode: 'edit' | 'runtime';
  paused?: boolean;
  selectedClipIds?: string[];
  onSelectClip?: (clipId: string, additive?: boolean) => void;
  onCommitClipRect?: (clipId: string, rect: OverlayRect) => void;
  onTriggerClip?: (clipId: string) => void;
  onTimeoutClip?: (clipId: string) => void;
}

const getTimelineClipRect = (clip: TimelineInteractionClip): OverlayRect => {
  return clip.rect || { x: 0.38, y: 0.76, width: 0.24, height: 0.1 };
};

const getClipOpacity = (clip: TimelineInteractionClip) => {
  const opacity = Number(clip.opacity);
  return Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
};

const getClipRotation = (clip: TimelineInteractionClip) => {
  const rotation = Number(clip.rotation);
  return Number.isFinite(rotation) ? rotation : 0;
};

const getTimelineClipLabel = (clip: TimelineInteractionClip) => {
  return typeof clip.label === 'string' ? clip.label : clip.name || 'Continue';
};

const normalizeQteKeyToken = (value: string | undefined) => {
  if (value === ' ') return 'space';
  const normalized = value?.trim().toLowerCase().replace(/\s+/g, '') || '';
  if (normalized === 'spacebar') return 'space';
  if (normalized === 'esc') return 'escape';
  return normalized;
};

const getQteClickCount = (config: ButtonQteConfig) => {
  const count = Number(config.clickCount);
  if (!Number.isFinite(count)) return 1;
  return Math.max(1, Math.min(20, Math.round(count)));
};

const getQteCueLabel = (config: ButtonQteConfig, completedClicks = 0) => {
  if (config.input === 'space') return config.keyLabel || 'Space';
  const clickCount = getQteClickCount(config);
  if (clickCount <= 1) return null;
  return completedClicks > 0 ? `${Math.min(completedClicks, clickCount)}/${clickCount}` : `x${clickCount}`;
};

const doesKeyboardEventMatchQte = (event: KeyboardEvent, config: ButtonQteConfig) => {
  if (config.input !== 'space') return false;
  const expected = normalizeQteKeyToken(config.keyLabel || 'Space');
  const codeAlias = event.code.startsWith('Key')
    ? event.code.slice('Key'.length)
    : event.code.startsWith('Digit')
      ? event.code.slice('Digit'.length)
      : event.code;
  return [event.key, event.code, codeAlias, event.key === ' ' ? 'Space' : undefined]
    .some((candidate) => normalizeQteKeyToken(candidate) === expected);
};

const isTextEditingTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  const tagName = target.tagName.toLowerCase();
  return target.isContentEditable || tagName === 'input' || tagName === 'textarea' || tagName === 'select';
};

const getTimelineClipClassName = (clip: TimelineInteractionClip, isSelected: boolean) => {
  const base = 'pointer-events-auto absolute flex min-h-10 min-w-12 items-center justify-center overflow-hidden border px-3 text-xs font-bold backdrop-blur-xl transition hover:scale-[1.02]';
  const qteClass = isQteButtonClip(clip) ? ' select-none' : '';
  const selectedClass = isSelected ? ' ring-2 ring-openfmv-accent ring-offset-1 ring-offset-black/40' : '';
  return `${base}${qteClass}${selectedClass}`;
};

export function RuntimeInteractionOverlay({
  clips,
  timelineTime,
  mode,
  selectedClipIds = [],
  onSelectClip,
  onTriggerClip,
  onTimeoutClip,
}: InteractionLayerProps) {
  const timedOutClipIdsRef = useRef<Set<string>>(new Set());
  const resolvedQteClipIdsRef = useRef<Set<string>>(new Set());
  const qteStartedAtRef = useRef<Map<string, number>>(new Map());
  const qteClickCountsRef = useRef<Map<string, number>>(new Map());
  const triggerStateRef = useRef<{ clipSetKey: string; time: number }>({ clipSetKey: '', time: 0 });
  const [qteClockTick, setQteClockTick] = useState(0);

  const clipSetKey = useMemo(() => clips.map((clip) => clip.id).join('|'), [clips]);

  useEffect(() => {
    if (shouldResetRuntimeTimelineTriggerState({
      previousNodeId: triggerStateRef.current.clipSetKey,
      nextNodeId: clipSetKey,
      previousTime: triggerStateRef.current.time,
      nextTime: timelineTime,
    })) {
      timedOutClipIdsRef.current = new Set();
      resolvedQteClipIdsRef.current = new Set();
      qteStartedAtRef.current = new Map();
      qteClickCountsRef.current = new Map();
    }
    triggerStateRef.current = { clipSetKey, time: timelineTime };
  }, [clipSetKey, timelineTime]);

  const activeClips = useMemo(() => (
    clips
      .filter((clip) => isTimelineClipActive(clip, timelineTime))
      .map((clip) => resolveTimelineClipKeyframes(clip, timelineTime))
  ), [clips, timelineTime]);

  const visibleActiveClips = useMemo(() => (
    mode === 'runtime'
      ? activeClips.filter((clip) => !isQteButtonClip(clip) || !resolvedQteClipIdsRef.current.has(clip.id))
      : activeClips
  ), [activeClips, mode]);

  const activeQteClips = useMemo(() => (
    mode === 'runtime'
      ? visibleActiveClips.filter((clip) => isQteButtonClip(clip))
      : []
  ), [mode, visibleActiveClips]);

  const completeQteClip = useCallback((clip: TimelineInteractionClip, reason: 'success' | 'timeout') => {
    if (!isQteButtonClip(clip) || resolvedQteClipIdsRef.current.has(clip.id)) return;
    resolvedQteClipIdsRef.current.add(clip.id);
    qteClickCountsRef.current.delete(clip.id);
    setQteClockTick(window.performance.now());

    if (reason === 'timeout') {
      timedOutClipIdsRef.current.add(clip.id);
      onTimeoutClip?.(clip.id);
      return;
    }
    onTriggerClip?.(clip.id);
  }, [onTimeoutClip, onTriggerClip]);

  useEffect(() => {
    if (mode !== 'runtime' || activeQteClips.length === 0) return;
    const now = window.performance.now();
    const activeQteClipIds = new Set(activeQteClips.map((clip) => clip.id));
    activeQteClips.forEach((clip) => {
      if (!qteStartedAtRef.current.has(clip.id)) qteStartedAtRef.current.set(clip.id, now);
    });
    qteStartedAtRef.current.forEach((_startedAt, clipId) => {
      if (!activeQteClipIds.has(clipId)) qteStartedAtRef.current.delete(clipId);
    });
    qteClickCountsRef.current.forEach((_count, clipId) => {
      if (!activeQteClipIds.has(clipId)) qteClickCountsRef.current.delete(clipId);
    });
  }, [activeQteClips, mode]);

  const clickQteClip = useCallback((clip: TimelineInteractionClip) => {
    const qteConfig = normalizeButtonQteConfig(clip.qte);
    const clickCount = getQteClickCount(qteConfig);
    const nextCount = (qteClickCountsRef.current.get(clip.id) ?? 0) + 1;
    qteClickCountsRef.current.set(clip.id, nextCount);
    setQteClockTick(window.performance.now());
    if (nextCount >= clickCount) completeQteClip(clip, 'success');
  }, [completeQteClip]);

  useEffect(() => {
    if (mode !== 'runtime' || activeQteClips.length === 0) return;
    const timers = activeQteClips.map((clip) => {
      const startedAt = qteStartedAtRef.current.get(clip.id) ?? window.performance.now();
      const durationMs = Math.max(0, clip.duration * 1000);
      const remainingMs = Math.max(0, startedAt + durationMs - window.performance.now());
      return window.setTimeout(() => completeQteClip(clip, 'timeout'), remainingMs);
    });
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [activeQteClips, completeQteClip, mode]);

  useEffect(() => {
    if (mode !== 'runtime' || !activeQteClips.some((clip) => normalizeButtonQteConfig(clip.qte).showCountdown !== false)) return;
    const timer = window.setInterval(() => setQteClockTick(window.performance.now()), 100);
    return () => window.clearInterval(timer);
  }, [activeQteClips, mode]);

  const activeKeyboardQteClips = useMemo(() => (
    activeQteClips.filter((clip) => normalizeButtonQteConfig(clip.qte).input === 'space')
  ), [activeQteClips]);

  useEffect(() => {
    if (mode !== 'runtime' || activeKeyboardQteClips.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextEditingTarget(event.target)) return;
      const clip = activeKeyboardQteClips.find((item) => doesKeyboardEventMatchQte(event, normalizeButtonQteConfig(item.qte)));
      if (!clip) return;
      event.preventDefault();
      completeQteClip(clip, 'success');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeKeyboardQteClips, completeQteClip, mode]);

  useEffect(() => {
    if (mode !== 'runtime') return;
    clips.forEach((clip) => {
      const endTime = getClipEndTime(clip);
      if (isQteButtonClip(clip) || timelineTime < endTime || timedOutClipIdsRef.current.has(clip.id)) return;
      timedOutClipIdsRef.current.add(clip.id);
      onTimeoutClip?.(clip.id);
    });
  }, [clips, mode, onTimeoutClip, timelineTime]);

  if (visibleActiveClips.length === 0) return null;

  return (
    <div className="pointer-events-none absolute inset-0 z-20" data-openfmv-runtime-overlay>
      {visibleActiveClips.map((clip) => {
        const rect = getTimelineClipRect(clip);
        const isQte = isQteButtonClip(clip);
        const qteConfig = normalizeButtonQteConfig(clip.qte);
        const label = getTimelineClipLabel(clip);
        const qteStartedAt = qteStartedAtRef.current.get(clip.id);
        const qteCompletedClicks = qteClickCountsRef.current.get(clip.id) ?? 0;
        const qteCueLabel = isQte && qteConfig.showCueLabel !== false ? getQteCueLabel(qteConfig, qteCompletedClicks) : null;
        const qteDurationMs = Math.max(1, clip.duration * 1000);
        const qteNow = qteClockTick || (typeof window !== 'undefined' ? window.performance.now() : qteStartedAt || 0);
        const qteRemainingRatio = qteStartedAt
          ? Math.max(0, Math.min(1, 1 - (qteNow - qteStartedAt) / qteDurationMs))
          : 1;
        const isSelected = mode === 'edit' && selectedClipIds.includes(clip.id);

        return (
          <button
            key={clip.id}
            type="button"
            onClick={(event) => {
              if (mode === 'edit') {
                onSelectClip?.(clip.id, event.shiftKey || event.metaKey || event.ctrlKey);
                return;
              }
              if (isQte) {
                if (qteConfig.input !== 'click') return;
                clickQteClip(clip);
                return;
              }
              onTriggerClip?.(clip.id);
            }}
            className={getTimelineClipClassName(clip, isSelected)}
            data-clip-id={clip.id}
            data-qte-input={isQte ? qteConfig.input : undefined}
            style={{
              ...getButtonClipInlineStyle(clip),
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.width * 100}%`,
              height: `${rect.height * 100}%`,
              opacity: getClipOpacity(clip),
              transform: `rotate(${getClipRotation(clip)}deg)`,
              transformOrigin: 'center',
            }}
          >
            {isQte ? (
              <>
                <span className="flex min-w-0 max-w-full flex-col items-center justify-center gap-0.5 text-center leading-tight">
                  {qteCueLabel && (
                    <span className="block max-w-full truncate font-mono text-[10px] font-semibold leading-none text-white/75">
                      {qteCueLabel}
                    </span>
                  )}
                  <span className="block max-w-full truncate">{getTimelineQteDisplayName(clip)}</span>
                </span>
                {qteConfig.showCountdown !== false && (
                  <span className="absolute bottom-1 left-2 right-2 h-1 overflow-hidden rounded-full bg-white/18">
                    <span className="block h-full rounded-full bg-white" style={{ width: `${qteRemainingRatio * 100}%` }} />
                  </span>
                )}
              </>
            ) : (
              <span className="truncate">{label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export default RuntimeInteractionOverlay;
