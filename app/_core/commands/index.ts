import { isValidNodeOutputHandle } from '../rules/timelineOutputEdges';
import { OpenFMVProject, openFMVProjectSchema } from '../schema';
import { AssetCommand, executeAssetCommand } from './assets';
import { executeGraphCommand, GraphCommand } from './graph';
import { CommandResult, executeProjectCommand, ProjectMetaCommand } from './project';
import { executeTimelineCommand, TimelineCommand } from './timeline';

export type { CommandResult, ProjectMetaCommand } from './project';
export type { AssetCommand } from './assets';
export type { AddNodePayload, GraphCommand, GraphEdgeChange, GraphNodeChange } from './graph';
export type {
  SplitTimelineRetainSide,
  TimelineClipboardItem,
  TimelineCommand,
  TimelineKeyframeClipboardItem,
} from './timeline';

export type ProjectCommand =
  | ProjectMetaCommand
  | GraphCommand
  | TimelineCommand
  | AssetCommand;

const validateGraphInvariants = (project: OpenFMVProject): string | null => {
  const { nodes, edges } = project.graphData;
  const nodesById = new Map<string, (typeof nodes)[number]>();
  for (const node of nodes) {
    if (nodesById.has(node.id)) {
      return `Duplicate node id "${node.id}"`;
    }
    nodesById.set(node.id, node);
  }

  const seenSourceHandles = new Set<string>();
  for (const edge of edges) {
    if (edge.source === edge.target) {
      return `Self-loop edge "${edge.id}" is not allowed`;
    }
    const sourceNode = nodesById.get(edge.source);
    if (!sourceNode || !nodesById.has(edge.target)) {
      return `Edge "${edge.id}" references missing node`;
    }
    if (!isValidNodeOutputHandle(sourceNode, edge.sourceHandle)) {
      return `Edge "${edge.id}" references invalid output handle "${String(edge.sourceHandle ?? '')}"`;
    }
    const handleKey = `${edge.source}::${edge.sourceHandle ?? ''}`;
    if (seenSourceHandles.has(handleKey)) {
      return `Duplicate outgoing edge from handle "${handleKey}"`;
    }
    seenSourceHandles.add(handleKey);
  }

  return null;
};

export const executeCommand = (
  project: OpenFMVProject,
  command: ProjectCommand
): CommandResult => {
  let result: CommandResult;

  if (command.type.startsWith('project.')) {
    result = executeProjectCommand(project, command as ProjectMetaCommand);
  } else if (command.type.startsWith('graph.')) {
    result = executeGraphCommand(project, command as GraphCommand);
  } else if (command.type.startsWith('timeline.')) {
    result = executeTimelineCommand(project, command as TimelineCommand);
  } else if (command.type.startsWith('assets.')) {
    result = executeAssetCommand(project, command as AssetCommand);
  } else {
    return { ok: false, error: `Unknown command type "${(command as { type?: string }).type ?? ''}"` };
  }

  if (!result.ok) {
    return result;
  }

  const parsed = openFMVProjectSchema.safeParse(result.project);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: `Invalid project state: ${issue ? `${issue.path.join('.') || '(root)'}: ${issue.message}` : parsed.error.message}`,
    };
  }

  const invariantError = validateGraphInvariants(parsed.data);
  if (invariantError) {
    return { ok: false, error: invariantError };
  }

  return { ok: true, project: parsed.data };
};

export * from './project';
export * from './assets';
export * from './graph';
export * from './timeline';
