'use client';

import { create } from 'zustand';

import {
  clampTimelineZoom,
  DEFAULT_TIMELINE_ZOOM,
  TimelineClipboardItem,
} from '@/app/_core';

export type TimelineTool = 'select' | 'split';

export interface TimelineViewState {
  zoom: number;
  scrollLeft: number;
  selectedClipIds: string[];
  selectedTrackId: string | null;
  activeTool: TimelineTool;
  snapEnabled: boolean;
  clipboard: TimelineClipboardItem[];

  setZoom: (zoom: number) => void;
  setScrollLeft: (scrollLeft: number) => void;
  selectClips: (clipIds: string[], additive?: boolean) => void;
  selectTrack: (trackId: string | null) => void;
  clearSelection: () => void;
  setActiveTool: (tool: TimelineTool) => void;
  toggleSnap: () => void;
  setSnapEnabled: (enabled: boolean) => void;
  setClipboard: (items: TimelineClipboardItem[]) => void;
  resetView: () => void;
}

const INITIAL_VIEW_STATE = {
  zoom: DEFAULT_TIMELINE_ZOOM,
  scrollLeft: 0,
  selectedClipIds: [] as string[],
  selectedTrackId: null as string | null,
  activeTool: 'select' as TimelineTool,
  snapEnabled: true,
  clipboard: [] as TimelineClipboardItem[],
};

export const useTimelineView = create<TimelineViewState>()((set, get) => ({
  ...INITIAL_VIEW_STATE,

  setZoom: (zoom) => {
    const nextZoom = clampTimelineZoom(zoom);
    if (nextZoom === get().zoom) return;
    set({ zoom: nextZoom });
  },

  setScrollLeft: (scrollLeft) => {
    const nextScrollLeft = Number.isFinite(scrollLeft) ? Math.max(0, scrollLeft) : 0;
    if (nextScrollLeft === get().scrollLeft) return;
    set({ scrollLeft: nextScrollLeft });
  },

  selectClips: (clipIds, additive = false) => {
    const uniqueIncoming = Array.from(new Set(clipIds.filter(Boolean)));
    if (!additive) {
      set({ selectedClipIds: uniqueIncoming });
      return;
    }

    const current = new Set(get().selectedClipIds);
    for (const id of uniqueIncoming) {
      if (current.has(id)) {
        current.delete(id);
      } else {
        current.add(id);
      }
    }
    set({ selectedClipIds: Array.from(current) });
  },

  selectTrack: (trackId) => set({ selectedTrackId: trackId }),

  clearSelection: () => set({ selectedClipIds: [], selectedTrackId: null }),

  setActiveTool: (activeTool) => set({ activeTool }),

  toggleSnap: () => set((state) => ({ snapEnabled: !state.snapEnabled })),

  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),

  setClipboard: (clipboard) => set({ clipboard }),

  resetView: () => set({ ...INITIAL_VIEW_STATE }),
}));
