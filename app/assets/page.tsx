'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Clock3, Grid2X2, List, Plus } from 'lucide-react';

import { DeleteAssetModal } from '@/app/_components/modals/DeleteAssetModal';
import { RenameAssetModal } from '@/app/_components/modals/RenameAssetModal';
import { Button } from '@/app/_components/ui/button';
import {
  AssetTypeIcon,
  BackNavIcon,
  DeleteActionIcon,
  EditActionIcon,
  FolderLibraryIcon,
  ICON_STROKE_WIDTH,
  ImportActionIcon,
  SearchFieldIcon,
} from '@/app/_components/ui/icons';
import { Input } from '@/app/_components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/_components/ui/select';
import { OpenFMVAsset, OpenFMVProject } from '@/app/_types';
import { importAssetFile, listProjects, saveProject } from '@/app/_core/persistence';
import { getLocalizedPath } from '@/app/_utils/localePaths';
import { resolveMediaSrc } from '@/app/_utils/mediaSrc';

type AssetFilter = 'all' | OpenFMVAsset['type'];
type AssetView = 'grid' | 'list';

interface ProjectAsset {
  asset: OpenFMVAsset;
  project: OpenFMVProject;
}

const assetFilters: AssetFilter[] = [
  'all',
  'image',
  'video',
  'audio',
  'text',
];

const formatAssetTime = (value: string, locale: string, justNow: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return justNow;
  return new Intl.DateTimeFormat(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
};

const formatFileSize = (value: unknown, unknownSize: string) => {
  if (typeof value !== 'number' || Number.isNaN(value)) return unknownSize;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
};

const getTextPreview = (asset: OpenFMVAsset) => {
  const content = asset.metadata?.content;
  if (typeof content !== 'string') return '';
  return content.replace(/\s+/g, ' ').trim().slice(0, 120);
};

const getAssetStudioHref = (locale: string, projectId: string, assetId: string) => getLocalizedPath(locale, `/asset-studio?projectId=${encodeURIComponent(projectId)}&assetId=${encodeURIComponent(assetId)}`);

export default function AssetsPage() {
  const locale = useLocale();
  const t = useTranslations('assets');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [projects, setProjects] = useState<OpenFMVProject[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<AssetFilter>('all');
  const [viewMode, setViewMode] = useState<AssetView>('grid');
  const [isImporting, setIsImporting] = useState(false);
  const [assetToRename, setAssetToRename] = useState<ProjectAsset | null>(null);
  const [assetToDelete, setAssetToDelete] = useState<ProjectAsset | null>(null);

  const refreshProjects = () => {
    const nextProjects = listProjects();
    setProjects(nextProjects);
    setSelectedProjectId((current) => {
      if (current && nextProjects.some((project) => project.id === current)) return current;
      return nextProjects[0]?.id || '';
    });
  };

  useEffect(() => {
    refreshProjects();
  }, []);

  const assets = useMemo<ProjectAsset[]>(() => {
    return projects.flatMap((project) => (project.assets || []).map((asset) => ({ project, asset })));
  }, [projects]);

  const filteredAssets = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return assets
      .filter(({ asset }) => filter === 'all' || asset.type === filter)
      .filter(({ asset, project }) => {
        if (!normalizedQuery) return true;
        return asset.name.toLowerCase().includes(normalizedQuery) || project.title.toLowerCase().includes(normalizedQuery);
      })
      .sort((first, second) => new Date(second.asset.importedAt).getTime() - new Date(first.asset.importedAt).getTime());
  }, [assets, filter, query]);

  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;

  const handleImportFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !selectedProject) return;
    setIsImporting(true);
    try {
      const importedAssets = await Promise.all(Array.from(files).map((file) => importAssetFile(file)));
      const existingKeys = new Set(selectedProject.assets.map((asset) => asset.path || asset.relativePath));
      const nextAssets = importedAssets.filter((asset) => !existingKeys.has(asset.path || asset.relativePath));
      await saveProject({
        ...selectedProject,
        assets: [...selectedProject.assets, ...nextAssets],
      });
      refreshProjects();
    } catch (error) {
      console.error('Failed to import assets:', error);
      alert(t('importFailed'));
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDeleteAsset = async () => {
    if (!assetToDelete) return;
    const { project, asset } = assetToDelete;
    await saveProject({
      ...project,
      assets: project.assets.filter((item) => item.id !== asset.id),
    });
    setAssetToDelete(null);
    refreshProjects();
  };

  const handleRenameAsset = async (name: string) => {
    if (!assetToRename) return;
    const { project, asset } = assetToRename;
    const nextName = name.trim();
    if (!nextName || nextName === asset.name) return;
    await saveProject({
      ...project,
      assets: project.assets.map((item) => (item.id === asset.id ? { ...item, name: nextName } : item)),
    });
    setAssetToRename(null);
    refreshProjects();
  };

  return (
    <main className="openfmv-subtle-scrollbar relative h-full overflow-y-auto bg-[#141413] text-openfmv-text">
      <input ref={fileInputRef} type="file" multiple accept="image/*,video/*,audio/*,.txt,.md" className="hidden" onChange={(event) => void handleImportFiles(event.target.files)} />

      <div className="mx-auto max-w-[1320px] px-7 py-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <Link
            href={getLocalizedPath(locale, '/projects')}
            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-white/[0.08] bg-[#191918] px-3 text-xs font-medium text-openfmv-sub transition hover:border-white/[0.16] hover:bg-[#1f1e1d] hover:text-white"
          >
            <BackNavIcon size={14} />
            <span>{t('backToProjects')}</span>
          </Link>
          <span className="text-xs text-openfmv-muted">
            {t('resultSummary', { count: filteredAssets.length })}
          </span>
        </div>

        <header className="flex h-[92px] items-center justify-between gap-4 rounded-[12px] border border-white/[0.07] bg-[radial-gradient(ellipse_70%_100%_at_50%_0%,rgba(255,255,255,0.035),transparent_68%),linear-gradient(180deg,#222120_0%,#1a1a18_100%)] px-5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-openfmv-muted">
              <FolderLibraryIcon size={13} className="text-[#d97757]" />
              <span>{t('eyebrow')}</span>
            </div>
            <h1 className="mt-1 truncate text-xl font-semibold text-white">{t('title')}</h1>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={!selectedProject || isImporting}
            className="h-8 shrink-0 rounded-[8px] bg-[#c96442] px-3.5 text-xs font-semibold text-[#faf9f5] hover:bg-[#d97757]"
          >
            <ImportActionIcon size={14} />
            {isImporting ? t('importing') : t('importAsset')}
          </Button>
        </header>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {assetFilters.map((item) => {
              const isActive = filter === item;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setFilter(item)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-[8px] border px-3 text-xs font-medium transition ${
                    isActive
                      ? 'border-[#d97757]/45 bg-[#d97757]/14 text-[#d97757]'
                      : 'border-white/[0.07] bg-[#191918] text-openfmv-sub hover:border-white/[0.14] hover:bg-[#1f1e1d] hover:text-white'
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

          <div className="flex w-full flex-wrap items-center gap-2 md:w-auto">
            <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
              <SelectTrigger className="h-8 w-[176px] rounded-[8px] border-white/[0.09] bg-[#1e1e1c] text-xs text-openfmv-text">
                <SelectValue placeholder={t('noProjects')} />
              </SelectTrigger>
              <SelectContent className="border-white/[0.10] bg-[#1f1e1d] text-openfmv-text">
                {projects.length === 0 ? (
                  <SelectItem value="none" disabled>{t('noProjects')}</SelectItem>
                ) : projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>{project.title}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="relative min-w-0 flex-1 md:w-[260px]">
              <SearchFieldIcon size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-openfmv-muted" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('search')}
                className="h-8 rounded-[8px] border-white/[0.09] bg-[#151514] pl-8 text-xs text-white placeholder:text-openfmv-muted"
              />
            </div>
            <div className="flex items-center gap-1 rounded-[8px] border border-white/[0.07] bg-[#191918] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`grid h-7 w-7 place-items-center rounded-[6px] transition ${viewMode === 'grid' ? 'bg-[#262523] text-white' : 'text-openfmv-muted hover:text-white'}`}
                title={t('gridView')}
                aria-label={t('gridView')}
              >
                <Grid2X2 size={14} strokeWidth={ICON_STROKE_WIDTH} />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`grid h-7 w-7 place-items-center rounded-[6px] transition ${viewMode === 'list' ? 'bg-[#262523] text-white' : 'text-openfmv-muted hover:text-white'}`}
                title={t('listView')}
                aria-label={t('listView')}
              >
                <List size={14} strokeWidth={ICON_STROKE_WIDTH} />
              </button>
            </div>
          </div>
        </div>

        <div className="mt-5">
          {projects.length === 0 ? (
            <div className="grid min-h-[380px] place-items-center rounded-[12px] border border-dashed border-white/[0.09] bg-[#191918]">
              <div className="max-w-sm px-6 text-center">
                <div className="mx-auto mb-3.5 grid h-12 w-12 place-items-center rounded-[10px] border border-white/[0.08] bg-[#1f1e1d] text-openfmv-muted">
                  <Plus size={22} strokeWidth={ICON_STROKE_WIDTH} />
                </div>
                <div className="text-base font-semibold text-white">{t('createProjectFirst')}</div>
                <p className="mt-1.5 text-xs leading-6 text-openfmv-muted">{t('createProjectFirstDescription')}</p>
                <Button asChild size="sm" className="mt-4 h-8 rounded-[8px] bg-[#c96442] px-4 text-xs font-semibold text-[#faf9f5] hover:bg-[#d97757]">
                  <Link href={getLocalizedPath(locale, '/projects')}>{t('backToProjects')}</Link>
                </Button>
              </div>
            </div>
          ) : filteredAssets.length === 0 ? (
            <div className="grid min-h-[380px] place-items-center rounded-[12px] border border-dashed border-white/[0.09] bg-[#191918]">
              <div className="max-w-sm px-6 text-center">
                <div className="mx-auto mb-3.5 grid h-12 w-12 place-items-center rounded-[10px] border border-white/[0.08] bg-[#1f1e1d] text-openfmv-muted">
                  <ImportActionIcon size={22} />
                </div>
                <div className="text-base font-semibold text-white">{t('noMatchingAssets')}</div>
                <p className="mt-1.5 text-xs leading-6 text-openfmv-muted">{t('noMatchingAssetsDescription')}</p>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={!selectedProject}
                  className="mt-4 h-8 rounded-[8px] bg-[#c96442] px-4 text-xs font-semibold text-[#faf9f5] hover:bg-[#d97757]"
                >
                  <ImportActionIcon size={14} />
                  {t('importAsset')}
                </Button>
              </div>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {filteredAssets.map(({ asset, project }) => {
                const src = resolveMediaSrc(asset.path);
                return (
                  <article key={`${project.id}-${asset.id}`} className="group min-w-0">
                    <div className="relative grid aspect-[16/10] place-items-center overflow-hidden rounded-[10px] border border-white/[0.07] bg-[#1f1e1d] transition group-hover:border-[#d97757]/50">
                      {asset.type === 'image' ? (
                        <img src={src} alt={asset.name} className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                      ) : asset.type === 'video' ? (
                        <video src={src} className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" muted />
                      ) : asset.type === 'audio' ? (
                        <div className="flex w-full flex-col items-center gap-2.5 px-3">
                          <AssetTypeIcon type="audio" size={24} className="text-[#d97757]" />
                          <audio src={src} controls className="h-8 w-full max-w-[200px]" />
                        </div>
                      ) : asset.type === 'text' ? (
                        <div className="h-full w-full p-3">
                          <div className="mb-2 grid h-7 w-7 place-items-center rounded-[7px] border border-white/[0.08] bg-[#262523] text-openfmv-sub">
                            <AssetTypeIcon type="text" size={14} />
                          </div>
                          <p className="line-clamp-3 text-xs leading-5 text-openfmv-sub">{getTextPreview(asset) || t('noTextPreview')}</p>
                        </div>
                      ) : (
                        <AssetTypeIcon type={asset.type} size={24} className="text-openfmv-sub" />
                      )}
                      <span className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded-[6px] border border-white/[0.08] bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white/85 backdrop-blur-sm">
                        <AssetTypeIcon type={asset.type} size={11} />
                        {t(`type.${asset.type}`)}
                      </span>
                      <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={() => setAssetToRename({ project, asset })}
                          className="grid h-7 w-7 place-items-center rounded-[7px] border border-white/[0.10] bg-black/65 text-white/85 backdrop-blur-md transition hover:border-[#d97757]/50 hover:bg-[#1f1e1d] hover:text-[#d97757]"
                          title={t('renameAsset')}
                          aria-label={t('renameAsset')}
                        >
                          <EditActionIcon size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setAssetToDelete({ project, asset })}
                          className="grid h-7 w-7 place-items-center rounded-[7px] border border-white/[0.10] bg-black/65 text-white/85 backdrop-blur-md transition hover:border-red-400/50 hover:bg-red-500/20 hover:text-red-300"
                          title={t('removeAsset')}
                          aria-label={t('removeAsset')}
                        >
                          <DeleteActionIcon size={13} />
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 min-w-0 px-0.5">
                      <Link href={getAssetStudioHref(locale, project.id, asset.id)} className="block truncate text-xs font-semibold text-white transition hover:text-[#d97757]">
                        {asset.name}
                      </Link>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-openfmv-muted">
                        <Clock3 size={11} strokeWidth={ICON_STROKE_WIDTH} />
                        <span suppressHydrationWarning>{formatAssetTime(asset.importedAt, locale, t('justNow'))}</span>
                        <span>·</span>
                        <span className="truncate">{formatFileSize(asset.metadata?.size, t('unknownSize'))}</span>
                      </div>
                      <Link href={getLocalizedPath(locale, `/editor?id=${encodeURIComponent(project.id)}`)} className="mt-0.5 block truncate text-[11px] text-openfmv-muted transition hover:text-openfmv-sub">
                        {project.title}
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="overflow-hidden rounded-[12px] border border-white/[0.07] bg-[#191918]">
              {filteredAssets.map(({ asset, project }) => {
                const src = resolveMediaSrc(asset.path);
                return (
                  <article key={`${project.id}-${asset.id}`} className="flex items-center gap-3.5 border-b border-white/[0.06] px-3.5 py-2.5 transition last:border-b-0 hover:bg-[#1f1e1d]">
                    <div className="grid h-12 w-20 shrink-0 place-items-center overflow-hidden rounded-[8px] border border-white/[0.07] bg-[#141413] text-openfmv-sub">
                      {asset.type === 'image' ? (
                        <img src={src} alt={asset.name} className="h-full w-full object-cover" />
                      ) : asset.type === 'video' ? (
                        <video src={src} className="h-full w-full object-cover" muted />
                      ) : (
                        <AssetTypeIcon type={asset.type} size={18} />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-white">{asset.name}</div>
                      {asset.type === 'text' && (
                        <div className="mt-0.5 truncate text-[11px] text-openfmv-sub">{getTextPreview(asset) || t('noTextPreview')}</div>
                      )}
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-openfmv-muted">
                        <span>{t(`type.${asset.type}`)}</span>
                        <span>{project.title}</span>
                        <span>{formatFileSize(asset.metadata?.size, t('unknownSize'))}</span>
                        <span suppressHydrationWarning>{formatAssetTime(asset.importedAt, locale, t('justNow'))}</span>
                      </div>
                    </div>
                    <Button asChild variant="outline" size="sm" className="hidden h-8 rounded-[8px] border-white/[0.08] bg-[#1f1e1d] px-3 text-xs sm:inline-flex">
                      <Link href={getAssetStudioHref(locale, project.id, asset.id)}>{t('openCanvas')}</Link>
                    </Button>
                    <button
                      type="button"
                      onClick={() => setAssetToRename({ project, asset })}
                      className="grid h-8 w-8 place-items-center rounded-[8px] border border-white/[0.08] bg-[#1f1e1d] text-openfmv-sub transition hover:border-[#d97757]/45 hover:text-[#d97757]"
                      title={t('renameAsset')}
                      aria-label={t('renameAsset')}
                    >
                      <EditActionIcon size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAssetToDelete({ project, asset })}
                      className="grid h-8 w-8 place-items-center rounded-[8px] border border-white/[0.08] bg-[#1f1e1d] text-openfmv-sub transition hover:border-red-400/45 hover:bg-red-500/12 hover:text-red-300"
                      title={t('removeAsset')}
                      aria-label={t('removeAsset')}
                    >
                      <DeleteActionIcon size={14} />
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <RenameAssetModal
        isOpen={Boolean(assetToRename)}
        onClose={() => setAssetToRename(null)}
        onConfirm={handleRenameAsset}
        currentName={assetToRename?.asset.name || ''}
      />
      <DeleteAssetModal
        isOpen={Boolean(assetToDelete)}
        onClose={() => setAssetToDelete(null)}
        onConfirm={handleDeleteAsset}
      />
    </main>
  );
}
