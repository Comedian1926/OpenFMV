export interface VideoSyncOptions {
  targetTime: number;
  isPlaying: boolean;
  playbackRate: number;
  preservePitch: boolean;
  muted: boolean;
  volume: number;
  isFrozen: boolean;
  sourceEnded: boolean;
  onFrameReady?: () => void;
  skipAudioControl?: boolean;
}

export interface MediaPoolStats {
  videoCount: number;
  imageCount: number;
  activeSeeks: number;
  coalescedSeeks: number;
}

interface PoolVideoEntry {
  key: string;
  src: string;
  element: HTMLVideoElement;
  isSeeking: boolean;
  pendingSeekTime: number | null;
  lastRequestedTime: number;
  onFrameReady?: () => void;
  cleanup: () => void;
}

interface PoolImageEntry {
  key: string;
  src: string;
  element: HTMLImageElement;
  loaded: boolean;
  cleanup: () => void;
}

const SCRUB_SEEK_TOLERANCE_SEC = 0.04;
const PLAYBACK_DRIFT_TOLERANCE_SEC = 0.22;

const shouldSetAnonymousCrossOrigin = (src: string): boolean => {
  return (
    src.startsWith('http://') ||
    src.startsWith('https://') ||
    src.startsWith('/')
  );
};

export const createMediaPoolKey = (clipId: string, src: string): string => `${clipId}::${src}`;

export class MediaElementPool {
  private readonly videos = new Map<string, PoolVideoEntry>();
  private readonly images = new Map<string, PoolImageEntry>();
  private coalescedSeekCount = 0;

  getOrCreateVideo(
    clipId: string,
    src: string,
    onFrameReady?: () => void
  ): HTMLVideoElement | null {
    if (!src || typeof document === 'undefined') return null;
    const key = createMediaPoolKey(clipId, src);
    const existing = this.videos.get(key);
    if (existing) {
      if (onFrameReady) existing.onFrameReady = onFrameReady;
      return existing.element;
    }

    const element = document.createElement('video');
    element.playsInline = true;
    element.preload = 'auto';
    element.muted = true;
    if (shouldSetAnonymousCrossOrigin(src)) {
      element.crossOrigin = 'anonymous';
    }
    element.src = src;

    const entry: PoolVideoEntry = {
      key,
      src,
      element,
      isSeeking: false,
      pendingSeekTime: null,
      lastRequestedTime: 0,
      onFrameReady,
      cleanup: () => undefined,
    };

    const handleLoaded = () => {
      if (entry.pendingSeekTime !== null) {
        const nextSeek = entry.pendingSeekTime;
        entry.pendingSeekTime = null;
        this.issueSeek(entry, nextSeek);
      }
      entry.onFrameReady?.();
    };

    const handleSeeked = () => {
      entry.isSeeking = false;
      entry.onFrameReady?.();

      if (entry.pendingSeekTime !== null) {
        const nextSeek = entry.pendingSeekTime;
        entry.pendingSeekTime = null;
        if (Math.abs((entry.element.currentTime || 0) - nextSeek) > SCRUB_SEEK_TOLERANCE_SEC) {
          this.issueSeek(entry, nextSeek);
        }
      }
    };

    element.addEventListener('loadedmetadata', handleLoaded);
    element.addEventListener('loadeddata', handleLoaded);
    element.addEventListener('seeked', handleSeeked);

    entry.cleanup = () => {
      element.removeEventListener('loadedmetadata', handleLoaded);
      element.removeEventListener('loadeddata', handleLoaded);
      element.removeEventListener('seeked', handleSeeked);
      try {
        element.pause();
        element.removeAttribute('src');
        element.load();
      } catch {
        // Ignore media teardown errors in headless environments
      }
    };

    this.videos.set(key, entry);
    return element;
  }

  getOrCreateImage(
    clipId: string,
    src: string,
    onLoad?: () => void
  ): HTMLImageElement | null {
    if (!src || typeof document === 'undefined') return null;
    const key = createMediaPoolKey(clipId, src);
    const existing = this.images.get(key);
    if (existing) {
      return existing.element;
    }

    const element = document.createElement('img');
    element.decoding = 'async';
    if (shouldSetAnonymousCrossOrigin(src)) {
      element.crossOrigin = 'anonymous';
    }

    const entry: PoolImageEntry = {
      key,
      src,
      element,
      loaded: false,
      cleanup: () => undefined,
    };

    const handleLoad = () => {
      entry.loaded = true;
      onLoad?.();
    };

    element.addEventListener('load', handleLoad);
    element.src = src;

    entry.cleanup = () => {
      element.removeEventListener('load', handleLoad);
    };

    this.images.set(key, entry);
    return element;
  }

  syncVideo(
    clipId: string,
    src: string,
    options: VideoSyncOptions
  ): HTMLVideoElement | null {
    const element = this.getOrCreateVideo(clipId, src, options.onFrameReady);
    if (!element) return null;

    const key = createMediaPoolKey(clipId, src);
    const entry = this.videos.get(key);
    if (!entry) return element;

    entry.onFrameReady = options.onFrameReady;

    const safeRate = Number.isFinite(options.playbackRate) && options.playbackRate > 0
      ? Math.max(0.01, Math.min(5, options.playbackRate))
      : 1;
    element.playbackRate = safeRate;
    if ('preservesPitch' in element) {
      (element as HTMLVideoElement & { preservesPitch?: boolean }).preservesPitch = options.preservePitch !== false;
    }

    if (!options.skipAudioControl) {
      element.muted = options.muted;
      element.volume = options.muted ? 0 : Math.max(0, Math.min(1, options.volume));
    }

    const safeTarget = Number.isFinite(options.targetTime) ? Math.max(0, options.targetTime) : 0;
    const tolerance = options.isPlaying && !options.isFrozen
      ? PLAYBACK_DRIFT_TOLERANCE_SEC
      : SCRUB_SEEK_TOLERANCE_SEC;

    this.requestCoalescedSeek(entry, safeTarget, tolerance);

    if (!options.isPlaying || options.isFrozen || options.sourceEnded) {
      if (!element.paused) {
        element.pause();
      }
    } else if (element.paused) {
      try {
        const playPromise = element.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          void playPromise.catch(() => undefined);
        }
      } catch {
        // Ignore autoplay restrictions
      }
    }

    return element;
  }

  requestSeek(clipId: string, src: string, targetTime: number, tolerance = SCRUB_SEEK_TOLERANCE_SEC): boolean {
    const key = createMediaPoolKey(clipId, src);
    const entry = this.videos.get(key);
    if (!entry) return false;
    return this.requestCoalescedSeek(entry, Math.max(0, targetTime), tolerance);
  }

  getVideo(clipId: string, src: string): HTMLVideoElement | null {
    return this.videos.get(createMediaPoolKey(clipId, src))?.element ?? null;
  }

  getImage(clipId: string, src: string): HTMLImageElement | null {
    return this.images.get(createMediaPoolKey(clipId, src))?.element ?? null;
  }

  pauseAll(): void {
    for (const entry of this.videos.values()) {
      try {
        if (!entry.element.paused) entry.element.pause();
      } catch {
        // Ignore pause errors
      }
    }
  }

  pruneUnused(activeKeys: Set<string>): void {
    for (const [key, entry] of this.videos.entries()) {
      if (!activeKeys.has(key)) {
        entry.cleanup();
        this.videos.delete(key);
      }
    }
    for (const [key, entry] of this.images.entries()) {
      if (!activeKeys.has(key)) {
        entry.cleanup();
        this.images.delete(key);
      }
    }
  }

  dispose(): void {
    for (const entry of this.videos.values()) {
      entry.cleanup();
    }
    for (const entry of this.images.values()) {
      entry.cleanup();
    }
    this.videos.clear();
    this.images.clear();
    this.coalescedSeekCount = 0;
  }

  getStats(): MediaPoolStats {
    let activeSeeks = 0;
    for (const entry of this.videos.values()) {
      if (entry.isSeeking) activeSeeks += 1;
    }
    return {
      videoCount: this.videos.size,
      imageCount: this.images.size,
      activeSeeks,
      coalescedSeeks: this.coalescedSeekCount,
    };
  }

  private requestCoalescedSeek(entry: PoolVideoEntry, targetTime: number, tolerance: number): boolean {
    entry.lastRequestedTime = targetTime;
    const currentTime = Number(entry.element.currentTime) || 0;
    if (Math.abs(currentTime - targetTime) <= tolerance) {
      return false;
    }

    if (entry.element.readyState < 1) {
      entry.pendingSeekTime = targetTime;
      return false;
    }

    if (entry.isSeeking) {
      entry.pendingSeekTime = targetTime;
      this.coalescedSeekCount += 1;
      return false;
    }

    return this.issueSeek(entry, targetTime);
  }

  private issueSeek(entry: PoolVideoEntry, targetTime: number): boolean {
    const duration = Number(entry.element.duration);
    const clampedTarget = Number.isFinite(duration) && duration > 0
      ? Math.max(0, Math.min(duration, targetTime))
      : Math.max(0, targetTime);

    entry.isSeeking = true;
    try {
      entry.element.currentTime = clampedTarget;
      return true;
    } catch {
      entry.isSeeking = false;
      return false;
    }
  }
}
