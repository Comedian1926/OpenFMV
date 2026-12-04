import { createMediaClip, OpenFMVAsset, OpenFMVProject, TimelineMediaClipType } from '@/app/_core';
import { getAssetIdentityKeys } from '@/app/_utils/assetIdentity';

export interface TimelineAssetItem {
  asset: OpenFMVAsset;
  projectId: string;
  projectTitle: string;
}

export interface TimelineMediaAssetInput {
  type: TimelineMediaClipType;
  src: string;
  name?: string | null;
  assetId?: string;
  startTime: number;
  metadata?: unknown;
}

export interface TimelineClipboardItemLike {
  kind?: string;
  type?: string;
  getAsFile?: () => File | null;
}

export interface TimelineClipboardDataLike {
  items?: Iterable<TimelineClipboardItemLike> | ArrayLike<TimelineClipboardItemLike>;
}

export const getTimelineAssetItemKey = (item: TimelineAssetItem) => `${item.projectId}:${item.asset.id}`;

export const buildTimelineAssetLibraryItems = ({
  projects,
  currentProjectId,
  isAssetSupported,
}: {
  projects: OpenFMVProject[];
  currentProjectId?: string | null;
  isAssetSupported?: (asset: OpenFMVAsset) => boolean;
}): TimelineAssetItem[] => {
  const activeProject = currentProjectId ? projects.find((project) => project.id === currentProjectId) : null;
  const visibleProjects = activeProject
    ? [activeProject, ...projects.filter((project) => project.id !== activeProject.id)]
    : projects;
  const seenAssetKeys = new Set<string>();
  const items: TimelineAssetItem[] = [];

  for (const project of visibleProjects) {
    for (const asset of project.assets || []) {
      if (isAssetSupported && !isAssetSupported(asset)) continue;

      const assetKeys = getAssetIdentityKeys(asset);
      if (assetKeys.some((key) => seenAssetKeys.has(key))) continue;

      assetKeys.forEach((key) => seenAssetKeys.add(key));
      items.push({
        asset,
        projectId: project.id,
        projectTitle: project.title,
      });
    }
  }

  return items;
};

const getMetadata = (metadata: unknown): Record<string, unknown> => {
  return typeof metadata === 'object' && metadata !== null ? (metadata as Record<string, unknown>) : {};
};

export const getMediaFilesFromClipboardData = (clipboardData: TimelineClipboardDataLike | null) => {
  if (!clipboardData?.items) return [];
  return Array.from(clipboardData.items)
    .filter((item) => item.kind === 'file' && (
      item.type?.startsWith('image/') ||
      item.type?.startsWith('video/') ||
      item.type?.startsWith('audio/')
    ))
    .map((item) => item.getAsFile?.())
    .filter((file): file is File => Boolean(file));
};

export const getTimelineMediaAssetDuration = (metadata: unknown) => {
  const duration = Number(getMetadata(metadata).duration);
  return Number.isFinite(duration) && duration > 0 ? duration : undefined;
};

export const getTimelineMediaAssetPlaybackId = (metadata: unknown) => {
  const playbackId = getMetadata(metadata).playbackId;
  return typeof playbackId === 'string' && playbackId ? playbackId : undefined;
};

export const getTimelineMediaAssetPoster = (metadata: unknown) => {
  const assetMetadata = getMetadata(metadata);
  for (const key of ['poster', 'thumbnail']) {
    const value = assetMetadata[key];
    if (typeof value === 'string' && value) return value;
  }
  return undefined;
};

export const createMediaClipFromTimelineAsset = ({
  type,
  src,
  name,
  assetId,
  startTime,
  metadata,
}: TimelineMediaAssetInput) => {
  const duration = getTimelineMediaAssetDuration(metadata);

  return createMediaClip({
    type,
    src,
    name: name || src,
    assetId,
    startTime,
    duration,
    sourceDuration: duration,
    playbackId: getTimelineMediaAssetPlaybackId(metadata),
    poster: getTimelineMediaAssetPoster(metadata),
  });
};
