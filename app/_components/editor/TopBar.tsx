'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';

import {
  Check,
  ChevronDown,
  Clapperboard,
  Clock3,
  Download,
  Film,
  GitBranch,
  Globe2,
  Loader2,
  Lock,
  MonitorDown,
  Play,
  Redo2,
  Settings2,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { usePlayerStore, useRuntimeSessionStore } from '@/app/_components/player/usePlayerSession';
import { prepareBakedExportProject } from '@/app/_core/media-engine';
import { EdgeCurveStyle, useProjectStore } from '@/app/_core/store';
import { useClickOutside } from '@/app/_hooks/useClickOutside';
import { getLocalizedPath, stripLocaleFromPath } from '@/app/_utils/localePaths';
import { resolveMediaSrc } from '@/app/_utils/mediaSrc';
import { Header } from '../ui/Header';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';

export interface TopBarProps {
  isAiPanelOpen?: boolean;
  onToggleAiPanel?: () => void;
}

export default function TopBar({ isAiPanelOpen = false, onToggleAiPanel }: TopBarProps = {}) {
  const locale = useLocale();
  const t = useTranslations('editor');
  const aiT = useTranslations('ai');
  const timelineToolbarT = useTranslations('nodeTimeline.timeline.toolbar');
  const chatT = useTranslations('chat');
  const {
    project,
    projectId,
    title,
    status,
    dirty,
    readOnlyByAi,
    canUndo,
    canRedo,
    dispatch,
    loadProject,
    saveNow,
    flushPendingChanges,
    getGraphSnapshot,
    undo,
    redo,
    autoSaveEnabled,
    setAutoSaveEnabled,
    edgeCurveStyle,
    setEdgeCurveStyle,
  } = useProjectStore(
    useShallow((state) => ({
      project: state.project,
      projectId: state.project?.id ?? null,
      title: state.project?.title ?? '',
      status: state.status,
      dirty: state.dirty,
      readOnlyByAi: state.readOnlyByAi,
      canUndo: state.canUndo(),
      canRedo: state.canRedo(),
      dispatch: state.dispatch,
      loadProject: state.loadProject,
      saveNow: state.saveNow,
      flushPendingChanges: state.flushPendingChanges,
      getGraphSnapshot: state.getGraphSnapshot,
      undo: state.undo,
      redo: state.redo,
      autoSaveEnabled: state.autoSaveEnabled,
      setAutoSaveEnabled: state.setAutoSaveEnabled,
      edgeCurveStyle: state.edgeCurveStyle,
      setEdgeCurveStyle: state.setEdgeCurveStyle,
    }))
  );
  const { setIsPlaying, setCurrentNode, reset } = usePlayerStore();
  const startRuntimeSession = useRuntimeSessionStore((state) => state.start);
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const routeProjectId = searchParams.get('id');
  const initialTitleFromQuery = searchParams.get('title')?.trim();
  const [draftTitle, setDraftTitle] = useState(title);
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const exportStatusTimerRef = useRef<number | null>(null);
  const navigationParams = new URLSearchParams(searchParams.toString());
  if (!navigationParams.get('id') && projectId) navigationParams.set('id', projectId);
  const queryString = navigationParams.toString();
  const querySuffix = queryString ? `?${queryString}` : '';
  const isNodeMode = stripLocaleFromPath(pathname).startsWith('/nodes');
  const blueprintHref = getLocalizedPath(locale, `/editor${querySuffix}`);
  const nodesHref = getLocalizedPath(locale, `/nodes${querySuffix}`);
  const lastSaved = project?.updatedAt ? new Date(project.updatedAt) : null;

  useEffect(() => {
    setDraftTitle(title);
  }, [title]);

  useClickOutside(settingsRef as React.RefObject<HTMLElement>, () => {
    if (isSettingsOpen) setIsSettingsOpen(false);
  });

  useClickOutside(exportMenuRef as React.RefObject<HTMLElement>, () => {
    if (isExportMenuOpen) setIsExportMenuOpen(false);
  });

  const flushProjectSession = useCallback(() => {
    void flushPendingChanges().catch((error) => {
      console.error('Failed to flush local project before navigation', error);
    });
  }, [flushPendingChanges]);

  useEffect(() => {
    void loadProject(routeProjectId).catch((error) => {
      console.error('Failed to load local project', error);
    });
  }, [loadProject, routeProjectId]);

  useEffect(() => {
    if (routeProjectId || !initialTitleFromQuery || !project || readOnlyByAi) return;
    if (title !== initialTitleFromQuery) {
      dispatch({ type: 'project.setTitle', payload: { title: initialTitleFromQuery } }, { recordHistory: false });
    }
  }, [dispatch, initialTitleFromQuery, project, readOnlyByAi, routeProjectId, title]);

  useEffect(() => {
    return () => {
      if (exportStatusTimerRef.current) window.clearTimeout(exportStatusTimerRef.current);
    };
  }, []);

  useEffect(() => {
    return () => {
      flushProjectSession();
    };
  }, [flushProjectSession]);

  const handleTitleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (readOnlyByAi) return;
    const nextTitle = event.target.value;
    setDraftTitle(nextTitle);
    if (nextTitle.trim()) {
      dispatch(
        { type: 'project.setTitle', payload: { title: nextTitle } },
        { coalesceKey: 'project.title' }
      );
    }
  };

  const handleTitleBlur = () => {
    if (!draftTitle.trim()) {
      setDraftTitle(title);
    }
  };

  const handleToggleAutoSave = () => {
    const nextEnabled = !autoSaveEnabled;
    setAutoSaveEnabled(nextEnabled);
    if (nextEnabled && dirty && status !== 'saving') {
      void saveNow().catch((error) => {
        console.error('Failed to auto-save local project', error);
      });
    }
  };

  const isProjectSaving = status === 'saving';
  const saveStatus = !autoSaveEnabled
    ? { label: t('autoSavePaused'), icon: Clock3, className: 'text-openfmv-muted', spin: false }
    : isProjectSaving
      ? { label: t('saving'), icon: Loader2, className: 'text-sky-200', spin: true }
      : dirty
        ? { label: t('autoSaving'), icon: Clock3, className: 'text-cyan-200', spin: false }
        : { label: t('autoSaved'), icon: Check, className: 'text-emerald-200', spin: false };
  const SaveStatusIcon = saveStatus.icon;

  const handlePlay = () => {
    const graph = getGraphSnapshot();
    const startNode = graph.nodes.find((node) => node.type === 'start') ?? graph.nodes[0];
    if (!startNode) return;
    reset();
    startRuntimeSession(graph, { entryNodeId: startNode.id });
    setCurrentNode(startNode.id);
    setIsPlaying(true);
  };

  const showExportStatus = (message: string) => {
    if (exportStatusTimerRef.current) window.clearTimeout(exportStatusTimerRef.current);
    setExportStatus(message);
    exportStatusTimerRef.current = window.setTimeout(() => {
      setExportStatus('');
      exportStatusTimerRef.current = null;
    }, 3600);
  };

  const handleExport = async () => {
    if (readOnlyByAi) return;
    setIsExportMenuOpen(false);
    if (!window.openfmv?.exportGame || !window.openfmv?.selectDirectory) {
      showExportStatus(t('desktopExportRequired'));
      alert(t('desktopExportRequiredDetail'));
      return;
    }

    showExportStatus(t('exporting'));
    setIsExporting(true);
    try {
      const savedProject = await saveNow();
      if (!savedProject) return;
      const outputDirectory = await window.openfmv.selectDirectory();
      if (!outputDirectory) return;
      let exportProject = savedProject;
      try {
        const bakedResult = await prepareBakedExportProject(savedProject, {
          resolveMediaSrc: (src) => resolveMediaSrc(src) ?? src,
        });
        exportProject = bakedResult.project;
      } catch (bakeError) {
        console.warn('Segment baking skipped; falling back to live v3 export', bakeError);
      }
      await window.openfmv.exportGame(exportProject, {
        gameTitle: exportProject.title,
        outputDirectory,
        locale,
        entryNodeId: exportProject.metadata.entryNodeId,
        windowMode: 'windowed',
        resolution: { width: 1280, height: 720 },
        includeDebugOverlay: false,
      });
      showExportStatus(t('exportComplete'));
      alert(t('exportComplete'));
    } catch (error) {
      console.error('Failed to export game', error);
      alert(t('exportFailed'));
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Header position="absolute" className="h-14 border-b border-white/[0.06] bg-black/24 px-3 shadow-[0_16px_44px_rgba(0,0,0,0.24)]">
      <div className="grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        <div className="pointer-events-auto flex min-w-0 items-center">
          <div className="flex h-openfmv-control min-w-0 items-center gap-2 rounded-openfmv-pill border border-white/10 bg-white/[0.075] px-3 shadow-[0_10px_28px_rgba(0,0,0,0.18)] backdrop-blur-2xl">
            <div className="grid h-6 w-6 shrink-0 place-items-center rounded-[7px] border border-cyan-400/25 bg-cyan-400/10 text-[#00d4e8]">
              <Clapperboard size={13} strokeWidth={1.75} />
            </div>
            <Input
              type="text"
              value={draftTitle}
              disabled={readOnlyByAi}
              onChange={handleTitleChange}
              onBlur={handleTitleBlur}
              className="h-auto w-32 min-w-0 border-0 bg-transparent px-0 py-0 text-sm font-semibold tracking-normal text-white shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 disabled:cursor-not-allowed disabled:opacity-65 md:w-56"
            />
            <div className="h-5 w-px shrink-0 bg-white/10" />
            <div className="flex h-openfmv-tool w-openfmv-tool shrink-0 items-center justify-center rounded-openfmv-tool bg-black/20" title={lastSaved ? t('lastSaved', { time: lastSaved.toLocaleTimeString() }) : t('autoSaveEnabled')} suppressHydrationWarning>
              <SaveStatusIcon size={14} strokeWidth={1.75} className={`${saveStatus.className} ${saveStatus.spin ? 'animate-spin' : ''}`} />
            </div>
            {readOnlyByAi && (
              <div
                role="status"
                data-testid="ai-readonly-badge"
                title={chatT('aiReplying')}
                className="flex h-openfmv-tool w-openfmv-tool shrink-0 items-center justify-center rounded-openfmv-tool border border-cyan-400/25 bg-cyan-400/10 text-cyan-100"
              >
                <Lock size={13} strokeWidth={1.75} />
                <span className="sr-only">{chatT('aiReplying')}</span>
              </div>
            )}
          </div>
        </div>

        <nav className="pointer-events-auto flex h-openfmv-control items-center gap-1 rounded-openfmv-pill border border-white/10 bg-white/[0.075] p-1 shadow-[0_10px_28px_rgba(0,0,0,0.18)] backdrop-blur-2xl">
          <Link href={blueprintHref} onClick={flushProjectSession} className={`inline-flex h-openfmv-tool min-w-[94px] items-center justify-center gap-1.5 rounded-openfmv-pill px-3 text-xs font-bold transition ${isNodeMode ? 'text-openfmv-sub hover:bg-white/[0.08] hover:text-white' : 'bg-white/[0.18] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]'}`} title={t('blueprintMode')}>
            <GitBranch size={14} strokeWidth={1.75} />
            <span className="hidden sm:inline">{t('blueprintMode')}</span>
          </Link>
          <Link href={nodesHref} onClick={flushProjectSession} className={`inline-flex h-openfmv-tool min-w-[88px] items-center justify-center gap-1.5 rounded-openfmv-pill px-3 text-xs font-bold transition ${isNodeMode ? 'bg-white/[0.18] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]' : 'text-openfmv-sub hover:bg-white/[0.08] hover:text-white'}`} title={t('nodeMode')}>
            <Film size={14} strokeWidth={1.75} />
            <span className="hidden sm:inline">{t('nodeMode')}</span>
          </Link>
        </nav>

        <div className="pointer-events-auto flex min-w-0 items-center justify-end">
          <div className="flex h-openfmv-control items-center gap-1 rounded-openfmv-pill border border-white/10 bg-white/[0.075] p-1 shadow-[0_10px_28px_rgba(0,0,0,0.18)] backdrop-blur-2xl">
            <Button
              type="button"
              onClick={() => undo()}
              disabled={!canUndo || readOnlyByAi}
              variant="icon"
              size="compactIcon"
              className="border-0 bg-transparent text-openfmv-sub shadow-none disabled:opacity-35"
              title={timelineToolbarT('undo')}
              aria-label={timelineToolbarT('undo')}
              data-testid="topbar-undo"
            >
              <Undo2 size={15} strokeWidth={1.75} />
            </Button>

            <Button
              type="button"
              onClick={() => redo()}
              disabled={!canRedo || readOnlyByAi}
              variant="icon"
              size="compactIcon"
              className="border-0 bg-transparent text-openfmv-sub shadow-none disabled:opacity-35"
              title={timelineToolbarT('redo')}
              aria-label={timelineToolbarT('redo')}
              data-testid="topbar-redo"
            >
              <Redo2 size={15} strokeWidth={1.75} />
            </Button>

            {onToggleAiPanel && (
              <Button
                type="button"
                onClick={() => onToggleAiPanel()}
                disabled={!project}
                variant="outline"
                size="pill"
                aria-pressed={isAiPanelOpen}
                data-testid="topbar-ai-toggle"
                title={aiT('togglePanel')}
                className={`h-openfmv-tool border-0 px-2.5 text-xs font-bold shadow-none transition disabled:opacity-35 ${
                  isAiPanelOpen
                    ? 'bg-white/[0.17] text-white'
                    : 'bg-transparent text-openfmv-sub hover:bg-white/[0.10] hover:text-white'
                }`}
              >
                <Sparkles size={14} strokeWidth={1.75} className="text-[#00d4e8]" />
                <span className="hidden sm:inline">{aiT('togglePanel')}</span>
              </Button>
            )}

            <div className="mx-0.5 h-5 w-px shrink-0 bg-white/10" />

            <div className="relative" ref={settingsRef}>
              <Button onClick={() => setIsSettingsOpen((value) => !value)} variant="icon" size="compactIcon" className={`border-0 bg-transparent shadow-none ${isSettingsOpen ? 'text-openfmv-accent' : 'text-openfmv-sub'}`} title={t('settings')}>
                <Settings2 size={15} strokeWidth={1.75} />
              </Button>

              {isSettingsOpen && (
                <div className="absolute right-0 top-full z-50 mt-3 w-72 overflow-hidden rounded-openfmv-panel border border-white/15 bg-[#15171c]/95 p-1.5 shadow-[0_24px_80px_rgba(0,0,0,0.56)] ring-1 ring-black/40 backdrop-blur-xl">
                  <div className="px-3 py-3">
                    <button type="button" role="switch" aria-checked={autoSaveEnabled} onClick={handleToggleAutoSave} className="flex h-openfmv-editor w-full items-center justify-between gap-3 rounded-openfmv-control border border-white/15 bg-white/[0.075] px-3 text-left transition hover:border-white/25 hover:bg-white/[0.10]" title={autoSaveEnabled ? t('pauseAutoSave') : t('enableAutoSave')}>
                      <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-openfmv-text">
                        <span className="truncate">{t('autoSave')}</span>
                        <SaveStatusIcon size={14} strokeWidth={1.75} className={`shrink-0 ${saveStatus.className} ${saveStatus.spin ? 'animate-spin' : ''}`} />
                      </span>
                      <span aria-hidden="true" className={`flex h-6 w-11 shrink-0 items-center rounded-openfmv-pill border p-0.5 transition ${autoSaveEnabled ? 'border-emerald-300/40 bg-emerald-400/25' : 'border-white/15 bg-white/[0.08]'}`}>
                        <span className={`h-5 w-5 rounded-openfmv-pill bg-white shadow-[0_3px_10px_rgba(0,0,0,0.35)] transition-transform ${autoSaveEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
                      </span>
                    </button>
                  </div>

                  <div className="border-t border-white/[0.08] px-3 py-3">
                    <div className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-openfmv-muted">{t('edgeStyle')}</div>
                    <Select value={edgeCurveStyle} onValueChange={(value) => setEdgeCurveStyle(value as EdgeCurveStyle)}>
                      <SelectTrigger className="nodrag h-openfmv-editor rounded-openfmv-control border-white/15 bg-white/[0.075] text-sm text-openfmv-text">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="border-white/15 bg-openfmv-node text-openfmv-text">
                        <SelectItem value="smoothstep">{t('smoothStep')}</SelectItem>
                        <SelectItem value="bezier">{t('bezier')}</SelectItem>
                        <SelectItem value="straight">{t('straight')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}
            </div>

            <Button onClick={handlePlay} size="pill" className="h-openfmv-tool bg-white/[0.16] px-3 text-xs font-bold text-white shadow-none hover:bg-white/[0.22]">
              <Play size={14} strokeWidth={1.75} fill="currentColor" />
              <span className="hidden sm:inline">{t('preview')}</span>
            </Button>

            <div className="relative" ref={exportMenuRef}>
              <Button
                onClick={() => setIsExportMenuOpen((value) => !value)}
                disabled={isExporting || readOnlyByAi}
                variant="outline"
                size="pill"
                aria-haspopup="menu"
                aria-expanded={isExportMenuOpen}
                className="h-openfmv-tool rounded-openfmv-control border-0 bg-transparent px-2.5 text-xs font-bold text-openfmv-sub shadow-none hover:bg-white/[0.10] hover:text-white"
              >
                {isExporting ? <Loader2 size={14} strokeWidth={1.75} className="animate-spin" /> : <Download size={14} strokeWidth={1.75} />}
                <span className="hidden sm:inline">{t('export')}</span>
                <ChevronDown size={13} strokeWidth={1.75} className={`transition-transform ${isExportMenuOpen ? 'rotate-180' : ''}`} />
              </Button>

              {isExportMenuOpen && (
                <div role="menu" className="absolute right-0 top-full z-50 mt-3 w-64 overflow-hidden rounded-openfmv-panel border border-white/15 bg-[#15171c]/95 p-1.5 shadow-[0_24px_80px_rgba(0,0,0,0.56)] ring-1 ring-black/40 backdrop-blur-xl">
                  <button type="button" role="menuitem" onClick={() => void handleExport()} className="flex h-openfmv-control w-full items-center gap-2.5 rounded-openfmv-control px-2.5 text-left text-sm font-semibold text-openfmv-text transition hover:bg-white/[0.075] hover:text-white">
                    <Globe2 size={15} strokeWidth={1.75} />
                    <span className="min-w-0 flex-1 truncate">{t('exportWebPackage')}</span>
                  </button>
                  <div className="my-1 h-px bg-white/[0.08]" />
                  <button type="button" role="menuitem" disabled className="flex h-openfmv-control w-full cursor-not-allowed items-center gap-2.5 rounded-openfmv-control px-2.5 text-left text-sm font-semibold text-openfmv-muted opacity-55">
                    <MonitorDown size={15} strokeWidth={1.75} />
                    <span className="min-w-0 flex-1 truncate">{t('exportExecutablePackage')}</span>
                    <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-normal text-openfmv-muted">{t('exportDisabled')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
          {exportStatus && (
            <div className="absolute right-4 top-[58px] z-50 max-w-[360px] truncate rounded-openfmv-control border border-emerald-300/20 bg-black/72 px-3 py-2 text-xs font-medium text-emerald-100 shadow-[0_18px_50px_rgba(0,0,0,0.35)] backdrop-blur-2xl" title={exportStatus}>
              {exportStatus}
            </div>
          )}
        </div>
      </div>
    </Header>
  );
}
