import React, { memo } from 'react';
import { useTranslations } from 'next-intl';

import { NodeProps, Position } from '@xyflow/react';
import { CheckCircle2 } from 'lucide-react';

import type { AppNode } from '@/app/_core/schema';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import { CustomHandle } from './CustomHandle';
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

const EndNode = ({ id, data, selected }: NodeProps<AppNode>) => {
  const t = useTranslations('editor');
  const label = data.type === 'end' ? data.label || t('endNode') : t('endNode');
  const durationLabel = getEditorNodeDurationLabel(data);

  return (
    <div className="group relative">
      <NodeFloatingToolbar nodeId={id} nodeType={data.type} selected={selected} />
      <div className={getNodeCardClassName(selected)}>
        <div className={nodeHeaderClassName}>
          <div className={`${nodeHeaderIconClassName} bg-emerald-500/12 text-emerald-400`}>
            <CheckCircle2 size={14} strokeWidth={ICON_STROKE_WIDTH} />
          </div>
          <div className={`${nodeTitleClassName} truncate`}>{label}</div>
          <OpenNodeTimelineButton nodeId={id} />
          {durationLabel && <div className="shrink-0 font-mono text-[11px] font-semibold text-openfmv-muted">{durationLabel}</div>}
          <div className={nodeTypeBadgeClassName}>{t('nodeTypes.end.name')}</div>
        </div>
        <EditorNodeCardBody nodeId={id} data={data} />
      </div>
      <div className="absolute left-[-10px] top-5 -translate-x-1/2">
        <CustomHandle type="target" position={Position.Left} isConnectable className="!border-white/30 !bg-[#1f1e1d]" />
      </div>
    </div>
  );
};

export default memo(EndNode);
