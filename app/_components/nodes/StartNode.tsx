import React, { memo } from 'react';
import { useTranslations } from 'next-intl';

import type { NodeProps } from '@xyflow/react';
import { Play } from 'lucide-react';

import type { AppNode } from '@/app/_core/schema';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import EditorNodeCardBody, { getEditorNodeDurationLabel } from './EditorNodeCardBody';
import NodeFloatingToolbar from './NodeFloatingToolbar';
import OpenNodeTimelineButton from './OpenNodeTimelineButton';
import {
  getNodeCardClassName,
  nodeHeaderClassName,
  nodeHeaderIconClassName,
  nodeTitleClassName,
  nodeTypeBadgeClassName,
} from './nodeStyles';

const StartNode = ({ id, data, selected }: NodeProps<AppNode>) => {
  const t = useTranslations('editor');
  const startData = data.type === 'start' ? data : undefined;
  const displayLabel = startData?.label && startData.label !== '??' ? startData.label : t('nodeTypes.start.name');
  const durationLabel = getEditorNodeDurationLabel(data);

  return (
    <div className="group relative">
      <NodeFloatingToolbar nodeId={id} nodeType={data.type} selected={selected} />
      <div className={getNodeCardClassName(selected)}>
        <div className={nodeHeaderClassName}>
          <div className={`${nodeHeaderIconClassName} bg-[#d97757]/14 text-[#d97757]`}>
            <Play size={13} strokeWidth={ICON_STROKE_WIDTH} fill="currentColor" />
          </div>
          <div className={nodeTitleClassName}>{displayLabel}</div>
          <OpenNodeTimelineButton nodeId={id} />
          {durationLabel && <div className="shrink-0 font-mono text-[11px] font-semibold text-openfmv-muted">{durationLabel}</div>}
          <div className={nodeTypeBadgeClassName}>{t('startNode')}</div>
        </div>

        <EditorNodeCardBody nodeId={id} data={data} />
      </div>
    </div>
  );
};

export default memo(StartNode);
