import { filterEdgesForNodes, GraphConnection } from '../rules/graphRules';
import {
  isValidNodeOutputHandle,
  removeTimelineOutputEdge,
  syncTimelineOutputEdges,
  upsertTimelineOutputEdge,
} from '../rules/timelineOutputEdges';
import {
  AppEdge,
  AppNode,
  createTimelineId,
  ensureNodeTimeline,
  NodeData,
  NodeTimeline,
  NodeType,
  OpenFMVProject,
  XYPosition,
} from '../schema';
import type { CommandResult } from './project';

export type GraphNodeChange =
  | { id: string; type: 'dimensions'; dimensions?: { width: number; height: number }; resizing?: boolean; setAttributes?: boolean | 'width' | 'height' }
  | { id: string; type: 'position'; position?: XYPosition; positionAbsolute?: XYPosition; dragging?: boolean }
  | { id: string; type: 'select'; selected: boolean }
  | { id: string; type: 'remove' }
  | { type: 'add'; item: AppNode; index?: number }
  | { id: string; type: 'replace'; item: AppNode };

export type GraphEdgeChange =
  | { id: string; type: 'select'; selected: boolean }
  | { id: string; type: 'remove' }
  | { type: 'add'; item: AppEdge; index?: number }
  | { id: string; type: 'replace'; item: AppEdge };

export interface AddNodePayload {
  node?: AppNode;
  id?: string;
  nodeType?: NodeType;
  title?: string;
  label?: string;
  bodyText?: string;
  position?: XYPosition;
  timeline?: NodeTimeline;
}

export type GraphCommand =
  | { type: 'graph.addNode'; payload: AddNodePayload }
  | { type: 'graph.addNodeAndConnect'; payload: AddNodePayload & { connection: GraphConnection } }
  | { type: 'graph.updateNode'; payload: { nodeId: string; data?: Partial<NodeData>; position?: XYPosition } }
  | { type: 'graph.removeNodes'; payload: { nodeIds: string[] } }
  | { type: 'graph.moveNodes'; payload: { moves: Array<{ nodeId: string; position: XYPosition }> } }
  | { type: 'graph.applyNodeChanges'; payload: { changes: GraphNodeChange[] } }
  | { type: 'graph.connect'; payload: GraphConnection }
  | { type: 'graph.disconnect'; payload: { edgeIds?: string[]; source?: string; sourceHandle?: string | null } }
  | { type: 'graph.applyEdgeChanges'; payload: { changes: GraphEdgeChange[] } }
  | { type: 'graph.reconnectEdge'; payload: { edgeId: string; connection: GraphConnection } }
  | { type: 'graph.setGraph'; payload: { nodes: AppNode[]; edges: AppEdge[] } };

const normalizeNode = (node: AppNode): AppNode => {
  if (!node.data.timeline) return node;
  return {
    ...node,
    data: {
      ...node.data,
      timeline: ensureNodeTimeline(node.data.timeline),
    },
  };
};

const buildNodeFromPayload = (payload: AddNodePayload): AppNode | null => {
  if (payload.node) {
    return normalizeNode(payload.node);
  }
  const nodeType = payload.nodeType;
  if (!nodeType) return null;
  const id = payload.id || createTimelineId();
  const position = payload.position ?? { x: 0, y: 0 };
  const timeline = payload.timeline ? ensureNodeTimeline(payload.timeline) : undefined;

  if (nodeType === 'start') {
    return {
      id,
      type: 'start',
      position,
      data: {
        type: 'start',
        label: payload.label ?? 'Start',
        ...(payload.title !== undefined ? { title: payload.title } : {}),
        ...(payload.bodyText !== undefined ? { bodyText: payload.bodyText } : {}),
        ...(timeline ? { timeline } : {}),
      },
    };
  }

  if (nodeType === 'end') {
    return {
      id,
      type: 'end',
      position,
      data: {
        type: 'end',
        label: payload.label ?? 'End',
        ...(payload.title !== undefined ? { title: payload.title } : {}),
        ...(payload.bodyText !== undefined ? { bodyText: payload.bodyText } : {}),
        ...(timeline ? { timeline } : {}),
      },
    };
  }

  return {
    id,
    type: 'scene',
    position,
    data: {
      type: 'scene',
      title: payload.title ?? 'New Scene',
      bodyText: payload.bodyText ?? '',
      ...(timeline ? { timeline } : {}),
    },
  };
};

const withSyncedGraph = (
  project: OpenFMVProject,
  nodes: AppNode[],
  edges: AppEdge[]
): OpenFMVProject => {
  const syncedEdges = syncTimelineOutputEdges(nodes, filterEdgesForNodes(edges, nodes));
  const currentEntryId = project.metadata.entryNodeId;
  const hasEntryNode = currentEntryId ? nodes.some((node) => node.id === currentEntryId) : false;
  const nextEntryNodeId = hasEntryNode
    ? currentEntryId
    : (nodes.find((node) => node.type === 'start')?.id ?? nodes[0]?.id);

  return {
    ...project,
    graphData: {
      nodes,
      edges: syncedEdges,
    },
    metadata: {
      ...project.metadata,
      ...(nextEntryNodeId ? { entryNodeId: nextEntryNodeId } : {}),
    },
  };
};

const applyPureNodeChanges = (changes: GraphNodeChange[], nodes: AppNode[]): AppNode[] => {
  let nextNodes = [...nodes];

  for (const change of changes) {
    switch (change.type) {
      case 'add': {
        const normalized = normalizeNode(change.item);
        if (nextNodes.some((node) => node.id === normalized.id)) break;
        if (change.index !== undefined && change.index >= 0 && change.index <= nextNodes.length) {
          nextNodes.splice(change.index, 0, normalized);
        } else {
          nextNodes.push(normalized);
        }
        break;
      }
      case 'remove': {
        nextNodes = nextNodes.filter((node) => node.id !== change.id);
        break;
      }
      case 'replace': {
        const normalized = normalizeNode(change.item);
        nextNodes = nextNodes.map((node) => (node.id === change.id ? normalized : node));
        break;
      }
      case 'position': {
        nextNodes = nextNodes.map((node) => {
          if (node.id !== change.id) return node;
          return {
            ...node,
            ...(change.position ? { position: change.position } : {}),
            ...(change.dragging !== undefined ? { dragging: change.dragging } : {}),
          };
        });
        break;
      }
      case 'select': {
        nextNodes = nextNodes.map((node) => (
          node.id === change.id ? { ...node, selected: change.selected } : node
        ));
        break;
      }
      case 'dimensions': {
        nextNodes = nextNodes.map((node) => {
          if (node.id !== change.id) return node;
          const nextNode: AppNode = { ...node };
          if (change.dimensions) {
            nextNode.measured = {
              width: change.dimensions.width,
              height: change.dimensions.height,
            };
            if (change.setAttributes === true || change.setAttributes === 'width') {
              nextNode.width = change.dimensions.width;
            }
            if (change.setAttributes === true || change.setAttributes === 'height') {
              nextNode.height = change.dimensions.height;
            }
          }
          return nextNode;
        });
        break;
      }
    }
  }

  return nextNodes;
};

const applyPureEdgeChanges = (changes: GraphEdgeChange[], edges: AppEdge[]): AppEdge[] => {
  let nextEdges = [...edges];

  for (const change of changes) {
    switch (change.type) {
      case 'add': {
        if (nextEdges.some((edge) => edge.id === change.item.id)) break;
        if (change.index !== undefined && change.index >= 0 && change.index <= nextEdges.length) {
          nextEdges.splice(change.index, 0, change.item);
        } else {
          nextEdges.push(change.item);
        }
        break;
      }
      case 'remove': {
        nextEdges = nextEdges.filter((edge) => edge.id !== change.id);
        break;
      }
      case 'replace': {
        nextEdges = nextEdges.map((edge) => (edge.id === change.id ? change.item : edge));
        break;
      }
      case 'select': {
        nextEdges = nextEdges.map((edge) => (
          edge.id === change.id ? { ...edge, selected: change.selected } : edge
        ));
        break;
      }
    }
  }

  return nextEdges;
};

const validateConnectionForNodes = (nodes: AppNode[], connection: GraphConnection): string | null => {
  if (!connection.source || !connection.target) {
    return 'Connection requires both source and target nodes';
  }
  if (connection.source === connection.target) {
    return 'Self-loop connections are not allowed';
  }
  const sourceNode = nodes.find((node) => node.id === connection.source);
  if (!sourceNode) {
    return `Source node "${connection.source}" not found`;
  }
  const targetNode = nodes.find((node) => node.id === connection.target);
  if (!targetNode) {
    return `Target node "${connection.target}" not found`;
  }
  if (!isValidNodeOutputHandle(sourceNode, connection.sourceHandle)) {
    return `Invalid source handle "${String(connection.sourceHandle ?? '')}" for node "${connection.source}"`;
  }
  return null;
};

export const executeGraphCommand = (
  project: OpenFMVProject,
  command: GraphCommand
): CommandResult => {
  switch (command.type) {
    case 'graph.addNode': {
      const node = buildNodeFromPayload(command.payload);
      if (!node) {
        return { ok: false, error: 'Either node or nodeType is required to add a node' };
      }
      if (project.graphData.nodes.some((existing) => existing.id === node.id)) {
        return { ok: false, error: `Node "${node.id}" already exists` };
      }
      const nextNodes = [...project.graphData.nodes, node];
      return {
        ok: true,
        project: withSyncedGraph(project, nextNodes, project.graphData.edges),
      };
    }

    case 'graph.addNodeAndConnect': {
      const node = buildNodeFromPayload(command.payload);
      if (!node) {
        return { ok: false, error: 'Either node or nodeType is required to add a node' };
      }
      if (project.graphData.nodes.some((existing) => existing.id === node.id)) {
        return { ok: false, error: `Node "${node.id}" already exists` };
      }
      const nextNodes = [...project.graphData.nodes, node];
      const connectionError = validateConnectionForNodes(nextNodes, command.payload.connection);
      if (connectionError) {
        return { ok: false, error: connectionError };
      }
      const nextEdges = upsertTimelineOutputEdge(command.payload.connection, project.graphData.edges, nextNodes);
      return {
        ok: true,
        project: withSyncedGraph(project, nextNodes, nextEdges),
      };
    }

    case 'graph.updateNode': {
      const { nodeId, data, position } = command.payload;
      const existing = project.graphData.nodes.find((node) => node.id === nodeId);
      if (!existing) {
        return { ok: false, error: `Node "${nodeId}" not found` };
      }
      const nextData = data
        ? ({
            ...existing.data,
            ...data,
            type: existing.data.type,
            ...(data.timeline !== undefined
              ? { timeline: data.timeline ? ensureNodeTimeline(data.timeline) : undefined }
              : {}),
          } as NodeData)
        : existing.data;

      const nextNodes = project.graphData.nodes.map((node) => (
        node.id === nodeId
          ? {
              ...node,
              ...(position ? { position } : {}),
              data: nextData,
            }
          : node
      ));

      return {
        ok: true,
        project: withSyncedGraph(project, nextNodes, project.graphData.edges),
      };
    }

    case 'graph.removeNodes': {
      const removeSet = new Set(command.payload.nodeIds);
      if (removeSet.size === 0) {
        return { ok: true, project };
      }
      const nextNodes = project.graphData.nodes.filter((node) => !removeSet.has(node.id));
      if (nextNodes.length === project.graphData.nodes.length) {
        return { ok: false, error: 'No matching nodes found to remove' };
      }
      if (nextNodes.length === 0) {
        return { ok: false, error: 'Cannot remove all nodes from the project' };
      }
      const nextEdges = project.graphData.edges.filter(
        (edge) => !removeSet.has(edge.source) && !removeSet.has(edge.target)
      );
      return {
        ok: true,
        project: withSyncedGraph(project, nextNodes, nextEdges),
      };
    }

    case 'graph.moveNodes': {
      if (command.payload.moves.length === 0) {
        return { ok: true, project };
      }
      const moveMap = new Map(command.payload.moves.map((move) => [move.nodeId, move.position]));
      let didChange = false;
      const nextNodes = project.graphData.nodes.map((node) => {
        const nextPosition = moveMap.get(node.id);
        if (!nextPosition) return node;
        didChange = true;
        return { ...node, position: nextPosition };
      });
      if (!didChange) {
        return { ok: false, error: 'No matching nodes found to move' };
      }
      return {
        ok: true,
        project: {
          ...project,
          graphData: {
            ...project.graphData,
            nodes: nextNodes,
          },
        },
      };
    }

    case 'graph.applyNodeChanges': {
      if (command.payload.changes.length === 0) {
        return { ok: true, project };
      }
      const nextNodes = applyPureNodeChanges(command.payload.changes, project.graphData.nodes);
      if (nextNodes.length === 0) {
        return { ok: false, error: 'Cannot remove all nodes from the project' };
      }
      return {
        ok: true,
        project: withSyncedGraph(project, nextNodes, project.graphData.edges),
      };
    }

    case 'graph.connect': {
      const connectionError = validateConnectionForNodes(project.graphData.nodes, command.payload);
      if (connectionError) {
        return { ok: false, error: connectionError };
      }
      const nextEdges = upsertTimelineOutputEdge(command.payload, project.graphData.edges, project.graphData.nodes);
      return {
        ok: true,
        project: withSyncedGraph(project, project.graphData.nodes, nextEdges),
      };
    }

    case 'graph.disconnect': {
      const { edgeIds, source, sourceHandle } = command.payload;
      let nextEdges = project.graphData.edges;
      if (edgeIds && edgeIds.length > 0) {
        const removeSet = new Set(edgeIds);
        nextEdges = nextEdges.filter((edge) => !removeSet.has(edge.id));
      }
      if (source && sourceHandle) {
        nextEdges = removeTimelineOutputEdge(nextEdges, source, sourceHandle);
      } else if (source && sourceHandle === undefined) {
        nextEdges = nextEdges.filter((edge) => edge.source !== source);
      }
      return {
        ok: true,
        project: {
          ...project,
          graphData: {
            ...project.graphData,
            edges: nextEdges,
          },
        },
      };
    }

    case 'graph.applyEdgeChanges': {
      if (command.payload.changes.length === 0) {
        return { ok: true, project };
      }
      const nextEdges = applyPureEdgeChanges(command.payload.changes, project.graphData.edges);
      return {
        ok: true,
        project: withSyncedGraph(project, project.graphData.nodes, nextEdges),
      };
    }

    case 'graph.reconnectEdge': {
      const { edgeId, connection } = command.payload;
      const existing = project.graphData.edges.find((edge) => edge.id === edgeId);
      if (!existing) {
        return { ok: false, error: `Edge "${edgeId}" not found` };
      }
      const connectionError = validateConnectionForNodes(project.graphData.nodes, connection);
      if (connectionError) {
        return { ok: false, error: connectionError };
      }
      const withoutOld = project.graphData.edges.filter((edge) => edge.id !== edgeId);
      const nextEdges = upsertTimelineOutputEdge(connection, withoutOld, project.graphData.nodes);
      return {
        ok: true,
        project: withSyncedGraph(project, project.graphData.nodes, nextEdges),
      };
    }

    case 'graph.setGraph': {
      const nextNodes = command.payload.nodes.map(normalizeNode);
      if (nextNodes.length === 0) {
        return { ok: false, error: 'Graph must contain at least one node' };
      }
      return {
        ok: true,
        project: withSyncedGraph(project, nextNodes, command.payload.edges),
      };
    }
  }
};
