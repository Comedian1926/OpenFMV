import type { AppNode, XYPosition } from '../schema';

export type CanvasSnapOrientation = 'vertical' | 'horizontal';

export interface CanvasSnapLine {
  orientation: CanvasSnapOrientation;
  position: number;
  min: number;
  max: number;
}

export interface CanvasNodeSnapResult {
  snappedPosition: XYPosition;
  delta: XYPosition;
  lines: CanvasSnapLine[];
}

export const DEFAULT_CANVAS_SNAP_THRESHOLD = 6;
export const DEFAULT_CANVAS_NODE_WIDTH = 320;
export const DEFAULT_CANVAS_NODE_HEIGHT = 360;

const SNAP_ALIGNMENT_EPSILON = 0.001;

interface NodeBounds {
  left: number;
  centerX: number;
  right: number;
  top: number;
  centerY: number;
  bottom: number;
}

const getNodeWidth = (node?: Pick<AppNode, 'width' | 'measured'>): number => {
  const raw = node?.measured?.width ?? node?.width;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_CANVAS_NODE_WIDTH;
};

const getNodeHeight = (node?: Pick<AppNode, 'height' | 'measured'>): number => {
  const raw = node?.measured?.height ?? node?.height;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_CANVAS_NODE_HEIGHT;
};

const toBounds = (position: XYPosition, width: number, height: number): NodeBounds => ({
  left: position.x,
  centerX: position.x + width / 2,
  right: position.x + width,
  top: position.y,
  centerY: position.y + height / 2,
  bottom: position.y + height,
});

export const resolveCanvasNodeSnap = ({
  movingNodeId,
  movingNodeIds,
  candidatePosition,
  nodes,
  threshold = DEFAULT_CANVAS_SNAP_THRESHOLD,
}: {
  movingNodeId: string;
  movingNodeIds?: Iterable<string>;
  candidatePosition: XYPosition;
  nodes: AppNode[];
  threshold?: number;
}): CanvasNodeSnapResult => {
  const excludedIds = new Set<string>([movingNodeId]);
  if (movingNodeIds) {
    for (const id of movingNodeIds) {
      excludedIds.add(id);
    }
  }

  const movingNode = nodes.find((node) => node.id === movingNodeId);
  const movingWidth = getNodeWidth(movingNode);
  const movingHeight = getNodeHeight(movingNode);
  const candidateBounds = toBounds(candidatePosition, movingWidth, movingHeight);

  const movingVerticalAnchors = [candidateBounds.left, candidateBounds.centerX, candidateBounds.right];
  const movingHorizontalAnchors = [candidateBounds.top, candidateBounds.centerY, candidateBounds.bottom];

  const targetEntries = nodes
    .filter((node) => !excludedIds.has(node.id) && !node.hidden)
    .map((node) => toBounds(node.position, getNodeWidth(node), getNodeHeight(node)));

  let bestVertical: { delta: number; position: number; distance: number } | null = null;
  let bestHorizontal: { delta: number; position: number; distance: number } | null = null;

  for (const target of targetEntries) {
    const targetVerticalAnchors = [target.left, target.centerX, target.right];
    for (const movingValue of movingVerticalAnchors) {
      for (const targetValue of targetVerticalAnchors) {
        const delta = targetValue - movingValue;
        const distance = Math.abs(delta);
        if (distance > threshold) continue;
        if (!bestVertical || distance < bestVertical.distance) {
          bestVertical = { delta, position: targetValue, distance };
        }
      }
    }

    const targetHorizontalAnchors = [target.top, target.centerY, target.bottom];
    for (const movingValue of movingHorizontalAnchors) {
      for (const targetValue of targetHorizontalAnchors) {
        const delta = targetValue - movingValue;
        const distance = Math.abs(delta);
        if (distance > threshold) continue;
        if (!bestHorizontal || distance < bestHorizontal.distance) {
          bestHorizontal = { delta, position: targetValue, distance };
        }
      }
    }
  }

  const dx = bestVertical ? bestVertical.delta : 0;
  const dy = bestHorizontal ? bestHorizontal.delta : 0;
  const snappedPosition: XYPosition = {
    x: candidatePosition.x + dx,
    y: candidatePosition.y + dy,
  };
  const snappedBounds = toBounds(snappedPosition, movingWidth, movingHeight);
  const lines: CanvasSnapLine[] = [];

  if (bestVertical) {
    const position = bestVertical.position;
    let min = snappedBounds.top;
    let max = snappedBounds.bottom;
    for (const target of targetEntries) {
      const aligned =
        Math.abs(target.left - position) <= SNAP_ALIGNMENT_EPSILON ||
        Math.abs(target.centerX - position) <= SNAP_ALIGNMENT_EPSILON ||
        Math.abs(target.right - position) <= SNAP_ALIGNMENT_EPSILON;
      if (!aligned) continue;
      if (target.top < min) min = target.top;
      if (target.bottom > max) max = target.bottom;
    }
    lines.push({
      orientation: 'vertical',
      position,
      min,
      max,
    });
  }

  if (bestHorizontal) {
    const position = bestHorizontal.position;
    let min = snappedBounds.left;
    let max = snappedBounds.right;
    for (const target of targetEntries) {
      const aligned =
        Math.abs(target.top - position) <= SNAP_ALIGNMENT_EPSILON ||
        Math.abs(target.centerY - position) <= SNAP_ALIGNMENT_EPSILON ||
        Math.abs(target.bottom - position) <= SNAP_ALIGNMENT_EPSILON;
      if (!aligned) continue;
      if (target.left < min) min = target.left;
      if (target.right > max) max = target.right;
    }
    lines.push({
      orientation: 'horizontal',
      position,
      min,
      max,
    });
  }

  return {
    snappedPosition,
    delta: { x: dx, y: dy },
    lines,
  };
};
