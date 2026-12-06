'use client';

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';

import {
  ArrowUp,
  Blocks,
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
  MessageSquare,
  PackageOpen,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

import { AddContextPopover } from '@/app/_components/ai/AddContextPopover';
import { assetToChatAttachment } from '@/app/_components/ai/chatAttachments';
import { PluginMentionPopover } from '@/app/_components/ai/PluginMentionPopover';
import {
  applyPluginMentionSelection,
  detectActiveMentionQuery,
  extractMentionedPluginIds,
  filterPluginMentionOptions,
  findAtomicMentionBeforeCaret,
  insertAtTrigger,
  PluginMentionOption,
  tokenizeTextWithPluginMentions,
} from '@/app/_components/ai/pluginMentions';
import { useMediaPluginsCatalog } from '@/app/_components/ai/useMediaPluginsCatalog';
import AppSettingsModal from '@/app/_components/local/AppSettingsModal';
import { useAppWindowActions } from '@/app/_components/local/AppWindowFrame';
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
  listRecentAiSessions,
  RecentAiSessionItem,
  recordRecentAiSession,
  removeRecentAiSession,
  setPendingAiPrompt,
} from '@/app/_core/ai';
import { executeCommand } from '@/app/_core/commands';
import {
  canUseNativeAssetPicker,
  createAndSaveProject,
  deleteProject,
  duplicateProject,
  exportProjectJson,
  importAssetFile,
  importAssetFromNativePicker,
  listProjects,
  openProjectFromDiskOrFile,
  prewarmProjectForEditor,
  saveProject,
} from '@/app/_core/persistence';
import { useProjectStore } from '@/app/_core/store';
import { OpenFMVAsset, OpenFMVProject } from '@/app/_types';
import { getLocalizedPath } from '@/app/_utils/localePaths';
import { resolveMediaSrc } from '@/app/_utils/mediaSrc';

type WorkspaceView = 'home' | 'assets';
type BottomTab = 'projects' | 'sessions';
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
  const aiT = useTranslations('ai');
  const assetsT = useTranslations('assets');
  const windowActions = useAppWindowActions();
  const projectFileInputRef = useRef<HTMLInputElement>(null);
  const assetFileInputRef = useRef<HTMLInputElement>(null);
  const heroPromptInputRef = useRef<HTMLInputElement>(null);
  const heroHighlightRef = useRef<HTMLDivElement>(null);
  const heroFileInputRef = useRef<HTMLInputElement>(null);
  const heroFormContainerRef = useRef<HTMLDivElement>(null);
  const heroAddContextRef = useRef<HTMLDivElement>(null);
  const heroPendingCaretRef = useRef<number | null>(null);
  const prewarmedProjectsRef = useRef<Set<string>>(new Set());

  const {
    options: mentionOptions,
    knownPluginIds,
    inspectJimengOnce,
  } = useMediaPluginsCatalog();

  const [projects, setProjects] = useState<OpenFMVProject[]>([]);
  const [recentSessions, setRecentSessions] = useState<RecentAiSessionItem[]>([]);
  const [activeView, setActiveView] = useState<WorkspaceView>('home');
  const [activeBottomTab, setActiveBottomTab] = useState<BottomTab>('projects');
  const [showAllProjects, setShowAllProjects] = useState(false);
  const [heroPrompt, setHeroPrompt] = useState('');
  const [heroAttachments, setHeroAttachments] = useState<OpenFMVAsset[]>([]);
  const [heroAddContextOpen, setHeroAddContextOpen] = useState(false);
  const [heroCaretIndex, setHeroCaretIndex] = useState(0);
  const [heroMentionDismissedStart, setHeroMentionDismissedStart] = useState<number | null>(null);
  const [heroMentionActiveIndex, setHeroMentionActiveIndex] = useState(0);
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
  const [showStandaloneSettings, setShowStandaloneSettings] = useState(false);

  const heroActiveMentionQuery = useMemo(() => {
    const effectiveCaret = Math.min(heroCaretIndex, heroPrompt.length);
    return detectActiveMentionQuery(heroPrompt, effectiveCaret);
  }, [heroCaretIndex, heroPrompt]);

  const isHeroMentionOpen =
    Boolean(heroActiveMentionQuery) && heroMentionDismissedStart !== heroActiveMentionQuery?.start;

  const filteredHeroMentionOptions = useMemo(
    () => filterPluginMentionOptions(mentionOptions, heroActiveMentionQuery?.query ?? ''),
    [heroActiveMentionQuery?.query, mentionOptions]
  );

  const safeHeroMentionActiveIndex =
    filteredHeroMentionOptions.length > 0
      ? Math.min(heroMentionActiveIndex, filteredHeroMentionOptions.length - 1)
      : 0;

  const heroMentionedPluginIds = useMemo(
    () => extractMentionedPluginIds(heroPrompt, knownPluginIds),
    [heroPrompt, knownPluginIds]
  );

  const heroHighlightTokens = useMemo(
    () => tokenizeTextWithPluginMentions(heroPrompt, knownPluginIds),
    [heroPrompt, knownPluginIds]
  );

  useEffect(() => {
    if (!isHeroMentionOpen) return;
    inspectJimengOnce();
  }, [inspectJimengOnce, isHeroMentionOpen]);

  useEffect(() => {
    setHeroMentionActiveIndex(0);
  }, [heroActiveMentionQuery?.query, heroActiveMentionQuery?.start]);

  useEffect(() => {
    if (!heroActiveMentionQuery) {
      setHeroMentionDismissedStart(null);
    }
  }, [heroActiveMentionQuery]);

  useEffect(() => {
    if (!isHeroMentionOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (!heroFormContainerRef.current?.contains(event.target as Node)) {
        setHeroMentionDismissedStart(heroActiveMentionQuery?.start ?? null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [heroActiveMentionQuery?.start, isHeroMentionOpen]);

  useLayoutEffect(() => {
    const pending = heroPendingCaretRef.current;
    if (pending === null) return;
    heroPendingCaretRef.current = null;
    const el = heroPromptInputRef.current;
    if (!el) return;
    const clamped = Math.min(pending, el.value.length);
    el.focus();
    el.setSelectionRange(clamped, clamped);
  }, [heroPrompt]);

  const setHeroPromptAndCaret = (nextText: string, nextCaret: number) => {
    heroPendingCaretRef.current = nextCaret;
    setHeroPrompt(nextText);
    setHeroCaretIndex(nextCaret);
    setHeroMentionDismissedStart(null);
  };

  const handleSelectHeroMentionPlugin = (plugin: PluginMentionOption) => {
    const range = heroActiveMentionQuery ?? {
      start: heroPrompt.length,
      end: heroPrompt.length,
    };
    const applied = applyPluginMentionSelection(heroPrompt, range, plugin.id);
    setHeroPromptAndCaret(applied.text, applied.caretIndex);
  };

  useEffect(() => {
    if (!heroAddContextOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (!heroAddContextRef.current?.contains(event.target as Node)) {
        setHeroAddContextOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHeroAddContextOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [heroAddContextOpen]);

  const handleImportHeroFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    try {
      const imported: OpenFMVAsset[] = [];
      for (const file of list) {
        imported.push(await importAssetFile(file));
      }
      if (imported.length > 0) {
        setHeroAttachments((current) => [...current, ...imported]);
      }
    } catch (error) {
      console.error('Failed to attach files on home prompt:', error);
    }
  };

  const handleSelectHeroFilesFromMenu = async () => {
    setHeroAddContextOpen(false);
    if (creating) return;
    if (canUseNativeAssetPicker()) {
      try {
        const asset = await importAssetFromNativePicker();
        if (asset) {
          setHeroAttachments((current) => [...current, asset]);
        }
      } catch (error) {
        console.error('Failed to attach native file on home prompt:', error);
      }
      return;
    }
    heroFileInputRef.current?.click();
  };

  const handleSelectHeroMentionsFromMenu = () => {
    setHeroAddContextOpen(false);
    if (creating) return;
    const el = heroPromptInputRef.current;
    const start = el?.selectionStart ?? heroPrompt.length;
    const end = el?.selectionEnd ?? start;
    const inserted = insertAtTrigger(heroPrompt, start, end);
    setHeroPromptAndCaret(inserted.text, inserted.caretIndex);
  };

  const handleHeroInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;

    if (isHeroMentionOpen) {
      if (event.key === 'ArrowDown' && filteredHeroMentionOptions.length > 0) {
        event.preventDefault();
        setHeroMentionActiveIndex((current) => (current + 1) % filteredHeroMentionOptions.length);
        return;
      }
      if (event.key === 'ArrowUp' && filteredHeroMentionOptions.length > 0) {
        event.preventDefault();
        setHeroMentionActiveIndex(
          (current) => (current - 1 + filteredHeroMentionOptions.length) % filteredHeroMentionOptions.length
        );
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && filteredHeroMentionOptions.length > 0) {
        event.preventDefault();
        const chosen = filteredHeroMentionOptions[safeHeroMentionActiveIndex];
        if (chosen) {
          handleSelectHeroMentionPlugin(chosen);
        }
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setHeroMentionDismissedStart(heroActiveMentionQuery?.start ?? null);
        return;
      }
    }

    if (event.key === 'Backspace') {
      const el = event.currentTarget;
      const start = el.selectionStart ?? heroPrompt.length;
      const end = el.selectionEnd ?? start;
      if (start === end) {
        const atomic = findAtomicMentionBeforeCaret(heroPrompt, start, knownPluginIds);
        if (atomic) {
          event.preventDefault();
          const nextText = `${heroPrompt.slice(0, atomic.start)}${heroPrompt.slice(atomic.end)}`;
          setHeroPromptAndCaret(nextText, atomic.start);
        }
      }
    }
  };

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
    setRecentSessions(listRecentAiSessions());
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

  const handlePrewarmProject = (project: OpenFMVProject) => {
    const key = `${project.id}:${project.updatedAt}`;
    if (prewarmedProjectsRef.current.has(key)) return;
    prewarmedProjectsRef.current.add(key);

    const prewarmed = prewarmProjectForEditor(project.id);
    router.prefetch?.(getEditorHref(locale, project.id));

    const cover = getProjectCover(prewarmed ?? project);
    const resolvedCover = resolveMediaSrc(cover) || cover;
    if (resolvedCover && typeof Image !== 'undefined') {
      const preloadImage = new Image();
      preloadImage.src = resolvedCover;
    }
  };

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

  const handleHeroPromptSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = heroPrompt.trim();
    if ((!trimmed && heroAttachments.length === 0) || creating) {
      if (!trimmed && heroAttachments.length === 0) heroPromptInputRef.current?.focus();
      return;
    }
    setCreating(true);
    try {
      const fallbackPrompt = trimmed || heroAttachments.map((asset) => asset.name).join(', ');
      const derivedTitle = fallbackPrompt.slice(0, 24) || t('untitledProject');
      let project = await createAndSaveProject(derivedTitle);
      let chatAttachments = heroAttachments.map(assetToChatAttachment);
      if (heroAttachments.length > 0) {
        const added = executeCommand(project, {
          type: 'assets.add',
          payload: { assets: heroAttachments },
        });
        if (added.ok) {
          project = await saveProject(added.project);
          chatAttachments = project.assets.map(assetToChatAttachment);
        }
      }
      setPendingAiPrompt({
        projectId: project.id,
        prompt: trimmed,
        autoSend: true,
        ...(chatAttachments.length > 0 ? { attachments: chatAttachments } : {}),
      });
      setRecentSessions(
        recordRecentAiSession({
          projectId: project.id,
          projectTitle: project.title,
          prompt: fallbackPrompt,
        })
      );
      setHeroPrompt('');
      setHeroAttachments([]);
      setProjectNotice(null);
      refreshProjects();
      router.push(getEditorHref(locale, project.id));
    } catch (error) {
      console.error('Failed to create project from Agent prompt', error);
      const message = t('openProjectFailed');
      setProjectNotice(message);
      alert(message);
    } finally {
      setCreating(false);
    }
  };

  const handleOpenRecentSession = async (session: RecentAiSessionItem) => {
    const existingProject = projects.find((item) => item.id === session.projectId);
    if (existingProject) {
      setPendingAiPrompt({
        projectId: existingProject.id,
        prompt: '',
        openDrawerOnly: true,
        ...(session.chatSessionId ? { chatSessionId: session.chatSessionId } : {}),
      });
      router.push(getEditorHref(locale, existingProject.id));
      return;
    }

    if (creating) return;
    setCreating(true);
    try {
      const title = session.projectTitle || session.prompt.slice(0, 24) || t('untitledProject');
      const project = await createAndSaveProject(title);
      setPendingAiPrompt({
        projectId: project.id,
        prompt: session.prompt,
        autoSend: true,
      });
      setRecentSessions(
        recordRecentAiSession({
          projectId: project.id,
          projectTitle: project.title,
          prompt: session.prompt,
        })
      );
      refreshProjects();
      router.push(getEditorHref(locale, project.id));
    } catch (error) {
      console.error('Failed to reopen session', error);
      const message = t('openProjectFailed');
      setProjectNotice(message);
      alert(message);
    } finally {
      setCreating(false);
    }
  };

  const handleRemoveRecentSession = (sessionId: string) => {
    setRecentSessions(removeRecentAiSession(sessionId));
  };

  const handleOpenMediaModelsSettings = () => {
    if (windowActions) {
      windowActions.openSettings('mediaProviders');
      return;
    }
    setShowStandaloneSettings(true);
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
    try {
      await duplicateProject(project.id, t('copyTitle', { title: project.title }));
      refreshProjects();
    } catch (error) {
      console.error('Failed to duplicate local project', error);
      alert(error instanceof Error ? error.message : t('openProjectFailed'));
    }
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

  const latestAsset = useMemo(() => {
    if (assets.length === 0) return null;
    return [...assets].sort(
      (first, second) =>
        new Date(second.asset.importedAt).getTime() - new Date(first.asset.importedAt).getTime()
    )[0] ?? null;
  }, [assets]);

  const displayedProjects = useMemo(
    () => (showAllProjects ? visibleProjects : visibleProjects.slice(0, 5)),
    [showAllProjects, visibleProjects]
  );

  const displayedSessions = useMemo(
    () => (showAllProjects ? recentSessions : recentSessions.slice(0, 5)),
    [recentSessions, showAllProjects]
  );

  const featureCards = [
    {
      key: 'nodeStory' as const,
      tag: 'FLOW',
      icon: GitBranch,
      onClick: () => {
        if (latestProject) {
          router.push(getEditorHref(locale, latestProject.id));
        } else {
          void handleStartCreating();
        }
      },
    },
    {
      key: 'nodeTimeline' as const,
      tag: 'TRACKS',
      icon: Clapperboard,
      onClick: () => {
        if (latestProject) {
          router.push(getNodesHref(locale, latestProject.id));
        } else {
          void handleStartCreating();
        }
      },
    },
    {
      key: 'interactivePreview' as const,
      tag: 'PLAY',
      icon: Play,
      onClick: () => {
        if (latestProject) {
          router.push(getPlayHref(locale, latestProject.id));
        } else {
          void handleStartCreating();
        }
      },
    },
    {
      key: 'assetStudio' as const,
      tag: 'CANVAS',
      icon: Sparkles,
      onClick: () => {
        if (latestAsset) {
          router.push(getAssetStudioHref(locale, latestAsset.project.id, latestAsset.asset.id));
        } else {
          setActiveView('assets');
        }
      },
    },
    {
      key: 'mediaModels' as const,
      tag: 'PLUGINS',
      icon: Blocks,
      onClick: handleOpenMediaModelsSettings,
    },
    {
      key: 'localExport' as const,
      tag: 'BUNDLE',
      icon: PackageOpen,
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
        <div
          data-testid="workspace-scroll-container"
          className="openfmv-subtle-scrollbar min-w-0 flex-1 overflow-y-auto px-7 py-5"
        >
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
              <div className="mx-auto w-full max-w-[1160px] pt-3">
                <section className="relative">
                  <h1 className="text-center text-[22px] font-semibold tracking-tight text-[#faf9f5] sm:text-[26px]">
                    {t('heroGreeting')}
                  </h1>

                  <div className="relative mx-auto mt-5 flex w-full max-w-[940px] items-center justify-center py-2">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none hidden lg:block"
                    >
                      <svg
                        viewBox="0 0 940 220"
                        className="absolute inset-0 h-full w-full"
                        fill="none"
                      >
                        <path
                          d="M148 110 C 172 110, 174 110, 188 110"
                          stroke="rgba(250,249,245,0.16)"
                          strokeWidth="1.2"
                          strokeDasharray="3 3"
                        />
                        <path
                          d="M752 88 C 782 88, 782 60, 804 60"
                          stroke="#d97757"
                          strokeOpacity="0.45"
                          strokeWidth="1.2"
                        />
                        <path
                          d="M752 132 C 782 132, 782 158, 804 158"
                          stroke="rgba(250,249,245,0.16)"
                          strokeWidth="1.2"
                        />
                      </svg>

                      <div className="absolute left-1 top-1/2 w-[144px] -translate-y-1/2 rounded-[10px] border border-white/[0.07] bg-[#1a1918]/85 p-3 opacity-80">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[9px] uppercase tracking-wider text-[#87867f]">
                            SCENE 01
                          </span>
                          <span className="h-2 w-2 rounded-full border border-[#d97757]/70 bg-[#d97757]/35" />
                        </div>
                        <div className="mt-2.5 space-y-1.5">
                          <span className="block h-1.5 w-4/5 rounded-full bg-white/20" />
                          <span className="block h-1.5 w-3/5 rounded-full bg-white/10" />
                        </div>
                        <div className="mt-3 flex items-center gap-1">
                          <span className="h-1 flex-1 rounded-full bg-[#d97757]/45" />
                          <span className="h-1 w-6 rounded-full bg-white/12" />
                        </div>
                      </div>

                      <div className="absolute right-1 top-6 w-[132px] rounded-[10px] border border-[#d97757]/25 bg-[#1b1918]/90 p-2.5 opacity-85">
                        <div className="flex items-center justify-between">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#d97757]" />
                          <span className="rounded bg-[#d97757]/15 px-1.5 py-0.5 font-mono text-[9px] text-[#eb9f85]">
                            QTE · 05s
                          </span>
                        </div>
                        <div className="mt-2 space-y-1">
                          <span className="block h-1.5 w-3/4 rounded-full bg-[#faf9f5]/25" />
                          <span className="block h-1 w-1/2 rounded-full bg-white/12" />
                        </div>
                      </div>

                      <div className="absolute bottom-6 right-1 w-[132px] rounded-[10px] border border-white/[0.07] bg-[#1a1918]/85 p-2.5 opacity-75">
                        <div className="flex items-center justify-between">
                          <span className="h-1.5 w-1.5 rounded-full bg-white/30" />
                          <span className="font-mono text-[9px] text-[#87867f]">BRANCH B</span>
                        </div>
                        <div className="mt-2 space-y-1">
                          <span className="block h-1.5 w-2/3 rounded-full bg-white/18" />
                          <span className="block h-1 w-1/2 rounded-full bg-white/10" />
                        </div>
                      </div>
                    </div>

                    <div className="relative z-10 flex min-h-[214px] w-full max-w-[564px] flex-col justify-between rounded-[16px] border border-white/[0.09] bg-[#1a1918] p-4 shadow-[0_24px_64px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.06)]">
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[16px]"
                      >
                        <span
                          className="absolute inset-0"
                          style={{
                            backgroundImage:
                              'radial-gradient(circle, rgba(250, 249, 245, 0.09) 1px, transparent 1px)',
                            backgroundSize: '18px 18px',
                          }}
                        />
                        <span
                          className="absolute inset-0"
                          style={{
                            background:
                              'radial-gradient(ellipse 68% 72% at 50% 0%, rgba(217, 119, 87, 0.07), transparent 72%)',
                          }}
                        />
                      </div>

                      <div className="relative z-10 flex items-center gap-3">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] tracking-[0.14em] text-[#87867f]">
                          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#d97757]" />
                          <span>BLUEPRINT</span>
                        </span>
                      </div>

                      <div className="relative z-10 my-5 flex justify-center">
                        <button
                          type="button"
                          data-testid="home-create-canvas"
                          onClick={() => void handleStartCreating()}
                          disabled={creating}
                          className="group inline-flex h-10 items-center gap-2.5 rounded-full border border-white/[0.12] bg-[#262523] px-5 text-[14px] font-semibold text-[#faf9f5] shadow-[0_8px_24px_rgba(0,0,0,0.36)] transition hover:border-[#d97757]/45 hover:bg-[#2d2b28] disabled:cursor-wait disabled:opacity-75"
                        >
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#c96442] text-[#faf9f5] transition group-hover:scale-105 group-hover:bg-[#d97757]">
                            <Plus size={13} strokeWidth={2.4} />
                          </span>
                          <span>{t('startCreating')}</span>
                        </button>
                      </div>

                      <div ref={heroFormContainerRef} className="relative z-20 w-full">
                        <input
                          ref={heroFileInputRef}
                          type="file"
                          multiple
                          accept="image/*,video/*,audio/*,.txt,.md,.json,.srt,.csv"
                          data-testid="home-agent-file-input"
                          onChange={(event) => {
                            if (event.target.files) {
                              void handleImportHeroFiles(event.target.files);
                            }
                            event.target.value = '';
                          }}
                          className="hidden"
                        />

                        {heroAttachments.length > 0 && (
                          <div className="mb-2 flex flex-wrap items-center gap-1.5 px-1">
                            {heroAttachments.map((asset) => (
                              <span
                                key={asset.id}
                                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-[#262523] py-0.5 pl-2 pr-1 text-[11px] font-medium text-[#ecebe6]"
                              >
                                <AssetTypeIcon type={asset.type} size={11.5} className="shrink-0 text-[#c2c0b6]" />
                                <span className="max-w-[140px] truncate">{asset.name}</span>
                                <button
                                  type="button"
                                  aria-label={aiT('removeAttachment', { name: asset.name })}
                                  onClick={() =>
                                    setHeroAttachments((current) => current.filter((item) => item.id !== asset.id))
                                  }
                                  className="grid h-4 w-4 place-items-center rounded-full text-white/55 transition hover:bg-white/[0.12] hover:text-white"
                                >
                                  <X size={10} strokeWidth={2.2} />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}

                        <PluginMentionPopover
                          open={isHeroMentionOpen}
                          items={filteredHeroMentionOptions}
                          activeIndex={safeHeroMentionActiveIndex}
                          onActiveIndexChange={setHeroMentionActiveIndex}
                          onSelect={handleSelectHeroMentionPlugin}
                          onOpenSettings={() => {
                            setHeroMentionDismissedStart(heroActiveMentionQuery?.start ?? null);
                            if (windowActions) {
                              windowActions.openSettings('mediaProviders');
                            } else {
                              setShowStandaloneSettings(true);
                            }
                          }}
                        />

                        <form
                          onSubmit={(event) => void handleHeroPromptSubmit(event)}
                          className="relative flex h-11 w-full items-center gap-2 rounded-full border border-white/[0.08] bg-[#232220]/95 pl-2 pr-1.5 transition focus-within:border-[#d97757]/45 focus-within:bg-[#282725]"
                        >
                          <div ref={heroAddContextRef} className="relative">
                            <AddContextPopover
                              open={heroAddContextOpen}
                              onSelectFiles={() => void handleSelectHeroFilesFromMenu()}
                              onSelectMentions={handleSelectHeroMentionsFromMenu}
                            />
                            <button
                              type="button"
                              data-testid="home-agent-add-context-trigger"
                              disabled={creating}
                              onClick={() => setHeroAddContextOpen((open) => !open)}
                              title={aiT('addContextTitle')}
                              aria-label={aiT('addContextTitle')}
                              aria-haspopup="menu"
                              aria-expanded={heroAddContextOpen}
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition disabled:opacity-45 ${
                                heroAddContextOpen || heroAttachments.length > 0 || heroMentionedPluginIds.length > 0
                                  ? 'border-[#d97757]/45 bg-[#d97757]/16 text-[#f5b49d]'
                                  : 'border-transparent bg-white/[0.05] text-[#a5a39a] hover:bg-white/[0.1] hover:text-[#faf9f5]'
                              }`}
                            >
                              <Plus size={14} strokeWidth={2} />
                            </button>
                          </div>

                          <div className="relative h-full min-w-0 flex-1 overflow-hidden">
                            {heroMentionedPluginIds.length > 0 && (
                              <div
                                ref={heroHighlightRef}
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre text-[13px] text-[#faf9f5]"
                              >
                                {heroHighlightTokens.map((token, index) => (
                                  token.type === 'mention' ? (
                                    <span
                                      key={`${token.pluginId}-${index}`}
                                      className="rounded-[4px] bg-[#d97757]/24 text-[#f6b8a2] shadow-[0_0_0_1px_rgba(217,119,87,0.38)]"
                                    >
                                      {token.value}
                                    </span>
                                  ) : (
                                    <React.Fragment key={index}>{token.value}</React.Fragment>
                                  )
                                ))}
                              </div>
                            )}
                            <input
                              ref={heroPromptInputRef}
                              type="text"
                              data-testid="home-agent-prompt-input"
                              value={heroPrompt}
                              onChange={(event) => {
                                setHeroPrompt(event.target.value);
                                setHeroCaretIndex(event.target.selectionStart ?? event.target.value.length);
                                setHeroMentionDismissedStart(null);
                                if (heroHighlightRef.current) {
                                  heroHighlightRef.current.scrollLeft = event.target.scrollLeft;
                                }
                              }}
                              onSelect={(event) => {
                                if (heroPendingCaretRef.current !== null) return;
                                const target = event.currentTarget;
                                setHeroCaretIndex(target.selectionStart ?? target.value.length);
                                if (heroHighlightRef.current) {
                                  heroHighlightRef.current.scrollLeft = target.scrollLeft;
                                }
                              }}
                              onScroll={(event) => {
                                if (heroHighlightRef.current) {
                                  heroHighlightRef.current.scrollLeft = event.currentTarget.scrollLeft;
                                }
                              }}
                              onKeyDown={handleHeroInputKeyDown}
                              placeholder={t('heroPromptPlaceholder')}
                              className={`relative z-10 h-full w-full bg-transparent text-[13px] placeholder:text-[#87867f] focus:outline-none ${
                                heroMentionedPluginIds.length > 0
                                  ? 'text-transparent caret-[#faf9f5] selection:bg-[#d97757]/30'
                                  : 'text-[#faf9f5]'
                              }`}
                            />
                          </div>

                          <button
                            type="submit"
                            data-testid="home-agent-prompt-submit"
                            disabled={creating}
                            title={t('heroPromptSend')}
                            aria-label={t('heroPromptSend')}
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
                              heroPrompt.trim() || heroAttachments.length > 0
                                ? 'bg-[#c96442] text-[#faf9f5] hover:bg-[#d97757]'
                                : 'bg-white/[0.08] text-white/40 hover:bg-white/[0.12] hover:text-white/75'
                            }`}
                          >
                            <ArrowUp size={15} strokeWidth={2.1} />
                          </button>
                        </form>
                      </div>
                    </div>
                  </div>
                </section>

                <section className="mt-7 grid grid-cols-1 gap-3.5 lg:grid-cols-[212px_minmax(0,1fr)]">
                  <button
                    type="button"
                    data-testid="home-local-folder-card"
                    onClick={() => void handleOpenImportPicker()}
                    className="group relative flex min-h-[216px] flex-col items-center justify-between overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#181817] px-4 py-5 text-center transition hover:border-[#d97757]/40 hover:bg-[#1d1c1a]"
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0"
                      style={{
                        backgroundImage:
                          'radial-gradient(circle, rgba(250, 249, 245, 0.085) 1px, transparent 1px)',
                        backgroundSize: '16px 16px',
                      }}
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0"
                      style={{
                        background:
                          'radial-gradient(circle at 50% 82%, rgba(217, 119, 87, 0.14), transparent 64%)',
                      }}
                    />

                    <div className="relative z-10">
                      <div className="text-[14.5px] font-semibold text-[#faf9f5]">
                        {t('localFolderCard.title')}
                      </div>
                      <div className="mt-1 text-[11.5px] leading-5 text-[#87867f]">
                        {t('localFolderCard.description')}
                      </div>
                    </div>

                    <div className="relative z-10 flex flex-1 items-center justify-center pt-2">
                      <svg
                        aria-hidden="true"
                        width="86"
                        height="66"
                        viewBox="0 0 86 66"
                        fill="none"
                        className="transition duration-300 group-hover:-translate-y-0.5"
                      >
                        <rect
                          x="14"
                          y="6"
                          width="58"
                          height="42"
                          rx="8"
                          fill="#201f1d"
                          stroke="rgba(250,249,245,0.14)"
                        />
                        <rect
                          x="9"
                          y="14"
                          width="68"
                          height="46"
                          rx="9"
                          fill="#1c1b1a"
                          stroke="rgba(217,119,87,0.42)"
                        />
                        <path d="M9 26H77" stroke="rgba(250,249,245,0.08)" />
                        <circle cx="17" cy="20" r="2" fill="#d97757" />
                        <rect x="23" y="18.8" width="22" height="2.4" rx="1.2" fill="rgba(250,249,245,0.35)" />
                        <path d="M26 42H40" stroke="rgba(250,249,245,0.22)" strokeWidth="1.3" />
                        <path d="M52 42C57 42 57 35 62 35" stroke="#d97757" strokeWidth="1.3" />
                        <path d="M52 42C57 42 57 49 62 49" stroke="rgba(250,249,245,0.2)" strokeWidth="1.3" />
                        <rect x="16" y="36" width="11" height="12" rx="3" fill="#262523" stroke="rgba(250,249,245,0.2)" />
                        <rect x="39" y="35" width="14" height="14" rx="3.5" fill="#d97757" fillOpacity="0.22" stroke="#d97757" strokeOpacity="0.7" />
                        <rect x="61" y="30" width="9" height="9" rx="2.5" fill="#262523" stroke="#d97757" strokeOpacity="0.55" />
                        <rect x="61" y="44" width="9" height="9" rx="2.5" fill="#262523" stroke="rgba(250,249,245,0.18)" />
                      </svg>
                    </div>
                  </button>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {featureCards.map((card) => {
                      const Icon = card.icon;
                      return (
                        <button
                          key={card.key}
                          type="button"
                          onClick={card.onClick}
                          className="group relative flex h-[102px] flex-col justify-between overflow-hidden rounded-[12px] border border-white/[0.06] bg-[#1c1c1b] p-4 text-left transition hover:border-white/[0.13] hover:bg-[#232220]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-white/[0.045] text-[#c2c0b6] transition group-hover:bg-[#d97757]/14 group-hover:text-[#eb9f85]">
                              <Icon size={15} strokeWidth={ICON_STROKE_WIDTH} />
                            </span>
                            <span className="font-mono text-[10px] tracking-[0.12em] text-white/22 transition group-hover:text-[#eb9f85]/75">
                              {card.tag}
                            </span>
                          </div>
                          <span className="flex min-w-0 items-baseline gap-2">
                            <span className="shrink-0 text-[13px] font-medium text-[#faf9f5]/92 transition group-hover:text-[#faf9f5]">
                              {t(`features.${card.key}.title`)}
                            </span>
                            <span className="truncate text-[12px] text-[#87867f] transition group-hover:text-[#c2c0b6]/80">
                              {t(`features.${card.key}.description`)}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="mt-8 scroll-mt-6">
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

                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="home-tab-projects"
                        onClick={() => setActiveBottomTab('projects')}
                        className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium transition ${
                          activeBottomTab === 'projects'
                            ? 'bg-white/[0.10] text-[#faf9f5]'
                            : 'text-[#87867f] hover:text-[#c2c0b6]'
                        }`}
                      >
                        {t('recentProjects')}
                      </button>
                      <button
                        type="button"
                        data-testid="home-tab-sessions"
                        onClick={() => setActiveBottomTab('sessions')}
                        className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium transition ${
                          activeBottomTab === 'sessions'
                            ? 'bg-white/[0.10] text-[#faf9f5]'
                            : 'text-[#87867f] hover:text-[#c2c0b6]'
                        }`}
                      >
                        {t('recentSessions')}
                      </button>
                    </div>

                    <div className="flex items-center gap-3">
                      {activeBottomTab === 'projects' && (
                        <button
                          type="button"
                          onClick={() => void handleOpenImportPicker()}
                          className="inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2 text-xs font-medium text-[#87867f] transition hover:bg-white/[0.05] hover:text-[#faf9f5]"
                        >
                          <FolderInput size={13} strokeWidth={ICON_STROKE_WIDTH} />
                          <span>{t('importProject')}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="home-view-all-toggle"
                        onClick={() => setShowAllProjects((current) => !current)}
                        className="text-[13px] font-medium text-[#87867f] transition hover:text-[#faf9f5]"
                      >
                        {showAllProjects ? t('collapseAll') : t('viewAll')}
                      </button>
                    </div>
                  </div>

                  {activeBottomTab === 'sessions' ? (
                    displayedSessions.length === 0 ? (
                      <div className="grid min-h-[200px] place-items-center rounded-[12px] border border-white/[0.06] bg-[#191918] px-6 py-8">
                        <div className="max-w-md text-center">
                          <div className="mx-auto mb-3.5 flex h-11 w-11 items-center justify-center rounded-[10px] border border-white/[0.07] bg-white/[0.04] text-[#87867f]">
                            <MessageSquare size={20} strokeWidth={ICON_STROKE_WIDTH} />
                          </div>
                          <div className="text-[14px] font-semibold text-[#faf9f5]/90">
                            {t('noSessions')}
                          </div>
                          <p className="mt-1.5 text-xs leading-6 text-[#87867f]">
                            {t('noSessionsDescription')}
                          </p>
                          <button
                            type="button"
                            onClick={() => heroPromptInputRef.current?.focus()}
                            className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[#d97757]/35 bg-[#d97757]/14 px-3.5 text-xs font-medium text-[#eb9f85] transition hover:bg-[#d97757]/22"
                          >
                            <Sparkles size={13} strokeWidth={ICON_STROKE_WIDTH} />
                            <span>{t('startAgentPrompt')}</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                        {displayedSessions.map((session) => (
                          <article key={session.id} className="group min-w-0">
                            <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[10px] border border-white/[0.06] bg-[#191918] transition group-hover:border-white/[0.15]">
                              <button
                                type="button"
                                onClick={() => void handleOpenRecentSession(session)}
                                className="flex h-full w-full flex-col justify-between p-3 text-left"
                              >
                                <span className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] bg-[#d97757]/14 text-[#eb9f85]">
                                  <Sparkles size={12} strokeWidth={ICON_STROKE_WIDTH} />
                                </span>
                                <p className="line-clamp-3 text-[12px] leading-5 text-[#c2c0b6] transition group-hover:text-[#faf9f5]">
                                  {session.prompt}
                                </p>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleRemoveRecentSession(session.id)}
                                className="absolute right-2 top-2 z-20 flex h-6 w-6 items-center justify-center rounded-[6px] bg-black/72 text-white/75 opacity-0 transition hover:bg-black/90 hover:text-red-300 group-hover:opacity-100 focus:opacity-100"
                                title={t('deleteSession')}
                                aria-label={t('deleteSession')}
                              >
                                <Trash2 size={12} strokeWidth={ICON_STROKE_WIDTH} />
                              </button>
                            </div>

                            <div className="mt-2 px-0.5">
                              <button
                                type="button"
                                onClick={() => void handleOpenRecentSession(session)}
                                className="block w-full truncate text-left text-[13px] font-medium text-[#c2c0b6] transition hover:text-[#faf9f5]"
                              >
                                {session.projectTitle}
                              </button>
                              <div className="mt-0.5 truncate text-[11px] text-[#87867f]">
                                <span suppressHydrationWarning>
                                  {formatProjectTime(
                                    session.updatedAt,
                                    locale,
                                    assetsT('justNow')
                                  )}
                                </span>
                              </div>
                            </div>
                          </article>
                        ))}
                      </div>
                    )
                  ) : (
                    <>
                      {showAllProjects && (
                        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-baseline gap-2">
                            <span className="text-xs font-medium text-[#c2c0b6]">
                              {t('localDrafts')}
                            </span>
                            <span className="text-xs text-[#87867f]">({visibleProjects.length})</span>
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
                      )}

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

                      {displayedProjects.length === 0 ? (
                        <div className="grid min-h-[200px] place-items-center rounded-[12px] border border-white/[0.06] bg-[#191918] px-6 py-8">
                          <div className="max-w-md text-center">
                            <div className="mx-auto mb-3.5 flex h-11 w-11 items-center justify-center rounded-[10px] border border-white/[0.07] bg-white/[0.04] text-[#87867f]">
                              <GitBranch size={20} strokeWidth={ICON_STROKE_WIDTH} />
                            </div>
                            <div className="text-[14px] font-semibold text-[#faf9f5]/90">
                              {t('noDrafts')}
                            </div>
                            <p className="mt-1.5 text-xs leading-6 text-[#87867f]">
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
                      ) : !showAllProjects || viewMode === 'grid' ? (
                        <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                          {displayedProjects.map((project) => {
                            const stats = getProjectStats(project);
                            const cover = getProjectCover(project);
                            const coverSrc = resolveMediaSrc(cover) || cover;
                            const selected = selectedProjectIdSet.has(project.id);
                            return (
                              <article
                                key={project.id}
                                onMouseEnter={() => handlePrewarmProject(project)}
                                onFocus={() => handlePrewarmProject(project)}
                                className="group min-w-0"
                              >
                                <div
                                  className={`relative aspect-[16/10] w-full overflow-hidden rounded-[11px] border bg-[#191918] transition ${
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
                                    className="relative flex h-full w-full items-center justify-center bg-[#181817]"
                                  >
                                    {coverSrc ? (
                                      <img
                                        src={coverSrc}
                                        alt={project.title}
                                        className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                                      />
                                    ) : (
                                      <div className="relative flex h-full w-full items-center justify-center overflow-hidden p-4">
                                        <span
                                          aria-hidden="true"
                                          className="pointer-events-none absolute inset-0 opacity-60"
                                          style={{
                                            backgroundImage:
                                              'radial-gradient(circle, rgba(250, 249, 245, 0.08) 1px, transparent 1px)',
                                            backgroundSize: '14px 14px',
                                          }}
                                        />
                                        <svg
                                          aria-hidden="true"
                                          viewBox="0 0 120 56"
                                          className="relative z-10 h-14 w-[120px] opacity-75 transition group-hover:opacity-100"
                                          fill="none"
                                        >
                                          <path d="M28 28H48" stroke="rgba(250,249,245,0.22)" strokeWidth="1.2" />
                                          <path d="M76 28C84 28 84 16 92 16" stroke="#d97757" strokeOpacity="0.65" strokeWidth="1.2" />
                                          <path d="M76 28C84 28 84 40 92 40" stroke="rgba(250,249,245,0.2)" strokeWidth="1.2" />
                                          <rect x="6" y="20" width="22" height="16" rx="4" fill="#1e1e1c" stroke="rgba(250,249,245,0.16)" />
                                          <circle cx="17" cy="28" r="2.2" fill="#87867f" />
                                          <rect x="48" y="18" width="28" height="20" rx="5" fill="#232220" stroke="#d97757" strokeOpacity="0.45" />
                                          <rect x="53" y="25" width="12" height="2" rx="1" fill="#faf9f5" fillOpacity="0.65" />
                                          <rect x="53" y="30" width="8" height="1.8" rx="0.9" fill="#d97757" fillOpacity="0.7" />
                                          <rect x="92" y="9" width="22" height="14" rx="4" fill="#1e1e1c" stroke="#d97757" strokeOpacity="0.35" />
                                          <rect x="92" y="33" width="22" height="14" rx="4" fill="#1e1e1c" stroke="rgba(250,249,245,0.14)" />
                                        </svg>
                                      </div>
                                    )}
                                  </Link>

                                  <span className="pointer-events-none absolute bottom-2 left-2 z-10 rounded-[5px] border border-white/[0.07] bg-black/55 px-1.5 py-0.5 text-[10px] text-[#c2c0b6] backdrop-blur-sm">
                                    {t('projectCardStats', {
                                      nodes: stats.nodes,
                                      assets: stats.assets,
                                    })}
                                  </span>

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
                                    className="block truncate text-[13px] font-medium text-[#faf9f5]/92 transition hover:text-[#faf9f5]"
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
                                  </div>
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {displayedProjects.map((project) => {
                            const stats = getProjectStats(project);
                            const cover = getProjectCover(project);
                            const coverSrc = resolveMediaSrc(cover) || cover;
                            const selected = selectedProjectIdSet.has(project.id);
                            return (
                              <article
                                key={project.id}
                                onMouseEnter={() => handlePrewarmProject(project)}
                                onFocus={() => handlePrewarmProject(project)}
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
                                  className="relative flex h-11 w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-[7px] border border-white/[0.07] bg-[#181817]"
                                >
                                  {coverSrc ? (
                                    <img
                                      src={coverSrc}
                                      alt={project.title}
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <GitBranch
                                      size={16}
                                      strokeWidth={1.6}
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
                    </>
                  )}
                </section>
              </div>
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
      {showStandaloneSettings && (
        <AppSettingsModal
          initialSection="mediaProviders"
          onClose={() => setShowStandaloneSettings(false)}
        />
      )}
    </main>
  );
}
