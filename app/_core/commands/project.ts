import type { OpenFMVProject, OpenFMVProjectMetadata } from '../schema';

export type CommandResult =
  | { ok: true; project: OpenFMVProject }
  | { ok: false; error: string };

export type ProjectMetaCommand =
  | { type: 'project.setTitle'; payload: { title: string } }
  | { type: 'project.updateMetadata'; payload: { patch: Partial<OpenFMVProjectMetadata> } }
  | { type: 'project.setEntryNode'; payload: { nodeId: string | null } };

export const executeProjectCommand = (
  project: OpenFMVProject,
  command: ProjectMetaCommand
): CommandResult => {
  switch (command.type) {
    case 'project.setTitle': {
      const title = command.payload.title.trim();
      if (!title) {
        return { ok: false, error: 'Project title cannot be empty' };
      }
      if (project.title === title) {
        return { ok: true, project };
      }
      return {
        ok: true,
        project: {
          ...project,
          title,
        },
      };
    }

    case 'project.updateMetadata': {
      const nextMetadata: OpenFMVProjectMetadata = {
        ...project.metadata,
        ...command.payload.patch,
      };
      if (nextMetadata.entryNodeId !== undefined) {
        const exists = project.graphData.nodes.some((node) => node.id === nextMetadata.entryNodeId);
        if (!exists) {
          return { ok: false, error: `Entry node "${nextMetadata.entryNodeId}" does not exist` };
        }
      }
      return {
        ok: true,
        project: {
          ...project,
          metadata: nextMetadata,
        },
      };
    }

    case 'project.setEntryNode': {
      const { nodeId } = command.payload;
      if (nodeId !== null) {
        const exists = project.graphData.nodes.some((node) => node.id === nodeId);
        if (!exists) {
          return { ok: false, error: `Entry node "${nodeId}" does not exist` };
        }
      }
      const nextMetadata: OpenFMVProjectMetadata = { ...project.metadata };
      if (nodeId === null) {
        delete nextMetadata.entryNodeId;
      } else {
        nextMetadata.entryNodeId = nodeId;
      }
      return {
        ok: true,
        project: {
          ...project,
          metadata: nextMetadata,
        },
      };
    }
  }
};
