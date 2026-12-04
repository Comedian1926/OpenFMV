import { CompositorAudioLayer } from './types';

export interface AudioMixApplyOptions {
  muted: boolean;
  volume: number;
  playbackRate: number;
  preservePitch: boolean;
  isPlaying: boolean;
}

interface RoutedMediaNode {
  source: MediaElementAudioSourceNode;
  gain: GainNode;
}

const clampGain = (value: number): number => {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(2, value));
};

const clampPlaybackRate = (value: number): number => {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.max(0.01, Math.min(5, value));
};

const getAudioContextCtor = (): (typeof AudioContext) | null => {
  if (typeof window === 'undefined') return null;
  const candidate = window.AudioContext
    ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return typeof candidate === 'function' ? candidate : null;
};

export class OpenReelAudioMixer {
  private audioContext: AudioContext | null = null;
  private webAudioFailed = false;
  private readonly routedElements = new WeakMap<HTMLMediaElement, RoutedMediaNode>();

  isWebAudioAvailable(): boolean {
    return !this.webAudioFailed && getAudioContextCtor() !== null;
  }

  isUsingWebAudio(): boolean {
    return Boolean(this.audioContext && !this.webAudioFailed);
  }

  attachElement(element: HTMLMediaElement): boolean {
    if (this.routedElements.has(element)) return true;
    const ctx = this.ensureAudioContext();
    if (!ctx) return false;

    try {
      const source = ctx.createMediaElementSource(element);
      const gain = ctx.createGain();
      source.connect(gain);
      gain.connect(ctx.destination);
      this.routedElements.set(element, { source, gain });
      return true;
    } catch {
      return false;
    }
  }

  applyLayer(element: HTMLMediaElement, options: AudioMixApplyOptions): 'webaudio' | 'native' {
    const safeVolume = clampGain(options.volume);
    const safeRate = clampPlaybackRate(options.playbackRate);
    element.playbackRate = safeRate;
    if ('preservesPitch' in element) {
      (element as HTMLMediaElement & { preservesPitch?: boolean }).preservesPitch = options.preservePitch !== false;
    }

    const useWebAudio = !this.webAudioFailed && this.attachElement(element);
    if (useWebAudio) {
      const routed = this.routedElements.get(element);
      if (routed && this.audioContext) {
        element.muted = options.muted;
        element.volume = 1;
        const targetGain = options.muted ? 0 : safeVolume;
        try {
          routed.gain.gain.setValueAtTime(targetGain, this.audioContext.currentTime);
        } catch {
          routed.gain.gain.value = targetGain;
        }
        if (options.isPlaying && !options.muted && this.audioContext.state === 'suspended') {
          void this.audioContext.resume().catch(() => undefined);
        }
        return 'webaudio';
      }
    }

    element.muted = options.muted;
    element.volume = options.muted ? 0 : Math.min(1, safeVolume);
    return 'native';
  }

  syncAudioLayers(
    layers: CompositorAudioLayer[],
    resolveElement: (layer: CompositorAudioLayer) => HTMLMediaElement | null,
    isPlaying: boolean
  ): number {
    let applied = 0;
    for (const layer of layers) {
      const element = resolveElement(layer);
      if (!element) continue;
      this.applyLayer(element, {
        muted: layer.muted,
        volume: layer.volume,
        playbackRate: layer.playbackRate,
        preservePitch: layer.preservePitch,
        isPlaying: isPlaying && !layer.sourceEnded && layer.freezeFrameTime === undefined,
      });
      applied += 1;
    }
    return applied;
  }

  async dispose(): Promise<void> {
    if (this.audioContext) {
      const ctx = this.audioContext;
      this.audioContext = null;
      try {
        if (ctx.state !== 'closed') {
          await ctx.close();
        }
      } catch {
        // Ignore AudioContext close errors
      }
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (this.webAudioFailed) return null;
    if (this.audioContext) return this.audioContext;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      this.audioContext = new Ctor();
      return this.audioContext;
    } catch {
      this.webAudioFailed = true;
      return null;
    }
  }
}
