import { describe, expect, it } from 'vitest';

import { buildTimelineAssetLibraryItems, getTimelineAssetItemKey } from '@/app/_components/timeline/assetHelpers';
import { OpenFMVAsset, OpenFMVProject } from '@/app/_core';

const asset = (patch: Partial<OpenFMVAsset>): OpenFMVAsset => ({
  id: 'asset-1',
  type: 'video',
  name: '01 opening.mp4',
  path: 'file:///D:/OpenFMV/assets/a.mp4',
  relativePath: 'file:///D:/OpenFMV/assets/a.mp4',
  importedAt: '2026-01-01T00:00:00.000Z',
  metadata: { originalPath: 'D:\\media\\01 opening.mp4', duration: 7.06 },
  ...patch,
});

const project = (patch: Partial<OpenFMVProject>): OpenFMVProject => ({
  schemaVersion: 2,
  id: 'project-1',
  title: 'Project',
  graphData: { nodes: [], edges: [] },
  assets: [],
  metadata: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...patch,
});

describe('node timeline asset library', () => {
  it('deduplicates matching assets across projects and prefers the active project', () => {
    const items = buildTimelineAssetLibraryItems({
      currentProjectId: 'active',
      projects: [
        project({
          id: 'other',
          title: 'Untitled project',
          assets: [asset({ id: 'foreign-copy', path: 'file:///D:/OpenFMV/assets/foreign.mp4' })],
        }),
        project({
          id: 'active',
          title: 'Active Project',
          assets: [asset({ id: 'active-copy', path: 'file:///D:/OpenFMV/assets/active.mp4' })],
        }),
      ],
    });

    expect(items).toHaveLength(1);
    expect(items[0].projectId).toBe('active');
    expect(items[0].projectTitle).toBe('Active Project');
    expect(getTimelineAssetItemKey(items[0])).toBe('active:active-copy');
  });

  it('filters unsupported assets when isAssetSupported is provided', () => {
    const items = buildTimelineAssetLibraryItems({
      projects: [
        project({
          id: 'p1',
          assets: [
            asset({ id: 'v1', type: 'video', path: 'assets/v1.mp4', relativePath: 'assets/v1.mp4', metadata: {} }),
            asset({ id: 't1', type: 'text', path: 'assets/t1.txt', relativePath: 'assets/t1.txt', metadata: {} }),
          ],
        }),
      ],
      isAssetSupported: (item) => item.type !== 'text',
    });

    expect(items).toHaveLength(1);
    expect(items[0].asset.id).toBe('v1');
  });
});
