import { getAssetIdentityKeys } from '../../_utils/assetIdentity';
import type { OpenFMVAsset, OpenFMVProject } from '../schema';
import type { CommandResult } from './project';

export type AssetCommand =
  | { type: 'assets.add'; payload: { assets: OpenFMVAsset | OpenFMVAsset[] } }
  | { type: 'assets.rename'; payload: { assetId: string; name: string } }
  | { type: 'assets.remove'; payload: { assetId: string } };

export const executeAssetCommand = (
  project: OpenFMVProject,
  command: AssetCommand
): CommandResult => {
  switch (command.type) {
    case 'assets.add': {
      const incoming = Array.isArray(command.payload.assets)
        ? command.payload.assets
        : [command.payload.assets];
      const existingKeys = new Set(project.assets.flatMap(getAssetIdentityKeys));
      const added: OpenFMVAsset[] = [];

      for (const asset of incoming) {
        const keys = getAssetIdentityKeys(asset);
        if (keys.some((key) => existingKeys.has(key))) continue;
        keys.forEach((key) => existingKeys.add(key));
        added.push(asset);
      }

      if (added.length === 0) {
        return { ok: true, project };
      }

      return {
        ok: true,
        project: {
          ...project,
          assets: [...project.assets, ...added],
        },
      };
    }

    case 'assets.rename': {
      const name = command.payload.name.trim();
      if (!name) {
        return { ok: false, error: 'Asset name cannot be empty' };
      }
      const existing = project.assets.find((asset) => asset.id === command.payload.assetId);
      if (!existing) {
        return { ok: false, error: `Asset "${command.payload.assetId}" not found` };
      }
      if (existing.name === name) {
        return { ok: true, project };
      }
      return {
        ok: true,
        project: {
          ...project,
          assets: project.assets.map((asset) => (
            asset.id === command.payload.assetId ? { ...asset, name } : asset
          )),
        },
      };
    }

    case 'assets.remove': {
      const nextAssets = project.assets.filter((asset) => asset.id !== command.payload.assetId);
      if (nextAssets.length === project.assets.length) {
        return { ok: false, error: `Asset "${command.payload.assetId}" not found` };
      }
      return {
        ok: true,
        project: {
          ...project,
          assets: nextAssets,
        },
      };
    }
  }
};
