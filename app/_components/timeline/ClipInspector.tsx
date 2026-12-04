'use client';

import React, { useMemo } from 'react';
import {
  Diamond,
  Eye,
  EyeOff,
  Music,
  RotateCcw,
  Snowflake,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';

import {
  BUTTON_STYLE_PRESETS,
  BUTTON_STYLE_SHADOWS,
  BUTTON_STYLE_SHAPES,
  BUTTON_STYLE_SWATCHES,
  ButtonChoiceClip,
  ButtonMode,
  ButtonQteConfig,
  ButtonStyleConfig,
  ButtonStylePreset,
  ButtonStyleShadow,
  ButtonStyleShape,
  ColorGradingConfig,
  findTimelineClip,
  getButtonStylePresetDefaults,
  isQteButtonClip,
  isTimelineSourceAudioSeparated,
  NodeTimeline,
  OverlayRect,
  resolveButtonStyleConfig,
  TimelineClip,
  TimelineKeyframeInterpolation,
  TimelineKeyframeProperty,
  TimelineMediaClip,
  useProjectStore,
} from '@/app/_core';
import {
  isDefaultColorGrading,
  normalizeColorGrading,
} from '@/app/_core/media-engine';

import { usePlayback } from './usePlayback';
import { useTimelineView } from './useTimelineView';

export interface ClipInspectorProps {
  nodeId: string;
  timeline: NodeTimeline;
  readOnly?: boolean;
}

const NumberField = ({
  label,
  value,
  step = 0.05,
  min,
  max,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) => (
  <label className="flex flex-col gap-1">
    <span className="text-[10px] font-medium uppercase tracking-wider text-openfmv-muted">{label}</span>
    <input
      type="number"
      step={step}
      min={min}
      max={max}
      disabled={disabled}
      value={Number.isFinite(value) ? Number(value.toFixed(3)) : 0}
      onChange={(event) => {
        const parsed = Number(event.target.value);
        if (Number.isFinite(parsed)) onChange(parsed);
      }}
      className="h-7 w-full rounded border border-white/10 bg-white/[0.05] px-2 text-xs text-white focus:border-openfmv-accent focus:outline-none disabled:opacity-45"
    />
  </label>
);

const getKeyframePropertiesForClip = (clip: TimelineClip): TimelineKeyframeProperty[] => {
  if (clip.type === 'audio') return ['volume'];
  if (clip.type === 'video') return ['opacity', 'rotation', 'x', 'y', 'width', 'height', 'volume'];
  return ['opacity', 'rotation', 'x', 'y', 'width', 'height'];
};

const getCurrentPropertyValue = (clip: TimelineClip, property: TimelineKeyframeProperty): number => {
  if (property === 'opacity') return clip.opacity;
  if (property === 'rotation') return clip.rotation;
  if (property === 'volume' && (clip.type === 'video' || clip.type === 'audio')) return clip.volume;
  const rect: OverlayRect = ('rect' in clip && clip.rect) ? clip.rect : { x: 0, y: 0, width: 1, height: 1 };
  if (property === 'x') return rect.x;
  if (property === 'y') return rect.y;
  if (property === 'width') return rect.width;
  if (property === 'height') return rect.height;
  return 0;
};

export const ClipInspector: React.FC<ClipInspectorProps> = ({ nodeId, timeline, readOnly = false }) => {
  const selectedClipIds = useTimelineView((state) => state.selectedClipIds);
  const primaryClipId = selectedClipIds[0] ?? null;

  const clipRef = useMemo(
    () => findTimelineClip(timeline, primaryClipId),
    [primaryClipId, timeline]
  );

  if (!clipRef) {
    return (
      <aside
        data-testid="timeline-clip-inspector"
        className="flex h-full w-80 shrink-0 flex-col border-l border-white/10 bg-[#0d1017] p-4"
      >
        <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-openfmv-muted">
          Inspector
        </div>
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-white/10 p-6 text-center text-xs text-openfmv-muted">
          Select a timeline clip to edit timing, layout, button style, and keyframes.
        </div>
      </aside>
    );
  }

  const { clip, track } = clipRef;
  const isDisabled = readOnly || track.locked;

  const patchClip = (patch: Partial<TimelineClip>, coalesceKey?: string) => {
    if (isDisabled) return;
    useProjectStore.getState().dispatch(
      {
        type: 'timeline.updateClip',
        payload: { nodeId, clipId: clip.id, patch },
      },
      coalesceKey ? { coalesceKey } : undefined
    );
  };

  const patchRect = (partial: Partial<OverlayRect>) => {
    const baseRect: OverlayRect = ('rect' in clip && clip.rect)
      ? clip.rect
      : { x: 0, y: 0, width: 1, height: 1 };
    useProjectStore.getState().dispatch({
      type: 'timeline.updateClipRect',
      payload: {
        nodeId,
        clipId: clip.id,
        rect: { ...baseRect, ...partial },
      },
    });
  };

  const handleAddKeyframe = (property: TimelineKeyframeProperty) => {
    if (isDisabled) return;
    const currentTime = usePlayback.getState().playheadTime;
    useProjectStore.getState().dispatch({
      type: 'timeline.upsertKeyframe',
      payload: {
        nodeId,
        clipId: clip.id,
        property,
        time: currentTime,
        value: getCurrentPropertyValue(clip, property),
        interpolation: 'linear',
      },
    });
  };

  const handleToggleInterpolation = (keyframeId: string, current: TimelineKeyframeInterpolation) => {
    if (isDisabled) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.setKeyframeInterpolation',
      payload: {
        nodeId,
        clipId: clip.id,
        keyframeIds: [keyframeId],
        interpolation: current === 'linear' ? 'hold' : 'linear',
      },
    });
  };

  const handleRemoveKeyframe = (keyframeId: string) => {
    if (isDisabled) return;
    useProjectStore.getState().dispatch({
      type: 'timeline.removeKeyframes',
      payload: {
        nodeId,
        clipId: clip.id,
        keyframeIds: [keyframeId],
        valueAtTime: usePlayback.getState().playheadTime,
      },
    });
  };

  const renderMediaFields = (mediaClip: TimelineMediaClip) => {
    const isVisual = mediaClip.type === 'video' || mediaClip.type === 'image';
    const hasAudio = mediaClip.type === 'video' || mediaClip.type === 'audio';
    const rect = mediaClip.rect ?? { x: 0, y: 0, width: 1, height: 1 };
    const audioSeparated = isTimelineSourceAudioSeparated(mediaClip);

    return (
      <>
        <div className="space-y-2 border-t border-white/10 pt-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-openfmv-muted">Media</div>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-medium uppercase tracking-wider text-openfmv-muted">Name</span>
            <input
              type="text"
              disabled={isDisabled}
              value={mediaClip.name ?? ''}
              onChange={(event) => patchClip({ name: event.target.value }, `clip-name:${clip.id}`)}
              className="h-7 rounded border border-white/10 bg-white/[0.05] px-2 text-xs text-white focus:border-openfmv-accent focus:outline-none"
            />
          </label>

          {isVisual && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-openfmv-muted">Fit</span>
                  <select
                    disabled={isDisabled}
                    value={mediaClip.fit}
                    onChange={(event) => patchClip({ fit: event.target.value as 'contain' | 'cover' })}
                    className="openfmv-dark-select h-7 rounded border border-white/10 bg-white/[0.05] px-2 text-xs text-white"
                  >
                    <option value="contain">Contain</option>
                    <option value="cover">Cover</option>
                  </select>
                </label>
                <NumberField
                  label="Rotation"
                  value={mediaClip.rotation}
                  step={1}
                  min={-360}
                  max={360}
                  disabled={isDisabled}
                  onChange={(rotation) => patchClip({ rotation }, `clip-rot:${clip.id}`)}
                />
              </div>

              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-openfmv-muted">
                  <span>Opacity</span>
                  <span className="font-mono text-white">{Math.round(mediaClip.opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  disabled={isDisabled}
                  value={mediaClip.opacity}
                  onChange={(event) => patchClip({ opacity: Number(event.target.value) }, `clip-opacity:${clip.id}`)}
                  className="accent-openfmv-accent"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <NumberField label="X" value={rect.x} min={0} max={1} disabled={isDisabled} onChange={(x) => patchRect({ x })} />
                <NumberField label="Y" value={rect.y} min={0} max={1} disabled={isDisabled} onChange={(y) => patchRect({ y })} />
                <NumberField label="Width" value={rect.width} min={0.04} max={1} disabled={isDisabled} onChange={(width) => patchRect({ width })} />
                <NumberField label="Height" value={rect.height} min={0.04} max={1} disabled={isDisabled} onChange={(height) => patchRect({ height })} />
              </div>

              {(() => {
                const grading = normalizeColorGrading(mediaClip.colorGrading);
                const isNeutral = isDefaultColorGrading(grading);
                const updateGrading = (field: keyof ColorGradingConfig, value: number) => {
                  const next = normalizeColorGrading({ ...grading, [field]: value });
                  patchClip(
                    { colorGrading: isDefaultColorGrading(next) ? undefined : next },
                    `clip-grade-${field}:${clip.id}`
                  );
                };
                const gradingSliders: {
                  key: keyof ColorGradingConfig;
                  label: string;
                  min: number;
                  max: number;
                  step: number;
                  format: (v: number) => string;
                }[] = [
                  { key: 'brightness', label: 'Brightness', min: -1, max: 1, step: 0.05, format: (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%` },
                  { key: 'contrast', label: 'Contrast', min: -1, max: 1, step: 0.05, format: (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%` },
                  { key: 'saturation', label: 'Saturation', min: -1, max: 1, step: 0.05, format: (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%` },
                  { key: 'temperature', label: 'Temperature', min: -1, max: 1, step: 0.05, format: (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}` },
                  { key: 'tint', label: 'Tint', min: -1, max: 1, step: 0.05, format: (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}` },
                  { key: 'blur', label: 'Blur', min: 0, max: 50, step: 0.5, format: (v) => `${v.toFixed(1)}px` },
                ];

                return (
                  <div data-testid="color-grading-section" className="space-y-2 border-t border-white/10 pt-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-openfmv-muted">
                        Color Grading
                      </span>
                      <button
                        type="button"
                        data-testid="color-grading-reset"
                        disabled={isDisabled || isNeutral}
                        onClick={() => patchClip({ colorGrading: undefined })}
                        className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-openfmv-sub transition hover:bg-white/10 hover:text-white disabled:opacity-40"
                      >
                        <RotateCcw size={10} />
                        Reset
                      </button>
                    </div>

                    {gradingSliders.map((slider) => (
                      <label key={slider.key} className="flex flex-col gap-0.5">
                        <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-openfmv-muted">
                          <span>{slider.label}</span>
                          <span className="font-mono text-white">{slider.format(grading[slider.key])}</span>
                        </div>
                        <input
                          type="range"
                          data-color-grading-slider={slider.key}
                          aria-label={slider.label}
                          min={slider.min}
                          max={slider.max}
                          step={slider.step}
                          disabled={isDisabled}
                          value={grading[slider.key]}
                          onChange={(event) => updateGrading(slider.key, Number(event.target.value))}
                          className="accent-openfmv-accent"
                        />
                      </label>
                    ))}
                  </div>
                );
              })()}
            </>
          )}

          {hasAudio && (
            <div className="space-y-2 border-t border-white/10 pt-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-medium uppercase tracking-wider text-openfmv-muted">Audio & Speed</span>
                <button
                  type="button"
                  disabled={isDisabled}
                  onClick={() => patchClip({ muted: !mediaClip.muted })}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] transition ${
                    mediaClip.muted ? 'bg-rose-500/20 text-rose-200' : 'bg-white/[0.06] text-openfmv-sub hover:text-white'
                  }`}
                >
                  {mediaClip.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                  {mediaClip.muted ? 'Muted' : 'Sound'}
                </button>
              </div>

              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-openfmv-muted">
                  <span>Volume</span>
                  <span className="font-mono text-white">{Math.round(mediaClip.volume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  disabled={isDisabled}
                  value={mediaClip.volume}
                  onChange={(event) => patchClip({ volume: Number(event.target.value) }, `clip-vol:${clip.id}`)}
                  className="accent-openfmv-accent"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <NumberField
                  label="Playback Rate"
                  value={mediaClip.playbackRate}
                  step={0.1}
                  min={0.1}
                  max={5}
                  disabled={isDisabled}
                  onChange={(playbackRate) => patchClip({ playbackRate })}
                />
                <label className="flex items-center gap-2 pt-4 text-xs text-openfmv-sub">
                  <input
                    type="checkbox"
                    disabled={isDisabled}
                    checked={mediaClip.preservePitch}
                    onChange={(event) => patchClip({ preservePitch: event.target.checked })}
                    className="accent-openfmv-accent"
                  />
                  Preserve pitch
                </label>
              </div>
            </div>
          )}

          {mediaClip.type === 'video' && (
            <div className="flex flex-wrap gap-2 border-t border-white/10 pt-2">
              <button
                type="button"
                disabled={isDisabled}
                onClick={() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.freezeVideoFrame',
                    payload: {
                      nodeId,
                      clipId: mediaClip.id,
                      time: usePlayback.getState().playheadTime,
                    },
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-openfmv-text transition hover:bg-white/10 disabled:opacity-40"
              >
                <Snowflake size={12} />
                Freeze frame
              </button>

              {mediaClip.freezeFrameTime !== undefined && (
                <button
                  type="button"
                  disabled={isDisabled}
                  onClick={() => patchClip({ freezeFrameTime: undefined })}
                  className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/[0.04] px-2 py-1 text-[11px] text-openfmv-muted hover:text-white"
                >
                  Clear freeze ({mediaClip.freezeFrameTime.toFixed(2)}s)
                </button>
              )}

              <button
                type="button"
                disabled={isDisabled}
                onClick={() => {
                  useProjectStore.getState().dispatch({
                    type: 'timeline.toggleSourceAudioSeparation',
                    payload: { nodeId, clipId: mediaClip.id },
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-openfmv-text transition hover:bg-white/10 disabled:opacity-40"
              >
                <Music size={12} />
                {audioSeparated ? 'Restore audio' : 'Separate audio'}
              </button>
            </div>
          )}
        </div>
      </>
    );
  };

  const renderButtonFields = (buttonClip: ButtonChoiceClip) => {
    const isQte = isQteButtonClip(buttonClip);
    const resolvedStyle = resolveButtonStyleConfig(buttonClip);
    const qte: ButtonQteConfig = buttonClip.qte ?? {
      input: 'click',
      clickCount: 1,
      keyLabel: 'Click',
      showCountdown: true,
      showCueLabel: true,
    };

    const updateStyle = (patch: Partial<ButtonStyleConfig>) => {
      patchClip({ style: { ...resolvedStyle, ...patch } });
    };

    const updateQte = (patch: Partial<ButtonQteConfig>) => {
      patchClip({ qte: { ...qte, ...patch } });
    };

    return (
      <>
        <div className="space-y-2.5 border-t border-white/10 pt-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-openfmv-muted">Button</div>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-medium uppercase tracking-wider text-openfmv-muted">Label</span>
            <input
              type="text"
              disabled={isDisabled}
              value={buttonClip.label}
              onChange={(event) => patchClip({ label: event.target.value }, `btn-label:${clip.id}`)}
              className="h-7 rounded border border-white/10 bg-white/[0.05] px-2 text-xs text-white focus:border-openfmv-accent focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-2 gap-1.5">
            {(['normal', 'qte'] as ButtonMode[]).map((modeOption) => (
              <button
                key={modeOption}
                type="button"
                disabled={isDisabled}
                onClick={() => patchClip({ mode: modeOption })}
                className={`h-7 rounded border text-xs font-semibold uppercase transition ${
                  buttonClip.mode === modeOption
                    ? 'border-openfmv-accent bg-openfmv-accent/20 text-white'
                    : 'border-white/10 bg-white/[0.04] text-openfmv-muted hover:text-white'
                }`}
              >
                {modeOption === 'qte' ? 'QTE' : 'Normal'}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs text-openfmv-sub">
            <input
              type="checkbox"
              disabled={isDisabled}
              checked={buttonClip.pauseOnShow}
              onChange={(event) => patchClip({ pauseOnShow: event.target.checked })}
              className="accent-openfmv-accent"
            />
            Pause on show
          </label>

          {isQte && (
            <div className="space-y-2 rounded-md border border-cyan-500/25 bg-cyan-500/[0.06] p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">QTE Settings</div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] uppercase text-openfmv-muted">Input</span>
                  <select
                    disabled={isDisabled}
                    value={qte.input}
                    onChange={(event) => {
                      const nextInput = event.target.value as 'click' | 'space';
                      updateQte({
                        input: nextInput,
                        keyLabel: nextInput === 'space' ? 'Space' : 'Click',
                      });
                    }}
                    className="openfmv-dark-select h-7 rounded border border-white/10 bg-black/30 px-2 text-xs text-white"
                  >
                    <option value="click">Click</option>
                    <option value="space">Key press</option>
                  </select>
                </label>

                {qte.input === 'click' ? (
                  <NumberField
                    label="Click Count"
                    value={qte.clickCount ?? 1}
                    step={1}
                    min={1}
                    max={20}
                    disabled={isDisabled}
                    onChange={(clickCount) => updateQte({ clickCount: Math.max(1, Math.min(20, Math.round(clickCount))) })}
                  />
                ) : (
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] uppercase text-openfmv-muted">Key Label</span>
                    <input
                      type="text"
                      disabled={isDisabled}
                      value={qte.keyLabel ?? 'Space'}
                      onChange={(event) => updateQte({ keyLabel: event.target.value })}
                      className="h-7 rounded border border-white/10 bg-black/30 px-2 text-xs text-white"
                    />
                  </label>
                )}
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] uppercase text-openfmv-muted">Prompt</span>
                <input
                  type="text"
                  disabled={isDisabled}
                  placeholder={qte.input === 'space' ? 'Press Space' : 'Click now'}
                  value={qte.prompt ?? ''}
                  onChange={(event) => updateQte({ prompt: event.target.value })}
                  className="h-7 rounded border border-white/10 bg-black/30 px-2 text-xs text-white"
                />
              </label>

              <div className="flex items-center gap-4">
                <label className="flex items-center gap-1.5 text-[11px] text-openfmv-sub">
                  <input
                    type="checkbox"
                    disabled={isDisabled}
                    checked={qte.showCountdown !== false}
                    onChange={(event) => updateQte({ showCountdown: event.target.checked })}
                    className="accent-cyan-400"
                  />
                  Countdown
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-openfmv-sub">
                  <input
                    type="checkbox"
                    disabled={isDisabled}
                    checked={qte.showCueLabel !== false}
                    onChange={(event) => updateQte({ showCueLabel: event.target.checked })}
                    className="accent-cyan-400"
                  />
                  Cue label
                </label>
              </div>
            </div>
          )}

          <div className="space-y-2 border-t border-white/10 pt-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-openfmv-muted">Style</div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] uppercase text-openfmv-muted">Preset</span>
                <select
                  disabled={isDisabled}
                  value={resolvedStyle.preset}
                  onChange={(event) => {
                    const preset = event.target.value as ButtonStylePreset;
                    updateStyle({ preset, ...getButtonStylePresetDefaults(preset) });
                  }}
                  className="openfmv-dark-select h-7 rounded border border-white/10 bg-white/[0.05] px-2 text-xs text-white"
                >
                  {BUTTON_STYLE_PRESETS.map((preset) => (
                    <option key={preset} value={preset}>{preset}</option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] uppercase text-openfmv-muted">Shape</span>
                <select
                  disabled={isDisabled}
                  value={resolvedStyle.shape}
                  onChange={(event) => updateStyle({ shape: event.target.value as ButtonStyleShape })}
                  className="openfmv-dark-select h-7 rounded border border-white/10 bg-white/[0.05] px-2 text-xs text-white"
                >
                  {BUTTON_STYLE_SHAPES.map((shape) => (
                    <option key={shape} value={shape}>{shape}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              {BUTTON_STYLE_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  disabled={isDisabled}
                  title={`Fill ${swatch}`}
                  onClick={() => updateStyle({ fillColor: swatch })}
                  style={{ backgroundColor: swatch }}
                  className={`h-5 w-5 rounded-full border transition ${
                    resolvedStyle.fillColor.toLowerCase() === swatch.toLowerCase()
                      ? 'scale-110 border-white ring-1 ring-openfmv-accent'
                      : 'border-white/25'
                  }`}
                />
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] uppercase text-openfmv-muted">Fill</span>
                <input
                  type="color"
                  disabled={isDisabled}
                  value={resolvedStyle.fillColor}
                  onChange={(event) => updateStyle({ fillColor: event.target.value })}
                  className="h-7 w-full cursor-pointer rounded border border-white/10 bg-transparent"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px] uppercase text-openfmv-muted">Text</span>
                <input
                  type="color"
                  disabled={isDisabled}
                  value={resolvedStyle.textColor}
                  onChange={(event) => updateStyle({ textColor: event.target.value })}
                  className="h-7 w-full cursor-pointer rounded border border-white/10 bg-transparent"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px] uppercase text-openfmv-muted">Border</span>
                <input
                  type="color"
                  disabled={isDisabled}
                  value={resolvedStyle.borderColor}
                  onChange={(event) => updateStyle({ borderColor: event.target.value })}
                  className="h-7 w-full cursor-pointer rounded border border-white/10 bg-transparent"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <NumberField
                label="Fill Opacity"
                value={resolvedStyle.fillOpacity}
                step={0.05}
                min={0}
                max={1}
                disabled={isDisabled}
                onChange={(fillOpacity) => updateStyle({ fillOpacity })}
              />
              <NumberField
                label="Border Width"
                value={resolvedStyle.borderWidth}
                step={1}
                min={0}
                max={4}
                disabled={isDisabled}
                onChange={(borderWidth) => updateStyle({ borderWidth })}
              />
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] uppercase text-openfmv-muted">Shadow</span>
              <select
                disabled={isDisabled}
                value={resolvedStyle.shadow}
                onChange={(event) => updateStyle({ shadow: event.target.value as ButtonStyleShadow })}
                className="openfmv-dark-select h-7 rounded border border-white/10 bg-white/[0.05] px-2 text-xs text-white"
              >
                {BUTTON_STYLE_SHADOWS.map((shadow) => (
                  <option key={shadow} value={shadow}>{shadow}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="space-y-2 border-t border-white/10 pt-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-openfmv-muted">Layout</div>
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="X" value={buttonClip.rect.x} min={0} max={1} disabled={isDisabled} onChange={(x) => patchRect({ x })} />
              <NumberField label="Y" value={buttonClip.rect.y} min={0} max={1} disabled={isDisabled} onChange={(y) => patchRect({ y })} />
              <NumberField label="Width" value={buttonClip.rect.width} min={0.04} max={1} disabled={isDisabled} onChange={(width) => patchRect({ width })} />
              <NumberField label="Height" value={buttonClip.rect.height} min={0.04} max={1} disabled={isDisabled} onChange={(height) => patchRect({ height })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <NumberField label="Opacity" value={buttonClip.opacity} step={0.05} min={0} max={1} disabled={isDisabled} onChange={(opacity) => patchClip({ opacity })} />
              <NumberField label="Rotation" value={buttonClip.rotation} step={1} min={-360} max={360} disabled={isDisabled} onChange={(rotation) => patchClip({ rotation })} />
            </div>
          </div>
        </div>
      </>
    );
  };

  const keyframeProperties = getKeyframePropertiesForClip(clip);

  return (
    <aside
      data-testid="timeline-clip-inspector"
      className="flex h-full w-80 shrink-0 flex-col border-l border-white/10 bg-[#0d1017]"
    >
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/10 px-4">
        <span className="text-xs font-semibold uppercase tracking-wider text-openfmv-muted">
          Inspector · {clip.type}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={isDisabled}
            title={clip.hidden ? 'Show clip' : 'Hide clip'}
            onClick={() => patchClip({ hidden: !clip.hidden })}
            className="grid h-6 w-6 place-items-center rounded text-openfmv-muted hover:bg-white/10 hover:text-white"
          >
            {clip.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
          </button>
          <button
            type="button"
            disabled={isDisabled}
            title="Delete clip"
            onClick={() => {
              useProjectStore.getState().dispatch({
                type: 'timeline.removeClips',
                payload: { nodeId, clipIds: [clip.id] },
              });
              useTimelineView.getState().clearSelection();
            }}
            className="grid h-6 w-6 place-items-center rounded text-openfmv-muted hover:bg-rose-500/20 hover:text-rose-300"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        <div className="grid grid-cols-2 gap-2">
          <NumberField
            label="Start (s)"
            value={clip.startTime}
            min={0}
            disabled={isDisabled}
            onChange={(startTime) => patchClip({ startTime })}
          />
          <NumberField
            label="Duration (s)"
            value={clip.duration}
            min={0.1}
            disabled={isDisabled}
            onChange={(duration) => patchClip({ duration })}
          />
        </div>

        <label className="flex items-center gap-2 text-xs text-openfmv-sub">
          <input
            type="checkbox"
            disabled={isDisabled}
            checked={clip.enabled}
            onChange={(event) => patchClip({ enabled: event.target.checked })}
            className="accent-openfmv-accent"
          />
          Enabled
        </label>

        {clip.type === 'button' ? renderButtonFields(clip) : renderMediaFields(clip)}

        <div className="space-y-2 border-t border-white/10 pt-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-openfmv-muted">
              Keyframes ({clip.keyframes.length})
            </span>
          </div>

          <div className="flex flex-wrap gap-1">
            {keyframeProperties.map((property) => (
              <button
                key={property}
                type="button"
                disabled={isDisabled}
                data-add-keyframe={property}
                onClick={() => handleAddKeyframe(property)}
                className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-openfmv-sub transition hover:border-amber-400/50 hover:text-amber-200 disabled:opacity-40"
              >
                <Diamond size={9} />
                + {property}
              </button>
            ))}
          </div>

          {clip.keyframes.length > 0 && (
            <div className="space-y-1">
              {clip.keyframes.map((keyframe) => (
                <div
                  key={keyframe.id}
                  data-keyframe-row={keyframe.id}
                  className="flex items-center justify-between gap-2 rounded border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => usePlayback.getState().seek(clip.startTime + keyframe.time)}
                    className="flex min-w-0 items-center gap-1.5 text-left text-openfmv-text hover:text-openfmv-accent"
                  >
                    <span className="font-semibold">{keyframe.property}</span>
                    <span className="font-mono text-openfmv-muted">@{keyframe.time.toFixed(2)}s</span>
                    <span className="font-mono text-white/80">{Number(keyframe.value.toFixed(2))}</span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={isDisabled}
                      onClick={() => handleToggleInterpolation(keyframe.id, keyframe.interpolation)}
                      className="rounded border border-white/10 bg-white/[0.06] px-1.5 py-0.5 text-[10px] uppercase text-openfmv-sub hover:text-white"
                    >
                      {keyframe.interpolation}
                    </button>
                    <button
                      type="button"
                      disabled={isDisabled}
                      aria-label="Remove keyframe"
                      onClick={() => handleRemoveKeyframe(keyframe.id)}
                      className="grid h-5 w-5 place-items-center rounded text-openfmv-muted hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 size={10} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};

export default React.memo(ClipInspector);
