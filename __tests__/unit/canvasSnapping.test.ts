import { describe, expect, it } from 'vitest';

import {
  DEFAULT_CANVAS_NODE_HEIGHT,
  DEFAULT_CANVAS_NODE_WIDTH,
  DEFAULT_CANVAS_SNAP_THRESHOLD,
  resolveCanvasNodeSnap,
} from '@/app/_core/rules';
import { AppNode } from '@/app/_types';

const createSceneNode = (
  id: string,
  x: number,
  y: number,
  overrides: Partial<AppNode> = {}
): AppNode => ({
  id,
  type: 'scene',
  position: { x, y },
  data: { type: 'scene', title: id },
  ...overrides,
});

describe('resolveCanvasNodeSnap', () => {
  it('snaps left edge vertically within the default 6px threshold and spans aligned vertical extents', () => {
    const moving = createSceneNode('node-a', 100, 500);
    const target = createSceneNode('node-b', 100, 50);

    const result = resolveCanvasNodeSnap({
      movingNodeId: 'node-a',
      candidatePosition: { x: 104, y: 500 },
      nodes: [moving, target],
    });

    expect(DEFAULT_CANVAS_SNAP_THRESHOLD).toBe(6);
    expect(result.snappedPosition).toEqual({ x: 100, y: 500 });
    expect(result.delta).toEqual({ x: -4, y: 0 });
    expect(result.lines).toEqual([
      {
        orientation: 'vertical',
        position: 100,
        min: 50,
        max: 500 + DEFAULT_CANVAS_NODE_HEIGHT,
      },
    ]);
  });

  it('does not snap when distance exceeds threshold', () => {
    const moving = createSceneNode('node-a', 100, 500);
    const target = createSceneNode('node-b', 100, 50);

    const result = resolveCanvasNodeSnap({
      movingNodeId: 'node-a',
      candidatePosition: { x: 107, y: 500 },
      nodes: [moving, target],
    });

    expect(result.snappedPosition).toEqual({ x: 107, y: 500 });
    expect(result.delta).toEqual({ x: 0, y: 0 });
    expect(result.lines).toEqual([]);
  });

  it('uses measured dimensions over width/height over defaults for center and right/bottom alignment', () => {
    const moving = createSceneNode('node-a', 0, 0, {
      width: 200,
      height: 150,
      measured: { width: 240, height: 180 },
    });
    const target = createSceneNode('node-b', 500, 400, {
      width: 300,
      height: 200,
    });

    // Target centerX = 500 + 150 = 650; moving centerX at x=527 is 527 + 120 = 647 (delta +3)
    // Target bottom = 400 + 200 = 600; moving top at y=605 is 605 (delta -5)
    const result = resolveCanvasNodeSnap({
      movingNodeId: 'node-a',
      candidatePosition: { x: 527, y: 605 },
      nodes: [moving, target],
    });

    expect(result.snappedPosition).toEqual({ x: 530, y: 600 });
    expect(result.delta).toEqual({ x: 3, y: -5 });
    expect(result.lines).toEqual([
      {
        orientation: 'vertical',
        position: 650,
        min: 400,
        max: 600 + 180,
      },
      {
        orientation: 'horizontal',
        position: 600,
        min: 500,
        max: 500 + 300,
      },
    ]);
  });

  it('chooses the closest target when multiple candidates are within threshold', () => {
    const moving = createSceneNode('node-a', 0, 0);
    const farTarget = createSceneNode('node-far', 105, 500);
    const closeTarget = createSceneNode('node-close', 102, 900);

    const result = resolveCanvasNodeSnap({
      movingNodeId: 'node-a',
      candidatePosition: { x: 100, y: 0 },
      nodes: [moving, farTarget, closeTarget],
    });

    expect(result.snappedPosition).toEqual({ x: 102, y: 0 });
    expect(result.delta).toEqual({ x: 2, y: 0 });
    expect(result.lines).toEqual([
      {
        orientation: 'vertical',
        position: 102,
        min: 0,
        max: 900 + DEFAULT_CANVAS_NODE_HEIGHT,
      },
    ]);
  });

  it('excludes movingNodeId, movingNodeIds, and hidden nodes from snap targets', () => {
    const moving = createSceneNode('node-a', 100, 100);
    const coMoving = createSceneNode('node-b', 102, 500);
    const hidden = createSceneNode('node-hidden', 101, 900, { hidden: true });
    const visible = createSceneNode('node-visible', 1000, 1000);

    const result = resolveCanvasNodeSnap({
      movingNodeId: 'node-a',
      movingNodeIds: ['node-a', 'node-b'],
      candidatePosition: { x: 100, y: 100 },
      nodes: [moving, coMoving, hidden, visible],
    });

    expect(result.snappedPosition).toEqual({ x: 100, y: 100 });
    expect(result.delta).toEqual({ x: 0, y: 0 });
    expect(result.lines).toEqual([]);
  });

  it('falls back to DEFAULT_CANVAS_NODE_WIDTH and DEFAULT_CANVAS_NODE_HEIGHT when dimensions are omitted', () => {
    const moving = createSceneNode('node-a', 0, 0);
    const target = createSceneNode('node-b', 500, 100);

    // Moving right edge aligned to target left edge: x + 320 ≈ 500 -> candidate x = 183 (delta -3)
    const result = resolveCanvasNodeSnap({
      movingNodeId: 'node-a',
      candidatePosition: { x: 500 - DEFAULT_CANVAS_NODE_WIDTH + 3, y: 104 },
      nodes: [moving, target],
    });

    expect(result.snappedPosition).toEqual({ x: 180, y: 100 });
    expect(result.delta).toEqual({ x: -3, y: -4 });
    expect(result.lines).toHaveLength(2);
  });
});
