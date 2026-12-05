'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';

import {
  AssetRecordType,
  Editor,
  TLAsset,
  Tldraw,
  createShapeId,
  createShapesForAssets,
  toRichText,
} from 'tldraw';

import { AssetTypeIcon, BackNavIcon, FolderLibraryIcon } from '@/app/_components/ui/icons';
import { listProjects } from '@/app/_core/persistence';
import { OpenFMVAsset, OpenFMVProject } from '@/app/_types';
import { getLocalizedPath } from '@/app/_utils/localePaths';
import { resolveMediaSrcAsync } from '@/app/_utils/mediaSrc';

interface AssetStudioClientProps {
  projectId?: string;
  assetId?: string;
}

const fitSize = (width: number, height: number) => {
  const maxWidth = 980;
  const maxHeight = 680;
  const ratio = Math.min(maxWidth / width, maxHeight / height, 1);
  return {
    w: Math.max(80, Math.round(width * ratio)),
    h: Math.max(80, Math.round(height * ratio)),
  };
};

const getImageSize = (src: string) => {
  return new Promise<{ w: number; h: number }>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(fitSize(image.naturalWidth || 960, image.naturalHeight || 540));
    image.onerror = () => resolve({ w: 960, h: 540 });
    image.src = src;
  });
};

const getVideoSize = (src: string) => {
  return new Promise<{ w: number; h: number }>((resolve) => {
    const video = document.createElement('video');
    video.onloadedmetadata = () => resolve(fitSize(video.videoWidth || 960, video.videoHeight || 540));
    video.onerror = () => resolve({ w: 960, h: 540 });
    video.src = src;
  });
};

const getTextPreview = (asset: OpenFMVAsset | undefined, fallbackLabel: string) => {
  const content = asset?.metadata?.content;
  if (typeof content === 'string' && content.trim()) return content.trim();
  return asset?.name || fallbackLabel;
};

const getMimeType = (asset: OpenFMVAsset) => {
  const mimeType = asset.metadata?.mimeType;
  if (typeof mimeType === 'string') return mimeType;
  const path = `${asset.name} ${asset.path}`.toLowerCase();
  if (path.includes('.png')) return 'image/png';
  if (path.includes('.gif')) return 'image/gif';
  if (path.includes('.webp')) return 'image/webp';
  if (path.includes('.mp4')) return 'video/mp4';
  if (path.includes('.webm')) return 'video/webm';
  if (asset.type === 'image') return 'image/jpeg';
  if (asset.type === 'video') return 'video/mp4';
  return null;
};

const findAsset = (projects: OpenFMVProject[], projectId?: string, assetId?: string) => {
  const project = projects.find((item) => item.id === projectId) ?? projects.find((item) => item.assets.some((asset) => asset.id === assetId));
  const asset = project?.assets.find((item) => item.id === assetId);
  return { project, asset };
};

const clearCanvas = (editor: Editor) => {
  const shapeIds = Array.from(editor.getCurrentPageShapeIds());
  if (shapeIds.length) editor.deleteShapes(shapeIds);
};

const getTldrawAssetSrc = async (editor: Editor, asset: OpenFMVAsset, tldrawAsset: TLAsset, src: string) => {
  if (!src.startsWith('blob:')) return src;
  const response = await fetch(src);
  if (!response.ok) throw new Error('Failed to load asset preview');
  const blob = await response.blob();
  const file = new File([blob], asset.name, { type: getMimeType(asset) ?? (blob.type || 'application/octet-stream') });
  const uploaded = await editor.store.props.assets.upload(tldrawAsset, file);
  return uploaded.src;
};

const createMediaShape = async (editor: Editor, asset: OpenFMVAsset, src: string) => {
  const size = asset.type === 'video' ? await getVideoSize(src) : await getImageSize(src);
  const tldrawAsset: TLAsset = {
    id: AssetRecordType.createId(asset.id),
    typeName: 'asset',
    type: asset.type,
    props: {
      name: asset.name,
      src,
      w: size.w,
      h: size.h,
      mimeType: getMimeType(asset),
      isAnimated: asset.type === 'video' || asset.name.toLowerCase().endsWith('.gif'),
      fileSize: typeof asset.metadata?.size === 'number' ? asset.metadata.size : undefined,
    },
    meta: {},
  } as TLAsset;

  const tldrawSrc = await getTldrawAssetSrc(editor, asset, tldrawAsset, src);
  (tldrawAsset.props as { src: string | null }).src = tldrawSrc;
  await createShapesForAssets(editor, [tldrawAsset], { x: 0, y: 0 });
};

const createTextShape = (editor: Editor, text: string) => {
  const id = createShapeId('asset-text');
  editor.createShapes([
    {
      id,
      type: 'text',
      x: -360,
      y: -120,
      props: {
        richText: toRichText(text),
        w: 720,
        autoSize: false,
      },
    },
  ]);
  editor.select(id);
};

export default function AssetStudioClient({ projectId, assetId }: AssetStudioClientProps) {
  const locale = useLocale();
  const t = useTranslations('assets');
  const [projects, setProjects] = useState<OpenFMVProject[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [hasSelection, setHasSelection] = useState(false);

  useEffect(() => {
    setProjects(listProjects());
    setProjectsLoaded(true);
  }, []);

  const { project, asset } = useMemo(() => findAsset(projects, projectId, assetId), [assetId, projectId, projects]);
  const resolvedProjectId = projectId || project?.id;
  const backHref = resolvedProjectId
    ? getLocalizedPath(locale, `/editor?id=${encodeURIComponent(resolvedProjectId)}`)
    : getLocalizedPath(locale, '/projects');
  const studioNotFoundLabel = t('studioNotFound');

  useEffect(() => {
    if (!editor) return;

    const updateSelection = () => {
      setHasSelection(editor.getSelectedShapeIds().length > 0);
    };

    updateSelection();
    return editor.store.listen(updateSelection);
  }, [editor]);

  useEffect(() => {
    if (!editor || !projectsLoaded) return;

    let cancelled = false;

    const renderAsset = async () => {
      editor.updateInstanceState({ isReadonly: false });
      clearCanvas(editor);

      if (!asset) {
        return;
      }

      const src = await resolveMediaSrcAsync(asset.path || asset.relativePath);

      if ((asset.type === 'image' || asset.type === 'video') && src) {
        await createMediaShape(editor, asset, src);
      } else {
        createTextShape(editor, getTextPreview(asset, studioNotFoundLabel));
      }

      if (cancelled) return;
      editor.zoomToFit();
    };

    void renderAsset();

    return () => {
      cancelled = true;
    };
  }, [asset, editor, projectsLoaded, studioNotFoundLabel]);

  return (
    <main className="flex h-full w-full flex-col overflow-hidden bg-[#121214] text-openfmv-text">
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] bg-[#171719] px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href={backHref}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] border border-white/[0.08] bg-[#1c1c20] px-2.5 text-xs font-medium text-openfmv-sub transition hover:border-white/[0.16] hover:bg-[#222227] hover:text-white"
          >
            <BackNavIcon size={13} />
            <span>{t('backToWorkspace')}</span>
          </Link>

          <div className="h-4 w-px shrink-0 bg-white/[0.08]" />

          <div className="grid h-7 w-7 shrink-0 place-items-center rounded-[7px] border border-white/[0.08] bg-[#222227] text-[#d97757]">
            {asset ? <AssetTypeIcon type={asset.type} size={14} /> : <FolderLibraryIcon size={14} />}
          </div>

          <span className="min-w-0 truncate text-xs font-semibold text-white">
            {asset ? asset.name : studioNotFoundLabel}
          </span>

          {project && (
            <span className="hidden shrink-0 rounded-[6px] border border-white/[0.07] bg-[#222227] px-2 py-0.5 text-[11px] font-medium text-openfmv-sub sm:inline-flex">
              {project.title}
            </span>
          )}
        </div>

        {asset && (
          <span className="shrink-0 rounded-[6px] border border-white/[0.07] bg-[#1c1c20] px-2 py-0.5 text-[11px] font-medium text-openfmv-muted">
            {t(`type.${asset.type}`)}
          </span>
        )}
      </header>

      <div className="openfmv-infinite-canvas asset-studio-canvas relative min-h-0 flex-1 overflow-hidden bg-[#0e0e10]">
        <div className="relative z-0 h-full w-full">
          <Tldraw
            hideUi
            colorScheme="dark"
            persistenceKey={`asset-studio-${assetId || 'empty'}`}
            onMount={(mountedEditor) => {
              setEditor(mountedEditor);
            }}
          />
        </div>

        {projectsLoaded && !asset && (
          <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center p-6">
            <div className="pointer-events-auto w-full max-w-[360px] rounded-[12px] border border-white/[0.06] bg-[#1c1c20] p-6 text-center shadow-[0_24px_80px_rgba(0,0,0,0.52)]">
              <div className="mx-auto mb-3 grid h-10 w-10 place-items-center rounded-[10px] border border-white/[0.08] bg-[#171719] text-openfmv-muted">
                <FolderLibraryIcon size={18} />
              </div>
              <div className="text-sm font-semibold text-white">{studioNotFoundLabel}</div>
              <Link
                href={backHref}
                className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-white/[0.09] bg-[#171719] px-3.5 text-xs font-medium text-openfmv-sub transition hover:border-[#d97757]/50 hover:text-white"
              >
                <BackNavIcon size={13} />
                <span>{t('backToWorkspace')}</span>
              </Link>
            </div>
          </div>
        )}

        {hasSelection && asset && (
          <div className="pointer-events-none absolute bottom-6 left-1/2 z-20 -translate-x-1/2 rounded-[10px] border border-white/[0.08] bg-[#1c1c20]/95 px-4 py-2 text-xs font-medium text-openfmv-sub shadow-[0_12px_32px_rgba(0,0,0,0.45)] backdrop-blur-xl">
            {t('studioMoreTools')}
          </div>
        )}
      </div>
    </main>
  );
}
