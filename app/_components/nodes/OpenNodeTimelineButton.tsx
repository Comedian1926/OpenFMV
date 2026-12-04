import React, { useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';

import { Film } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { useProjectStore } from '@/app/_core/store';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import { getLocalizedPath } from '../../_utils/localePaths';

interface OpenNodeTimelineButtonProps {
  nodeId: string;
}

export const useOpenNodeTimeline = (nodeId: string) => {
  const locale = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { currentProjectId, setSelectedNodeId } = useProjectStore(
    useShallow((state) => ({
      currentProjectId: state.project?.id ?? null,
      setSelectedNodeId: state.setSelectedNodeId,
    }))
  );

  return useCallback((event?: React.SyntheticEvent<HTMLElement>) => {
    event?.preventDefault();
    event?.stopPropagation();

    setSelectedNodeId(nodeId);
    const params = new URLSearchParams(searchParams.toString());
    if (!params.get('id') && currentProjectId) params.set('id', currentProjectId);
    const query = params.toString();
    router.push(getLocalizedPath(locale, `/nodes${query ? `?${query}` : ''}`));
  }, [currentProjectId, locale, nodeId, router, searchParams, setSelectedNodeId]);
};

const OpenNodeTimelineButton = ({ nodeId }: OpenNodeTimelineButtonProps) => {
  const t = useTranslations('editor');
  const openTimeline = useOpenNodeTimeline(nodeId);

  return (
    <button
      type="button"
      onClick={openTimeline}
      onMouseDown={(event) => event.stopPropagation()}
      className="nodrag grid h-7 w-7 shrink-0 place-items-center rounded-md text-openfmv-muted transition hover:bg-white/[0.08] hover:text-white"
      title={t('nodePreview.openInNodes')}
      aria-label={t('nodePreview.openInNodes')}
    >
      <Film size={13} strokeWidth={ICON_STROKE_WIDTH} />
    </button>
  );
};

export default OpenNodeTimelineButton;
