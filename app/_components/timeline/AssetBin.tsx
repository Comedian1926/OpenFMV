'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  FileText,
  Film,
  Image as ImageIcon,
  Layers,
  MousePointerClick,
  Music,
  PauseCircle,
  Plus,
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
  NodeTimeline,
  OpenFMVAsset,
  useProjectStore,
} from '@/app/_core';

import { createMediaClipFromTimelineAsset } from './assetHelpers';
import { usePlayback } from './usePlayback';
import { useTimelineView } from './useTimelineView';

export * from './assetHelpers';

export interface AssetBinProps {
  nodeId: string;
  nodes: AppNode[];
  assets: OpenFMVAsset[];
  timeline: NodeTimeline;
  readOnly?: boolean;
}

type AssetBinTab = 'assets' | 'nodes' | 'interactions';
type AssetTypeFilter = 'all' | 'video' | 'image' | 'audio' | 'text';

const getAssetIcon = (type: OpenFMVAsset['type']) => {
  if (type === 'video') return Film;
  if (type === 'image') return ImageIcon;
  if (type === 'audio') return Music;
  return FileText;
};

const getNodeDisplayName = (node: AppNode) => {
  if (node.data.type === 'scene') return node.data.title || node.id;
  return node.data.title || node.data.label || node.type;
};

export const AssetBin: React.FC<AssetBinProps> = ({
  nodeId,
  nodes,
  assets,
  timeline,
  readOnly = false,
}) => {
  const [activeTab, setActiveTab] = useState<AssetBinTab>('assets');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<AssetTypeFilter>('all');
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filteredAssets = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return assets.filter((asset) => {
      if (typeFilter !== 'all' && asset.type !== typeFilter) return false;
      if (!query) return true;
      return asset.name.toLowerCase().includes(query);
    });
  }, [assets, searchQuery, typeFilter]);

  const handleImportFiles = async (files: FileList | File[]) => {
    if (readOnly) return;
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;
    setIsImporting(true);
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
    } finally {
      setIsImporting(false);
    }
  };

  const handleImportClick = async () => {
    if (readOnly) return;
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
          label: 'New choice',
          name: 'Button',
        })
      : template === 'pause'
        ? createButtonClip({
            startTime,
            timelineDuration: timeline.duration,
            mode: 'normal',
            label: 'Continue',
            name: 'Pause Button',
            pauseOnShow: true,
          })
        : template === 'qte-click'
          ? createButtonClip({
              startTime,
              timelineDuration: timeline.duration,
              mode: 'qte',
              label: 'Click QTE',
              name: 'Click QTE',
              qte: {
                input: 'click',
                clickCount: 3,
                prompt: 'Click rapidly!',
                showCountdown: true,
                showCueLabel: true,
              },
            })
          : createButtonClip({
              startTime,
              timelineDuration: timeline.duration,
              mode: 'qte',
              label: 'Space QTE',
              name: 'Key QTE',
              qte: {
                input: 'space',
                keyLabel: 'Space',
                prompt: 'Press Space!',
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

  return (
    <aside
      data-testid="timeline-asset-bin"
      className="flex h-full w-72 shrink-0 flex-col border-r border-white/10 bg-[#0d1017]"
    >
      <div className="grid h-10 shrink-0 grid-cols-3 border-b border-white/10 p-1 text-xs">
        {([
          { id: 'assets', label: 'Assets' },
          { id: 'nodes', label: 'Nodes' },
          { id: 'interactions', label: 'Interact' },
        ] as const).map((tab) => (
          <button
            key={tab.id}
            type="button"
            data-asset-bin-tab={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`rounded font-semibold transition ${
              activeTab === tab.id
                ? 'bg-white/15 text-white'
                : 'text-openfmv-muted hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'assets' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-2 border-b border-white/10 p-2.5">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-openfmv-muted" />
                <input
                  type="text"
                  placeholder="Search assets..."
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  className="h-7 w-full rounded border border-white/10 bg-white/[0.05] pl-7 pr-2 text-xs text-white placeholder:text-openfmv-muted focus:border-openfmv-accent focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={readOnly || isImporting}
                onClick={() => void handleImportClick()}
                title="Import media"
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded bg-openfmv-accent px-2 text-xs font-semibold text-white transition hover:bg-openfmv-accent-hover disabled:opacity-45"
              >
                <Upload size={12} />
                Import
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="video/*,image/*,audio/*,.txt,.md"
                onChange={(event) => {
                  if (event.target.files) void handleImportFiles(event.target.files);
                  event.target.value = '';
                }}
                className="hidden"
              />
            </div>

            <div className="flex items-center gap-1">
              {(['all', 'video', 'image', 'audio', 'text'] as AssetTypeFilter[]).map((filter) => (
                <button
                  key={filter}
                  type="button"
                  onClick={() => setTypeFilter(filter)}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium capitalize transition ${
                    typeFilter === filter
                      ? 'bg-white/15 text-white'
                      : 'text-openfmv-muted hover:text-white'
                  }`}
                >
                  {filter}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
            {filteredAssets.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 p-4 text-center text-xs text-openfmv-muted">
                No assets match. Import video, image, or audio files to add them to the timeline.
              </div>
            ) : (
              filteredAssets.map((asset) => {
                const Icon = getAssetIcon(asset.type);
                const duration = Number(asset.metadata?.duration);
                const isMedia = asset.type === 'video' || asset.type === 'image' || asset.type === 'audio';

                return (
                  <div
                    key={asset.id}
                    draggable={isMedia && !readOnly}
                    onDragStart={(event) => {
                      event.dataTransfer.setData('application/x-openfmv-asset', JSON.stringify(asset));
                      event.dataTransfer.effectAllowed = 'copy';
                    }}
                    className="group flex items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-white/[0.03] px-2.5 py-2 transition hover:border-white/20 hover:bg-white/[0.06]"
                  >
                    <button
                      type="button"
                      disabled={!isMedia || readOnly}
                      onClick={() => handleAddAssetToTimeline(asset)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-default"
                    >
                      <Icon size={14} className="shrink-0 text-sky-400" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-openfmv-text">{asset.name}</div>
                        <div className="text-[10px] text-openfmv-muted">
                          {asset.type}
                          {Number.isFinite(duration) && duration > 0 ? ` · ${duration.toFixed(1)}s` : ''}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={readOnly}
                      aria-label={`Delete ${asset.name}`}
                      onClick={() => {
                        useProjectStore.getState().dispatch({
                          type: 'assets.remove',
                          payload: { assetId: asset.id },
                        });
                      }}
                      className="grid h-6 w-6 shrink-0 place-items-center rounded text-openfmv-muted opacity-0 transition hover:bg-rose-500/20 hover:text-rose-300 group-hover:opacity-100"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {activeTab === 'nodes' && (
        <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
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
                className={`flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left transition ${
                  isActive
                    ? 'border-openfmv-accent/70 bg-openfmv-accent/15 text-white'
                    : 'border-white/[0.08] bg-white/[0.03] text-openfmv-sub hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Layers size={13} className={isActive ? 'shrink-0 text-openfmv-accent' : 'shrink-0 text-openfmv-muted'} />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold">{getNodeDisplayName(node)}</div>
                    <div className="text-[10px] uppercase text-openfmv-muted">
                      {node.type} · {clipCount} clips
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {activeTab === 'interactions' && (
        <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
          <button
            type="button"
            disabled={readOnly}
            data-add-interaction="normal"
            onClick={() => handleAddInteractionTemplate('normal')}
            className="flex w-full items-center gap-2.5 rounded-md border border-white/10 bg-white/[0.04] p-3 text-left transition hover:border-openfmv-accent/60 hover:bg-white/[0.08] disabled:opacity-45"
          >
            <MousePointerClick size={16} className="shrink-0 text-openfmv-accent" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white">Normal Button</div>
              <div className="text-[10px] text-openfmv-muted">Interactive choice button at playhead</div>
            </div>
            <Plus size={14} className="shrink-0 text-openfmv-muted" />
          </button>

          <button
            type="button"
            disabled={readOnly}
            data-add-interaction="pause"
            onClick={() => handleAddInteractionTemplate('pause')}
            className="flex w-full items-center gap-2.5 rounded-md border border-white/10 bg-white/[0.04] p-3 text-left transition hover:border-openfmv-accent/60 hover:bg-white/[0.08] disabled:opacity-45"
          >
            <PauseCircle size={16} className="shrink-0 text-amber-400" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white">Pause & Wait Button</div>
              <div className="text-[10px] text-openfmv-muted">Pauses playback until player chooses</div>
            </div>
            <Plus size={14} className="shrink-0 text-openfmv-muted" />
          </button>

          <button
            type="button"
            disabled={readOnly}
            data-add-interaction="qte-click"
            onClick={() => handleAddInteractionTemplate('qte-click')}
            className="flex w-full items-center gap-2.5 rounded-md border border-white/10 bg-white/[0.04] p-3 text-left transition hover:border-cyan-400/60 hover:bg-white/[0.08] disabled:opacity-45"
          >
            <Zap size={16} className="shrink-0 text-cyan-400" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white">Click QTE Button</div>
              <div className="text-[10px] text-openfmv-muted">Timed multi-click quick time event</div>
            </div>
            <Plus size={14} className="shrink-0 text-openfmv-muted" />
          </button>

          <button
            type="button"
            disabled={readOnly}
            data-add-interaction="qte-space"
            onClick={() => handleAddInteractionTemplate('qte-space')}
            className="flex w-full items-center gap-2.5 rounded-md border border-white/10 bg-white/[0.04] p-3 text-left transition hover:border-cyan-400/60 hover:bg-white/[0.08] disabled:opacity-45"
          >
            <Zap size={16} className="shrink-0 text-sky-400" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white">Key QTE Button</div>
              <div className="text-[10px] text-openfmv-muted">Timed Space / custom key prompt</div>
            </div>
            <Plus size={14} className="shrink-0 text-openfmv-muted" />
          </button>
        </div>
      )}
    </aside>
  );
};

export default React.memo(AssetBin);
