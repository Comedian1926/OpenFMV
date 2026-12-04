import { beforeEach, describe, expect, it } from 'vitest';

import { usePlayerStore } from '@/app/_components/player/usePlayerSession';

describe('usePlayerStore', () => {
  beforeEach(() => {
    usePlayerStore.getState().reset();
  });

  it('updates playing and current node state', () => {
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    usePlayerStore.getState().setIsPlaying(true);
    expect(usePlayerStore.getState().isPlaying).toBe(true);

    usePlayerStore.getState().setIsPlaying(false);
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    expect(usePlayerStore.getState().currentNodeId).toBeNull();

    usePlayerStore.getState().setCurrentNode('node-1');
    expect(usePlayerStore.getState().currentNodeId).toBe('node-1');

    usePlayerStore.getState().setCurrentNode('node-2');
    expect(usePlayerStore.getState().currentNodeId).toBe('node-2');
  });

  it('records visited node history including revisits', () => {
    usePlayerStore.getState().addToHistory('node-1');
    usePlayerStore.getState().addToHistory('node-2');
    usePlayerStore.getState().addToHistory('node-1');

    expect(usePlayerStore.getState().history).toEqual(['node-1', 'node-2', 'node-1']);
  });

  it('stores and updates typed runtime variables', () => {
    usePlayerStore.getState().setVariable('score', 100);
    usePlayerStore.getState().setVariable('name', 'Hero');
    usePlayerStore.getState().setVariable('score', 80);
    usePlayerStore.getState().setVariable('flag', true);
    usePlayerStore.getState().setVariable('meta', { key: 'value' });
    usePlayerStore.getState().setVariable('items', [1, 2, 3]);

    expect(usePlayerStore.getState().variables).toEqual({
      score: 80,
      name: 'Hero',
      flag: true,
      meta: { key: 'value' },
      items: [1, 2, 3],
    });
  });

  it('resets playback, history, and variables completely', () => {
    usePlayerStore.getState().setIsPlaying(true);
    usePlayerStore.getState().setCurrentNode('node-1');
    usePlayerStore.getState().addToHistory('node-1');
    usePlayerStore.getState().addToHistory('node-2');
    usePlayerStore.getState().setVariable('score', 100);

    usePlayerStore.getState().reset();

    const state = usePlayerStore.getState();
    expect(state.isPlaying).toBe(false);
    expect(state.currentNodeId).toBeNull();
    expect(state.history).toEqual([]);
    expect(state.variables).toEqual({});
  });

  it('preserves history when stopping playback via setIsPlaying(false)', () => {
    usePlayerStore.getState().setIsPlaying(true);
    usePlayerStore.getState().setCurrentNode('start-node');
    usePlayerStore.getState().addToHistory('start-node');
    usePlayerStore.getState().setVariable('playerName', 'Alice');
    usePlayerStore.getState().setCurrentNode('story-node-1');
    usePlayerStore.getState().addToHistory('story-node-1');

    usePlayerStore.getState().setIsPlaying(false);

    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerStore.getState().history).toHaveLength(2);
    expect(usePlayerStore.getState().variables.playerName).toBe('Alice');
  });
});
