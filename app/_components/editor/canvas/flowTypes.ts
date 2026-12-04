import type { EdgeTypes, NodeTypes } from '@xyflow/react';

import EndNode from '../../nodes/EndNode';
import SceneNode from '../../nodes/SceneNode';
import StartNode from '../../nodes/StartNode';
import ComfyEdge from '../ComfyEdge';

export const nodeTypes: NodeTypes = {
  start: StartNode as NodeTypes[string],
  end: EndNode as NodeTypes[string],
  scene: SceneNode as NodeTypes[string],
};

export const edgeTypes: EdgeTypes = {
  comfy: ComfyEdge,
};
