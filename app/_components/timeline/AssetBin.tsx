'use client';

import React, { useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  ArrowDownUp,
  CloudUpload,
  FileText,
  Film,
  FolderOpen,
  Hand,
  Image as ImageIcon,
  Keyboard,
  Layers,
  LayoutGrid,
  List,
  MousePointerClick,
  Music2,
  PauseCircle,
  Search,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';

import {
  AppNode,
  canUseNativeAssetPicker,
  createButtonClip,
  getTimelineClips,
  importAssetFile,
  importAssetFromNativePicker,
  isStorageQuotaError,
  NodeTimeline,
  OpenFMVAsset,
  useProjectStore,
} from '@/app/_core';
import { useResolvedMediaSrc } from '@/app/_hooks/useResolvedMediaSrc';

import {
  createMediaClipFromTimelineAsset,
  getTimelineMediaAssetPoster,
} from './assetHelpers';
import { usePlayback } from './usePlayback';
import { useTimelineView } from './useTimelineView';

export * from './assetHelpers';

export interface AssetBinProps {
  nodeId: string;
  nodes: AppNode[];
  assets: OpenFMVAsset[];
  timeline: NodeTimeline;
  projectTitle?: string;
  readOnly?: boolean;
}

type AssetBinTab = 'assets' | 'interactions' | 'audio' | 'nodes';
type AssetViewMode = 'grid' | 'list';
type AssetSortMode = 'recent' | 'name';

const ICON_STROKE = 1.75;

const formatAssetDuration = (asset: OpenFMVAsset) => {
  const duration = Number(asset.metadata?.duration);
  if (!Number.isFinite(duration) || duration <= 0) return '';
  if (duration < 60) return `${duration.toFixed(1)}s`;
  const minutes = Math.floor(duration / 60);
  const seconds = Math.round(duration % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
};

const AssetLibraryPreview = React.memo(function AssetLibraryPreview({ asset }: { asset: OpenFMVAsset }) {
  const src = useResolvedMediaSrc(asset.path || asset.relativePath);
  const poster = useResolvedMediaSrc(getTimelineMediaAssetPoster(asset.metadata));

  if (asset.type === 'image' && src) {
    return <img src={src} alt={asset.name} className="h-full w-full object-cover" />;
  }
  if (asset.type === 'video') {
    if (poster) return <img src={poster} alt={asset.name} className="h-full w-full object-cover" />;
    if (src) return <video src={src} className="h-full w-full object-cover" muted playsInline preload="metadata" />;
    return <Film size={18} strokeWidth={ICON_STROKE} />;
  }
  if (asset.type === 'image') return <ImageIcon size={18} strokeWidth={ICON_STROKE} />;
  if (asset.type === 'audio') return <Music2 size={18} strokeWidth={ICON_STROKE} />;
  return <FileText size={18} strokeWidth={ICON_STROKE} />;
});

export const AssetBin: React.FC<AssetBinProps> = ({
  nodeId,
  nodes,
  assets,
  timeline,
  projectTitle = '',
  readOnly = false,
}) => {
  const t = useTranslations('nodeTimeline');
  const assetsT = useTranslations('assets');
  const [activeTab, setActiveTab] = useState<AssetBinTab>('assets');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<AssetViewMode>('grid');
  const [sortMode, setSortMode] = useState<AssetSortMode>('recent');
  const [isImporting, setIsImporting] = useState(false);
  const [isDropActive, setIsDropActive] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isMediaLibraryTab = activeTab === 'assets' || activeTab === 'audio';

  const getNodeDisplayName = (node: AppNode) => {
    if (node.data.type === 'scene') return node.data.title || t('fallback.story');
    if (node.type === 'start') return node.data.title || node.data.label || t('fallback.start');
    if (node.type === 'end') return node.data.title || node.data.label || t('fallback.end');
    return node.data.title || node.data.label || node.type;
  };

  const getNodeTypeLabel = (node: AppNode) => {
    if (node.type === 'start') return t('fallback.start');
    if (node.type === 'end') return t('fallback.end');
    return t('fallback.story');
  };

  const visibleAssets = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const filtered = assets.filter((asset) => {
      if (activeTab === 'audio') {
        if (asset.type !== 'audio') return false;
      } else if (activeTab === 'assets') {
        if (asset.type !== 'video' && asset.type !== 'image' && asset.type !== 'audio') return false;
      }
      if (!query) return true;
      return asset.name.toLowerCase().includes(query);
    });

    if (sortMode === 'name') {
      return [...filtered].sort((a, b) => a.name.localeCompare(b.name));
    }
    return [...filtered].sort((a, b) => {
      const aTime = a.importedAt ? Date.parse(a.importedAt) : 0;
      const bTime = b.importedAt ? Date.parse(b.importedAt) : 0;
      return bTime - aTime;
    });
  }, [activeTab, assets, searchQuery, sortMode]);

  const handleImportFiles = async (files: FileList | File[]) => {
    if (readOnly) return;
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;
    setIsImporting(true);
    setImportError(null);
    try {
      const imported: OpenFMVAsset[] = [];
      for (const file of fileArray) {
        imported.push(await importAssetFile(file));
      }
      if (imported.length > 0) {
        useProjectStore.getState().dispatch({
          type: 'assets.add',
          payload: { assets: imported },
        });
      }
    } catch (error) {
      console.error('Failed to import asset:', error);
      setImportError(isStorageQuotaError(error) ? t('panel.quotaExceeded') : t('panel.importFailed'));
    } finally {
      setIsImporting(false);
    }
  };

  const handleImportClick = async () => {
    if (readOnly || isImporting) return;
    setImportError(null);
    if (canUseNativeAssetPicker()) {
      setIsImporting(true);
      try {
        const asset = await importAssetFromNativePicker();
        if (asset) {
          useProjectStore.getState().dispatch({
            type: 'assets.add',
            payload: { assets: asset },
          });
        }
      } catch (error) {
        console.error('Failed to import native asset:', error);
        setImportError(t('panel.importFailed'));
      } finally {
        setIsImporting(false);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleAddAssetToTimeline = (asset: OpenFMVAsset) => {
    if (readOnly) return;
    if (asset.type !== 'video' && asset.type !== 'image' && asset.type !== 'audio') return;
    const startTime = usePlayback.getState().playheadTime;
    const clip = createMediaClipFromTimelineAsset({
      type: asset.type,
      src: asset.relativePath || asset.path,
      name: asset.name,
      assetId: asset.id,
      startTime,
      metadata: asset.metadata,
    });
    useProjectStore.getState().dispatch({
      type: 'timeline.addClip',
      payload: { nodeId, clip },
    });
    useTimelineView.getState().selectClips([clip.id]);
  };

  const handleAddInteractionTemplate = (template: 'normal' | 'pause' | 'qte-click' | 'qte-space') => {
    if (readOnly) return;
    const startTime = usePlayback.getState().playheadTime;
    const clip = template === 'normal'
      ? createButtonClip({
          startTime,
          timelineDuration: timeline.duration,
          mode: 'normal',
          label: t('clipTypes.button'),
          name: t('clipTypes.button'),
        })
      : template === 'pause'
        ? createButtonClip({
            startTime,
            timelineDuration: timeline.duration,
            mode: 'normal',
            label: t('actions.continue'),
            name: t('fields.pauseWait'),
            pauseOnShow: true,
          })
        : template === 'qte-click'
          ? createButtonClip({
              startTime,
              timelineDuration: timeline.duration,
              mode: 'qte',
              label: `${t('fields.buttonModeQte')} · ${t('fields.qteInputClick')}`,
              name: `${t('fields.buttonModeQte')} · ${t('fields.qteInputClick')}`,
              qte: {
                input: 'click',
                clickCount: 3,
                prompt: t('fields.qtePromptClickPlaceholder'),
                showCountdown: true,
                showCueLabel: true,
              },
            })
          : createButtonClip({
              startTime,
              timelineDuration: timeline.duration,
              mode: 'qte',
              label: `${t('fields.buttonModeQte')} · ${t('fields.qteInputSpace')}`,
              name: `${t('fields.buttonModeQte')} · ${t('fields.qteInputSpace')}`,
              qte: {
                input: 'space',
                keyLabel: 'Space',
                prompt: t('fields.qtePromptSpacePlaceholder'),
                showCountdown: true,
                showCueLabel: true,
              },
            });

    useProjectStore.getState().dispatch({
      type: 'timeline.addClip',
      payload: { nodeId, clip },
    });
    useTimelineView.getState().selectClips([clip.id]);
  };

  const activePanelTitle = activeTab === 'assets'
    ? t('panel.assets')
    : activeTab === 'interactions'
      ? t('panel.interactions')
      : activeTab === 'audio'
        ? t('rail.audio')
        : t('panel.nodes');

  const railItems = [
    { id: 'assets' as const, label: t('tabs.assets'), icon: FolderOpen },
    { id: 'interactions' as const, label: t('tabs.interactions'), icon: Hand },
    { id: 'audio' as const, label: t('rail.audio'), icon: Music2 },
    { id: 'nodes' as const, label: t('tabs.nodes'), icon: Layers },
  ];

  const interactionCards = [
    {
      id: 'normal' as const,
      label: t('clipTypes.button'),
      icon: MousePointerClick,
    },
    {
      id: 'pause' as const,
      label: t('fields.pauseWait'),
      icon: PauseCircle,
    },
    {
      id: 'qte-click' as const,
      label: `${t('fields.buttonModeQte')} · ${t('fields.qteInputClick')}`,
      icon: Zap,
    },
    {
      id: 'qte-space' as const,
      label: `${t('fields.buttonModeQte')} · ${t('fields.qteInputSpace')}`,
      icon: Keyboard,
    },
  ];

  const importAccept = activeTab === 'audio' ? 'audio/*' : 'video/*,image/*,audio/*';

  return (
    <aside
      data-testid="timeline-asset-bin"
      className="grid min-h-0 grid-cols-[48px_minmax(0,1fr)] overflow-hidden rounded-openfmv-tool border border-white/[0.08] bg-[#1e1e1c] shadow-[0_18px_56px_rgba(0,0,0,0.30)]"
    >
      <div className="flex flex-col border-r border-white/[0.08] bg-[#151514]">
        <div className="flex flex-col gap-1 p-1.5">
          {railItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-asset-bin-tab={item.id}
                onClick={() => setActiveTab(item.id)}
                aria-label={item.label}
                title={item.label}
                aria-pressed={active}
                className={`grid h-openfmv-editor w-openfmv-editor place-items-center rounded-openfmv-tool border transition ${
                  active
                    ? 'border-[#d97757]/45 bg-[#d97757]/14 text-[#eb9f85]'
                    : 'border-transparent text-openfmv-muted hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <Icon size={15} strokeWidth={ICON_STROKE} />
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid min-h-0 grid-rows-[44px_minmax(0,1fr)]">
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-3">
          <div className="min-w-0 truncate text-sm font-semibold text-openfmv-sub">{activePanelTitle}</div>
          {isMediaLibraryTab ? (
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setViewMode((mode) => (mode === 'grid' ? 'list' : 'grid'))}
                className="grid h-openfmv-tool w-openfmv-tool place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-white/[0.06] hover:text-white"
                title={t(viewMode === 'grid' ? 'panel.listView' : 'panel.gridView')}
                aria-label={t(viewMode === 'grid' ? 'panel.listView' : 'panel.gridView')}
              >
                {viewMode === 'grid' ? (
                  <List size={15} strokeWidth={ICON_STROKE} />
                ) : (
                  <LayoutGrid size={15} strokeWidth={ICON_STROKE} />
                )}
              </button>
              <button
                type="button"
                onClick={() => setSortMode((mode) => (mode === 'recent' ? 'name' : 'recent'))}
                className="grid h-openfmv-tool w-openfmv-tool place-items-center rounded-openfmv-tool text-openfmv-muted transition hover:bg-white/[0.06] hover:text-white"
                title={t(sortMode === 'recent' ? 'panel.sortByName' : 'panel.sortByRecent')}
                aria-label={t(sortMode === 'recent' ? 'panel.sortByName' : 'panel.sortByRecent')}
              >
                <ArrowDownUp size={15} strokeWidth={ICON_STROKE} />
              </button>
              <button
                type="button"
                onClick={() => void handleImportClick()}
                disabled={readOnly || isImporting}
                className="inline-flex h-openfmv-tool items-center gap-1.5 rounded-openfmv-tool border border-white/10 px-2.5 text-xs font-semibold text-white transition hover:bg-white/[0.07] disabled:opacity-50"
              >
                <Upload size={14} strokeWidth={ICON_STROKE} />
                {isImporting ? t('panel.importing') : t('actions.import')}
              </button>
            </div>
          ) : (
            <div />
          )}
        </div>

        {isMediaLibraryTab && (
          <div
            className={`flex min-h-0 flex-col overflow-hidden transition ${isDropActive ? 'bg-[#d97757]/10' : ''}`}
            onDragEnter={(event) => {
              event.preventDefault();
              if (!readOnly) setIsDropActive(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'copy';
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setIsDropActive(false);
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              setIsDropActive(false);
              if (readOnly) return;
              const droppedFiles = Array.from(event.dataTransfer.files || []);
              if (droppedFiles.length > 0) {
                void handleImportFiles(droppedFiles);
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={importAccept}
              onChange={(event) => {
                if (event.target.files) void handleImportFiles(event.target.files);
                event.target.value = '';
              }}
              className="hidden"
            />

            <div className="shrink-0 border-b border-white/[0.06] px-3 py-2">
              <div className="relative">
                <Search
                  size={14}
                  strokeWidth={ICON_STROKE}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-openfmv-muted"
                />
                <input
                  type="text"
                  placeholder={assetsT('searchAssets')}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  className="h-openfmv-tool w-full rounded-openfmv-tool border border-white/[0.08] bg-[#151514] pl-8 pr-2.5 text-xs text-white placeholder:text-openfmv-muted outline-none transition focus:border-[#d97757]/45"
                />
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {importError && (
                <div className="mb-2 rounded-openfmv-tool border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs leading-5 text-rose-100">
                  {importError}
                </div>
              )}

              {isDropActive || visibleAssets.length === 0 ? (
                <button
                  type="button"
                  onClick={() => void handleImportClick()}
                  disabled={readOnly || isImporting}
                  className="grid h-40 w-full place-items-center rounded-openfmv-tool border border-dashed border-white/14 bg-white/[0.035] text-center transition hover:border-[#d97757]/40 hover:bg-white/[0.06] disabled:opacity-55"
                >
                  <span>
                    <CloudUpload size={32} strokeWidth={ICON_STROKE} className="mx-auto text-openfmv-sub" />
                    <span className="mt-3 block text-sm text-openfmv-sub">
                      {isImporting
                        ? t('panel.importing')
                        : activeTab === 'audio'
                          ? t('panel.dropAudio')
                          : t('panel.dropMedia')}
                    </span>
                    <span className="mt-1.5 block px-4 text-xs leading-5 text-openfmv-muted">
                      {activeTab === 'audio' ? t('panel.dragAudioToTimeline') : t('panel.dragMediaToTimeline')}
                    </span>
                  </span>
                </button>
              ) : (
                <div className={viewMode === 'grid' ? 'grid grid-cols-2 gap-2' : 'space-y-2'}>
                  {visibleAssets.map((asset) => {
                    const durationLabel = formatAssetDuration(asset);
                    const isMedia = asset.type === 'video' || asset.type === 'image' || asset.type === 'audio';
                    return (
                      <div key={asset.id} className="group/card relative min-w-0">
                        <button
                          type="button"
                          draggable={isMedia && !readOnly}
                          disabled={!isMedia || readOnly}
                          onClick={() => handleAddAssetToTimeline(asset)}
                          onDragStart={(event) => {
                            event.dataTransfer.setData('application/x-openfmv-asset', JSON.stringify(asset));
                            event.dataTransfer.setData('text/plain', asset.name);
                            event.dataTransfer.effectAllowed = 'copy';
                          }}
                          title={t('panel.addToTimeline')}
                          className={`w-full min-w-0 rounded-openfmv-tool border border-white/[0.08] bg-white/[0.04] text-left transition hover:border-[#d97757]/35 hover:bg-white/[0.07] disabled:cursor-default disabled:opacity-55 ${
                            viewMode === 'grid' ? 'p-2' : 'flex items-center gap-2 p-2 pr-9'
                          }`}
                        >
                          <div
                            className={`grid shrink-0 place-items-center overflow-hidden rounded-openfmv-tool bg-black/30 text-openfmv-sub ${
                              viewMode === 'grid' ? 'mb-2 aspect-video w-full' : 'h-11 w-14'
                            }`}
                          >
                            <AssetLibraryPreview asset={asset} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-white">{asset.name}</div>
                            <div className="mt-1 truncate text-[10px] text-openfmv-muted">
                              {t(`mediaTypes.${asset.type}`)}
                              {durationLabel ? ` / ${durationLabel}` : ''}
                            </div>
                            {projectTitle && (
                              <div className="mt-0.5 truncate text-[10px] text-openfmv-muted">{projectTitle}</div>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={(event) => {
                            event.stopPropagation();
                            useProjectStore.getState().dispatch({
                              type: 'assets.remove',
                              payload: { assetId: asset.id },
                            });
                          }}
                          className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-openfmv-tool border border-white/10 bg-black/70 text-openfmv-muted opacity-0 shadow-[0_10px_28px_rgba(0,0,0,0.35)] transition hover:border-red-300/35 hover:bg-red-500/16 hover:text-red-100 focus:opacity-100 group-hover/card:opacity-100 disabled:pointer-events-none"
                          title={t('panel.removeAsset')}
                          aria-label={t('panel.removeAsset')}
                        >
                          <Trash2 size={14} strokeWidth={ICON_STROKE} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'interactions' && (
          <div className="min-h-0 overflow-y-auto p-3">
            <div className="grid grid-cols-2 gap-2">
              {interactionCards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.id}
                    type="button"
                    draggable={!readOnly}
                    disabled={readOnly}
                    data-add-interaction={card.id}
                    onClick={() => handleAddInteractionTemplate(card.id)}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'copy';
                      event.dataTransfer.setData('application/x-openfmv-interaction', card.id);
                      event.dataTransfer.setData('text/plain', card.label);
                    }}
                    className="flex h-20 flex-col items-center justify-center gap-2 rounded-openfmv-tool border border-white/[0.08] bg-white/[0.04] px-2 text-center text-xs font-semibold text-openfmv-sub transition hover:border-[#d97757]/40 hover:bg-white/[0.07] hover:text-white disabled:opacity-45"
                  >
                    <Icon size={17} strokeWidth={ICON_STROKE} />
                    <span className="max-w-full truncate px-1">{card.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'nodes' && (
          <div className="min-h-0 space-y-1.5 overflow-y-auto p-3">
            {nodes.map((node) => {
              const isActive = node.id === nodeId;
              const clipCount = getTimelineClips(node.data.timeline).length;
              return (
                <button
                  key={node.id}
                  type="button"
                  data-node-switch={node.id}
                  onClick={() => {
                    useProjectStore.getState().setSelectedNodeId(node.id);
                    useTimelineView.getState().clearSelection();
                    usePlayback.getState().reset();
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-openfmv-tool border px-3 py-2 text-left transition ${
                    isActive
                      ? 'border-[#d97757]/45 bg-[#d97757]/14 text-white'
                      : 'border-white/[0.08] bg-white/[0.04] text-openfmv-sub hover:border-white/20 hover:bg-white/[0.07] hover:text-white'
                  }`}
                >
                  <Layers
                    size={14}
                    strokeWidth={ICON_STROKE}
                    className={isActive ? 'shrink-0 text-[#eb9f85]' : 'shrink-0 text-openfmv-muted'}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold">{getNodeDisplayName(node)}</div>
                    <div className="mt-0.5 truncate text-[10px] text-openfmv-muted">
                      {t('panel.nodeMeta', { type: getNodeTypeLabel(node), clips: clipCount })}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};

export default React.memo(AssetBin);
