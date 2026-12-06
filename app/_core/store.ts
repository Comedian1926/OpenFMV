import { create, StoreApi, UseBoundStore } from 'zustand';

import { CommandResult, executeCommand, ProjectCommand } from './commands';
import {
  createProjectSnapshot,
  ensureGraphData,
  loadProject as loadLocalProject,
  saveProject as saveLocalProject,
} from './persistence';
import { filterEdgesForNodes } from './rules/graphRules';
import { syncTimelineOutputEdges } from './rules/timelineOutputEdges';
import { createEmptyProject, OpenFMVGraph, OpenFMVProject } from './schema';

export type EdgeCurveStyle = 'smoothstep' | 'bezier' | 'straight';
export type ProjectStoreStatus = 'idle' | 'loading' | 'ready' | 'saving' | 'error';

export interface DispatchOptions {
  source?: 'ui' | 'ai';
  recordHistory?: boolean;
  coalesceKey?: string;
  expectedWriteEpoch?: number;
}

export interface ProjectSaveOptions {
  projectDirectory?: string;
}

type MaybePromise<T> = T | Promise<T>;

export interface ProjectRepository {
  getProject: (id: string) => MaybePromise<OpenFMVProject | null>;
  saveProject: (project: OpenFMVProject) => MaybePromise<OpenFMVProject>;
}

export const MAX_HISTORY_LENGTH = 100;
export const DEFAULT_AUTOSAVE_DELAY_MS = 1200;

const cloneProject = (project: OpenFMVProject): OpenFMVProject => (
  JSON.parse(JSON.stringify(project)) as OpenFMVProject
);

const normalizeProjectForStore = (project: OpenFMVProject): OpenFMVProject => {
  const graph = ensureGraphData(project.graphData);
  const syncedEdges = syncTimelineOutputEdges(graph.nodes, filterEdgesForNodes(graph.edges, graph.nodes));
  return {
    ...project,
    graphData: {
      nodes: graph.nodes,
      edges: syncedEdges,
    },
  };
};

export const defaultProjectRepository: ProjectRepository = {
  getProject: (id) => loadLocalProject(id),
  saveProject: (project) => saveLocalProject(project),
};

export interface ProjectStoreState {
  project: OpenFMVProject | null;
  status: ProjectStoreStatus;
  error: string | null;
  past: OpenFMVProject[];
  future: OpenFMVProject[];
  dirty: boolean;
  revision: number;
  savedRevision: number;
  writeEpoch: number;
  readOnlyByAi: boolean;
  aiTurnCheckpoint: OpenFMVProject | null;

  selectedNodeId: string | null;
  autoSaveEnabled: boolean;
  edgeCurveStyle: EdgeCurveStyle;
  isAssetPickerOpen: boolean;
  targetNodeIdForAsset: string | null;

  dispatch: (command: ProjectCommand, options?: DispatchOptions) => CommandResult;
  loadProject: (projectId: string | null | undefined) => Promise<void>;
  loadProjectSnapshot: (project: OpenFMVProject | null) => void;
  saveNow: (options?: ProjectSaveOptions) => Promise<OpenFMVProject | null>;
  flushPendingChanges: () => Promise<OpenFMVProject | null>;
  resetSession: () => void;
  getGraphSnapshot: () => OpenFMVGraph;

  undo: () => boolean;
  redo: () => boolean;
  canUndo: () => boolean;
  canRedo: () => boolean;

  setReadOnlyByAi: (readOnly: boolean) => void;
  beginAiTurn: () => void;
  revertLastAiTurn: () => boolean;

  setSelectedNodeId: (id: string | null) => void;
  setAutoSaveEnabled: (enabled: boolean) => void;
  setEdgeCurveStyle: (style: EdgeCurveStyle) => void;
  setAssetPickerOpen: (isOpen: boolean) => void;
  setTargetNodeIdForAsset: (id: string | null) => void;
  resetUiState: () => void;
}

export const createProjectStore = (
  repository: ProjectRepository = defaultProjectRepository,
  options: { autoSaveDelayMs?: number } = {}
): UseBoundStore<StoreApi<ProjectStoreState>> => {
  const autoSaveDelayMs = options.autoSaveDelayMs ?? DEFAULT_AUTOSAVE_DELAY_MS;
  let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastCoalesceKey: string | null = null;

  const clearAutoSaveTimer = () => {
    if (autoSaveTimer !== null) {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = null;
    }
  };

  return create<ProjectStoreState>()((set, get) => {
    let projectSession = 0;
    const pendingSaves = new Map<string, {
      session: number;
      revision: number;
      directory?: string;
      promise: Promise<OpenFMVProject>;
    }>();

    const scheduleAutoSave = () => {
      clearAutoSaveTimer();
      if (!get().autoSaveEnabled) return;
      autoSaveTimer = setTimeout(() => {
        autoSaveTimer = null;
        const current = get();
        if (current.dirty && current.project && current.status !== 'saving' && current.status !== 'loading') {
          void current.saveNow().catch(() => {});
        }
      }, autoSaveDelayMs);
    };

    return {
      project: null,
      status: 'idle',
      error: null,
      past: [],
      future: [],
      dirty: false,
      revision: 0,
      savedRevision: 0,
      writeEpoch: 0,
      readOnlyByAi: false,
      aiTurnCheckpoint: null,

      selectedNodeId: null,
      autoSaveEnabled: true,
      edgeCurveStyle: 'bezier',
      isAssetPickerOpen: false,
      targetNodeIdForAsset: null,

      dispatch: (command, dispatchOptions = {}) => {
        const state = get();
        if (!state.project) {
          return { ok: false, error: 'No active project loaded' };
        }
        if (state.status === 'loading') {
          return { ok: false, error: 'Project is being loaded' };
        }
        const source = dispatchOptions.source ?? 'ui';
        if (state.readOnlyByAi && source !== 'ai') {
          return { ok: false, error: 'Project is read-only while AI is running' };
        }
        if (
          dispatchOptions.expectedWriteEpoch !== undefined &&
          state.writeEpoch !== dispatchOptions.expectedWriteEpoch
        ) {
          return {
            ok: false,
            error: `Write epoch mismatch: expected ${dispatchOptions.expectedWriteEpoch}, current is ${state.writeEpoch}`,
          };
        }

        const result = executeCommand(state.project, command);
        if (!result.ok) {
          return result;
        }
        if (result.project === state.project) {
          return { ok: true, project: state.project };
        }

        const shouldRecordHistory = dispatchOptions.recordHistory !== false;
        const coalesceKey = dispatchOptions.coalesceKey ?? null;
        let nextPast = state.past;
        let nextFuture = state.future;

        if (shouldRecordHistory) {
          const shouldCoalesce = Boolean(coalesceKey && coalesceKey === lastCoalesceKey && state.past.length > 0);
          if (!shouldCoalesce) {
            nextPast = [...state.past, cloneProject(state.project)];
            if (nextPast.length > MAX_HISTORY_LENGTH) {
              nextPast = nextPast.slice(nextPast.length - MAX_HISTORY_LENGTH);
            }
          }
          nextFuture = [];
          lastCoalesceKey = coalesceKey;
        } else {
          lastCoalesceKey = null;
        }

        set({
          project: result.project,
          past: nextPast,
          future: nextFuture,
          revision: state.revision + 1,
          writeEpoch: state.writeEpoch + 1,
          dirty: true,
          error: null,
        });

        scheduleAutoSave();
        return { ok: true, project: result.project };
      },

      loadProject: async (projectId) => {
        if (!projectId) {
          const current = get();
          if (current.status !== 'idle' && current.status !== 'error') return;
          projectSession += 1;
          clearAutoSaveTimer();
          lastCoalesceKey = null;
          set((state) => ({
            project: normalizeProjectForStore(createEmptyProject('Untitled project')),
            status: 'ready',
            error: null,
            past: [],
            future: [],
            revision: 0,
            savedRevision: 0,
            writeEpoch: state.writeEpoch + 1,
            dirty: false,
            readOnlyByAi: false,
            aiTurnCheckpoint: null,
          }));
          return;
        }

        const current = get();
        if (current.project?.id === projectId && (current.status === 'ready' || current.status === 'saving')) {
          return;
        }

        if (current.dirty && current.status !== 'loading') {
          void current.flushPendingChanges().catch((error) => console.error('Failed to save previous project', error));
        }
        const session = ++projectSession;
        clearAutoSaveTimer();
        lastCoalesceKey = null;
        set({ status: 'loading', error: null });
        try {
          const pending = pendingSaves.get(projectId);
          if (pending) await pending.promise;
          if (projectSession !== session) return;
          const loaded = await repository.getProject(projectId);
          if (projectSession !== session) return;
          set((state) => ({
            project: loaded ? normalizeProjectForStore(loaded) : null,
            status: 'ready',
            error: null,
            past: [],
            future: [],
            revision: 0,
            savedRevision: 0,
            writeEpoch: state.writeEpoch + 1,
            dirty: false,
            readOnlyByAi: false,
            aiTurnCheckpoint: null,
          }));
        } catch (error) {
          if (projectSession !== session) return;
          set({
            status: 'error',
            error: error instanceof Error ? error.message : 'Failed to load project',
          });
        }
      },

      loadProjectSnapshot: (project) => {
        projectSession += 1;
        clearAutoSaveTimer();
        lastCoalesceKey = null;
        set((state) => ({
          project: project ? normalizeProjectForStore(project) : null,
          status: project ? 'ready' : 'idle',
          error: null,
          past: [],
          future: [],
          revision: 0,
          savedRevision: 0,
          writeEpoch: state.writeEpoch + 1,
          dirty: false,
          readOnlyByAi: false,
          aiTurnCheckpoint: null,
        }));
      },

      saveNow: async (saveOptions) => {
        const current = get();
        const project = current.project;
        if (!project || current.status === 'loading') return null;

        const session = projectSession;
        const revision = current.revision;
        const directory = saveOptions?.projectDirectory;
        const previousSave = pendingSaves.get(project.id);
        if (previousSave?.session === session && previousSave.revision === revision && previousSave.directory === directory) {
          return previousSave.promise;
        }

        clearAutoSaveTimer();
        const isLatestSave = () => pendingSaves.get(project.id)?.promise === promise;
        const promise: Promise<OpenFMVProject> = Promise.resolve(previousSave?.promise).catch(() => undefined).then(async (previous) => {
          try {
            const latestFromDisk = project.id ? await repository.getProject(project.id) : null;
            const snapshot = createProjectSnapshot(
              latestFromDisk ?? project,
              project.title,
              project.graphData.nodes,
              project.graphData.edges,
              project.assets.length > 0 ? project.assets : (latestFromDisk?.assets ?? [])
            );
            const targetDirectory = directory ?? previous?.metadata.projectDirectory;
            const savedProject = normalizeProjectForStore(await repository.saveProject({
              ...snapshot,
              metadata: {
                ...snapshot.metadata,
                ...project.metadata,
                ...(targetDirectory ? { projectDirectory: targetDirectory } : {}),
              },
            }));
            if (isLatestSave() && projectSession === session) {
              const dirty = get().revision !== revision;
              set({
                ...(dirty ? {} : { project: savedProject }),
                status: 'ready',
                error: null,
                savedRevision: revision,
                dirty,
              });
              if (dirty && autoSaveTimer === null) scheduleAutoSave();
            }
            return savedProject;
          } catch (error) {
            if (isLatestSave() && projectSession === session) {
              set({
                status: 'error',
                error: error instanceof Error ? error.message : 'Failed to save project',
              });
            }
            throw error;
          } finally {
            if (isLatestSave()) pendingSaves.delete(project.id);
          }
        });
        pendingSaves.set(project.id, { session, revision, directory, promise });
        set({ status: 'saving', error: null });
        return promise;
      },

      flushPendingChanges: async () => {
        clearAutoSaveTimer();
        const current = get();
        if (!current.dirty || !current.project) return current.project;
        return current.saveNow();
      },

      resetSession: () => {
        projectSession += 1;
        clearAutoSaveTimer();
        lastCoalesceKey = null;
        set({
          project: null,
          status: 'idle',
          error: null,
          past: [],
          future: [],
          dirty: false,
          revision: 0,
          savedRevision: 0,
          writeEpoch: 0,
          readOnlyByAi: false,
          aiTurnCheckpoint: null,
          selectedNodeId: null,
          isAssetPickerOpen: false,
          targetNodeIdForAsset: null,
        });
      },

      getGraphSnapshot: () => {
        const current = get();
        if (!current.project) return ensureGraphData(null);
        return JSON.parse(JSON.stringify(current.project.graphData)) as OpenFMVGraph;
      },

      undo: () => {
        const state = get();
        if (!state.project || state.status === 'loading' || state.readOnlyByAi || state.past.length === 0) return false;
        const previous = state.past[state.past.length - 1];
        const nextPast = state.past.slice(0, -1);
        const nextFuture = [cloneProject(state.project), ...state.future].slice(0, MAX_HISTORY_LENGTH);
        lastCoalesceKey = null;
        set({
          project: cloneProject(previous),
          past: nextPast,
          future: nextFuture,
          revision: state.revision + 1,
          writeEpoch: state.writeEpoch + 1,
          dirty: true,
          error: null,
        });
        scheduleAutoSave();
        return true;
      },

      redo: () => {
        const state = get();
        if (!state.project || state.status === 'loading' || state.readOnlyByAi || state.future.length === 0) return false;
        const next = state.future[0];
        const nextFuture = state.future.slice(1);
        const nextPast = [...state.past, cloneProject(state.project)].slice(-MAX_HISTORY_LENGTH);
        lastCoalesceKey = null;
        set({
          project: cloneProject(next),
          past: nextPast,
          future: nextFuture,
          revision: state.revision + 1,
          writeEpoch: state.writeEpoch + 1,
          dirty: true,
          error: null,
        });
        scheduleAutoSave();
        return true;
      },

      canUndo: () => {
        const state = get();
        return Boolean(state.project && !state.readOnlyByAi && state.past.length > 0);
      },

      canRedo: () => {
        const state = get();
        return Boolean(state.project && !state.readOnlyByAi && state.future.length > 0);
      },

      setReadOnlyByAi: (readOnly) => set({ readOnlyByAi: readOnly }),

      beginAiTurn: () => {
        const state = get();
        lastCoalesceKey = null;
        set({
          readOnlyByAi: true,
          aiTurnCheckpoint: state.project ? cloneProject(state.project) : null,
        });
      },

      revertLastAiTurn: () => {
        const state = get();
        if (!state.aiTurnCheckpoint) return false;
        const checkpoint = cloneProject(state.aiTurnCheckpoint);
        const nextPast = state.project
          ? [...state.past, cloneProject(state.project)].slice(-MAX_HISTORY_LENGTH)
          : state.past;
        lastCoalesceKey = null;
        set({
          project: checkpoint,
          past: nextPast,
          future: [],
          readOnlyByAi: false,
          aiTurnCheckpoint: null,
          revision: state.revision + 1,
          writeEpoch: state.writeEpoch + 1,
          dirty: true,
          error: null,
        });
        scheduleAutoSave();
        return true;
      },

      setSelectedNodeId: (id) => set({ selectedNodeId: id }),
      setAutoSaveEnabled: (enabled) => {
        if (!enabled) clearAutoSaveTimer();
        set({ autoSaveEnabled: enabled });
      },
      setEdgeCurveStyle: (style) => set({ edgeCurveStyle: style }),
      setAssetPickerOpen: (isOpen) => set({ isAssetPickerOpen: isOpen }),
      setTargetNodeIdForAsset: (id) => set({ targetNodeIdForAsset: id }),
      resetUiState: () => set({
        selectedNodeId: null,
        isAssetPickerOpen: false,
        targetNodeIdForAsset: null,
      }),
    };
  });
};

export const useProjectStore = createProjectStore(defaultProjectRepository);
