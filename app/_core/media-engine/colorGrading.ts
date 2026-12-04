import { ColorGradingConfig } from '../schema';

export const DEFAULT_COLOR_GRADING: Readonly<ColorGradingConfig> = Object.freeze({
  brightness: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  tint: 0,
  blur: 0,
});

const clampRange = (value: unknown, min: number, max: number): number => {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(min, Math.min(max, num));
};

export const normalizeColorGrading = (
  input?: Partial<ColorGradingConfig> | null
): ColorGradingConfig => {
  if (!input || typeof input !== 'object') {
    return { ...DEFAULT_COLOR_GRADING };
  }
  return {
    brightness: clampRange(input.brightness, -1, 1),
    contrast: clampRange(input.contrast, -1, 1),
    saturation: clampRange(input.saturation, -1, 1),
    temperature: clampRange(input.temperature, -1, 1),
    tint: clampRange(input.tint, -1, 1),
    blur: clampRange(input.blur, 0, 50),
  };
};

export const isDefaultColorGrading = (
  grading?: Partial<ColorGradingConfig> | null
): boolean => {
  if (!grading) return true;
  const normalized = normalizeColorGrading(grading);
  return (
    normalized.brightness === 0 &&
    normalized.contrast === 0 &&
    normalized.saturation === 0 &&
    normalized.temperature === 0 &&
    normalized.tint === 0 &&
    normalized.blur === 0
  );
};

export const buildCanvasFilterString = (
  grading?: Partial<ColorGradingConfig> | null
): string => {
  if (!grading) return 'none';
  const normalized = normalizeColorGrading(grading);
  const filters: string[] = [];

  if (normalized.brightness !== 0) {
    filters.push(`brightness(${Math.max(0, 1 + normalized.brightness).toFixed(3)})`);
  }
  if (normalized.contrast !== 0) {
    filters.push(`contrast(${Math.max(0, 1 + normalized.contrast).toFixed(3)})`);
  }
  if (normalized.saturation !== 0) {
    filters.push(`saturate(${Math.max(0, 1 + normalized.saturation).toFixed(3)})`);
  }
  if (normalized.temperature > 0) {
    filters.push(`sepia(${Math.min(1, normalized.temperature * 0.45).toFixed(3)})`);
    filters.push(`saturate(${(1 + normalized.temperature * 0.25).toFixed(3)})`);
  } else if (normalized.temperature < 0) {
    filters.push(`hue-rotate(${(normalized.temperature * 24).toFixed(1)}deg)`);
  }
  if (normalized.tint !== 0) {
    filters.push(`hue-rotate(${(normalized.tint * 30).toFixed(1)}deg)`);
  }
  if (normalized.blur > 0) {
    filters.push(`blur(${normalized.blur.toFixed(2)}px)`);
  }

  return filters.length > 0 ? filters.join(' ') : 'none';
};

export const buildCssColorGradingFilter = (
  grading?: Partial<ColorGradingConfig> | null
): string | undefined => {
  const filter = buildCanvasFilterString(grading);
  return filter === 'none' ? undefined : filter;
};

export interface ColorGradingOverlayTint {
  warmCoolFill: string | null;
  tintFill: string | null;
}

export const getColorGradingOverlayTint = (
  grading?: Partial<ColorGradingConfig> | null
): ColorGradingOverlayTint => {
  if (!grading) {
    return { warmCoolFill: null, tintFill: null };
  }
  const normalized = normalizeColorGrading(grading);

  let warmCoolFill: string | null = null;
  if (normalized.temperature > 0) {
    const alpha = Math.min(0.28, normalized.temperature * 0.28);
    warmCoolFill = `rgba(255, 168, 64, ${alpha.toFixed(3)})`;
  } else if (normalized.temperature < 0) {
    const alpha = Math.min(0.28, Math.abs(normalized.temperature) * 0.28);
    warmCoolFill = `rgba(64, 156, 255, ${alpha.toFixed(3)})`;
  }

  let tintFill: string | null = null;
  if (normalized.tint > 0) {
    const alpha = Math.min(0.22, normalized.tint * 0.22);
    tintFill = `rgba(232, 74, 214, ${alpha.toFixed(3)})`;
  } else if (normalized.tint < 0) {
    const alpha = Math.min(0.22, Math.abs(normalized.tint) * 0.22);
    tintFill = `rgba(64, 214, 128, ${alpha.toFixed(3)})`;
  }

  return { warmCoolFill, tintFill };
};
