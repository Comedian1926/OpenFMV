import { classifyAssetSource, isProjectAssetSourceKind } from '../_utils/assetPaths';
import { saveBrowserAssetFile } from '../_utils/browserAssets';
import { getEntryNodeId } from '../_utils/graphRuntime';
import { resolveMediaSrc } from '../_utils/mediaSrc';
import { decodeTextBuffer } from '../_utils/textEncoding';
import { OPENFMV_PROJECT_SCHEMA_VERSION } from './rules/constants';
import {
  AppEdge,
  AppNode,
  createDefaultGraphData,
  createEmptyProject,
  createTimelineId,
  OpenFMVAsset,
  OpenFMVGraph,
  OpenFMVProject,
  parseOpenFMVProject,
  UNSUPPORTED_PROJECT_VERSION_MESSAGE,
  UnsupportedProjectVersionError,
} from './schema';

export const PROJECTS_STORAGE_KEY = 'openfmv-projects-v2';
const VIDEO_POSTER_MAX_WIDTH = 360;

const prewarmedProjectsCache = new Map<string, { updatedAt: string; resolved: OpenFMVProject }>();

const cloneProject = (project: OpenFMVProject): OpenFMVProject => (
  JSON.parse(JSON.stringify(project)) as OpenFMVProject
);

export const clearPrewarmedProjectsCache = () => {
  prewarmedProjectsCache.clear();
};

export type OpenProjectResult =
  | { status: 'ok'; project: OpenFMVProject }
  | { status: 'canceled' }
  | { status: 'unsupported_version'; message: string }
  | { status: 'invalid_file'; message: string };

const now = () => new Date().toISOString();

export const defaultGraphData = (): OpenFMVGraph => createDefaultGraphData();

const isSupportedNode = (node: AppNode | null | undefined): node is AppNode => (
  node?.type === 'start' || node?.type === 'scene' || node?.type === 'end'
);

export const ensureGraphData = (graphData?: Partial<OpenFMVGraph> | null): OpenFMVGraph => {
  const fallback = defaultGraphData();
  const sourceNodes = Array.isArray(graphData?.nodes) ? graphData.nodes.filter(isSupportedNode) : [];
  const nodes = sourceNodes.length > 0 ? sourceNodes : fallback.nodes;
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = Array.isArray(graphData?.edges)
    ? graphData.edges.filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target) && edge.source !== edge.target)
    : fallback.edges;

  return { nodes, edges };
};

const assetTypeFromPath = (value: string): OpenFMVAsset['type'] => {
  const lower = value.split('?')[0].split('#')[0].toLowerCase();
  if (/\.(mp4|webm|mov|mkv)$/.test(lower)) return 'video';
  if (/\.(png|jpg|jpeg|gif|webp|bmp)$/.test(lower)) return 'image';
  if (/\.(mp3|wav|ogg|m4a|aac|flac)$/.test(lower)) return 'audio';
  return 'text';
};

const nameFromPath = (value: string, fallback: string) => {
  try {
    const pathname = value.startsWith('file:') ? new URL(value).pathname : value;
    const normalized = decodeURIComponent(pathname.replace(/\\/g, '/'));
    return normalized.split('/').filter(Boolean).pop() || fallback;
  } catch {
    return fallback;
  }
};

export const collectProjectAssetsFromGraph = (
  graphData: OpenFMVGraph,
  existingAssets: OpenFMVAsset[] = []
): OpenFMVAsset[] => {
  const assetsByPath = new Map<string, OpenFMVAsset>();
  for (const asset of existingAssets) {
    const key = asset.relativePath || asset.path;
    if (key) assetsByPath.set(key, asset);
  }

  const addAsset = (value: unknown, label: string) => {
    const sourceKind = classifyAssetSource(value);
    if (typeof value !== 'string' || !isProjectAssetSourceKind(sourceKind)) return;
    if (assetsByPath.has(value)) return;
    assetsByPath.set(value, {
      id: createTimelineId(),
      type: assetTypeFromPath(value),
      name: nameFromPath(value, label),
      path: value,
      relativePath: value,
      importedAt: now(),
      metadata: {},
    });
  };

  for (const node of graphData.nodes || []) {
    const tracks = Array.isArray(node.data.timeline?.tracks) ? node.data.timeline.tracks : [];
    for (const track of tracks) {
      const clips = Array.isArray(track.clips) ? track.clips : [];
      for (const clip of clips) {
        if (clip.type === 'button') {
          addAsset(clip.style?.backgroundImageSrc, `${node.id}-button-background`);
        } else {
          addAsset(clip.src, `${node.id}-timeline-media`);
          addAsset(clip.poster, `${node.id}-timeline-poster`);
        }
      }
    }
    const takes = (node.data.timeline as { takes?: Array<{ src?: unknown; poster?: unknown }> } | undefined)?.takes;
    if (Array.isArray(takes)) {
      for (const take of takes) {
        addAsset(take?.src, `${node.id}-timeline-take`);
        addAsset(take?.poster, `${node.id}-timeline-take-poster`);
      }
    }
  }

  return Array.from(assetsByPath.values());
};

export const createProjectSnapshot = (
  project: OpenFMVProject | null,
  title: string,
  nodes: AppNode[],
  edges: AppEdge[],
  existingAssets: OpenFMVAsset[] = []
): OpenFMVProject => {
  const timestamp = now();
  const graphData = ensureGraphData({ nodes, edges });
  const baseProject: OpenFMVProject = project ?? {
    schemaVersion: OPENFMV_PROJECT_SCHEMA_VERSION,
    id: createTimelineId(),
    title,
    graphData,
    assets: [],
    metadata: {},
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const coverImage = graphData.nodes
    .map((node) => {
      const tracks = Array.isArray(node.data.timeline?.tracks) ? node.data.timeline.tracks : [];
      for (const track of tracks) {
        const clips = Array.isArray(track.clips) ? track.clips : [];
        const mediaClip = clips.find((clip) => clip.type === 'image' || clip.type === 'video');
        if (mediaClip && mediaClip.type !== 'button') {
          if (typeof mediaClip.poster === 'string' && mediaClip.poster) return mediaClip.poster;
          if (mediaClip.type === 'image' && typeof mediaClip.src === 'string' && mediaClip.src) return mediaClip.src;
        }
      }
      return undefined;
    })
    .find((value): value is string => typeof value === 'string' && value.length > 0);

  return {
    ...baseProject,
    schemaVersion: OPENFMV_PROJECT_SCHEMA_VERSION,
    title,
    graphData,
    assets: collectProjectAssetsFromGraph(graphData, existingAssets.length > 0 ? existingAssets : baseProject.assets),
    metadata: {
      ...baseProject.metadata,
      coverImage: coverImage || baseProject.metadata.coverImage,
      entryNodeId: getEntryNodeId(graphData, baseProject.metadata.entryNodeId) ?? undefined,
    },
  };
};

export const isStorageQuotaError = (error: unknown) => {
  return error instanceof DOMException && (
    error.name === 'QuotaExceededError' ||
    error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    error.code === 22 ||
    error.code === 1014
  );
};

const readRawProjects = (): OpenFMVProject[] => {
  if (typeof window === 'undefined') return [];
  const raw = window.localStorage.getItem(PROJECTS_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: OpenFMVProject[] = [];
    for (const item of parsed) {
      try {
        valid.push(parseOpenFMVProject(item));
      } catch {
        continue;
      }
    }
    return valid;
  } catch {
    return [];
  }
};

const writeRawProjects = (projects: OpenFMVProject[]) => {
  clearPrewarmedProjectsCache();
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(projects));
};

const isRelativeAssetPath = (value: unknown) => {
  return classifyAssetSource(value) === 'projectAsset';
};

const toFileUrl = (absolutePath: string) => {
  return encodeURI(`file:///${absolutePath.replace(/\\/g, '/')}`)
    .replace(/#/g, '%23')
    .replace(/\?/g, '%3F');
};

const resolveProjectAssetValueForEditor = (projectDirectory: string, value: unknown) => {
  return isRelativeAssetPath(value) ? toFileUrl(`${projectDirectory}\\${String(value)}`) : value;
};

const resolveProjectAssetMetadataForEditor = (
  projectDirectory: string,
  metadata: OpenFMVAsset['metadata']
): OpenFMVAsset['metadata'] => {
  if (!metadata) return metadata;
  const nextMetadata = { ...metadata };
  for (const key of ['poster', 'thumbnail'] as const) {
    const value = nextMetadata[key];
    if (isRelativeAssetPath(value)) nextMetadata[key] = resolveProjectAssetValueForEditor(projectDirectory, value);
  }
  return nextMetadata;
};

export const resolveProjectForEditor = (project: OpenFMVProject): OpenFMVProject => {
  const projectDirectory = project.metadata?.projectDirectory;
  if (!projectDirectory) return project;

  const graphData = ensureGraphData(JSON.parse(JSON.stringify(project.graphData)) as OpenFMVGraph);
  const assets = (project.assets || []).map((asset) => ({
    ...asset,
    path: resolveProjectAssetValueForEditor(projectDirectory, asset.path) as string,
    relativePath: resolveProjectAssetValueForEditor(projectDirectory, asset.relativePath) as string,
    metadata: resolveProjectAssetMetadataForEditor(projectDirectory, asset.metadata),
  }));

  for (const node of graphData.nodes) {
    const tracks = Array.isArray(node.data.timeline?.tracks) ? node.data.timeline.tracks : [];
    for (const track of tracks) {
      const clips = Array.isArray(track.clips) ? track.clips : [];
      for (const clip of clips) {
        if (clip.type === 'button') {
          if (clip.style && clip.style.backgroundImageSrc !== undefined) {
            clip.style.backgroundImageSrc = resolveProjectAssetValueForEditor(
              projectDirectory,
              clip.style.backgroundImageSrc
            ) as string;
          }
        } else {
          clip.src = resolveProjectAssetValueForEditor(projectDirectory, clip.src) as string;
          if (clip.poster !== undefined) {
            clip.poster = resolveProjectAssetValueForEditor(projectDirectory, clip.poster) as string;
          }
        }
      }
    }
    const takes = (node.data.timeline as { takes?: Array<{ src?: unknown; poster?: unknown }> } | undefined)?.takes;
    if (Array.isArray(takes)) {
      for (const take of takes) {
        if (!take || typeof take !== 'object') continue;
        if (take.src !== undefined) {
          take.src = resolveProjectAssetValueForEditor(projectDirectory, take.src);
        }
        if (take.poster !== undefined) {
          take.poster = resolveProjectAssetValueForEditor(projectDirectory, take.poster);
        }
      }
    }
  }

  const metadata = isRelativeAssetPath(project.metadata?.coverImage)
    ? {
        ...project.metadata,
        coverImage: resolveProjectAssetValueForEditor(projectDirectory, project.metadata.coverImage) as string,
      }
    : project.metadata;

  return {
    ...project,
    assets,
    graphData,
    metadata,
  };
};

export const listProjects = (): OpenFMVProject[] => {
  return readRawProjects().sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
};

export const prewarmProjectForEditor = (id: string | null | undefined): OpenFMVProject | null => {
  if (!id) return null;
  const project = listProjects().find((item) => item.id === id) ?? null;
  if (!project) {
    prewarmedProjectsCache.delete(id);
    return null;
  }
  const cached = prewarmedProjectsCache.get(id);
  if (cached && cached.updatedAt === project.updatedAt) {
    return cloneProject(cached.resolved);
  }
  const resolved = resolveProjectForEditor(project);
  prewarmedProjectsCache.set(id, {
    updatedAt: project.updatedAt,
    resolved: cloneProject(resolved),
  });
  return cloneProject(resolved);
};

export const loadProject = (id: string | null | undefined): OpenFMVProject | null => {
  if (!id) return null;
  const cached = prewarmedProjectsCache.get(id);
  if (cached) {
    return cloneProject(cached.resolved);
  }
  const project = listProjects().find((item) => item.id === id) ?? null;
  return project ? resolveProjectForEditor(project) : null;
};

export const importProjectJsonString = (json: string): OpenFMVProject => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new SyntaxError('Invalid project JSON');
  }
  return parseOpenFMVProject(parsed);
};

export const registerProject = (project: OpenFMVProject): OpenFMVProject => {
  const validated = parseOpenFMVProject(project);
  const normalizedProject: OpenFMVProject = {
    ...validated,
    graphData: ensureGraphData(validated.graphData),
  };
  const projects = listProjects();
  const existingIndex = projects.findIndex((item) => item.id === normalizedProject.id);
  const nextProjects = existingIndex >= 0
    ? projects.map((item) => (item.id === normalizedProject.id ? normalizedProject : item))
    : [normalizedProject, ...projects];
  writeRawProjects(nextProjects);
  return resolveProjectForEditor(normalizedProject);
};

export const openProjectFromDiskOrFile = async (file?: File): Promise<OpenProjectResult> => {
  if (file) {
    try {
      const content = await file.text();
      const parsed = importProjectJsonString(content);
      const registered = registerProject(parsed);
      return { status: 'ok', project: registered };
    } catch (error) {
      if (error instanceof UnsupportedProjectVersionError) {
        return { status: 'unsupported_version', message: error.message };
      }
      return {
        status: 'invalid_file',
        message: error instanceof Error ? error.message : 'Invalid project file',
      };
    }
  }

  if (typeof window === 'undefined' || !window.openfmv?.openProject) {
    return { status: 'canceled' };
  }

  const result = await window.openfmv.openProject();
  if (result.status === 'canceled') return { status: 'canceled' };
  if (result.status === 'unsupported_version') {
    return { status: 'unsupported_version', message: UNSUPPORTED_PROJECT_VERSION_MESSAGE };
  }
  if (result.status === 'invalid_file') {
    return { status: 'invalid_file', message: result.message || 'Invalid project file' };
  }

  try {
    const registered = registerProject(result.project);
    return { status: 'ok', project: registered };
  } catch (error) {
    if (error instanceof UnsupportedProjectVersionError) {
      return { status: 'unsupported_version', message: error.message };
    }
    return {
      status: 'invalid_file',
      message: error instanceof Error ? error.message : 'Invalid project file',
    };
  }
};

export const saveProject = async (project: OpenFMVProject, sourceDirectory?: string): Promise<OpenFMVProject> => {
  const validated = parseOpenFMVProject(project);
  const nextProject: OpenFMVProject = {
    ...validated,
    graphData: ensureGraphData(validated.graphData),
    updatedAt: now(),
  };

  if (typeof window !== 'undefined' && window.openfmv?.saveProject) {
    const savedProject = parseOpenFMVProject(await window.openfmv.saveProject(nextProject, sourceDirectory));
    const projects = listProjects();
    const existingIndex = projects.findIndex((item) => item.id === savedProject.id);
    const nextProjects = existingIndex >= 0
      ? projects.map((item) => (item.id === savedProject.id ? savedProject : item))
      : [savedProject, ...projects];
    writeRawProjects(nextProjects);
    return resolveProjectForEditor(savedProject);
  }

  const projects = listProjects();
  const existingIndex = projects.findIndex((item) => item.id === nextProject.id);
  const nextProjects = existingIndex >= 0
    ? projects.map((item) => (item.id === nextProject.id ? nextProject : item))
    : [nextProject, ...projects];
  writeRawProjects(nextProjects);
  return nextProject;
};

export const deleteProject = (id: string) => {
  writeRawProjects(listProjects().filter((project) => project.id !== id));
};

export const duplicateProject = async (id: string, newTitle?: string): Promise<OpenFMVProject | null> => {
  const source = listProjects().find((project) => project.id === id);
  if (!source) return null;
  const timestamp = now();
  const cloned = JSON.parse(JSON.stringify(source)) as OpenFMVProject;
  const copy: OpenFMVProject = {
    ...cloned,
    id: createTimelineId(),
    title: newTitle?.trim() || `${source.title} (Copy)`,
    metadata: {
      ...cloned.metadata,
      projectDirectory: undefined,
      projectPath: undefined,
    },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  return saveProject(copy, source.metadata.projectDirectory);
};

export const createAndSaveProject = async (title = 'Untitled Project'): Promise<OpenFMVProject> => {
  const project = createEmptyProject(title.trim() || 'Untitled Project');
  return saveProject(project);
};

export const exportProjectJson = (project: OpenFMVProject) => {
  const exportableProject: OpenFMVProject = {
    schemaVersion: OPENFMV_PROJECT_SCHEMA_VERSION,
    id: project.id,
    title: project.title,
    graphData: ensureGraphData(project.graphData),
    assets: project.assets || [],
    metadata: { ...project.metadata },
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
  const blob = new Blob([JSON.stringify(exportableProject, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const fileName = `${project.title.replace(/[\\/:*?"<>|]+/g, '-') || 'OpenFMVProject'}.openfmv.json`;
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  return fileName;
};

const readAsDataUrl = (file: File) => {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read local file'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read local file'));
    reader.readAsDataURL(file);
  });
};

const getAssetTypeFromFile = (file: File): OpenFMVAsset['type'] => {
  const lowerName = file.name.toLowerCase();
  if (file.type.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/.test(lowerName)) return 'video';
  if (file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/.test(lowerName)) return 'image';
  if (file.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac)$/.test(lowerName)) return 'audio';
  return 'text';
};

const roundAssetMetadataNumber = (value: number) => Math.round(value * 1000) / 1000;

const getVideoPosterSeekTimes = (duration: number) => {
  const fallbackTimes = [0.2, 0.8, 1.6, 2.8];
  const durationTimes = Number.isFinite(duration) && duration > 0
    ? [duration * 0.08, duration * 0.16, duration * 0.28]
    : [];

  return [...fallbackTimes, ...durationTimes]
    .map((time) => Math.max(0, Number(time) || 0))
    .filter((time) => !Number.isFinite(duration) || duration <= 0 || time < Math.max(0.05, duration - 0.05))
    .map((time) => roundAssetMetadataNumber(time))
    .filter((time, index, times) => times.indexOf(time) === index)
    .slice(0, 5);
};

const seekVideo = (video: HTMLVideoElement, time: number) => {
  return new Promise<boolean>((resolve) => {
    if (typeof video.addEventListener !== 'function' || typeof video.removeEventListener !== 'function') {
      try {
        video.currentTime = time;
        resolve(video.readyState >= 2);
      } catch {
        resolve(false);
      }
      return;
    }

    let finished = false;
    const cleanup = () => {
      window.clearTimeout(timeoutId);
      video.removeEventListener('seeked', handleSeeked);
      video.removeEventListener('error', handleError);
    };
    const finish = (value: boolean) => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(value);
    };
    const handleSeeked = () => finish(true);
    const handleError = () => finish(false);
    const timeoutId = window.setTimeout(() => finish(video.readyState >= 2), 1200);

    video.addEventListener('seeked', handleSeeked, { once: true });
    video.addEventListener('error', handleError, { once: true });

    try {
      video.currentTime = time;
    } catch {
      finish(false);
    }
  });
};

const captureVideoPosterFrame = (video: HTMLVideoElement) => {
  if (typeof document === 'undefined') return null;
  if (!video.videoWidth || !video.videoHeight) return null;

  const canvas = document.createElement('canvas');
  const scale = Math.min(1, VIDEO_POSTER_MAX_WIDTH / video.videoWidth);
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));

  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;

  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const step = Math.max(4, Math.floor(pixels.length / 2400) * 4);
  let luminanceTotal = 0;
  let sampleCount = 0;
  for (let index = 0; index < pixels.length; index += step) {
    luminanceTotal += (pixels[index] * 0.2126) + (pixels[index + 1] * 0.7152) + (pixels[index + 2] * 0.0722);
    sampleCount += 1;
  }

  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.72),
    luminance: sampleCount > 0 ? luminanceTotal / sampleCount : 0,
  };
};

const readVideoPoster = async (video: HTMLVideoElement) => {
  const duration = Number(video.duration);
  let bestFrame: { dataUrl: string; luminance: number } | null = null;

  for (const time of getVideoPosterSeekTimes(duration)) {
    const canCapture = await seekVideo(video, time);
    if (!canCapture) continue;
    const frame = captureVideoPosterFrame(video);
    if (!frame) continue;
    if (!bestFrame || frame.luminance > bestFrame.luminance) bestFrame = frame;
    if (frame.luminance >= 18) break;
  }

  return bestFrame?.dataUrl;
};

const readMediaElementMetadata = (src: string, type: 'video' | 'audio') => {
  if (typeof document === 'undefined' || typeof window === 'undefined') return Promise.resolve({});

  return new Promise<Record<string, unknown>>((resolve) => {
    const element = document.createElement(type);
    let finished = false;
    const timeoutId = window.setTimeout(() => finish(), 5000);

    const finish = (metadata: Record<string, unknown> = {}) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeoutId);
      element.removeAttribute('src');
      element.load();
      resolve(metadata);
    };

    element.preload = 'metadata';
    element.onloadedmetadata = () => {
      const metadata: Record<string, unknown> = {};
      if (Number.isFinite(element.duration) && element.duration > 0) {
        metadata.duration = roundAssetMetadataNumber(element.duration);
      }
      if (type === 'video') {
        const video = element as HTMLVideoElement;
        if (Number.isFinite(video.videoWidth) && video.videoWidth > 0) metadata.width = video.videoWidth;
        if (Number.isFinite(video.videoHeight) && video.videoHeight > 0) metadata.height = video.videoHeight;
        void readVideoPoster(video)
          .then((poster) => finish(poster ? { ...metadata, poster, thumbnail: poster } : metadata))
          .catch(() => finish(metadata));
        return;
      }
      finish(metadata);
    };
    element.onerror = () => finish();
    element.src = src;
    element.load();
  });
};

const readImageSourceMetadata = (src: string) => {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return Promise.resolve({});

  return new Promise<Record<string, unknown>>((resolve) => {
    const image = new Image();
    let finished = false;
    const timeoutId = window.setTimeout(() => finish(), 5000);

    const finish = (metadata: Record<string, unknown> = {}) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeoutId);
      image.onload = null;
      image.onerror = null;
      resolve(metadata);
    };

    image.onload = () => {
      const metadata: Record<string, unknown> = {};
      if (Number.isFinite(image.naturalWidth) && image.naturalWidth > 0) metadata.width = image.naturalWidth;
      if (Number.isFinite(image.naturalHeight) && image.naturalHeight > 0) metadata.height = image.naturalHeight;
      finish(metadata);
    };
    image.onerror = () => finish();
    image.src = src;
  });
};

const readAssetSourceMetadata = (src: string, type: OpenFMVAsset['type']) => {
  if (type === 'video' || type === 'audio') return readMediaElementMetadata(src, type);
  if (type === 'image') return readImageSourceMetadata(src);
  return Promise.resolve({});
};

export const readBrowserAssetMetadata = async (file: File): Promise<Record<string, unknown>> => {
  const type = getAssetTypeFromFile(file);
  if (type === 'text' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return {};

  const objectUrl = URL.createObjectURL(file);
  try {
    return await readAssetSourceMetadata(objectUrl, type);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

const enrichAssetMetadata = async (asset: OpenFMVAsset): Promise<OpenFMVAsset> => {
  if (asset.type === 'text') return asset;
  const source = asset.relativePath || asset.path;
  const metadataSource = source ? resolveMediaSrc(source) || source : '';
  const metadata = metadataSource ? await readAssetSourceMetadata(metadataSource, asset.type) : {};
  if (Object.keys(metadata).length === 0) return asset;
  return {
    ...asset,
    metadata: {
      ...metadata,
      ...asset.metadata,
    },
  };
};

export const importAssetFile = async (file: File): Promise<OpenFMVAsset> => {
  const fileWithPath = file as File & { path?: string };
  if (typeof window !== 'undefined' && fileWithPath.path && window.openfmv?.importAsset) {
    return enrichAssetMetadata(await window.openfmv.importAsset(fileWithPath.path));
  }

  const type = getAssetTypeFromFile(file);
  const isText = type === 'text';
  const content = isText ? await file.arrayBuffer().then(decodeTextBuffer).catch(() => '') : undefined;
  const mediaMetadata = isText ? {} : await readBrowserAssetMetadata(file);
  const assetPath = isText ? await readAsDataUrl(file) : await saveBrowserAssetFile(file);
  return {
    id: createTimelineId(),
    type,
    name: file.name,
    path: assetPath,
    relativePath: assetPath,
    importedAt: now(),
    metadata: {
      ...mediaMetadata,
      size: file.size,
      mimeType: file.type,
      ...(content !== undefined ? { content, title: file.name.replace(/\.[^/.]+$/, '') } : {}),
    },
  };
};

export const canUseNativeAssetPicker = () => {
  return typeof window !== 'undefined' && Boolean(window.openfmv?.selectAsset);
};

export const importAssetFromNativePicker = async (): Promise<OpenFMVAsset | null> => {
  if (!canUseNativeAssetPicker()) return null;
  const asset = await window.openfmv?.selectAsset?.();
  return asset ? enrichAssetMetadata(asset) : null;
};
