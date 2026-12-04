import type { AppEdge, AppNode } from '../schema';

export interface GraphConnection {
  id?: string;
  source: string | null | undefined;
  target: string | null | undefined;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  type?: string;
  animated?: boolean;
  data?: Record<string, unknown>;
}

const normalizeHandle = (handle: string | null | undefined) => handle ?? null;

export const createGraphEdgeId = (connection: Pick<GraphConnection, 'source' | 'sourceHandle' | 'target' | 'targetHandle'>) => {
  return `xy-edge__${connection.source ?? ''}${connection.sourceHandle ?? ''}-${connection.target ?? ''}${connection.targetHandle ?? ''}`;
};

export const hasNode = (nodes: AppNode[], id: string | null | undefined) => {
  return Boolean(id && nodes.some((node) => node.id === id));
};

export const hasSourceHandleEdge = (
  edges: AppEdge[],
  source: string | null | undefined,
  sourceHandle: string | null | undefined
) => {
  return edges.some((edge) => edge.source === source && normalizeHandle(edge.sourceHandle) === normalizeHandle(sourceHandle));
};

export const isValidGraphConnection = (connection: GraphConnection | AppEdge, edges: AppEdge[], nodes?: AppNode[]) => {
  if (!connection.source || !connection.target) return false;
  if (connection.source === connection.target) return false;
  if (nodes && (!hasNode(nodes, connection.source) || !hasNode(nodes, connection.target))) return false;
  return !hasSourceHandleEdge(edges, connection.source, connection.sourceHandle);
};

export const addGraphEdge = (connection: GraphConnection, edges: AppEdge[], nodes?: AppNode[]): AppEdge[] => {
  if (!isValidGraphConnection(connection, edges, nodes)) return edges;
  if (!connection.source || !connection.target) return edges;

  const baseId = connection.id || createGraphEdgeId(connection);
  let id = baseId;
  let suffix = 1;
  while (edges.some((edge) => edge.id === id)) {
    suffix += 1;
    id = `${baseId}-${suffix}`;
  }

  const nextEdge: AppEdge = {
    id,
    source: connection.source,
    target: connection.target,
    sourceHandle: connection.sourceHandle ?? null,
    targetHandle: connection.targetHandle ?? null,
    ...(connection.type !== undefined ? { type: connection.type } : {}),
    ...(connection.animated !== undefined ? { animated: connection.animated } : {}),
    ...(connection.data !== undefined ? { data: connection.data } : {}),
  };

  return [...edges, nextEdge];
};

export const filterEdgesForNodes = (edges: AppEdge[] | undefined, nodes: AppNode[]): AppEdge[] => {
  if (!Array.isArray(edges)) return [];
  const nodeIds = new Set(nodes.map((node) => node.id));
  return edges.filter((edge) => edge.source !== edge.target && nodeIds.has(edge.source) && nodeIds.has(edge.target));
};
