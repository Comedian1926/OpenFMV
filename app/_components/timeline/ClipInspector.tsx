'use client';

import React, { useMemo } from 'react';
import { createTranslator, useLocale, useTranslations } from 'next-intl';
import {
  Check,
  Diamond,
  Eye,
  EyeOff,
  Keyboard,
  MousePointerClick,
  Music2,
  Pause,
  RotateCcw,
  Snowflake,
  Trash2,
  Type,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

import {
  AppEdge,
  AppNode,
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
  getTimelineClipLabel,
  getTimelineClipOutputHandleId,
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
import enMessages from '@/messages/en.json';

import { usePlayback } from './usePlayback';
import { useTimelineView } from './useTimelineView';

export interface ClipInspectorProps {
  nodeId: string;
  timeline: NodeTimeline;
  nodes?: AppNode[];
  edges?: AppEdge[];
  readOnly?: boolean;
}

const ICON_STROKE = 1.75;

const COLOR_GRADING_FALLBACKS: Record<string, {
  title: string;
  reset: string;
  brightness: string;
  contrast: string;
  saturation: string;
  temperature: string;
  tint: string;
  blur: string;
  clearFreeze: string;
  showCueLabel: string;
  layout: string;
}> = {
  'zh-CN': {
    title: '调色',
    reset: '重置',
    brightness: '亮度',
    contrast: '对比度',
    saturation: '饱和度',
    temperature: '色温',
    tint: '色调',
    blur: '模糊',
    clearFreeze: '取消冻结',
    showCueLabel: '显示按键提示',
    layout: '布局',
  },
  ja: {
    title: 'カラーグレーディング',
    reset: 'リセット',
    brightness: '明るさ',
    contrast: 'コントラスト',
    saturation: '彩度',
    temperature: '色温度',
    tint: '色合い',
    blur: 'ぼかし',
    clearFreeze: 'フリーズ解除',
    showCueLabel: 'キー表示',
    layout: 'レイアウト',
  },
  ko: {
    title: '색보정',
    reset: '초기화',
    brightness: '밝기',
    contrast: '대비',
    saturation: '채도',
    temperature: '색온도',
    tint: '색조',
    blur: '흐림',
    clearFreeze: '프리즈 해제',
    showCueLabel: '입력 표시',
    layout: '레이아웃',
  },
  en: {
    title: 'Color Grading',
    reset: 'Reset',
    brightness: 'Brightness',
    contrast: 'Contrast',
    saturation: 'Saturation',
    temperature: 'Temperature',
    tint: 'Tint',
    blur: 'Blur',
    clearFreeze: 'Clear freeze',
    showCueLabel: 'Cue label',
    layout: 'Layout',
  },
};

const FALLBACK_TRANSLATOR = createTranslator({
  locale: 'en',
  messages: enMessages,
  namespace: 'nodeTimeline',
});

const useSafeNodeTimelineIntl = () => {
  let locale = 'en';
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    locale = useLocale();
  } catch {
    locale = 'en';
  }

  let t: typeof FALLBACK_TRANSLATOR;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    t = useTranslations('nodeTimeline') as typeof FALLBACK_TRANSLATOR;
  } catch {
    t = FALLBACK_TRANSLATOR;
  }

  return { locale, t };
};

const NumberField = ({
  label,
  value,
  step = 0.05,
  min,
  max,
  disabled,
  beforeLabel,
  onChange,
}: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  beforeLabel?: React.ReactNode;
  onChange: (value: number) => void;
}) => (
  <div className="block">
    <span className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-openfmv-muted">
      {beforeLabel}
      <span className="truncate">{label}</span>
    </span>
    <input
      type="number"
      aria-label={label}
      step={step}
      min={min}
      max={max}
      disabled={disabled}
      value={Number.isFinite(value) ? Number(value.toFixed(3)) : 0}
      onChange={(event) => {
        const parsed = Number(event.target.value);
        if (Number.isFinite(parsed)) onChange(parsed);
      }}
      className="h-openfmv-tool w-full rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 font-mono text-xs text-white outline-none transition focus:border-[#e86f42]/50 disabled:opacity-45"
    />
  </div>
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

export const ClipInspector: React.FC<ClipInspectorProps> = ({
  nodeId,
  timeline,
  nodes = [],
  edges = [],
  readOnly = false,
}) => {
  const { locale, t } = useSafeNodeTimelineIntl();
  const fallbackLabels = COLOR_GRADING_FALLBACKS[locale] ?? COLOR_GRADING_FALLBACKS.en;

  const selectedClipIds = useTimelineView((state) => state.selectedClipIds);
  const primaryClipId = selectedClipIds[0] ?? null;

  const clipRef = useMemo(
    () => findTimelineClip(timeline, primaryClipId),
    [primaryClipId, timeline]
  );

  const getColorLabel = (key: keyof typeof fallbackLabels, i18nKey?: string) => {
    if (i18nKey && typeof t.has === 'function' && t.has(i18nKey as never)) {
      return t(i18nKey as never);
    }
    return fallbackLabels[key];
  };

  const getPropertyLabel = (property: TimelineKeyframeProperty) => {
    if (property === 'opacity') return t('fields.opacity');
    if (property === 'rotation') return t('fields.rotation');
    if (property === 'volume') return t('fields.volume');
    if (property === 'x') return t('fields.x');
    if (property === 'y') return t('fields.y');
    if (property === 'width') return t('fields.width');
    return t('fields.height');
  };

  const getNodeTitle = (node: AppNode) => {
    if (node.data.type === 'scene') return node.data.title || t('fallback.story');
    if (node.type === 'start') return node.data.title || node.data.label || t('fallback.start');
    if (node.type === 'end') return node.data.title || node.data.label || t('fallback.end');
    return node.data.title || node.data.label || node.type;
  };

  const getPresetLabel = (preset: ButtonStylePreset) => {
    const map: Record<ButtonStylePreset, string> = {
      solid: t('fields.buttonStyleSolid'),
      outline: t('fields.buttonStyleOutline'),
      glass: t('fields.buttonStyleGlass'),
      ghost: t('fields.buttonStyleGhost'),
    };
    return map[preset] ?? preset;
  };

  const getShapeLabel = (shape: ButtonStyleShape) => {
    const map: Record<ButtonStyleShape, string> = {
      rounded: t('fields.buttonShapeRounded'),
      pill: t('fields.buttonShapePill'),
      square: t('fields.buttonShapeSquare'),
      oval: t('fields.buttonShapeOval'),
      diamond: t('fields.buttonShapeDiamond'),
      hexagon: t('fields.buttonShapeHexagon'),
    };
    return map[shape] ?? shape;
  };

  const getShadowLabel = (shadow: ButtonStyleShadow) => {
    const map: Record<ButtonStyleShadow, string> = {
      none: t('fields.buttonShadowNone'),
      soft: t('fields.buttonShadowSoft'),
      strong: t('fields.buttonShadowStrong'),
    };
    return map[shadow] ?? shadow;
  };

  const getClipTypeLabel = (type: TimelineClip['type']) => {
    if (type === 'button') return t('clipTypes.button');
    return t(`mediaTypes.${type}`);
  };

  if (!clipRef) {
    return (
      <aside
        data-testid="timeline-clip-inspector"
        className="min-h-0 overflow-y-auto rounded-openfmv-tool border border-white/[0.08] bg-[#1c1c20] shadow-[0_18px_56px_rgba(0,0,0,0.30)]"
      >
        <div className="border-b border-white/[0.08] px-3 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.24em] text-openfmv-muted">
            {t('inspector.title')}
          </div>
          <h2 className="mt-1.5 truncate text-sm font-semibold text-white">
            {t('inspector.noClipSelected')}
          </h2>
        </div>
        <div className="p-3">
          <div className="rounded-openfmv-tool border border-white/[0.08] bg-white/[0.03] p-4 text-sm leading-6 text-openfmv-muted">
            {t('inspector.empty')}
          </div>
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
    if (isDisabled) return;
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

  const handleOutputTargetChange = (outputId: string, targetNodeId: string | null) => {
    if (isDisabled) return;
    if (!targetNodeId) {
      useProjectStore.getState().dispatch({
        type: 'graph.disconnect',
        payload: { source: nodeId, sourceHandle: outputId },
      });
      return;
    }
    useProjectStore.getState().dispatch({
      type: 'graph.connect',
      payload: {
        source: nodeId,
        sourceHandle: outputId,
        target: targetNodeId,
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

  const renderKeyframeButton = (property: TimelineKeyframeProperty) => {
    const hasKeyframes = clip.keyframes.some((kf) => kf.property === property);
    return (
      <button
        type="button"
        disabled={isDisabled}
        onClick={() => handleAddKeyframe(property)}
        title={getPropertyLabel(property)}
        aria-label={getPropertyLabel(property)}
        className={`grid h-5 w-5 shrink-0 place-items-center rounded-openfmv-tool transition hover:bg-white/[0.08] disabled:opacity-35 ${
          hasKeyframes ? 'text-[#f39c7a]' : 'text-openfmv-muted hover:text-[#f9d0bf]'
        }`}
      >
        <Diamond size={12} strokeWidth={ICON_STROKE} className={hasKeyframes ? 'fill-current' : ''} />
      </button>
    );
  };

  const renderMediaFields = (mediaClip: TimelineMediaClip) => {
    const isVisual = mediaClip.type === 'video' || mediaClip.type === 'image';
    const hasAudio = mediaClip.type === 'video' || mediaClip.type === 'audio';
    const rect = mediaClip.rect ?? { x: 0, y: 0, width: 1, height: 1 };
    const audioSeparated = isTimelineSourceAudioSeparated(mediaClip);

    return (
      <div className="space-y-3 border-t border-white/[0.08] pt-3">
        <label className="block">
          <span className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-openfmv-muted">
            {t('fields.name')}
          </span>
          <input
            type="text"
            disabled={isDisabled}
            value={mediaClip.name ?? ''}
            onChange={(event) => patchClip({ name: event.target.value }, `clip-name:${clip.id}`)}
            className="h-openfmv-control w-full rounded-openfmv-tool border border-white/10 bg-[#141416] px-3 text-sm text-white outline-none transition focus:border-[#e86f42]/50 disabled:opacity-45"
          />
        </label>

        {isVisual && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-openfmv-muted">
                  {t('fields.fit')}
                </span>
                <select
                  disabled={isDisabled}
                  value={mediaClip.fit}
                  onChange={(event) => patchClip({ fit: event.target.value as 'contain' | 'cover' })}
                  className="openfmv-dark-select h-openfmv-tool w-full rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 text-xs text-white outline-none focus:border-[#e86f42]/50"
                >
                  <option value="contain">{t('fields.fitContain')}</option>
                  <option value="cover">{t('fields.fitCover')}</option>
                </select>
              </label>
              <NumberField
                label={t('fields.rotation')}
                value={mediaClip.rotation}
                step={1}
                min={-360}
                max={360}
                disabled={isDisabled}
                beforeLabel={renderKeyframeButton('rotation')}
                onChange={(rotation) => patchClip({ rotation }, `clip-rot:${clip.id}`)}
              />
            </div>

            <div className="block">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.14em] text-openfmv-muted">
                <span className="flex items-center gap-1.5">
                  {renderKeyframeButton('opacity')}
                  <span>{t('fields.opacity')}</span>
                </span>
                <span className="font-mono text-white">{Math.round(mediaClip.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                aria-label={t('fields.opacity')}
                min={0}
                max={1}
                step={0.01}
                disabled={isDisabled}
                value={mediaClip.opacity}
                onChange={(event) => patchClip({ opacity: Number(event.target.value) }, `clip-opacity:${clip.id}`)}
                className="w-full accent-[#e86f42]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <NumberField
                label={t('fields.x')}
                value={rect.x}
                step={0.01}
                min={0}
                max={1}
                disabled={isDisabled}
                beforeLabel={renderKeyframeButton('x')}
                onChange={(x) => patchRect({ x })}
              />
              <NumberField
                label={t('fields.y')}
                value={rect.y}
                step={0.01}
                min={0}
                max={1}
                disabled={isDisabled}
                beforeLabel={renderKeyframeButton('y')}
                onChange={(y) => patchRect({ y })}
              />
              <NumberField
                label={t('fields.width')}
                value={rect.width}
                step={0.01}
                min={0.04}
                max={1}
                disabled={isDisabled}
                beforeLabel={renderKeyframeButton('width')}
                onChange={(width) => patchRect({ width })}
              />
              <NumberField
                label={t('fields.height')}
                value={rect.height}
                step={0.01}
                min={0.04}
                max={1}
                disabled={isDisabled}
                beforeLabel={renderKeyframeButton('height')}
                onChange={(height) => patchRect({ height })}
              />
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
                {
                  key: 'brightness',
                  label: getColorLabel('brightness', 'colorGrading.brightness'),
                  min: -1,
                  max: 1,
                  step: 0.05,
                  format: (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`,
                },
                {
                  key: 'contrast',
                  label: getColorLabel('contrast', 'colorGrading.contrast'),
                  min: -1,
                  max: 1,
                  step: 0.05,
                  format: (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`,
                },
                {
                  key: 'saturation',
                  label: getColorLabel('saturation', 'colorGrading.saturation'),
                  min: -1,
                  max: 1,
                  step: 0.05,
                  format: (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`,
                },
                {
                  key: 'temperature',
                  label: getColorLabel('temperature', 'colorGrading.temperature'),
                  min: -1,
                  max: 1,
                  step: 0.05,
                  format: (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}`,
                },
                {
                  key: 'tint',
                  label: getColorLabel('tint', 'colorGrading.tint'),
                  min: -1,
                  max: 1,
                  step: 0.05,
                  format: (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}`,
                },
                {
                  key: 'blur',
                  label: getColorLabel('blur', 'colorGrading.blur'),
                  min: 0,
                  max: 50,
                  step: 0.5,
                  format: (v) => `${v.toFixed(1)}px`,
                },
              ];

              return (
                <div
                  data-testid="color-grading-section"
                  className="space-y-2.5 rounded-openfmv-tool border border-white/[0.08] bg-white/[0.03] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">
                      {getColorLabel('title', 'colorGrading.title')}
                    </span>
                    <button
                      type="button"
                      data-testid="color-grading-reset"
                      disabled={isDisabled || isNeutral}
                      onClick={() => patchClip({ colorGrading: undefined })}
                      className="inline-flex h-6 items-center gap-1 rounded-openfmv-tool border border-white/10 bg-white/[0.06] px-2 text-[11px] font-medium text-openfmv-sub transition hover:bg-white/[0.12] hover:text-white disabled:opacity-40"
                    >
                      <RotateCcw size={12} strokeWidth={ICON_STROKE} />
                      {getColorLabel('reset', 'colorGrading.reset')}
                    </button>
                  </div>

                  {gradingSliders.map((slider) => (
                    <label key={slider.key} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between text-[11px] text-openfmv-muted">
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
                        className="w-full accent-[#e86f42]"
                      />
                    </label>
                  ))}
                </div>
              );
            })()}
          </>
        )}

        {hasAudio && (
          <div className="space-y-2.5 rounded-openfmv-tool border border-white/[0.08] bg-white/[0.03] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">{t('rail.audio')}</span>
              <button
                type="button"
                disabled={isDisabled}
                onClick={() => patchClip({ muted: !mediaClip.muted })}
                className={`inline-flex h-6 items-center gap-1 rounded-openfmv-tool border px-2 text-[11px] font-medium transition ${
                  mediaClip.muted
                    ? 'border-red-400/25 bg-red-500/15 text-red-200'
                    : 'border-white/10 bg-white/[0.06] text-openfmv-sub hover:text-white'
                }`}
              >
                {mediaClip.muted ? (
                  <VolumeX size={13} strokeWidth={ICON_STROKE} />
                ) : (
                  <Volume2 size={13} strokeWidth={ICON_STROKE} />
                )}
                {mediaClip.muted ? t('fields.muted') : t('fields.volume')}
              </button>
            </div>

            <div className="block">
              <div className="mb-1 flex items-center justify-between text-[11px] text-openfmv-muted">
                <span className="flex items-center gap-1.5">
                  {renderKeyframeButton('volume')}
                  <span>{t('fields.volume')}</span>
                </span>
                <span className="font-mono text-white">{Math.round(mediaClip.volume * 100)}%</span>
              </div>
              <input
                type="range"
                aria-label={t('fields.volume')}
                min={0}
                max={2}
                step={0.05}
                disabled={isDisabled}
                value={mediaClip.volume}
                onChange={(event) => patchClip({ volume: Number(event.target.value) }, `clip-vol:${clip.id}`)}
                className="w-full accent-[#e86f42]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <NumberField
                label={t('fields.speed')}
                value={mediaClip.playbackRate}
                step={0.1}
                min={0.1}
                max={5}
                disabled={isDisabled}
                onChange={(playbackRate) => patchClip({ playbackRate })}
              />
              <label className="flex h-openfmv-tool items-center justify-between self-end rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 text-xs text-openfmv-sub">
                <span className="truncate">{t('fields.preservePitch')}</span>
                <input
                  type="checkbox"
                  disabled={isDisabled}
                  checked={mediaClip.preservePitch}
                  onChange={(event) => patchClip({ preservePitch: event.target.checked })}
                  className="h-3.5 w-3.5 accent-[#e86f42]"
                />
              </label>
            </div>
          </div>
        )}

        {mediaClip.type === 'video' && (
          <div className="flex flex-wrap gap-2">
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
              className="inline-flex h-openfmv-tool items-center gap-1.5 rounded-openfmv-tool border border-white/10 bg-white/[0.06] px-2.5 text-xs font-semibold text-openfmv-sub transition hover:bg-white/[0.10] hover:text-white disabled:opacity-40"
            >
              <Snowflake size={14} strokeWidth={ICON_STROKE} />
              {t('fields.freezeFrame')}
            </button>

            {mediaClip.freezeFrameTime !== undefined && (
              <button
                type="button"
                disabled={isDisabled}
                onClick={() => patchClip({ freezeFrameTime: undefined })}
                className="inline-flex h-openfmv-tool items-center gap-1 rounded-openfmv-tool border border-white/10 bg-white/[0.04] px-2.5 text-xs text-openfmv-muted transition hover:text-white"
              >
                {fallbackLabels.clearFreeze} ({mediaClip.freezeFrameTime.toFixed(2)}s)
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
              className="inline-flex h-openfmv-tool items-center gap-1.5 rounded-openfmv-tool border border-white/10 bg-white/[0.06] px-2.5 text-xs font-semibold text-openfmv-sub transition hover:bg-white/[0.10] hover:text-white disabled:opacity-40"
            >
              <Music2 size={14} strokeWidth={ICON_STROKE} />
              {audioSeparated ? t('timeline.toolbar.recoverAudio') : t('timeline.toolbar.extractAudio')}
            </button>
          </div>
        )}
      </div>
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

    const clickOutputId = getTimelineClipOutputHandleId(buttonClip.id, 'click');
    const timeoutOutputId = getTimelineClipOutputHandleId(buttonClip.id, 'timeout');
    const targetNodes = nodes.filter((node) => node.id !== nodeId);
    const selectedClickTarget = edges.find((edge) => edge.source === nodeId && edge.sourceHandle === clickOutputId)?.target ?? '';
    const selectedTimeoutTarget = edges.find((edge) => edge.source === nodeId && edge.sourceHandle === timeoutOutputId)?.target ?? '';

    const updateStyle = (patch: Partial<ButtonStyleConfig>) => {
      patchClip({ style: { ...resolvedStyle, ...patch } });
    };

    const updateQte = (patch: Partial<ButtonQteConfig>) => {
      patchClip({ qte: { ...qte, ...patch } });
    };

    return (
      <div className="space-y-3 border-t border-white/[0.08] pt-3">
        <div className="grid grid-cols-[28px_minmax(0,1fr)] items-center gap-2">
          <div className="grid h-7 w-7 place-items-center text-openfmv-muted" title={t('fields.buttonMode')}>
            <Diamond size={14} strokeWidth={ICON_STROKE} />
          </div>
          <div className="grid h-openfmv-tool grid-cols-2 rounded-openfmv-tool border border-white/10 bg-[#141416] p-0.5">
            {(['normal', 'qte'] as ButtonMode[]).map((modeOption) => (
              <button
                key={modeOption}
                type="button"
                disabled={isDisabled}
                onClick={() => patchClip({ mode: modeOption })}
                className={`flex items-center justify-center gap-1 rounded-openfmv-tool text-xs font-semibold transition ${
                  buttonClip.mode === modeOption
                    ? 'bg-[#e86f42]/24 text-white'
                    : 'text-openfmv-muted hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                {modeOption === 'qte' ? (
                  <Diamond size={13} strokeWidth={ICON_STROKE} />
                ) : (
                  <MousePointerClick size={13} strokeWidth={ICON_STROKE} />
                )}
                <span>{modeOption === 'qte' ? t('fields.buttonModeQte') : t('fields.buttonModeNormal')}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-[28px_minmax(0,1fr)] items-center gap-2">
          <div className="grid h-7 w-7 place-items-center text-openfmv-muted" title={isQte ? t('fields.qteName') : t('fields.label')}>
            <Type size={14} strokeWidth={ICON_STROKE} />
          </div>
          <input
            type="text"
            disabled={isDisabled}
            aria-label={isQte ? t('fields.qteName') : t('fields.label')}
            value={buttonClip.label}
            onChange={(event) => patchClip({ label: event.target.value }, `btn-label:${clip.id}`)}
            className="h-openfmv-tool w-full rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 text-xs text-white outline-none transition hover:border-white/18 focus:border-[#e86f42]/50 disabled:opacity-45"
          />
        </div>

        {!isQte && (
          <div className="grid grid-cols-[28px_minmax(0,1fr)] items-center gap-2">
            <div className="grid h-7 w-7 place-items-center text-openfmv-muted" title={t('fields.pauseOnShow')}>
              <Pause size={14} strokeWidth={ICON_STROKE} />
            </div>
            <label className="flex h-openfmv-tool items-center justify-between gap-2 rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 text-xs font-semibold text-openfmv-sub">
              <span className="truncate">{t('fields.pauseShort')}</span>
              <input
                type="checkbox"
                disabled={isDisabled}
                checked={buttonClip.pauseOnShow}
                onChange={(event) => patchClip({ pauseOnShow: event.target.checked })}
                className="h-4 w-4 accent-[#e86f42]"
              />
            </label>
          </div>
        )}

        {isQte && (
          <div className="space-y-2.5 rounded-openfmv-tool border border-[#e86f42]/25 bg-[#e86f42]/[0.06] p-3">
            <div className="text-xs font-semibold text-[#f9d0bf]">{t('fields.qteSettings')}</div>

            <div className="grid grid-cols-[28px_minmax(0,1fr)] items-center gap-2">
              <div className="grid h-7 w-7 place-items-center text-openfmv-muted" title={t('fields.qteCondition')}>
                <Keyboard size={14} strokeWidth={ICON_STROKE} />
              </div>
              <div className="grid h-openfmv-tool grid-cols-2 rounded-openfmv-tool border border-white/10 bg-[#141416] p-0.5">
                {(['click', 'space'] as const).map((inputOption) => (
                  <button
                    key={inputOption}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => updateQte({
                      input: inputOption,
                      keyLabel: inputOption === 'space' ? (qte.keyLabel && qte.keyLabel !== 'Click' ? qte.keyLabel : 'Space') : 'Click',
                    })}
                    className={`flex items-center justify-center gap-1 rounded-openfmv-tool text-xs font-semibold transition ${
                      qte.input === inputOption
                        ? 'bg-[#e86f42]/28 text-white'
                        : 'text-openfmv-muted hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    {inputOption === 'click' ? (
                      <MousePointerClick size={13} strokeWidth={ICON_STROKE} />
                    ) : (
                      <Keyboard size={13} strokeWidth={ICON_STROKE} />
                    )}
                    <span>{inputOption === 'click' ? t('fields.qteInputClick') : t('fields.qteInputSpace')}</span>
                  </button>
                ))}
              </div>
            </div>

            {qte.input === 'click' ? (
              <NumberField
                label={t('fields.qteClickCount')}
                value={qte.clickCount ?? 1}
                step={1}
                min={1}
                max={20}
                disabled={isDisabled}
                onChange={(clickCount) => updateQte({ clickCount: Math.max(1, Math.min(20, Math.round(clickCount))) })}
              />
            ) : (
              <label className="block">
                <span className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-openfmv-muted">
                  {t('fields.qteKeyLabel')}
                </span>
                <input
                  type="text"
                  disabled={isDisabled}
                  value={qte.keyLabel ?? 'Space'}
                  onChange={(event) => updateQte({ keyLabel: event.target.value })}
                  className="h-openfmv-tool w-full rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 text-xs text-white outline-none focus:border-[#e86f42]/50"
                />
              </label>
            )}

            <label className="block">
              <span className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-openfmv-muted">
                {t('fields.qtePrompt')}
              </span>
              <input
                type="text"
                disabled={isDisabled}
                placeholder={qte.input === 'space' ? t('fields.qtePromptSpacePlaceholder') : t('fields.qtePromptClickPlaceholder')}
                value={qte.prompt ?? ''}
                onChange={(event) => updateQte({ prompt: event.target.value })}
                className="h-openfmv-tool w-full rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 text-xs text-white outline-none placeholder:text-openfmv-muted focus:border-[#e86f42]/50"
              />
            </label>

            <div className="flex items-center gap-4 pt-0.5">
              <label className="flex items-center gap-1.5 text-xs text-openfmv-sub">
                <input
                  type="checkbox"
                  disabled={isDisabled}
                  checked={qte.showCountdown !== false}
                  onChange={(event) => updateQte({ showCountdown: event.target.checked })}
                  className="accent-[#e86f42]"
                />
                {t('fields.qteShowCountdown')}
              </label>
              <label className="flex items-center gap-1.5 text-xs text-openfmv-sub">
                <input
                  type="checkbox"
                  disabled={isDisabled}
                  checked={qte.showCueLabel !== false}
                  onChange={(event) => updateQte({ showCueLabel: event.target.checked })}
                  className="accent-[#e86f42]"
                />
                {fallbackLabels.showCueLabel}
              </label>
            </div>
          </div>
        )}

        <div className="space-y-2 border-t border-white/[0.08] pt-2.5">
          <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-openfmv-muted" title={t('fields.qteSuccessAction')}>
              <Check size={14} strokeWidth={ICON_STROKE} className="shrink-0" />
              <span className="min-w-0 truncate">{t('fields.qteSuccessAction')}</span>
            </div>
            <select
              disabled={isDisabled}
              value={selectedClickTarget}
              aria-label={t('fields.qteSuccessAction')}
              onChange={(event) => handleOutputTargetChange(clickOutputId, event.target.value || null)}
              className="openfmv-dark-select h-openfmv-tool w-full rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 text-xs font-semibold text-white outline-none transition hover:border-white/18 focus:border-[#e86f42]/50 disabled:opacity-45"
            >
              <option value="">{t('fields.chooseScene')}</option>
              {targetNodes.map((node) => (
                <option key={node.id} value={node.id}>
                  {getNodeTitle(node)}
                </option>
              ))}
            </select>
          </div>

          {isQte && (
            <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-openfmv-muted" title={t('fields.qteFailAction')}>
                <X size={14} strokeWidth={ICON_STROKE} className="shrink-0" />
                <span className="min-w-0 truncate">{t('fields.qteFailAction')}</span>
              </div>
              <select
                disabled={isDisabled}
                value={selectedTimeoutTarget}
                aria-label={t('fields.qteFailAction')}
                onChange={(event) => handleOutputTargetChange(timeoutOutputId, event.target.value || null)}
                className="openfmv-dark-select h-openfmv-tool w-full rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 text-xs font-semibold text-white outline-none transition hover:border-white/18 focus:border-[#e86f42]/50 disabled:opacity-45"
              >
                <option value="">{t('fields.chooseScene')}</option>
                {targetNodes.map((node) => (
                  <option key={node.id} value={node.id}>
                    {getNodeTitle(node)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="space-y-2.5 rounded-openfmv-tool border border-white/[0.08] bg-white/[0.03] p-3">
          <div className="text-xs font-semibold text-white">{t('fields.buttonStyle')}</div>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-openfmv-muted">
                {t('fields.buttonStylePreset')}
              </span>
              <select
                disabled={isDisabled}
                value={resolvedStyle.preset}
                onChange={(event) => {
                  const preset = event.target.value as ButtonStylePreset;
                  updateStyle({ preset, ...getButtonStylePresetDefaults(preset) });
                }}
                className="openfmv-dark-select h-openfmv-tool w-full rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 text-xs text-white outline-none focus:border-[#e86f42]/50"
              >
                {BUTTON_STYLE_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>{getPresetLabel(preset)}</option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-openfmv-muted">
                {t('fields.buttonStyleShape')}
              </span>
              <select
                disabled={isDisabled}
                value={resolvedStyle.shape}
                onChange={(event) => updateStyle({ shape: event.target.value as ButtonStyleShape })}
                className="openfmv-dark-select h-openfmv-tool w-full rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 text-xs text-white outline-none focus:border-[#e86f42]/50"
              >
                {BUTTON_STYLE_SHAPES.map((shape) => (
                  <option key={shape} value={shape}>{getShapeLabel(shape)}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {BUTTON_STYLE_SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                disabled={isDisabled}
                title={`${t('fields.buttonFillColor')} ${swatch}`}
                aria-label={`${t('fields.buttonFillColor')} ${swatch}`}
                onClick={() => updateStyle({ fillColor: swatch })}
                style={{ backgroundColor: swatch }}
                className={`h-5 w-5 rounded-full border transition ${
                  resolvedStyle.fillColor.toLowerCase() === swatch.toLowerCase()
                    ? 'scale-110 border-white ring-1 ring-[#f39c7a]'
                    : 'border-white/25'
                }`}
              />
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="block">
              <span className="mb-1 block text-[10px] font-semibold text-openfmv-muted">{t('fields.buttonFillColor')}</span>
              <input
                type="color"
                disabled={isDisabled}
                value={resolvedStyle.fillColor}
                onChange={(event) => updateStyle({ fillColor: event.target.value })}
                className="h-7 w-full cursor-pointer rounded-openfmv-tool border border-white/10 bg-transparent"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-semibold text-openfmv-muted">{t('fields.buttonTextColor')}</span>
              <input
                type="color"
                disabled={isDisabled}
                value={resolvedStyle.textColor}
                onChange={(event) => updateStyle({ textColor: event.target.value })}
                className="h-7 w-full cursor-pointer rounded-openfmv-tool border border-white/10 bg-transparent"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-semibold text-openfmv-muted">{t('fields.buttonBorderColor')}</span>
              <input
                type="color"
                disabled={isDisabled}
                value={resolvedStyle.borderColor}
                onChange={(event) => updateStyle({ borderColor: event.target.value })}
                className="h-7 w-full cursor-pointer rounded-openfmv-tool border border-white/10 bg-transparent"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label={t('fields.buttonFillOpacity')}
              value={resolvedStyle.fillOpacity}
              step={0.05}
              min={0}
              max={1}
              disabled={isDisabled}
              onChange={(fillOpacity) => updateStyle({ fillOpacity })}
            />
            <NumberField
              label={t('fields.buttonBorderWidth')}
              value={resolvedStyle.borderWidth}
              step={1}
              min={0}
              max={4}
              disabled={isDisabled}
              onChange={(borderWidth) => updateStyle({ borderWidth })}
            />
          </div>

          <label className="block">
            <span className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.14em] text-openfmv-muted">
              {t('fields.buttonShadow')}
            </span>
            <select
              disabled={isDisabled}
              value={resolvedStyle.shadow}
              onChange={(event) => updateStyle({ shadow: event.target.value as ButtonStyleShadow })}
              className="openfmv-dark-select h-openfmv-tool w-full rounded-openfmv-tool border border-white/10 bg-[#141416] px-2.5 text-xs text-white outline-none focus:border-[#e86f42]/50"
            >
              {BUTTON_STYLE_SHADOWS.map((shadow) => (
                <option key={shadow} value={shadow}>{getShadowLabel(shadow)}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="space-y-2 border-t border-white/[0.08] pt-2.5">
          <div className="text-xs font-semibold text-openfmv-sub">{fallbackLabels.layout}</div>
          <div className="grid grid-cols-2 gap-2">
            <NumberField label={t('fields.x')} value={buttonClip.rect.x} step={0.01} min={0} max={1} disabled={isDisabled} beforeLabel={renderKeyframeButton('x')} onChange={(x) => patchRect({ x })} />
            <NumberField label={t('fields.y')} value={buttonClip.rect.y} step={0.01} min={0} max={1} disabled={isDisabled} beforeLabel={renderKeyframeButton('y')} onChange={(y) => patchRect({ y })} />
            <NumberField label={t('fields.width')} value={buttonClip.rect.width} step={0.01} min={0.04} max={1} disabled={isDisabled} beforeLabel={renderKeyframeButton('width')} onChange={(width) => patchRect({ width })} />
            <NumberField label={t('fields.height')} value={buttonClip.rect.height} step={0.01} min={0.04} max={1} disabled={isDisabled} beforeLabel={renderKeyframeButton('height')} onChange={(height) => patchRect({ height })} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <NumberField label={t('fields.opacity')} value={buttonClip.opacity} step={0.05} min={0} max={1} disabled={isDisabled} beforeLabel={renderKeyframeButton('opacity')} onChange={(opacity) => patchClip({ opacity })} />
            <NumberField label={t('fields.rotation')} value={buttonClip.rotation} step={1} min={-360} max={360} disabled={isDisabled} beforeLabel={renderKeyframeButton('rotation')} onChange={(rotation) => patchClip({ rotation })} />
          </div>
        </div>
      </div>
    );
  };

  const keyframeProperties = getKeyframePropertiesForClip(clip);

  return (
    <aside
      data-testid="timeline-clip-inspector"
      className="min-h-0 overflow-y-auto rounded-openfmv-tool border border-white/[0.08] bg-[#1c1c20] shadow-[0_18px_56px_rgba(0,0,0,0.30)]"
    >
      <div className="border-b border-white/[0.08] px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[10px] font-semibold uppercase tracking-[0.24em] text-openfmv-muted">
            {t('inspector.title')}
          </div>
          <div className="flex items-center gap-1">
            <span className="rounded-openfmv-pill border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[9px] font-semibold uppercase text-openfmv-sub">
              {getClipTypeLabel(clip.type)}
            </span>
            <button
              type="button"
              disabled={isDisabled}
              title={clip.hidden ? t('timeline.toolbar.showClips') : t('timeline.toolbar.hideClips')}
              aria-label={clip.hidden ? t('timeline.toolbar.showClips') : t('timeline.toolbar.hideClips')}
              onClick={() => patchClip({ hidden: !clip.hidden })}
              className="grid h-6 w-6 place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
            >
              {clip.hidden ? <EyeOff size={14} strokeWidth={ICON_STROKE} /> : <Eye size={14} strokeWidth={ICON_STROKE} />}
            </button>
            <button
              type="button"
              disabled={isDisabled}
              title={t('actions.deleteClip')}
              aria-label={t('actions.deleteClip')}
              onClick={() => {
                useProjectStore.getState().dispatch({
                  type: 'timeline.removeClips',
                  payload: { nodeId, clipIds: [clip.id] },
                });
                useTimelineView.getState().clearSelection();
              }}
              className="grid h-6 w-6 place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-red-500/16 hover:text-red-200 disabled:opacity-40"
            >
              <Trash2 size={14} strokeWidth={ICON_STROKE} />
            </button>
          </div>
        </div>
        <h2 className="mt-1.5 truncate text-sm font-semibold text-white">
          {getTimelineClipLabel(clip)}
        </h2>
      </div>

      <div className="space-y-3 p-3">
        <div className="grid grid-cols-2 gap-2">
          <NumberField
            label={t('fields.start')}
            value={clip.startTime}
            step={0.1}
            min={0}
            disabled={isDisabled}
            onChange={(startTime) => patchClip({ startTime })}
          />
          <NumberField
            label={t('fields.duration')}
            value={clip.duration}
            step={0.1}
            min={0.1}
            disabled={isDisabled}
            onChange={(duration) => patchClip({ duration })}
          />
        </div>

        <label className="flex h-openfmv-tool items-center justify-between rounded-openfmv-tool border border-white/[0.08] bg-white/[0.04] px-3 text-xs font-medium text-openfmv-sub">
          <span>{t('fields.enabled')}</span>
          <input
            type="checkbox"
            disabled={isDisabled}
            checked={clip.enabled}
            onChange={(event) => patchClip({ enabled: event.target.checked })}
            className="h-4 w-4 accent-[#e86f42]"
          />
        </label>

        {clip.type === 'button' ? renderButtonFields(clip) : renderMediaFields(clip)}

        <div className="rounded-openfmv-tool border border-white/[0.08] bg-white/[0.03] p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">{t('fields.keyframes')}</span>
            <span className="font-mono text-[10px] text-openfmv-muted">
              {t('fields.keyframeCount', { count: clip.keyframes.length })}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {keyframeProperties.map((property) => (
              <button
                key={property}
                type="button"
                disabled={isDisabled}
                data-add-keyframe={property}
                onClick={() => handleAddKeyframe(property)}
                className="inline-flex h-7 items-center gap-1 rounded-openfmv-tool border border-white/10 bg-white/[0.05] px-2 text-[11px] font-semibold text-openfmv-sub transition hover:border-[#e86f42]/45 hover:bg-[#e86f42]/14 hover:text-[#f39c7a] disabled:opacity-40"
              >
                <Diamond size={11} strokeWidth={ICON_STROKE} />
                {getPropertyLabel(property)}
              </button>
            ))}
          </div>

          {clip.keyframes.length > 0 && (
            <div className="mt-2.5 space-y-1">
              {clip.keyframes.map((keyframe) => (
                <div
                  key={keyframe.id}
                  data-keyframe-row={keyframe.id}
                  className="flex items-center justify-between gap-2 rounded-openfmv-tool border border-white/[0.08] bg-[#141416] px-2 py-1 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => usePlayback.getState().seek(clip.startTime + keyframe.time)}
                    className="flex min-w-0 items-center gap-1.5 text-left text-openfmv-text transition hover:text-[#f39c7a]"
                  >
                    <span className="truncate font-semibold">{getPropertyLabel(keyframe.property)}</span>
                    <span className="font-mono text-openfmv-muted">@{keyframe.time.toFixed(2)}s</span>
                    <span className="font-mono text-white/80">{Number(keyframe.value.toFixed(2))}</span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={isDisabled}
                      onClick={() => handleToggleInterpolation(keyframe.id, keyframe.interpolation)}
                      className="rounded-openfmv-tool border border-white/10 bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-openfmv-sub transition hover:text-white"
                    >
                      {keyframe.interpolation === 'hold'
                        ? t('timeline.context.holdKeyframes')
                        : t('timeline.context.linearKeyframes')}
                    </button>
                    <button
                      type="button"
                      disabled={isDisabled}
                      aria-label={t('timeline.context.deleteKeyframe')}
                      title={t('timeline.context.deleteKeyframe')}
                      onClick={() => handleRemoveKeyframe(keyframe.id)}
                      className="grid h-5 w-5 place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-red-500/16 hover:text-red-200"
                    >
                      <Trash2 size={11} strokeWidth={ICON_STROKE} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={isDisabled}
          onClick={() => {
            useProjectStore.getState().dispatch({
              type: 'timeline.removeClips',
              payload: { nodeId, clipIds: [clip.id] },
            });
            useTimelineView.getState().clearSelection();
          }}
          className="inline-flex h-openfmv-control w-full items-center justify-center gap-2 rounded-openfmv-tool border border-red-400/20 bg-red-500/8 px-3 text-xs font-semibold text-red-200 transition hover:bg-red-500/14 disabled:opacity-40"
        >
          <Trash2 size={14} strokeWidth={ICON_STROKE} />
          {t('actions.deleteClip')}
        </button>
      </div>
    </aside>
  );
};

export default React.memo(ClipInspector);
