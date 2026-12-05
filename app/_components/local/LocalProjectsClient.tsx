'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';

import {
  Check,
  CheckSquare,
  Clapperboard,
  Clock3,
  Copy,
  Download,
  Edit3,
  FolderInput,
  FolderOpen,
  GitBranch,
  LayoutGrid,
  List,
  PackageOpen,
  Play,
  Plus,
  Search,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

import LocalAboutPanel from '@/app/_components/local/LocalAboutPanel';
import { DeleteAssetModal } from '@/app/_components/modals/DeleteAssetModal';
import { RenameAssetModal } from '@/app/_components/modals/RenameAssetModal';
import { AssetTypeIcon, ICON_STROKE_WIDTH, LayersIcon } from '@/app/_components/ui/icons';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/app/_components/ui/select';
import {
  createAndSaveProject,
  deleteProject,
  duplicateProject,
  exportProjectJson,
  importAssetFile,
  listProjects,
  openProjectFromDiskOrFile,
  saveProject,
} from '@/app/_core/persistence';
import { useProjectStore } from '@/app/_core/store';
import { OpenFMVAsset, OpenFMVProject } from '@/app/_types';
import { getLocalizedPath } from '@/app/_utils/localePaths';
import { resolveMediaSrc } from '@/app/_utils/mediaSrc';

type WorkspaceView = 'home' | 'assets';
type AssetFilter = 'all' | OpenFMVAsset['type'];

interface ProjectAsset {
  asset: OpenFMVAsset;
  project: OpenFMVProject;
}

const sidebarItems = [
  { labelKey: 'workspace', icon: LayoutGrid, action: 'home' },
  { labelKey: 'assetLibrary', icon: FolderOpen, action: 'assets' },
] as const;

const assetFilters: AssetFilter[] = ['all', 'video', 'image', 'audio', 'text'];

const formatProjectTime = (value: string, locale: string, justNow: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return justNow;
  return new Intl.DateTimeFormat(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
};

const getProjectStats = (project: OpenFMVProject) => ({
  nodes: project.graphData?.nodes?.length ?? 0,
  edges: project.graphData?.edges?.length ?? 0,
  assets: project.assets?.length ?? 0,
});

const getProjectCover = (project: OpenFMVProject) => {
  if (project.metadata?.coverImage) return project.metadata.coverImage;
  const nodeCover = project.graphData?.nodes
    ?.map((node) => node.data as Record<string, unknown>)
    .map((data) => {
      const tracks = Array.isArray((data.timeline as { tracks?: unknown[] } | undefined)?.tracks)
        ? (data.timeline as { tracks: Array<{ clips?: unknown[] }> }).tracks
        : [];
      for (const track of tracks) {
        const clips = Array.isArray(track.clips) ? track.clips : [];
        const mediaClip = clips.find((clip) => {
          const type = (clip as Record<string, unknown>).type;
          return type === 'image' || type === 'video';
        }) as Record<string, unknown> | undefined;
        if (typeof mediaClip?.poster === 'string') return mediaClip.poster;
        if (mediaClip?.type === 'image' && typeof mediaClip.src === 'string') return mediaClip.src;
      }
      return undefined;
    })
    .find((value): value is string => typeof value === 'string' && value.length > 0);
  if (nodeCover) return nodeCover;
  return project.assets.find((asset) => asset.type === 'image')?.path || '';
};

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

const getAssetStudioHref = (locale: string, projectId: string, assetId: string) =>
  getLocalizedPath(locale, `/asset-studio?projectId=${encodeURIComponent(projectId)}&assetId=${encodeURIComponent(assetId)}`);
const getEditorHref = (locale: string, projectId: string) => getLocalizedPath(locale, `/editor?id=${projectId}`);
const getNodesHref = (locale: string, projectId: string) => getLocalizedPath(locale, `/nodes?id=${projectId}`);
const getPlayHref = (locale: string, projectId: string) => getLocalizedPath(locale, `/play/${projectId}`);

export default function LocalProjectsClient() {
  const router = useRouter();
  const locale = useLocale();
  const t = useTranslations('projects');
  const assetsT = useTranslations('assets');
  const projectFileInputRef = useRef<HTMLInputElement>(null);
  const assetFileInputRef = useRef<HTMLInputElement>(null);

  const [projects, setProjects] = useState<OpenFMVProject[]>([]);
  const [activeView, setActiveView] = useState<WorkspaceView>('home');
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [sortMode, setSortMode] = useState<'recent' | 'oldest'>('recent');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [assetQuery, setAssetQuery] = useState('');
  const [assetFilter, setAssetFilter] = useState<AssetFilter>('all');
  const [isImportingAssets, setIsImportingAssets] = useState(false);
  const [projectNotice, setProjectNotice] = useState<string | null>(null);
  const [renamingAsset, setRenamingAsset] = useState<ProjectAsset | null>(null);
  const [deletingAsset, setDeletingAsset] = useState<ProjectAsset | null>(null);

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

  useEffect(() => {
    const projectIds = new Set(projects.map((project) => project.id));
    setSelectedProjectIds((ids) => {
      const nextIds = ids.filter((id) => projectIds.has(id));
      return nextIds.length === ids.length ? ids : nextIds;
    });
  }, [projects]);

  const latestProject = useMemo(() => {
    if (projects.length === 0) return null;
    return [...projects].sort(
      (first, second) => new Date(second.updatedAt).getTime() - new Date(first.updatedAt).getTime()
    )[0] ?? null;
  }, [projects]);

  const visibleProjects = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const matchedProjects = normalizedQuery
      ? projects.filter((project) => project.title.toLowerCase().includes(normalizedQuery))
      : projects;
    return [...matchedProjects].sort((first, second) => {
      const firstTime = new Date(first.updatedAt).getTime();
      const secondTime = new Date(second.updatedAt).getTime();
      return sortMode === 'recent' ? secondTime - firstTime : firstTime - secondTime;
    });
  }, [projects, query, sortMode]);

  const projectTotal = projects.length;
  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;
  const selectedProjectIdSet = useMemo(() => new Set(selectedProjectIds), [selectedProjectIds]);
  const selectedProjects = useMemo(
    () => projects.filter((project) => selectedProjectIdSet.has(project.id)),
    [projects, selectedProjectIdSet]
  );
  const selectedVisibleProjectCount = visibleProjects.filter((project) =>
    selectedProjectIdSet.has(project.id)
  ).length;
  const allFilteredProjectsSelected =
    visibleProjects.length > 0 && selectedVisibleProjectCount === visibleProjects.length;

  const assets = useMemo<ProjectAsset[]>(() => {
    return projects.flatMap((project) => (project.assets || []).map((asset) => ({ project, asset })));
  }, [projects]);

  const filteredAssets = useMemo(() => {
    const normalizedQuery = assetQuery.trim().toLowerCase();
    return assets
      .filter(({ asset }) => assetFilter === 'all' || asset.type === assetFilter)
      .filter(({ asset, project }) => {
        if (!normalizedQuery) return true;
        return (
          asset.name.toLowerCase().includes(normalizedQuery) ||
          project.title.toLowerCase().includes(normalizedQuery)
        );
      })
      .sort(
        (first, second) =>
          new Date(second.asset.importedAt).getTime() - new Date(first.asset.importedAt).getTime()
      );
  }, [assetFilter, assetQuery, assets]);

  const handleStartCreating = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const project = await createAndSaveProject(t('untitledProject'));
      setProjectNotice(null);
      refreshProjects();
      router.push(getEditorHref(locale, project.id));
    } catch (error) {
      console.error('Failed to create project', error);
      const message = t('openProjectFailed');
      setProjectNotice(message);
      alert(message);
    } finally {
      setCreating(false);
    }
  };

  const handleOpenProjectResult = (
    result: Awaited<ReturnType<typeof openProjectFromDiskOrFile>>
  ) => {
    if (result.status === 'ok') {
      setProjectNotice(null);
      refreshProjects();
      router.push(getEditorHref(locale, result.project.id));
      return;
    }
    if (result.status === 'unsupported_version') {
      const message = t('unsupportedVersion');
      setProjectNotice(message);
      alert(message);
      return;
    }
    if (result.status === 'invalid_file') {
      const message = t('invalidProjectFile');
      setProjectNotice(message);
      alert(message);
    }
  };

  const handleOpenImportPicker = async () => {
    if (typeof window === 'undefined' || !window.openfmv?.openProject) {
      projectFileInputRef.current?.click();
      return;
    }
    try {
      const result = await openProjectFromDiskOrFile();
      handleOpenProjectResult(result);
    } catch (error) {
      console.error('Failed to open local project', error);
      const message = t('openProjectFailed');
      setProjectNotice(message);
      alert(message);
    }
  };

  const handleImportProjectFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    try {
      const result = await openProjectFromDiskOrFile(file);
      handleOpenProjectResult(result);
    } catch (error) {
      console.error('Failed to import project file', error);
      const message = t('importProjectFailed');
      setProjectNotice(message);
      alert(message);
    } finally {
      if (projectFileInputRef.current) projectFileInputRef.current.value = '';
    }
  };

  const handleDelete = (projectId: string, projectTitle: string) => {
    if (!window.confirm(t('deleteProjectConfirm', { title: projectTitle }))) return;
    deleteProject(projectId);
    if (useProjectStore.getState().project?.id === projectId) {
      useProjectStore.getState().resetSession();
    }
    setSelectedProjectIds((ids) => ids.filter((id) => id !== projectId));
    refreshProjects();
  };

  const clearProjectSelection = () => {
    setSelectionMode(false);
    setSelectedProjectIds([]);
  };

  const toggleProjectSelection = (projectId: string) => {
    setSelectionMode(true);
    setSelectedProjectIds((ids) =>
      ids.includes(projectId) ? ids.filter((id) => id !== projectId) : [...ids, projectId]
    );
  };

  const toggleAllFilteredProjects = () => {
    setSelectionMode(true);
    setSelectedProjectIds((ids) => {
      const filteredProjectIds = visibleProjects.map((project) => project.id);
      if (filteredProjectIds.length === 0) return ids;
      const filteredProjectIdSet = new Set(filteredProjectIds);
      const idsOutsideFilter = ids.filter((id) => !filteredProjectIdSet.has(id));
      return allFilteredProjectsSelected
        ? idsOutsideFilter
        : [...idsOutsideFilter, ...filteredProjectIds];
    });
  };

  const handleExportSelectedProjects = () => {
    selectedProjects.forEach((project) => exportProjectJson(project));
  };

  const handleDeleteSelectedProjects = () => {
    if (selectedProjects.length === 0) return;
    if (!window.confirm(t('deleteSelectedProjectsConfirm', { count: selectedProjects.length }))) {
      return;
    }
    const activeProjectId = useProjectStore.getState().project?.id;
    selectedProjects.forEach((project) => deleteProject(project.id));
    if (activeProjectId && selectedProjects.some((project) => project.id === activeProjectId)) {
      useProjectStore.getState().resetSession();
    }
    clearProjectSelection();
    refreshProjects();
  };

  const handleRename = async (project: OpenFMVProject) => {
    const nextTitle = window.prompt(t('renameProjectPrompt'), project.title)?.trim();
    if (!nextTitle || nextTitle === project.title) return;
    await saveProject({ ...project, title: nextTitle });
    refreshProjects();
  };

  const handleDuplicate = async (project: OpenFMVProject) => {
    await duplicateProject(project.id, t('copyTitle', { title: project.title }));
    refreshProjects();
  };

  const handleImportAssets = async (files: FileList | null) => {
    if (!files || files.length === 0 || !selectedProject) return;
    setIsImportingAssets(true);
    try {
      const importedAssets = await Promise.all(
        Array.from(files).map((file) => importAssetFile(file))
      );
      const existingKeys = new Set(
        selectedProject.assets.map((asset) => asset.path || asset.relativePath)
      );
      const nextAssets = importedAssets.filter(
        (asset) => !existingKeys.has(asset.path || asset.relativePath)
      );
      await saveProject({
        ...selectedProject,
        assets: [...selectedProject.assets, ...nextAssets],
      });
      refreshProjects();
    } catch (error) {
      console.error('Failed to import assets:', error);
      alert(assetsT('importFailed'));
    } finally {
      setIsImportingAssets(false);
      if (assetFileInputRef.current) assetFileInputRef.current.value = '';
    }
  };

  const handleRenameAsset = async (newName: string) => {
    if (!renamingAsset) return;
    const trimmed = newName.trim();
    if (!trimmed) return;
    const { project, asset } = renamingAsset;
    await saveProject({
      ...project,
      assets: project.assets.map((item) =>
        item.id === asset.id ? { ...item, name: trimmed } : item
      ),
    });
    refreshProjects();
  };

  const handleConfirmDeleteAsset = async () => {
    if (!deletingAsset) return;
    const { project, asset } = deletingAsset;
    try {
      await saveProject({
        ...project,
        assets: project.assets.filter((item) => item.id !== asset.id),
      });
      refreshProjects();
    } catch (error) {
      console.error('Failed to delete asset:', error);
      alert(t('deleteAssetFailed'));
    }
  };

  const featureCards = [
    {
      key: 'nodeStory' as const,
      icon: GitBranch,
      iconColor: 'text-[#b8b5ab] transition group-hover:text-[#faf9f5]',
      tint: 'radial-gradient(circle at 100% 0%, rgba(255, 255, 255, 0.028), transparent 55%)',
      onClick: () => void handleStartCreating(),
    },
    {
      key: 'interactivePreview' as const,
      icon: Clapperboard,
      iconColor: 'text-[#b8b5ab] transition group-hover:text-[#faf9f5]',
      tint: 'radial-gradient(circle at 100% 0%, rgba(255, 255, 255, 0.028), transparent 55%)',
      onClick: () => {
        if (latestProject) {
          router.push(getNodesHref(locale, latestProject.id));
        } else {
          void handleStartCreating();
        }
      },
    },
    {
      key: 'assetManagement' as const,
      icon: FolderOpen,
      iconColor: 'text-[#b8b5ab] transition group-hover:text-[#faf9f5]',
      tint: 'radial-gradient(circle at 100% 0%, rgba(255, 255, 255, 0.028), transparent 55%)',
      onClick: () => setActiveView('assets'),
    },
    {
      key: 'localExport' as const,
      icon: PackageOpen,
      iconColor: 'text-[#b8b5ab] transition group-hover:text-[#faf9f5]',
      tint: 'radial-gradient(circle at 100% 0%, rgba(255, 255, 255, 0.028), transparent 55%)',
      onClick: () => {
        if (latestProject) {
          router.push(getEditorHref(locale, latestProject.id));
        } else {
          void handleOpenImportPicker();
        }
      },
    },
  ];

  return (
    <main className="relative flex h-full overflow-hidden bg-[#141413] text-openfmv-text">
      <input
        ref={projectFileInputRef}
        type="file"
        accept=".openfmv,.openfmv.json,.json,application/json"
        className="hidden"
        onChange={(event) => {
          void handleImportProjectFile(event.target.files);
        }}
      />
      <input
        ref={assetFileInputRef}
        type="file"
        multiple
        accept="image/*,video/*,audio/*,.txt,.md"
        className="hidden"
        onChange={(event) => void handleImportAssets(event.target.files)}
      />

      <aside className="relative z-20 flex w-[212px] shrink-0 flex-col justify-between border-r border-white/[0.06] bg-[#191918] px-3 py-3.5">
        <nav className="space-y-1">
          {sidebarItems.map((item) => {
            const Icon = item.icon;
            const isActive = item.action === activeView;
            return (
              <button
                key={item.labelKey}
                type="button"
                onClick={() => setActiveView(item.action)}
                className={`flex h-9 w-full items-center gap-2.5 rounded-[8px] px-3 text-[13px] font-medium transition ${
                  isActive
                    ? 'bg-white/[0.09] text-white'
                    : 'text-white/58 hover:bg-white/[0.04] hover:text-white/90'
                }`}
              >
                <Icon size={16} strokeWidth={ICON_STROKE_WIDTH} />
                <span className="truncate">{t(`sidebar.${item.labelKey}`)}</span>
              </button>
            );
          })}
        </nav>

        <LocalAboutPanel />
      </aside>

      <section className="relative z-10 flex min-w-0 flex-1 flex-col bg-[#141413]">
        <div className="min-w-0 flex-1 overflow-y-auto px-7 py-5">
          <div className="mx-auto w-full max-w-[1320px]">
            {activeView === 'assets' ? (
              <>
                <section
                  className="flex h-[92px] items-center justify-between gap-4 rounded-[12px] border border-white/[0.07] px-6"
                  style={{
                    background:
                      'radial-gradient(ellipse 70% 100% at 50% 0%, rgba(255, 255, 255, 0.035), transparent 68%), linear-gradient(180deg, #222120 0%, #1a1a18 100%)',
                  }}
                >
                  <div className="min-w-0">
                    <h1 className="truncate text-[18px] font-semibold text-white">
                      {t('assetLibraryTitle')}
                    </h1>
                    <div className="mt-1 truncate text-xs text-white/48">
                      {t('assetLibrarySummary', {
                        assets: filteredAssets.length,
                        projects: projectTotal,
                      })}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => assetFileInputRef.current?.click()}
                    disabled={!selectedProject || isImportingAssets}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] bg-[#c96442] px-3.5 text-xs font-medium text-[#faf9f5] transition hover:bg-[#d97757] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Upload size={14} strokeWidth={ICON_STROKE_WIDTH} />
                    <span>{isImportingAssets ? assetsT('importing') : assetsT('importAsset')}</span>
                  </button>
                </section>

                <section className="mt-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {assetFilters.map((item) => {
                        const isActive = assetFilter === item;
                        return (
                          <button
                            key={item}
                            type="button"
                            onClick={() => setAssetFilter(item)}
                            className={`inline-flex h-8 items-center gap-1.5 rounded-[8px] border px-3 text-xs font-medium transition ${
                              isActive
                                ? 'border-white/[0.14] bg-white/[0.10] text-white'
                                : 'border-white/[0.06] bg-[#1e1e1c] text-white/60 hover:border-white/[0.12] hover:text-white/90'
                            }`}
                          >
                            {item === 'all' ? (
                              <LayersIcon size={13} strokeWidth={ICON_STROKE_WIDTH} />
                            ) : (
                              <AssetTypeIcon
                                type={item}
                                size={13}
                                strokeWidth={ICON_STROKE_WIDTH}
                              />
                            )}
                            <span>{assetsT(`filter.${item}`)}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        value={selectedProjectId || undefined}
                        onValueChange={(value) => setSelectedProjectId(value)}
                        disabled={projects.length === 0}
                      >
                        <SelectTrigger className="h-8 w-[180px] rounded-[8px] border-white/[0.07] bg-[#1e1e1c] px-2.5 text-xs text-white/85 focus:ring-1 focus:ring-[#d97757]/50 focus:ring-offset-0">
                          <SelectValue placeholder={assetsT('noProjects')} />
                        </SelectTrigger>
                        <SelectContent className="border-white/[0.08] bg-[#1f1e1d] text-white">
                          {projects.map((project) => (
                            <SelectItem
                              key={project.id}
                              value={project.id}
                              className="text-xs focus:bg-white/[0.08] focus:text-white"
                            >
                              {project.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <div className="relative">
                        <Search
                          size={14}
                          strokeWidth={ICON_STROKE_WIDTH}
                          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-white/38"
                        />
                        <input
                          value={assetQuery}
                          onChange={(event) => setAssetQuery(event.target.value)}
                          placeholder={t('searchAssetsOrProjects')}
                          className="h-8 w-56 rounded-[8px] border border-white/[0.07] bg-[#1e1e1c] pl-8 pr-2.5 text-xs text-white placeholder:text-white/35 focus:border-[#d97757]/50 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {filteredAssets.length === 0 ? (
                    <div className="mt-5 grid min-h-[260px] place-items-center rounded-[12px] border border-white/[0.06] bg-[#191918] px-6 py-10">
                      <div className="max-w-sm text-center">
                        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-[10px] border border-white/[0.07] bg-white/[0.04] text-white/35">
                          <FolderOpen size={22} strokeWidth={ICON_STROKE_WIDTH} />
                        </div>
                        <div className="text-[15px] font-semibold text-white/90">
                          {assetsT('noAssetsYet')}
                        </div>
                        <p className="mt-1.5 text-xs leading-6 text-white/45">
                          {t('assetEmptyDescription')}
                        </p>
                        <button
                          type="button"
                          onClick={() => assetFileInputRef.current?.click()}
                          disabled={!selectedProject}
                          className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[#d97757]/35 bg-[#d97757]/14 px-3.5 text-xs font-medium text-[#eb9f85] transition hover:bg-[#d97757]/22 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Upload size={14} strokeWidth={ICON_STROKE_WIDTH} />
                          <span>{assetsT('importAsset')}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                      {filteredAssets.map(({ asset, project }) => {
                        const src = resolveMediaSrc(asset.path);
                        return (
                          <article key={`${project.id}-${asset.id}`} className="group min-w-0">
                            <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[10px] border border-white/[0.07] bg-[#1f1e1d] transition group-hover:border-white/[0.18]">
                              <Link
                                href={getAssetStudioHref(locale, project.id, asset.id)}
                                className="grid h-full w-full place-items-center"
                              >
                                {asset.type === 'image' ? (
                                  <img
                                    src={src}
                                    alt={asset.name}
                                    className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                                  />
                                ) : asset.type === 'video' ? (
                                  <video
                                    src={src}
                                    className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                                    muted
                                  />
                                ) : asset.type === 'text' ? (
                                  <div className="flex h-full w-full flex-col justify-between p-3">
                                    <AssetTypeIcon
                                      type="text"
                                      size={15}
                                      strokeWidth={ICON_STROKE_WIDTH}
                                      className="text-white/45"
                                    />
                                    <p className="line-clamp-3 text-[11px] leading-4 text-white/60">
                                      {getTextPreview(asset) || assetsT('noTextPreview')}
                                    </p>
                                  </div>
                                ) : (
                                  <AssetTypeIcon
                                    type={asset.type}
                                    size={22}
                                    strokeWidth={ICON_STROKE_WIDTH}
                                    className="text-white/35 transition group-hover:text-white/55"
                                  />
                                )}
                              </Link>

                              <div className="absolute bottom-2 right-2 z-20 flex items-center gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                                <button
                                  type="button"
                                  onClick={() => setRenamingAsset({ project, asset })}
                                  className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-black/72 text-white/80 transition hover:bg-black/90 hover:text-white"
                                  title={assetsT('renameAsset')}
                                >
                                  <Edit3 size={12} strokeWidth={ICON_STROKE_WIDTH} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeletingAsset({ project, asset })}
                                  className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-black/72 text-white/80 transition hover:bg-black/90 hover:text-red-300"
                                  title={assetsT('removeAsset')}
                                >
                                  <Trash2 size={12} strokeWidth={ICON_STROKE_WIDTH} />
                                </button>
                              </div>
                            </div>

                            <div className="mt-2 px-0.5">
                              <Link
                                href={getAssetStudioHref(locale, project.id, asset.id)}
                                className="block truncate text-[13px] font-medium text-white/90 transition hover:text-white"
                              >
                                {asset.name}
                              </Link>
                              <div className="mt-0.5 truncate text-[11px] text-white/40">
                                <span suppressHydrationWarning>
                                  {formatAssetTime(asset.importedAt, locale, assetsT('justNow'))}
                                </span>
                                <span className="mx-1.5 text-white/20">|</span>
                                <span>
                                  {formatFileSize(asset.metadata?.size, assetsT('unknownSize'))}
                                </span>
                              </div>
                              <Link
                                href={getEditorHref(locale, project.id)}
                                className="mt-0.5 block truncate text-[11px] text-white/35 transition hover:text-white/75"
                              >
                                {project.title}
                              </Link>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleStartCreating()}
                  disabled={creating}
                  className="group relative flex h-[138px] w-full items-center justify-center overflow-hidden rounded-[12px] border border-white/[0.08] transition duration-200 hover:border-white/[0.16] disabled:cursor-wait disabled:opacity-75"
                  style={{
                    background:
                      'radial-gradient(ellipse 70% 100% at 50% 0%, rgba(255, 255, 255, 0.045), transparent 68%), linear-gradient(180deg, #232220 0%, #1b1a19 100%)',
                    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.06)',
                  }}
                >
                  <span className="relative flex items-center gap-3">
                    <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#c96442] text-[#faf9f5] shadow-[0_2px_8px_rgba(0,0,0,0.35)] transition group-hover:scale-105 group-hover:bg-[#d97757]">
                      <Plus size={17} strokeWidth={2.25} />
                    </span>
                    <span className="text-[18px] font-semibold tracking-tight text-white">
                      {t('startCreating')}
                    </span>
                  </span>
                </button>

                <section className="mt-3.5 grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {featureCards.map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.key}
                        type="button"
                        onClick={card.onClick}
                        className="group relative flex h-[78px] items-center gap-3.5 overflow-hidden rounded-[10px] border border-white/[0.06] bg-[#1e1e1c] px-4 text-left transition hover:border-white/[0.12] hover:bg-[#252422]"
                      >
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0"
                          style={{ background: card.tint }}
                        />
                        <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-white/[0.07] bg-white/[0.04]">
                          <Icon
                            size={17}
                            strokeWidth={ICON_STROKE_WIDTH}
                            className={card.iconColor}
                          />
                        </span>
                        <span className="relative min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-white/90">
                            {t(`features.${card.key}.title`)}
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-white/45">
                            {t(`features.${card.key}.description`)}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </section>

                <section className="mt-7 scroll-mt-6">
                  {projectNotice && (
                    <div
                      role="alert"
                      className="mb-3.5 flex items-center justify-between gap-3 rounded-[9px] border border-white/[0.09] bg-[#1e1e1c] px-3.5 py-2.5 text-xs text-white/90"
                    >
                      <span>{projectNotice}</span>
                      <button
                        type="button"
                        onClick={() => setProjectNotice(null)}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-white/60 transition hover:bg-white/[0.08] hover:text-white"
                        aria-label={t('cancelSelection')}
                      >
                        <X size={14} strokeWidth={ICON_STROKE_WIDTH} />
                      </button>
                    </div>
                  )}

                  <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-baseline gap-2">
                      <h2 className="text-[15px] font-semibold text-white/92">
                        {t('localDrafts')}
                      </h2>
                      <span className="text-xs text-white/38">({visibleProjects.length})</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="relative">
                        <Search
                          size={14}
                          strokeWidth={ICON_STROKE_WIDTH}
                          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-white/38"
                        />
                        <input
                          value={query}
                          onChange={(event) => setQuery(event.target.value)}
                          placeholder={t('search')}
                          className="h-8 w-44 rounded-[8px] border border-white/[0.07] bg-[#1e1e1c] pl-8 pr-2.5 text-xs text-white placeholder:text-white/35 focus:border-[#d97757]/50 focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center rounded-[8px] border border-white/[0.07] bg-[#1e1e1c] p-0.5">
                        <button
                          type="button"
                          onClick={() => setViewMode('grid')}
                          className={`flex h-7 w-7 items-center justify-center rounded-[6px] transition ${
                            viewMode === 'grid'
                              ? 'bg-white/[0.12] text-white'
                              : 'text-white/50 hover:text-white/85'
                          }`}
                          title={assetsT('gridView')}
                        >
                          <LayoutGrid size={14} strokeWidth={ICON_STROKE_WIDTH} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode('list')}
                          className={`flex h-7 w-7 items-center justify-center rounded-[6px] transition ${
                            viewMode === 'list'
                              ? 'bg-white/[0.12] text-white'
                              : 'text-white/50 hover:text-white/85'
                          }`}
                          title={assetsT('listView')}
                        >
                          <List size={14} strokeWidth={ICON_STROKE_WIDTH} />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => setSortMode(sortMode === 'recent' ? 'oldest' : 'recent')}
                        className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-white/[0.07] bg-[#1e1e1c] text-white/65 transition hover:bg-[#262523] hover:text-white"
                        title={sortMode === 'recent' ? t('recentFirst') : t('oldestFirst')}
                      >
                        <Clock3 size={14} strokeWidth={ICON_STROKE_WIDTH} />
                      </button>

                      <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-white/10" />

                      <button
                        type="button"
                        onClick={() => void handleOpenImportPicker()}
                        className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-white/[0.07] bg-[#1e1e1c] px-2.5 text-xs font-medium text-white/82 transition hover:bg-[#262523] hover:text-white"
                      >
                        <FolderInput size={14} strokeWidth={ICON_STROKE_WIDTH} />
                        <span>{t('importProject')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (selectionMode) {
                            clearProjectSelection();
                          } else {
                            setSelectionMode(true);
                          }
                        }}
                        className={`inline-flex h-8 items-center gap-1.5 rounded-[8px] border px-2.5 text-xs font-medium transition ${
                          selectionMode
                            ? 'border-[#d97757]/45 bg-[#d97757]/12 text-[#eb9f85]'
                            : 'border-white/[0.07] bg-[#1e1e1c] text-white/82 hover:bg-[#262523] hover:text-white'
                        }`}
                      >
                        <CheckSquare size={14} strokeWidth={ICON_STROKE_WIDTH} />
                        <span>{selectionMode ? t('cancelSelection') : t('selectProjects')}</span>
                      </button>
                    </div>
                  </div>

                  {selectionMode && (
                    <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-[9px] border border-white/[0.07] bg-[#1e1e1c] px-3.5 py-2 text-xs">
                      <div className="flex items-center gap-3">
                        <span className="font-medium text-[#eb9f85]">
                          {t('selectedProjects', { count: selectedProjectIds.length })}
                        </span>
                        <button
                          type="button"
                          onClick={toggleAllFilteredProjects}
                          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-white/[0.07] bg-white/[0.04] px-2.5 text-white/80 transition hover:bg-white/[0.09] hover:text-white"
                        >
                          {allFilteredProjectsSelected ? (
                            <CheckSquare size={13} strokeWidth={ICON_STROKE_WIDTH} />
                          ) : (
                            <Square size={13} strokeWidth={ICON_STROKE_WIDTH} />
                          )}
                          <span>
                            {allFilteredProjectsSelected
                              ? t('clearVisibleSelection')
                              : t('selectAllProjects')}
                          </span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleExportSelectedProjects}
                          disabled={selectedProjectIds.length === 0}
                          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-white/[0.07] bg-white/[0.04] px-2.5 text-white/80 transition hover:bg-white/[0.09] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Download size={13} strokeWidth={ICON_STROKE_WIDTH} />
                          <span>{t('exportSelectedProjects')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleDeleteSelectedProjects}
                          disabled={selectedProjectIds.length === 0}
                          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-red-400/20 bg-red-500/10 px-2.5 text-red-200 transition hover:border-red-300/40 hover:bg-red-500/18 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Trash2 size={13} strokeWidth={ICON_STROKE_WIDTH} />
                          <span>{t('deleteSelectedProjects')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={clearProjectSelection}
                          className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-white/[0.07] bg-white/[0.04] px-2.5 text-white/75 transition hover:bg-white/[0.09] hover:text-white"
                        >
                          <X size={13} strokeWidth={ICON_STROKE_WIDTH} />
                          <span>{t('cancelSelection')}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {visibleProjects.length === 0 ? (
                    <div className="grid min-h-[240px] place-items-center rounded-[12px] border border-white/[0.06] bg-[#191918] px-6 py-10">
                      <div className="max-w-md text-center">
                        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-[10px] border border-white/[0.07] bg-white/[0.04] text-white/35">
                          <Clapperboard size={22} strokeWidth={ICON_STROKE_WIDTH} />
                        </div>
                        <div className="text-[15px] font-semibold text-white/90">
                          {t('noDrafts')}
                        </div>
                        <p className="mt-1.5 text-xs leading-6 text-white/45">
                          {t('noDraftsDescription')}
                        </p>
                        <div className="mt-4 flex justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleStartCreating()}
                            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[#d97757]/35 bg-[#d97757]/14 px-3.5 text-xs font-medium text-[#eb9f85] transition hover:bg-[#d97757]/22"
                          >
                            <Plus size={14} strokeWidth={ICON_STROKE_WIDTH} />
                            <span>{t('newStory')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleOpenImportPicker()}
                            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-white/[0.07] bg-[#1e1e1c] px-3.5 text-xs font-medium text-white/82 transition hover:bg-[#262523] hover:text-white"
                          >
                            <FolderInput size={14} strokeWidth={ICON_STROKE_WIDTH} />
                            <span>{t('importProject')}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : viewMode === 'grid' ? (
                    <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                      {visibleProjects.map((project) => {
                        const stats = getProjectStats(project);
                        const cover = getProjectCover(project);
                        const selected = selectedProjectIdSet.has(project.id);
                        return (
                          <article key={project.id} className="group min-w-0">
                            <div
                              className={`relative aspect-[16/10] w-full overflow-hidden rounded-[10px] border bg-[#1e1e1c] transition ${
                                selected
                                  ? 'border-[#d97757] ring-1 ring-[#d97757]/40'
                                  : 'border-white/[0.07] group-hover:border-white/[0.16]'
                              }`}
                            >
                              <Link
                                href={getEditorHref(locale, project.id)}
                                onClick={(event) => {
                                  if (!selectionMode) return;
                                  event.preventDefault();
                                  toggleProjectSelection(project.id);
                                }}
                                className="relative flex h-full w-full items-center justify-center"
                                style={
                                  cover
                                    ? undefined
                                    : {
                                        background:
                                          'linear-gradient(180deg, #21201e 0%, #1a1918 100%)',
                                      }
                                }
                              >
                                {cover ? (
                                  <img
                                    src={cover}
                                    alt={project.title}
                                    className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                                  />
                                ) : (
                                  <>
                                    <span
                                      aria-hidden="true"
                                      className="pointer-events-none absolute inset-0"
                                      style={{
                                        backgroundImage:
                                          'radial-gradient(circle, rgba(250, 249, 245, 0.055) 1px, transparent 1px)',
                                        backgroundSize: '16px 16px',
                                      }}
                                    />
                                    <span className="relative flex h-9 w-9 items-center justify-center rounded-[8px] border border-white/[0.06] bg-white/[0.03] text-[#87867f] transition group-hover:border-white/[0.12] group-hover:text-[#c2c0b6]">
                                      <Clapperboard size={17} strokeWidth={1.65} />
                                    </span>
                                  </>
                                )}
                              </Link>

                              <button
                                type="button"
                                onClick={() => toggleProjectSelection(project.id)}
                                aria-pressed={selected}
                                className={`absolute left-2 top-2 z-20 flex h-6 w-6 items-center justify-center rounded-[6px] border transition ${
                                  selected
                                    ? 'border-[#c96442] bg-[#c96442] text-[#faf9f5] opacity-100'
                                    : selectionMode
                                      ? 'border-white/25 bg-black/70 text-white/80 opacity-100 hover:border-white/50'
                                      : 'border-white/20 bg-black/65 text-white/80 opacity-0 group-hover:opacity-100 focus:opacity-100'
                                }`}
                                title={selected ? t('deselectProject') : t('selectProject')}
                              >
                                {selected ? (
                                  <Check size={13} strokeWidth={2.25} />
                                ) : (
                                  <Square size={12} strokeWidth={ICON_STROKE_WIDTH} />
                                )}
                              </button>

                              {!selectionMode && (
                                <div className="absolute bottom-2 right-2 z-20 flex items-center gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                                  <button
                                    type="button"
                                    onClick={() => void handleRename(project)}
                                    className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-black/72 text-white/80 transition hover:bg-black/90 hover:text-white"
                                    title={t('rename')}
                                  >
                                    <Edit3 size={12} strokeWidth={ICON_STROKE_WIDTH} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDuplicate(project)}
                                    className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-black/72 text-white/80 transition hover:bg-black/90 hover:text-white"
                                    title={t('duplicate')}
                                  >
                                    <Copy size={12} strokeWidth={ICON_STROKE_WIDTH} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => exportProjectJson(project)}
                                    className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-black/72 text-white/80 transition hover:bg-black/90 hover:text-white"
                                    title={t('exportBackup')}
                                  >
                                    <Download size={12} strokeWidth={ICON_STROKE_WIDTH} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(project.id, project.title)}
                                    className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-black/72 text-white/80 transition hover:bg-black/90 hover:text-red-300"
                                    title={t('deleteProject')}
                                  >
                                    <Trash2 size={12} strokeWidth={ICON_STROKE_WIDTH} />
                                  </button>
                                </div>
                              )}
                            </div>

                            <div className="mt-2 px-0.5">
                              <Link
                                href={getEditorHref(locale, project.id)}
                                onClick={(event) => {
                                  if (!selectionMode) return;
                                  event.preventDefault();
                                  toggleProjectSelection(project.id);
                                }}
                                className="block truncate text-[13px] font-medium text-[#faf9f5]/90 transition hover:text-[#faf9f5]"
                              >
                                {project.title}
                              </Link>
                              <div className="mt-0.5 truncate text-[11px] text-[#87867f]">
                                <span suppressHydrationWarning>
                                  {formatProjectTime(
                                    project.updatedAt,
                                    locale,
                                    assetsT('justNow')
                                  )}
                                </span>
                                <span className="mx-1.5 text-white/20">|</span>
                                <span>
                                  {t('projectCardStats', {
                                    nodes: stats.nodes,
                                    assets: stats.assets,
                                  })}
                                </span>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {visibleProjects.map((project) => {
                        const stats = getProjectStats(project);
                        const cover = getProjectCover(project);
                        const selected = selectedProjectIdSet.has(project.id);
                        return (
                          <article
                            key={project.id}
                            className={`group flex items-center gap-3.5 rounded-[10px] border px-3 py-2.5 transition ${
                              selected
                                ? 'border-[#d97757]/55 bg-[#d97757]/[0.07]'
                                : 'border-white/[0.07] bg-[#1e1e1c] hover:border-white/[0.13] hover:bg-[#252422]'
                            }`}
                          >
                            {(selectionMode || selected) && (
                              <button
                                type="button"
                                onClick={() => toggleProjectSelection(project.id)}
                                aria-pressed={selected}
                                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border transition ${
                                  selected
                                    ? 'border-[#c96442] bg-[#c96442] text-[#faf9f5]'
                                    : 'border-white/20 bg-white/[0.04] text-white/75 hover:border-white/45'
                                }`}
                                title={selected ? t('deselectProject') : t('selectProject')}
                              >
                                {selected ? (
                                  <Check size={13} strokeWidth={2.25} />
                                ) : (
                                  <Square size={12} strokeWidth={ICON_STROKE_WIDTH} />
                                )}
                              </button>
                            )}

                            <Link
                              href={getEditorHref(locale, project.id)}
                              onClick={(event) => {
                                if (!selectionMode) return;
                                event.preventDefault();
                                toggleProjectSelection(project.id);
                              }}
                              className="relative flex h-11 w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-[7px] border border-white/[0.07] bg-[#1e1e1c]"
                              style={
                                cover
                                  ? undefined
                                  : {
                                      background:
                                        'linear-gradient(180deg, #21201e 0%, #1a1918 100%)',
                                    }
                              }
                            >
                              {cover ? (
                                <img
                                  src={cover}
                                  alt={project.title}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <Clapperboard
                                  size={16}
                                  strokeWidth={1.65}
                                  className="text-[#87867f]"
                                />
                              )}
                            </Link>

                            <div className="min-w-0 flex-1">
                              <Link
                                href={getEditorHref(locale, project.id)}
                                onClick={(event) => {
                                  if (!selectionMode) return;
                                  event.preventDefault();
                                  toggleProjectSelection(project.id);
                                }}
                                className="block truncate text-[13px] font-medium text-[#faf9f5]/90 transition hover:text-[#faf9f5]"
                              >
                                {project.title}
                              </Link>
                              <div className="mt-0.5 truncate text-[11px] text-[#87867f]">
                                <span suppressHydrationWarning>
                                  {formatProjectTime(
                                    project.updatedAt,
                                    locale,
                                    assetsT('justNow')
                                  )}
                                </span>
                                <span className="mx-1.5 text-white/20">|</span>
                                <span>
                                  {t('projectCardStats', {
                                    nodes: stats.nodes,
                                    assets: stats.assets,
                                  })}
                                </span>
                              </div>
                            </div>

                            {!selectionMode && (
                              <div className="flex shrink-0 items-center gap-1.5">
                                <Link
                                  href={getEditorHref(locale, project.id)}
                                  className="hidden h-7 items-center gap-1.5 rounded-[7px] border border-white/[0.07] bg-white/[0.04] px-2.5 text-xs font-medium text-white/75 transition hover:bg-white/[0.09] hover:text-white sm:inline-flex"
                                >
                                  <GitBranch size={13} strokeWidth={ICON_STROKE_WIDTH} />
                                  <span>{t('openBlueprint')}</span>
                                </Link>
                                <Link
                                  href={getNodesHref(locale, project.id)}
                                  className="hidden h-7 items-center gap-1.5 rounded-[7px] border border-white/[0.07] bg-white/[0.04] px-2.5 text-xs font-medium text-white/75 transition hover:bg-white/[0.09] hover:text-white md:inline-flex"
                                >
                                  <Clapperboard size={13} strokeWidth={ICON_STROKE_WIDTH} />
                                  <span>{t('openNodeTimeline')}</span>
                                </Link>
                                <Link
                                  href={getPlayHref(locale, project.id)}
                                  className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-white/[0.07] bg-white/[0.04] text-white/75 transition hover:bg-white/[0.09] hover:text-white"
                                  title={t('preview')}
                                >
                                  <Play size={13} strokeWidth={ICON_STROKE_WIDTH} />
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => void handleRename(project)}
                                  className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-white/[0.07] bg-white/[0.04] text-white/75 transition hover:bg-white/[0.09] hover:text-white"
                                  title={t('rename')}
                                >
                                  <Edit3 size={13} strokeWidth={ICON_STROKE_WIDTH} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDuplicate(project)}
                                  className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-white/[0.07] bg-white/[0.04] text-white/75 transition hover:bg-white/[0.09] hover:text-white"
                                  title={t('duplicate')}
                                >
                                  <Copy size={13} strokeWidth={ICON_STROKE_WIDTH} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => exportProjectJson(project)}
                                  className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-white/[0.07] bg-white/[0.04] text-white/75 transition hover:bg-white/[0.09] hover:text-white"
                                  title={t('exportBackup')}
                                >
                                  <Download size={13} strokeWidth={ICON_STROKE_WIDTH} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDelete(project.id, project.title)}
                                  className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-white/[0.07] bg-white/[0.04] text-white/75 transition hover:border-red-400/35 hover:text-red-300"
                                  title={t('deleteProject')}
                                >
                                  <Trash2 size={13} strokeWidth={ICON_STROKE_WIDTH} />
                                </button>
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              </>
            )}

            <div className="h-8" />
          </div>
        </div>
      </section>

      <RenameAssetModal
        isOpen={Boolean(renamingAsset)}
        onClose={() => setRenamingAsset(null)}
        onConfirm={handleRenameAsset}
        currentName={renamingAsset?.asset.name ?? ''}
      />
      <DeleteAssetModal
        isOpen={Boolean(deletingAsset)}
        onClose={() => setDeletingAsset(null)}
        onConfirm={handleConfirmDeleteAsset}
      />
    </main>
  );
}
