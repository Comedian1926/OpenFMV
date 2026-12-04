import { beforeEach, describe, expect, it } from 'vitest';

import { useProjectStore } from '@/app/_core/store';

describe('useProjectStore UI preferences', () => {
  beforeEach(() => {
    useProjectStore.getState().setAutoSaveEnabled(true);
    useProjectStore.getState().setEdgeCurveStyle('bezier');
    useProjectStore.getState().resetUiState();
  });

  it('tracks the selected node id without mutating graph data', () => {
    useProjectStore.getState().setSelectedNodeId('start-node');

    expect(useProjectStore.getState().selectedNodeId).toBe('start-node');

    useProjectStore.getState().setSelectedNodeId(null);
    expect(useProjectStore.getState().selectedNodeId).toBeNull();
  });

  it('tracks asset picker UI state', () => {
    useProjectStore.getState().setAssetPickerOpen(true);
    useProjectStore.getState().setTargetNodeIdForAsset('node-123');

    expect(useProjectStore.getState().isAssetPickerOpen).toBe(true);
    expect(useProjectStore.getState().targetNodeIdForAsset).toBe('node-123');

    useProjectStore.getState().resetUiState();
    expect(useProjectStore.getState().isAssetPickerOpen).toBe(false);
    expect(useProjectStore.getState().targetNodeIdForAsset).toBeNull();
  });

  it('tracks editor preferences', () => {
    expect(useProjectStore.getState().autoSaveEnabled).toBe(true);
    expect(useProjectStore.getState().edgeCurveStyle).toBe('bezier');

    useProjectStore.getState().setAutoSaveEnabled(false);
    useProjectStore.getState().setEdgeCurveStyle('straight');

    expect(useProjectStore.getState().autoSaveEnabled).toBe(false);
    expect(useProjectStore.getState().edgeCurveStyle).toBe('straight');
  });
});
