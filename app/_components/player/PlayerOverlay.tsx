'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowRight, Info, RotateCcw, X } from 'lucide-react';

import { InteractionLayer } from '@/app/_components/timeline/InteractionLayer';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import { BakedNodeManifest } from '@/app/_types';
import { RuntimeEffect, RuntimeEvent } from '@/app/_utils/graphRuntime';

import { AudioMediaEffect, MediaStageLayer, PlayMediaEffect, VisualMediaEffect } from './MediaStageLayer';
import {
  collectRuntimePauseActions,
  shouldDispatchRuntimeTimelineUpdate,
  shouldResetRuntimeTimelineTriggerState,
  shouldUseRuntimeTimelineIntervalClock,
} from './timelineClock';
import { usePlayerSessionStore } from './usePlayerSession';

const getEffect = <T extends RuntimeEffect['type']>(effects: RuntimeEffect[], type: T) => (
  effects.find((effect): effect is Extract<RuntimeEffect, { type: T }> => effect.type === type)
);

const getPlayMediaEffects = (effects: RuntimeEffect[]) => (
  effects.filter((effect): effect is PlayMediaEffect => effect.type === 'playMedia')
);

export interface PlayerOverlayProps {
  bakedNodes?: Record<string, BakedNodeManifest>;
}

export default function PlayerOverlay({ bakedNodes: bakedNodesProp }: PlayerOverlayProps = {}) {
  const t = useTranslations('player');
  const isPlaying = usePlayerSessionStore((state) => state.isPlaying);
  const snapshot = usePlayerSessionStore((state) => state.snapshot);
  const sessionBakedNodes = usePlayerSessionStore((state) => state.bakedNodes);
  const dispatchRuntimeEvent = usePlayerSessionStore((state) => state.dispatch);
  const stopRuntimeSession = usePlayerSessionStore((state) => state.stop);
  const resetSession = usePlayerSessionStore((state) => state.reset);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const timelineTimeRef = useRef(0);
  const shownPauseClipIdsRef = useRef<Set<string>>(new Set());
  const pauseTriggerStateRef = useRef<{ nodeId?: string | null; time: number }>({ nodeId: null, time: 0 });
  const [isTimelineClockPaused, setIsTimelineClockPaused] = useState(false);
  const [isSceneInfoOpen, setIsSceneInfoOpen] = useState(false);

  const effects = snapshot?.effects || [];
  const currentNode = snapshot?.currentNode ?? null;
  const currentNodeId = currentNode?.id ?? null;
  const sceneEffect = getEffect(effects, 'scene');
  const autoNavigateEffect = getEffect(effects, 'autoNavigate');
  const continueEffect = getEffect(effects, 'showContinue');
  const timelinePlaybackEffect = getEffect(effects, 'timelinePlayback');
  const timelineEffect = getEffect(effects, 'timelineOverlay');

  const playMediaEffects = getPlayMediaEffects(effects);
  const visualMediaEffects = playMediaEffects.filter(
    (effect): effect is VisualMediaEffect => effect.mediaType === 'video' || effect.mediaType === 'image'
  );
  const audioMediaEffects = playMediaEffects.filter(
    (effect): effect is AudioMediaEffect => effect.mediaType === 'audio'
  );
  const timelineSyncVideoEffect = visualMediaEffects.filter((effect) => effect.mediaType === 'video').at(-1) ?? null;

  const snapshotStatus = snapshot?.status;
  const timelineTime = snapshot?.timelineTime ?? 0;
  const hasTimelinePlaybackEffect = Boolean(timelinePlaybackEffect);
  const timelineDuration = timelinePlaybackEffect?.duration
    ?? timelineEffect?.duration
    ?? visualMediaEffects.at(-1)?.timelineDuration
    ?? audioMediaEffects.at(-1)?.timelineDuration
    ?? 0;
  const shouldUseTimelineIntervalClock = shouldUseRuntimeTimelineIntervalClock({ timelineSyncVideoEffect, timelineTime });

  const resolvedBakedNodes = bakedNodesProp ?? sessionBakedNodes;
  const activeBakedManifest = currentNodeId ? resolvedBakedNodes[currentNodeId] ?? null : null;

  const sceneInfoType = sceneEffect?.nodeType || snapshot?.status || '';
  const sceneInfoTitle = sceneEffect?.title || t('playEnded');
  const sceneInfoText = sceneEffect?.text || '';
  const hasSceneInfo = Boolean(sceneInfoType || sceneInfoTitle || sceneInfoText);

  useEffect(() => {
    if (!isPlaying) stopRuntimeSession();
  }, [isPlaying, stopRuntimeSession]);

  const closePlayer = () => {
    stopRuntimeSession();
    resetSession();
  };

  const dispatch = useCallback((event: RuntimeEvent) => {
    if (event.type === 'timeline.time.update' && !shouldDispatchRuntimeTimelineUpdate(timelineTimeRef.current, event.time)) {
      return;
    }
    const nextSnapshot = dispatchRuntimeEvent(event);
    if (nextSnapshot) timelineTimeRef.current = nextSnapshot.timelineTime;
  }, [dispatchRuntimeEvent]);

  useEffect(() => {
    timelineTimeRef.current = timelineTime;
  }, [timelineTime]);

  useLayoutEffect(() => {
    if (!autoNavigateEffect?.targetNodeId || snapshotStatus !== 'running') return;
    dispatch({ type: 'navigate', nodeId: autoNavigateEffect.targetNodeId });
  }, [autoNavigateEffect?.targetNodeId, dispatch, snapshotStatus]);

  useEffect(() => {
    setIsTimelineClockPaused(false);
    setIsSceneInfoOpen(false);
  }, [currentNodeId]);

  useEffect(() => {
    const nextNodeId = timelineEffect?.nodeId ?? currentNodeId;
    if (shouldResetRuntimeTimelineTriggerState({
      previousNodeId: pauseTriggerStateRef.current.nodeId,
      nextNodeId,
      previousTime: pauseTriggerStateRef.current.time,
      nextTime: timelineTime,
    })) {
      shownPauseClipIdsRef.current = new Set();
    }
    pauseTriggerStateRef.current = { nodeId: nextNodeId, time: timelineTime };

    if (!timelineEffect || snapshotStatus !== 'running') return;
    const pauseActions = collectRuntimePauseActions({
      clips: timelineEffect.clips,
      timelineTime,
      shownPauseClipIds: shownPauseClipIdsRef.current,
    });
    for (const action of pauseActions) {
      shownPauseClipIdsRef.current.add(action.clipId);
      if (action.snapTime !== undefined) {
        dispatch({ type: 'timeline.time.update', time: action.snapTime, nodeId: nextNodeId });
      }
      videoRef.current?.pause();
      setIsTimelineClockPaused(true);
    }
  }, [currentNodeId, dispatch, snapshotStatus, timelineEffect, timelineTime]);

  useEffect(() => {
    if (!hasTimelinePlaybackEffect || snapshotStatus !== 'running' || isTimelineClockPaused || !shouldUseTimelineIntervalClock) {
      return;
    }
    const timer = window.setInterval(() => {
      const nextTime = timelineDuration > 0
        ? Math.min(timelineDuration, timelineTimeRef.current + 0.1)
        : timelineTimeRef.current + 0.1;
      if (shouldDispatchRuntimeTimelineUpdate(timelineTimeRef.current, nextTime)) {
        dispatch({ type: 'timeline.time.update', time: nextTime, nodeId: currentNodeId });
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [
    currentNodeId,
    dispatch,
    hasTimelinePlaybackEffect,
    isTimelineClockPaused,
    shouldUseTimelineIntervalClock,
    snapshotStatus,
    timelineDuration,
  ]);

  const handleTriggerClip = useCallback((clipId: string) => {
    dispatch({ type: 'timeline.clip.triggered', clipId, nodeId: timelineEffect?.nodeId ?? currentNodeId });
  }, [currentNodeId, dispatch, timelineEffect?.nodeId]);

  const handleTimeoutClip = useCallback((clipId: string) => {
    dispatch({ type: 'timeline.clip.timeout', clipId, nodeId: timelineEffect?.nodeId ?? currentNodeId });
  }, [currentNodeId, dispatch, timelineEffect?.nodeId]);

  if (!isPlaying || !snapshot) return null;

  const isEnded = snapshot.status === 'ended' || currentNode?.type === 'end';

  return (
    <div className="fixed inset-0 z-[100] bg-[#0a0a0c] text-white">
      <div className="absolute left-4 top-4 z-50 flex items-center gap-2">
        <button type="button" onClick={closePlayer} className="flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.11] px-4 py-2 text-sm font-medium text-white/85 backdrop-blur-3xl transition hover:border-openfmv-accent/70 hover:text-white">
          <X size={16} strokeWidth={ICON_STROKE_WIDTH} />{t('exit')}
        </button>
        <button type="button" onClick={() => dispatch({ type: 'restart' })} className="flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.11] px-4 py-2 text-sm font-medium text-white/85 backdrop-blur-3xl transition hover:border-openfmv-accent/70 hover:text-white">
          <RotateCcw size={16} strokeWidth={ICON_STROKE_WIDTH} />{t('replay')}
        </button>
        {hasSceneInfo && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsSceneInfoOpen((value) => !value)}
              aria-expanded={isSceneInfoOpen}
              aria-label="Info"
              title="Info"
              className={`grid h-10 w-10 place-items-center rounded-full border text-white/85 backdrop-blur-3xl transition hover:border-openfmv-accent/70 hover:text-white ${isSceneInfoOpen ? 'border-openfmv-accent/70 bg-white/[0.16]' : 'border-white/15 bg-white/[0.11]'}`}
            >
              <Info size={17} strokeWidth={ICON_STROKE_WIDTH} />
            </button>
            {isSceneInfoOpen && (
              <div className="absolute left-0 top-12 w-80 max-w-[calc(100vw-2rem)] rounded-openfmv-card border border-white/15 bg-black/[0.78] p-4 text-white shadow-[0_18px_56px_rgba(0,0,0,0.48)] backdrop-blur-3xl">
                {sceneInfoType && <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-openfmv-accent">{sceneInfoType}</div>}
                <h1 className="text-xl font-semibold leading-tight tracking-tight">{sceneInfoTitle}</h1>
                {sceneInfoText && <p className="mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap text-sm leading-6 text-white/[0.78]">{sceneInfoText}</p>}
              </div>
            )}
          </div>
        )}
      </div>

      <MediaStageLayer
        nodeId={currentNodeId}
        sceneTitle={sceneEffect?.title}
        visualMediaEffects={visualMediaEffects}
        audioMediaEffects={audioMediaEffects}
        timelineTime={timelineTime}
        paused={snapshotStatus !== 'running' || isTimelineClockPaused}
        bakedManifest={activeBakedManifest}
        videoRef={videoRef}
      >
        {timelineEffect && snapshotStatus === 'running' && (
          <InteractionLayer
            clips={timelineEffect.clips}
            timelineTime={timelineTime}
            mode="runtime"
            paused={isTimelineClockPaused}
            onTriggerClip={handleTriggerClip}
            onTimeoutClip={handleTimeoutClip}
          />
        )}
      </MediaStageLayer>

      <div className="relative z-10 flex min-h-full flex-col justify-end px-5 py-8 md:px-12 md:py-12">
        <div className="mx-auto w-full max-w-5xl">
          {isEnded ? (
            <button type="button" onClick={() => dispatch({ type: 'restart' })} className="inline-flex items-center gap-2 rounded-full bg-openfmv-accent px-6 py-3 text-sm font-semibold text-[#081014] transition hover:bg-openfmv-accent-hover">
              <RotateCcw size={16} strokeWidth={ICON_STROKE_WIDTH} />{t('restart')}
            </button>
          ) : continueEffect ? (
            <button type="button" onClick={() => dispatch({ type: 'navigate', nodeId: continueEffect.targetNodeId })} className="inline-flex items-center gap-2 rounded-full bg-openfmv-accent px-6 py-3 text-sm font-semibold text-[#081014] transition hover:bg-openfmv-accent-hover">
              {t('continue')}<ArrowRight size={16} strokeWidth={ICON_STROKE_WIDTH} />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
