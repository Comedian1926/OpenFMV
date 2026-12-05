'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import { ChevronLeft, Plus, Upload, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import {
  canUseNativeAssetPicker,
  importAssetFile,
  importAssetFromNativePicker,
  isStorageQuotaError,
  listProjects,
} from '@/app/_core/persistence';
import type { OpenFMVAsset } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import { useResolvedMediaSrc } from '@/app/_hooks/useResolvedMediaSrc';
import { Button } from '@/app/_components/ui/button';
import { AssetTypeIcon, FolderLibraryIcon, ICON_STROKE_WIDTH, SearchFieldIcon } from '@/app/_components/ui/icons';
import { Input } from '@/app/_components/ui/input';
import { PickerAsset } from './canvas/assetBinding';

type AssetFilter = 'all' | OpenFMVAsset['type'];

interface AssetPickerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (asset: PickerAsset) => void;
  allowAudio?: boolean;
}

interface ProjectAsset {
  asset: OpenFMVAsset;
  projectId: string;
  projectTitle: string;
}

const assetFilters: AssetFilter[] = [
  'all',
  'image',
  'video',
  'text',
  'audio',
];

const getTextPreview = (asset: OpenFMVAsset) => {
  const content = asset.metadata?.content;
  if (typeof content !== 'string') return '';
  return content.replace(/\s+/g, ' ').trim().slice(0, 100);
};

const formatAssetDuration = (asset: OpenFMVAsset) => {
  const duration = Number(asset.metadata?.duration);
  if (!Number.isFinite(duration) || duration <= 0) return '';
  if (duration < 60) return `${Math.round(duration)}s`;
  const minutes = Math.floor(duration / 60);
  const seconds = Math.round(duration % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
};

const formatAssetSize = (value: unknown) => {
  if (typeof value !== 'number' || Number.isNaN(value)) return '';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
};

const toPickerAsset = (asset: OpenFMVAsset): PickerAsset => ({
  id: asset.id,
  type: asset.type,
  url: asset.relativePath || asset.path,
  prompt: asset.name,
  metadata: asset.metadata,
  createdAt: new Date(asset.importedAt),
});

const AssetPreview = ({ asset }: { asset: OpenFMVAsset }) => {
  const src = useResolvedMediaSrc(asset.path || asset.relativePath);

  if (asset.type === 'image') return <img src={src} alt={asset.name} className="h-full w-full object-cover" />;
  if (asset.type === 'video') return <video src={src} className="h-full w-full object-cover" muted />;
  return <AssetTypeIcon type={asset.type} size={21} strokeWidth={ICON_STROKE_WIDTH} />;
};

export default function AssetPicker({ isOpen, onClose, onSelect, allowAudio = false }: AssetPickerProps) {
  const t = useTranslations('assets');
  const inputRef = useRef<HTMLInputElement>(null);
  const { currentProject, readOnlyByAi, dispatch } = useProjectStore(
    useShallow((state) => ({
      currentProject: state.project,
      readOnlyByAi: state.readOnlyByAi,
      dispatch: state.dispatch,
    }))
  );
  const [isImporting, setIsImporting] = useState(false);
  const [projectAssets, setProjectAssets] = useState<ProjectAsset[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<AssetFilter>('all');
  const useNativeAssetPicker = canUseNativeAssetPicker();

  const refreshProjectAssets = useCallback(() => {
    const persistedProjects = listProjects();
    const otherProjects = currentProject
      ? persistedProjects.filter((project) => project.id !== currentProject.id)
      : persistedProjects;
    const orderedProjects = currentProject ? [currentProject, ...otherProjects] : otherProjects;

    setProjectAssets(orderedProjects.flatMap((project) => (
      (project.assets || []).map((asset) => ({
        asset,
        projectId: project.id,
        projectTitle: project.title,
      }))
    )));
  }, [currentProject]);

  useEffect(() => {
    if (!isOpen) return;
    refreshProjectAssets();
  }, [isOpen, refreshProjectAssets]);

  const filteredAssets = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return projectAssets
      .filter(({ asset }) => filter === 'all' || asset.type === filter)
      .filter(({ asset, projectTitle }) => {
        if (!normalizedQuery) return true;
        return asset.name.toLowerCase().includes(normalizedQuery) || asset.type.includes(normalizedQuery) || projectTitle.toLowerCase().includes(normalizedQuery);
      });
  }, [filter, projectAssets, query]);

  const persistAssetToCurrentProject = (asset: OpenFMVAsset) => {
    const result = dispatch({ type: 'assets.add', payload: { assets: asset } });
    if (!result.ok) {
      throw new Error(result.error || t('selectProjectBeforeImport'));
    }
    refreshProjectAssets();
  };

  const selectAsset = (asset: OpenFMVAsset) => {
    if (readOnlyByAi) return;
    if (asset.type === 'audio' && !allowAudio) {
      alert(t('audioCannotBind'));
      return;
    }
    onSelect(toPickerAsset(asset));
    onClose();
  };

  const importAsset = async (asset: OpenFMVAsset | null) => {
    if (!asset || readOnlyByAi) return;
    persistAssetToCurrentProject(asset);
    if (asset.type === 'audio' && !allowAudio) {
      refreshProjectAssets();
      alert(t('audioCannotBind'));
      return;
    }
    selectAsset(asset);
  };

  const handleFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || readOnlyByAi) return;
    setIsImporting(true);
    try {
      await importAsset(await importAssetFile(file));
    } catch (error) {
      console.error('Failed to import local asset', error);
      alert(isStorageQuotaError(error) ? t('quotaExceeded') : error instanceof Error ? error.message : t('importFailed'));
    } finally {
      setIsImporting(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleChooseFile = async () => {
    if (readOnlyByAi) return;
    if (!canUseNativeAssetPicker()) {
      inputRef.current?.click();
      return;
    }

    setIsImporting(true);
    try {
      await importAsset(await importAssetFromNativePicker());
    } catch (error) {
      console.error('Failed to import local asset', error);
      alert(error instanceof Error ? error.message : t('importFailed'));
    } finally {
      setIsImporting(false);
    }
  };

  const importButtonClassName = 'inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[#d97757]/35 bg-[#d97757]/12 px-3 text-xs font-medium text-[#d97757] transition-colors hover:border-[#d97757]/60 hover:bg-[#d97757]/20 disabled:pointer-events-none disabled:opacity-50';

  if (!isOpen) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[90]">
      <div className="pointer-events-auto absolute bottom-5 left-5 top-20 flex w-[400px] flex-col overflow-hidden rounded-[14px] border border-white/[0.10] bg-[#1c1c20]/98 shadow-[0_24px_80px_rgba(0,0,0,0.55)] backdrop-blur-2xl">
        <div className="flex items-center gap-2.5 border-b border-white/[0.07] bg-[#171719] px-3.5 py-3">
          <Button type="button" onClick={onClose} variant="icon" size="compactIcon" className="h-7 w-7 rounded-[7px]" title={t('back')}>
            <ChevronLeft size={16} strokeWidth={ICON_STROKE_WIDTH} />
          </Button>
          <h2 className="min-w-0 flex-1 text-sm font-semibold text-white">{t('title')}</h2>
          {useNativeAssetPicker ? (
            <Button type="button" onClick={() => void handleChooseFile()} disabled={isImporting || readOnlyByAi} size="sm" className="h-8 rounded-[8px] border border-[#d97757]/35 bg-[#d97757]/12 px-3 text-xs font-medium text-[#d97757] shadow-none hover:border-[#d97757]/60 hover:bg-[#d97757]/20">
              <Plus size={14} strokeWidth={ICON_STROKE_WIDTH} />
              {isImporting ? t('importing') : t('import')}
            </Button>
          ) : (
            <label className={`${importButtonClassName} ${isImporting || readOnlyByAi ? 'pointer-events-none opacity-50' : 'cursor-pointer'}`}>
              <Plus size={14} strokeWidth={ICON_STROKE_WIDTH} />
              {isImporting ? t('importing') : t('import')}
              <input ref={inputRef} type="file" disabled={readOnlyByAi} accept="image/*,video/*,audio/*,.txt,.md" className="sr-only" onChange={(event) => { void handleFiles(event.target.files); }} />
            </label>
          )}
          <Button type="button" onClick={onClose} variant="icon" size="compactIcon" className="h-7 w-7 rounded-[7px]" title={t('close')}>
            <X size={15} strokeWidth={ICON_STROKE_WIDTH} />
          </Button>
        </div>

        <div className="space-y-3 border-b border-white/[0.07] bg-[#171719]/60 p-3.5">
          <div className="relative">
            <SearchFieldIcon size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-openfmv-muted" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('searchAssets')}
              className="h-9 rounded-[8px] border-white/[0.09] bg-[#141417] pl-9 text-xs text-white placeholder:text-openfmv-muted focus-visible:border-[#d97757]/60 focus-visible:ring-[#d97757]/20"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {assetFilters.map((item) => {
              const isActive = filter === item;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setFilter(item)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-[8px] border px-2.5 text-xs font-medium transition ${
                    isActive
                      ? 'border-[#d97757]/45 bg-[#d97757]/14 text-[#d97757]'
                      : 'border-white/[0.07] bg-[#141417] text-openfmv-muted hover:border-white/[0.14] hover:text-white'
                  }`}
                >
                  {item === 'all' ? (
                    <FolderLibraryIcon size={13} />
                  ) : (
                    <AssetTypeIcon type={item} size={13} />
                  )}
                  <span>{t(`filter.${item}`)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {useNativeAssetPicker && <input ref={inputRef} type="file" disabled={readOnlyByAi} accept="image/*,video/*,audio/*,.txt,.md" className="hidden" onChange={(event) => { void handleFiles(event.target.files); }} />}

        <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
          {filteredAssets.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center rounded-[12px] border border-dashed border-white/[0.10] bg-[#141417] px-6 text-center">
              <div className="mb-3.5 grid h-11 w-11 place-items-center rounded-[10px] border border-white/[0.08] bg-[#1c1c20] text-openfmv-muted">
                <Upload size={20} strokeWidth={ICON_STROKE_WIDTH} />
              </div>
              <div className="text-sm font-semibold text-white">{t('noAssetsYet')}</div>
              <p className="mt-1.5 text-xs leading-5 text-openfmv-muted">{t('noAssetsYetDescription')}</p>
              <Button type="button" onClick={() => void handleChooseFile()} disabled={isImporting || readOnlyByAi} size="sm" className="mt-4 h-8 rounded-[8px] bg-[#c96442] px-3.5 text-xs font-semibold text-[#faf9f5] hover:bg-[#d97757]">
                <Upload size={14} strokeWidth={ICON_STROKE_WIDTH} />
                {isImporting ? t('importing') : t('importAsset')}
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              {filteredAssets.map(({ asset, projectId, projectTitle }) => {
                const typeLabel = t(`type.${asset.type}`);
                const detailItems = asset.type === 'text'
                  ? [getTextPreview(asset) || t('textAsset')]
                  : [formatAssetDuration(asset), formatAssetSize(asset.metadata?.size)].filter(Boolean);

                return (
                  <button
                    key={`${projectId}-${asset.id}`}
                    type="button"
                    disabled={readOnlyByAi}
                    onClick={() => selectAsset(asset)}
                    className="group flex flex-col overflow-hidden rounded-[10px] border border-white/[0.07] bg-[#141417] text-left outline-none transition hover:border-[#d97757]/50 hover:bg-[#18181c] focus-visible:border-[#d97757]/70 focus-visible:ring-2 focus-visible:ring-[#d97757]/20 disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    <div className="relative grid aspect-[16/10] w-full place-items-center overflow-hidden border-b border-white/[0.06] bg-[#101012] text-openfmv-sub">
                      <AssetPreview asset={asset} />
                      <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-[6px] border border-white/[0.08] bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white/85 backdrop-blur-sm">
                        <AssetTypeIcon type={asset.type} size={11} />
                        {typeLabel}
                      </span>
                      <span className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-[6px] border border-white/[0.10] bg-black/65 text-openfmv-sub opacity-0 transition group-hover:border-[#d97757]/60 group-hover:bg-[#c96442] group-hover:text-[#faf9f5] group-hover:opacity-100">
                        <Plus size={13} strokeWidth={ICON_STROKE_WIDTH} />
                      </span>
                    </div>
                    <div className="min-w-0 p-2">
                      <div className="truncate text-xs font-medium leading-4 text-white">{asset.name}</div>
                      <div className="mt-1 flex min-w-0 items-center justify-between gap-1.5 text-[11px] leading-4 text-openfmv-muted">
                        <span className="min-w-0 truncate">{projectTitle}</span>
                        {detailItems.length > 0 && (
                          <span className="shrink-0 truncate text-[10px]">{detailItems[0]}</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
