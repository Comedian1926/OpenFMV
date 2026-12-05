'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  buildPreviewSnapTargets,
  ButtonQteConfig,
  clampOverlayRect,
  getButtonClipInlineStyle,
  getClipEndTime,
  getTimelineQteDisplayName,
  isQteButtonClip,
  isTimelineClipActive,
  OverlayRect,
  PreviewResizeHandle,
  PreviewSnapLine,
  resolveTimelineClipKeyframes,
  snapOverlayRect,
  TimelineInteractionClip,
} from '@/app/_core';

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

interface EditDragState {
  clipId: string;
  kind: 'move' | 'resize';
  handle?: PreviewResizeHandle;
  originClientX: number;
  originClientY: number;
  originRect: OverlayRect;
  draftRect: OverlayRect;
  moved: boolean;
  snapLines: PreviewSnapLine[];
}

const RESIZE_HANDLES: { handle: PreviewResizeHandle; className: string }[] = [
  { handle: 'nw', className: '-left-1.5 -top-1.5 cursor-nwse-resize' },
  { handle: 'ne', className: '-right-1.5 -top-1.5 cursor-nesw-resize' },
  { handle: 'sw', className: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
  { handle: 'se', className: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
];

const isTextEditingTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  const tagName = target.tagName.toLowerCase();
  return target.isContentEditable || tagName === 'input' || tagName === 'textarea' || tagName === 'select';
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

const getNormalizedQteConfig = (clip: TimelineInteractionClip): ButtonQteConfig => {
  const input = clip.qte?.input === 'space' ? 'space' : 'click';
  return {
    input,
    prompt: clip.qte?.prompt,
    clickCount: getQteClickCount({ input, clickCount: clip.qte?.clickCount }),
    keyLabel: input === 'space'
      ? (clip.qte?.keyLabel && clip.qte.keyLabel !== 'Click' ? clip.qte.keyLabel : 'Space')
      : 'Click',
    showCountdown: clip.qte?.showCountdown !== false,
    showCueLabel: clip.qte?.showCueLabel !== false,
  };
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
  const code = event.code || '';
  const codeAlias = code.startsWith('Key')
    ? code.slice('Key'.length)
    : code.startsWith('Digit')
      ? code.slice('Digit'.length)
      : code;
  return [event.key, code, codeAlias, event.key === ' ' ? 'Space' : undefined]
    .some((candidate) => normalizeQteKeyToken(candidate) === expected);
};

const getRemainingRatio = (clip: TimelineInteractionClip, timelineTime: number) => {
  const duration = Math.max(0.01, clip.duration);
  return Math.max(0, Math.min(1, 1 - (timelineTime - clip.startTime) / duration));
};

export const InteractionLayer: React.FC<InteractionLayerProps> = ({
  clips,
  timelineTime,
  mode,
  paused = false,
  selectedClipIds = [],
  onSelectClip,
  onCommitClipRect,
  onTriggerClip,
  onTimeoutClip,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragState, setDragState] = useState<EditDragState | null>(null);
  const dragStateRef = useRef<EditDragState | null>(null);
  const [qteClicks, setQteClicks] = useState<Record<string, number>>({});
  const [resolvedIds, setResolvedIds] = useState<string[]>([]);
  const resolvedRef = useRef<Set<string>>(new Set());
  const timedOutRef = useRef<Set<string>>(new Set());
  const lastTimeRef = useRef<number>(timelineTime);

  useEffect(() => {
    dragStateRef.current = dragState;
  }, [dragState]);

  useEffect(() => {
    if (mode !== 'runtime') {
      resolvedRef.current.clear();
      timedOutRef.current.clear();
      setResolvedIds([]);
      setQteClicks({});
      lastTimeRef.current = timelineTime;
      return;
    }

    if (timelineTime < lastTimeRef.current - 0.05) {
      resolvedRef.current.clear();
      timedOutRef.current.clear();
      setResolvedIds([]);
      setQteClicks({});
    }
    lastTimeRef.current = timelineTime;
  }, [mode, timelineTime]);

  const activeClips = useMemo(() => {
    const resolvedSet = new Set(resolvedIds);
    return clips
      .filter((clip) => isTimelineClipActive(clip, timelineTime))
      .filter((clip) => mode !== 'runtime' || !isQteButtonClip(clip) || !resolvedSet.has(clip.id))
      .map((clip) => resolveTimelineClipKeyframes(clip, timelineTime));
  }, [clips, mode, resolvedIds, timelineTime]);

  const triggerRuntimeClip = useCallback((clip: TimelineInteractionClip) => {
    if (mode !== 'runtime') return;
    if (isQteButtonClip(clip)) {
      if (resolvedRef.current.has(clip.id)) return;
      resolvedRef.current.add(clip.id);
      setResolvedIds((prev) => (prev.includes(clip.id) ? prev : [...prev, clip.id]));
    }
    onTriggerClip?.(clip.id);
  }, [mode, onTriggerClip]);

  const handleRuntimeQteClick = useCallback((clip: TimelineInteractionClip) => {
    const qteConfig = getNormalizedQteConfig(clip);
    if (qteConfig.input !== 'click') return;
    const targetClicks = getQteClickCount(qteConfig);
    setQteClicks((prev) => {
      const nextCount = (prev[clip.id] ?? 0) + 1;
      if (nextCount >= targetClicks) {
        queueMicrotask(() => triggerRuntimeClip(clip));
      }
      return { ...prev, [clip.id]: nextCount };
    });
  }, [triggerRuntimeClip]);

  useEffect(() => {
    if (mode !== 'runtime') return;
    const keyboardQtes = activeClips.filter(
      (clip) => isQteButtonClip(clip) && getNormalizedQteConfig(clip).input === 'space'
    );
    if (keyboardQtes.length === 0) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isTextEditingTarget(event.target)) return;
      const matched = keyboardQtes.find((clip) => doesKeyboardEventMatchQte(event, getNormalizedQteConfig(clip)));
      if (!matched) return;
      event.preventDefault();
      triggerRuntimeClip(matched);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeClips, mode, triggerRuntimeClip]);

  useEffect(() => {
    if (mode !== 'runtime' || paused) return;
    for (const clip of clips) {
      if (!clip.enabled || clip.hidden) continue;
      if (resolvedRef.current.has(clip.id) || timedOutRef.current.has(clip.id)) continue;
      const endTime = getClipEndTime(clip);
      if (timelineTime >= endTime) {
        timedOutRef.current.add(clip.id);
        onTimeoutClip?.(clip.id);
      }
    }
  }, [clips, mode, onTimeoutClip, paused, timelineTime]);

  const startEditPointerDrag = useCallback((
    event: React.PointerEvent,
    clip: TimelineInteractionClip,
    kind: 'move' | 'resize',
    handle?: PreviewResizeHandle
  ) => {
    if (mode !== 'edit' || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    onSelectClip?.(clip.id, event.shiftKey || event.metaKey || event.ctrlKey);

    const otherRects = activeClips
      .filter((item) => item.id !== clip.id)
      .map((item) => item.rect);
    const snapTargets = buildPreviewSnapTargets(otherRects);

    const initial: EditDragState = {
      clipId: clip.id,
      kind,
      handle,
      originClientX: event.clientX,
      originClientY: event.clientY,
      originRect: { ...clip.rect },
      draftRect: { ...clip.rect },
      moved: false,
      snapLines: [],
    };
    dragStateRef.current = initial;
    setDragState(initial);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const current = dragStateRef.current;
      if (!current) return;

      const stageRect = containerRef.current?.getBoundingClientRect();
      const stageWidth = stageRect && stageRect.width > 0 ? stageRect.width : (containerRef.current?.clientWidth || 640);
      const stageHeight = stageRect && stageRect.height > 0 ? stageRect.height : (containerRef.current?.clientHeight || 360);

      const dx = (moveEvent.clientX - current.originClientX) / stageWidth;
      const dy = (moveEvent.clientY - current.originClientY) / stageHeight;

      let candidate: OverlayRect;
      if (current.kind === 'move') {
        candidate = clampOverlayRect({
          ...current.originRect,
          x: current.originRect.x + dx,
          y: current.originRect.y + dy,
        });
      } else {
        const origin = current.originRect;
        const right = origin.x + origin.width;
        const bottom = origin.y + origin.height;
        const h = current.handle ?? 'se';
        const nextX = h.includes('w') ? Math.min(right - 0.04, Math.max(0, origin.x + dx)) : origin.x;
        const nextY = h.includes('n') ? Math.min(bottom - 0.04, Math.max(0, origin.y + dy)) : origin.y;
        const nextWidth = h.includes('w') ? right - nextX : Math.max(0.04, Math.min(1 - origin.x, origin.width + dx));
        const nextHeight = h.includes('n') ? bottom - nextY : Math.max(0.04, Math.min(1 - origin.y, origin.height + dy));
        candidate = clampOverlayRect({
          x: nextX,
          y: nextY,
          width: nextWidth,
          height: nextHeight,
        });
      }

      const snapped = snapOverlayRect({
        rect: candidate,
        resizeHandle: current.kind === 'resize' ? current.handle : undefined,
        targets: snapTargets,
      });

      const nextState: EditDragState = {
        ...current,
        draftRect: snapped.rect,
        moved: current.moved || Math.abs(moveEvent.clientX - current.originClientX) > 1 || Math.abs(moveEvent.clientY - current.originClientY) > 1,
        snapLines: snapped.lines,
      };
      dragStateRef.current = nextState;
      setDragState(nextState);
    };

    const handlePointerUp = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      const finalState = dragStateRef.current;
      dragStateRef.current = null;
      setDragState(null);

      if (finalState && finalState.moved) {
        onCommitClipRect?.(finalState.clipId, finalState.draftRect);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  }, [activeClips, mode, onCommitClipRect, onSelectClip]);

  const selectedSet = useMemo(() => new Set(selectedClipIds), [selectedClipIds]);

  return (
    <div
      ref={containerRef}
      className="pointer-events-none absolute inset-0 z-20 select-none"
      data-openfmv-interaction-layer={mode}
    >
      {mode === 'edit' && dragState?.snapLines.map((line, index) => (
        <div
          key={`${line.orientation}-${line.position}-${index}`}
          data-node-overlay-snap-line={line.orientation}
          className="pointer-events-none absolute z-30 bg-[#f08c3a]/90 shadow-[0_0_12px_rgba(240,140,58,0.45)]"
          style={
            line.orientation === 'vertical'
              ? { left: `${line.position * 100}%`, top: 0, bottom: 0, width: 1 }
              : { top: `${line.position * 100}%`, left: 0, right: 0, height: 1 }
          }
        />
      ))}

      {activeClips.map((clip) => {
        const isEditingThis = mode === 'edit' && dragState?.clipId === clip.id;
        const rect = isEditingThis ? dragState.draftRect : clip.rect;
        const isSelected = mode === 'edit' && selectedSet.has(clip.id);
        const isQte = isQteButtonClip(clip);
        const qteConfig = getNormalizedQteConfig(clip);
        const completedClicks = qteClicks[clip.id] ?? 0;
        const cueLabel = isQte && qteConfig.showCueLabel !== false ? getQteCueLabel(qteConfig, completedClicks) : null;
        const remainingRatio = getRemainingRatio(clip, timelineTime);
        const displayLabel = isQte
          ? (qteConfig.prompt || getTimelineQteDisplayName(clip))
          : (clip.label || clip.name || 'Continue');
        const inlineStyle = getButtonClipInlineStyle(clip) as React.CSSProperties;

        const positionedStyle: React.CSSProperties = {
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${rect.width * 100}%`,
          height: `${rect.height * 100}%`,
          opacity: clip.opacity,
          transform: clip.rotation ? `rotate(${clip.rotation}deg)` : undefined,
          transformOrigin: 'center',
        };

        if (mode === 'edit') {
          return (
            <div
              key={clip.id}
              role="button"
              tabIndex={0}
              data-clip-id={clip.id}
              data-clip-mode={clip.mode}
              data-selected={isSelected ? 'true' : 'false'}
              onPointerDown={(event) => startEditPointerDrag(event, clip, 'move')}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelectClip?.(clip.id, event.shiftKey);
                }
              }}
              className={`pointer-events-auto absolute ${isSelected ? 'ring-2 ring-[#f08c3a] ring-offset-1 ring-offset-black/60' : ''}`}
              style={positionedStyle}
            >
              <div
                className="flex h-full w-full items-center justify-center overflow-hidden px-3 text-xs font-bold"
                style={inlineStyle}
              >
                {isQte ? (
                  <>
                    <span className="flex min-w-0 max-w-full flex-col items-center justify-center gap-0.5 text-center leading-tight">
                      {cueLabel && (
                        <span className="block max-w-full truncate font-mono text-[10px] font-semibold leading-none text-white/80">
                          {cueLabel}
                        </span>
                      )}
                      <span className="block max-w-full truncate">{displayLabel}</span>
                    </span>
                    {qteConfig.showCountdown !== false && (
                      <span className="absolute bottom-1 left-2 right-2 h-1 overflow-hidden rounded-full bg-white/20">
                        <span className="block h-full rounded-full bg-white" style={{ width: `${remainingRatio * 100}%` }} />
                      </span>
                    )}
                  </>
                ) : (
                  <span className="truncate">{displayLabel}</span>
                )}
              </div>

              {isSelected && RESIZE_HANDLES.map(({ handle, className }) => (
                <div
                  key={handle}
                  data-resize-handle={handle}
                  onPointerDown={(event) => startEditPointerDrag(event, clip, 'resize', handle)}
                  className={`absolute z-30 h-2.5 w-2.5 rounded-full border border-white bg-[#f08c3a] shadow-[0_0_0_2px_rgba(0,0,0,0.45)] ${className}`}
                />
              ))}
            </div>
          );
        }

        return (
          <button
            key={clip.id}
            type="button"
            data-clip-id={clip.id}
            data-clip-mode={clip.mode}
            data-qte-input={isQte ? qteConfig.input : undefined}
            onClick={() => {
              if (isQte) {
                handleRuntimeQteClick(clip);
                return;
              }
              triggerRuntimeClip(clip);
            }}
            className="pointer-events-auto absolute flex min-h-8 min-w-12 items-center justify-center overflow-hidden px-3 text-xs font-bold transition hover:scale-[1.02] active:scale-[0.98]"
            style={{
              ...inlineStyle,
              ...positionedStyle,
            }}
          >
            {isQte ? (
              <>
                <span className="flex min-w-0 max-w-full flex-col items-center justify-center gap-0.5 text-center leading-tight">
                  {cueLabel && (
                    <span className="block max-w-full truncate font-mono text-[10px] font-semibold leading-none text-white/80">
                      {cueLabel}
                    </span>
                  )}
                  <span className="block max-w-full truncate">{displayLabel}</span>
                </span>
                {qteConfig.showCountdown !== false && (
                  <span className="absolute bottom-1 left-2 right-2 h-1 overflow-hidden rounded-full bg-white/20">
                    <span className="block h-full rounded-full bg-white" style={{ width: `${remainingRatio * 100}%` }} />
                  </span>
                )}
              </>
            ) : (
              <span className="truncate">{displayLabel}</span>
            )}
          </button>
        );
      })}
    </div>
  );
};

export default React.memo(InteractionLayer);
