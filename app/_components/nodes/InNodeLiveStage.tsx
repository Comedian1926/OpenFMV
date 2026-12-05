'use client';

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslations } from 'next-intl';

import { ArrowRight, RotateCcw } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { useInNodePreviewStore } from '@/app/_components/editor/canvas/useInNodePreviewStore';
import {
  collectRuntimePauseActions,
  getRuntimeMediaPlaybackRate,
  shouldDispatchRuntimeTimelineUpdate,
  shouldResetRuntimeTimelineTriggerState,
} from '@/app/_components/player/timelineClock';
import CompositorCanvasStage from '@/app/_components/timeline/CompositorCanvasStage';
import { InteractionLayer } from '@/app/_components/timeline/InteractionLayer';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import { CompositorAudioLayer, CompositorFrameLayer } from '@/app/_core/media-engine';
import { isQteButtonClip, OverlayRect, TimelineInteractionClip } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import { RuntimeEffect, RuntimeEvent } from '@/app/_utils/graphRuntime';

type PlayMediaEffect = Extract<RuntimeEffect, { type: 'playMedia' }>;
type VisualMediaEffect = Extract<PlayMediaEffect, { mediaType: 'video' | 'image' }>;
type AudioMediaEffect = Extract<PlayMediaEffect, { mediaType: 'audio' }>;

export interface InNodeLiveStageProps {
  nodeId: string;
}

const getEffect = <T extends RuntimeEffect['type']>(effects: RuntimeEffect[], type: T) => (
  effects.find((effect): effect is Extract<RuntimeEffect, { type: T }> => effect.type === type)
);

const getPlayMediaEffects = (effects: RuntimeEffect[]) => (
  effects.filter((effect): effect is PlayMediaEffect => effect.type === 'playMedia')
);

const getVisualMediaRect = (effect?: VisualMediaEffect | null): OverlayRect => (
  effect?.rect || { x: 0, y: 0, width: 1, height: 1 }
);

const getClipOpacity = (clip?: { opacity?: number } | null) => {
  const opacity = Number(clip?.opacity);
  return Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
};

const getClipRotation = (clip?: { rotation?: number } | null) => {
  const rotation = Number(clip?.rotation);
  return Number.isFinite(rotation) ? rotation : 0;
};

const getMediaSourceEnd = (effect?: { sourceStart?: number; sourceDuration?: number } | null) => {
  const sourceDuration = Number(effect?.sourceDuration);
  if (!Number.isFinite(sourceDuration) || sourceDuration <= 0) return null;
  return Math.max(0, Number(effect?.sourceStart) || 0) + sourceDuration;
};

const getOptionLabel = (clip: TimelineInteractionClip | undefined) => {
  if (!clip) return 'Option';
  if (isQteButtonClip(clip)) {
    return clip.qte?.prompt || clip.label || clip.name || 'QTE';
  }
  return clip.label || clip.name || 'Continue';
};

const InNodeLiveStage = ({ nodeId }: InNodeLiveStageProps) => {
  const t = useTranslations('editor');
  const { readOnlyByAi, writeEpoch } = useProjectStore(
    useShallow((state) => ({
      readOnlyByAi: state.readOnlyByAi,
      writeEpoch: state.writeEpoch,
    }))
  );
  const {
    snapshot,
    isClockPaused,
    unlinkedNotice,
    startNodePreview,
    syncGraphPreview,
    stopNodePreview,
    dispatchPreviewEvent,
    setClockPaused,
    triggerBranchFromNode,
    triggerDefaultRelay,
  } = useInNodePreviewStore(
    useShallow((state) => ({
      snapshot: state.snapshot,
      isClockPaused: state.isClockPaused,
      unlinkedNotice: state.unlinkedNotice,
      startNodePreview: state.startNodePreview,
      syncGraphPreview: state.syncGraphPreview,
      stopNodePreview: state.stopNodePreview,
      dispatchPreviewEvent: state.dispatchPreviewEvent,
      setClockPaused: state.setClockPaused,
      triggerBranchFromNode: state.triggerBranchFromNode,
      triggerDefaultRelay: state.triggerDefaultRelay,
    }))
  );

  const primaryVideoRef = useRef<HTMLVideoElement | null>(null);
  const timelineTimeRef = useRef(0);
  const shownPauseClipIdsRef = useRef<Set<string>>(new Set());
  const pauseTriggerStateRef = useRef<{ nodeId?: string | null; time: number }>({ nodeId: null, time: 0 });
  const relayedKeyRef = useRef<string | null>(null);
  const lastWriteEpochRef = useRef(writeEpoch);

  const effects = useMemo(() => snapshot?.effects ?? [], [snapshot?.effects]);
  const currentNode = snapshot?.currentNode ?? null;
  const currentNodeId = currentNode?.id ?? nodeId;
  const snapshotStatus = snapshot?.status ?? 'ended';
  const timelineTime = snapshot?.timelineTime ?? 0;

  const sceneEffect = getEffect(effects, 'scene');
  const autoNavigateEffect = getEffect(effects, 'autoNavigate');
  const continueEffect = getEffect(effects, 'showContinue');
  const showRestartEffect = getEffect(effects, 'showRestart');
  const timelinePlaybackEffect = getEffect(effects, 'timelinePlayback');
  const timelineEffect = getEffect(effects, 'timelineOverlay');

  const playMediaEffects = useMemo(() => getPlayMediaEffects(effects), [effects]);
  const visualMediaEffects = useMemo(
    () => playMediaEffects.filter((effect): effect is VisualMediaEffect => effect.mediaType === 'video' || effect.mediaType === 'image'),
    [playMediaEffects]
  );
  const audioMediaEffects = useMemo(
    () => playMediaEffects.filter((effect): effect is AudioMediaEffect => effect.mediaType === 'audio'),
    [playMediaEffects]
  );

  const hasTimelinePlaybackEffect = Boolean(timelinePlaybackEffect);
  const timelineDuration = timelinePlaybackEffect?.duration
    ?? timelineEffect?.duration
    ?? visualMediaEffects.at(-1)?.timelineDuration
    ?? audioMediaEffects.at(-1)?.timelineDuration
    ?? 0;

  useEffect(() => {
    if (readOnlyByAi) {
      stopNodePreview();
    }
  }, [readOnlyByAi, stopNodePreview]);

  useEffect(() => {
    if (writeEpoch === lastWriteEpochRef.current) return;
    lastWriteEpochRef.current = writeEpoch;

    const graph = useProjectStore.getState().project?.graphData;
    if (!graph || !graph.nodes.some((node) => node.id === nodeId)) {
      stopNodePreview();
      return;
    }
    syncGraphPreview(graph, nodeId);
  }, [nodeId, stopNodePreview, syncGraphPreview, writeEpoch]);

  useEffect(() => {
    timelineTimeRef.current = timelineTime;
  }, [timelineTime]);

  useEffect(() => {
    relayedKeyRef.current = null;
  }, [nodeId]);

  const dispatch = useCallback((event: RuntimeEvent) => {
    if (event.type === 'timeline.time.update' && !shouldDispatchRuntimeTimelineUpdate(timelineTimeRef.current, event.time)) {
      return;
    }
    const nextSnapshot = dispatchPreviewEvent(event);
    if (nextSnapshot) {
      timelineTimeRef.current = nextSnapshot.timelineTime;
    }
  }, [dispatchPreviewEvent]);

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
      primaryVideoRef.current?.pause();
      setClockPaused(true);
    }
  }, [currentNodeId, dispatch, setClockPaused, snapshotStatus, timelineEffect, timelineTime]);

  useEffect(() => {
    if (!hasTimelinePlaybackEffect || snapshotStatus !== 'running' || isClockPaused) {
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
  }, [currentNodeId, dispatch, hasTimelinePlaybackEffect, isClockPaused, snapshotStatus, timelineDuration]);

  useEffect(() => {
    if (!autoNavigateEffect?.targetNodeId || snapshotStatus !== 'running') return;
    const relayKey = `${currentNodeId}->${autoNavigateEffect.targetNodeId}`;
    if (relayedKeyRef.current === relayKey) return;
    const graph = useProjectStore.getState().project?.graphData;
    if (!graph) return;
    relayedKeyRef.current = relayKey;
    triggerDefaultRelay({
      graph,
      nodeId: currentNodeId,
      targetNodeId: autoNavigateEffect.targetNodeId,
    });
  }, [autoNavigateEffect?.targetNodeId, currentNodeId, snapshotStatus, triggerDefaultRelay]);

  const { visualLayers, audioLayers } = useMemo(() => {
    const visuals: CompositorFrameLayer[] = [];
    const audios: CompositorAudioLayer[] = [];

    visualMediaEffects.forEach((effect, index) => {
      const clipId = `${nodeId}-live-visual-${index}-${effect.timelineStartTime ?? 0}`;
      const playbackRate = effect.mediaType === 'video' ? getRuntimeMediaPlaybackRate(effect) : 1;
      const sourceStart = effect.mediaType === 'video' ? effect.sourceStart || 0 : 0;
      const timelineStart = effect.timelineStartTime || 0;
      const sourceEnd = effect.mediaType === 'video' ? getMediaSourceEnd(effect) : null;
      const freezeFrameTime = effect.mediaType === 'video' && Number.isFinite(Number(effect.freezeFrameTime))
        ? Math.max(0, Number(effect.freezeFrameTime))
        : undefined;
      const unclampedTarget = Math.max(0, sourceStart + Math.max(0, timelineTime - timelineStart) * playbackRate);
      const targetMediaTime = freezeFrameTime !== undefined
        ? freezeFrameTime
        : sourceEnd === null
          ? unclampedTarget
          : Math.min(unclampedTarget, sourceEnd);
      const sourceEnded = freezeFrameTime === undefined && sourceEnd !== null && targetMediaTime >= sourceEnd;

      visuals.push({
        clipId,
        trackId: index === 0 ? 'media-main' : `media-overlay-${index}`,
        mediaRole: index === 0 ? 'main' : 'overlay',
        type: effect.mediaType,
        src: effect.src,
        poster: effect.mediaType === 'video' ? effect.poster : undefined,
        rect: getVisualMediaRect(effect),
        fit: effect.fit === 'cover' ? 'cover' : 'contain',
        opacity: getClipOpacity(effect),
        rotation: getClipRotation(effect),
        targetMediaTime,
        freezeFrameTime,
        playbackRate,
        sourceEnded,
        colorGrading: effect.colorGrading,
        zIndex: index,
      });

      if (effect.mediaType === 'video') {
        audios.push({
          clipId,
          trackId: index === 0 ? 'media-main' : `media-overlay-${index}`,
          type: 'video',
          src: effect.src,
          muted: effect.muted === true,
          volume: 1,
          playbackRate,
          preservePitch: effect.preservePitch !== false,
          targetMediaTime,
          sourceEnded,
          freezeFrameTime,
        });
      }
    });

    audioMediaEffects.forEach((effect, index) => {
      const playbackRate = getRuntimeMediaPlaybackRate(effect);
      const sourceStart = effect.sourceStart || 0;
      const timelineStart = effect.timelineStartTime || 0;
      const sourceEnd = getMediaSourceEnd(effect);
      const unclampedTarget = Math.max(0, sourceStart + Math.max(0, timelineTime - timelineStart) * playbackRate);
      const targetMediaTime = sourceEnd === null ? unclampedTarget : Math.min(unclampedTarget, sourceEnd);
      const sourceEnded = sourceEnd !== null && targetMediaTime >= sourceEnd;

      audios.push({
        clipId: `${nodeId}-live-audio-${index}-${effect.timelineStartTime ?? 0}`,
        trackId: `audio-${index}`,
        type: 'audio',
        src: effect.src,
        muted: effect.muted === true,
        volume: Number.isFinite(Number(effect.volume)) ? Math.max(0, Math.min(2, Number(effect.volume))) : 1,
        playbackRate,
        preservePitch: effect.preservePitch !== false,
        targetMediaTime,
        sourceEnded,
      });
    });

    return { visualLayers: visuals, audioLayers: audios };
  }, [audioMediaEffects, nodeId, timelineTime, visualMediaEffects]);

  const handlePrimaryVideoRef = useCallback((video: HTMLVideoElement | null) => {
    primaryVideoRef.current = video;
  }, []);

  const handleTriggerClip = useCallback((clipId: string) => {
    const graph = useProjectStore.getState().project?.graphData;
    if (!graph) return;
    const clip = timelineEffect?.clips.find((item) => item.id === clipId);
    triggerBranchFromNode({
      graph,
      nodeId,
      clipId,
      kind: 'click',
      optionLabel: getOptionLabel(clip),
    });
  }, [nodeId, timelineEffect?.clips, triggerBranchFromNode]);

  const handleTimeoutClip = useCallback((clipId: string) => {
    const graph = useProjectStore.getState().project?.graphData;
    if (!graph) return;
    const clip = timelineEffect?.clips.find((item) => item.id === clipId);
    triggerBranchFromNode({
      graph,
      nodeId,
      clipId,
      kind: 'timeout',
      optionLabel: getOptionLabel(clip),
    });
  }, [nodeId, timelineEffect?.clips, triggerBranchFromNode]);

  const handleReplay = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const graph = useProjectStore.getState().project?.graphData;
    if (!graph) return;
    shownPauseClipIdsRef.current = new Set();
    relayedKeyRef.current = null;
    startNodePreview(graph, nodeId);
  }, [nodeId, startNodePreview]);

  const continueTargetNodeId = continueEffect?.targetNodeId;
  const handleContinueRelay = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!continueTargetNodeId) return;
    const graph = useProjectStore.getState().project?.graphData;
    if (!graph) return;
    triggerDefaultRelay({
      graph,
      nodeId,
      targetNodeId: continueTargetNodeId,
    });
  }, [continueTargetNodeId, nodeId, triggerDefaultRelay]);

  const isTimelineFinished = !isClockPaused && !autoNavigateEffect && (
    timelineDuration <= 0 || timelineTime >= timelineDuration - 0.05
  );
  const isEndReached = Boolean(
    snapshotStatus === 'ended' ||
    showRestartEffect ||
    (currentNode?.type === 'end' && isTimelineFinished) ||
    (!continueEffect && isTimelineFinished)
  );
  const showPausedBadge = isClockPaused && unlinkedNotice?.nodeId !== nodeId;

  return (
    <div
      data-testid={`in-node-live-stage-${nodeId}`}
      className="nodrag nopan relative h-full w-full overflow-hidden bg-black"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <CompositorCanvasStage
        width={640}
        height={360}
        visualLayers={visualLayers}
        audioLayers={audioLayers}
        timelineTime={timelineTime}
        isPlaying={snapshotStatus === 'running' && !isClockPaused}
        sceneTitle={sceneEffect?.title}
        onPrimaryVideoRef={handlePrimaryVideoRef}
        placeholder={
          <div className="h-full w-full bg-[radial-gradient(circle_at_50%_24%,rgba(255,255,255,0.05),transparent_42%),linear-gradient(180deg,#1b1a19,#111110)]" />
        }
      />

      {timelineEffect && snapshotStatus === 'running' && (
        <InteractionLayer
          clips={timelineEffect.clips}
          timelineTime={timelineTime}
          mode="runtime"
          paused={isClockPaused}
          onTriggerClip={handleTriggerClip}
          onTimeoutClip={handleTimeoutClip}
        />
      )}

      {showPausedBadge && (
        <div
          data-testid={`in-node-paused-badge-${nodeId}`}
          className="pointer-events-none absolute bottom-2 left-2 z-30 rounded-full border border-[#d97757]/45 bg-black/70 px-2 py-0.5 text-[10px] font-medium text-[#f3b6a0] backdrop-blur-md"
        >
          {t('livePreview.pausedForChoice')}
        </div>
      )}

      {continueEffect && !isClockPaused && (
        <div className="absolute bottom-2.5 right-2.5 z-30">
          <button
            type="button"
            data-testid={`in-node-continue-${nodeId}`}
            onClick={handleContinueRelay}
            className="inline-flex items-center gap-1 rounded-full bg-[#d97757] px-2.5 py-1 text-[11px] font-semibold text-[#111110] shadow-md transition hover:bg-[#e5896a]"
          >
            <span>{t('nodePreview.continue')}</span>
            <ArrowRight size={11} strokeWidth={ICON_STROKE_WIDTH} />
          </button>
        </div>
      )}

      {isEndReached && (
        <div className="absolute inset-x-0 bottom-2.5 z-30 flex justify-center">
          <button
            type="button"
            data-testid={`in-node-replay-${nodeId}`}
            onClick={handleReplay}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/75 px-3 py-1 text-[11px] font-semibold text-white shadow-lg backdrop-blur-md transition hover:border-[#d97757]/70 hover:bg-[#d97757] hover:text-[#111110]"
          >
            <RotateCcw size={11} strokeWidth={ICON_STROKE_WIDTH} />
            <span>{t('livePreview.replayInNode')}</span>
          </button>
        </div>
      )}
    </div>
  );
};

export default React.memo(InNodeLiveStage);
