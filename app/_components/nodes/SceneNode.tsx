import React, { memo, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

import type { NodeProps } from '@xyflow/react';
import { Position } from '@xyflow/react';
import { FileText } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import type { AppNode } from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import { CustomHandle } from './CustomHandle';
import EditorNodeCardBody, { getEditorNodeDurationLabel } from './EditorNodeCardBody';
import NodeFloatingToolbar from './NodeFloatingToolbar';
import OpenNodeTimelineButton from './OpenNodeTimelineButton';
import {
  getNodeCardClassName,
  nodeHeaderClassName,
  nodeHeaderIconClassName,
  nodeTitleInputClassName,
  nodeTypeBadgeClassName,
} from './nodeStyles';

const SceneNode = ({ id, data, selected }: NodeProps<AppNode>) => {
  const t = useTranslations('editor');
  const { dispatch, readOnlyByAi } = useProjectStore(
    useShallow((state) => ({
      dispatch: state.dispatch,
      readOnlyByAi: state.readOnlyByAi,
    }))
  );
  const title = data.type === 'scene' ? data.title : t('nodeTypes.story.name');
  const durationLabel = getEditorNodeDurationLabel(data);
  const [localTitle, setLocalTitle] = useState(title);

  useEffect(() => {
    setLocalTitle(title);
  }, [title]);

  const handleTitleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (readOnlyByAi) return;
    const nextTitle = event.target.value;
    setLocalTitle(nextTitle);
    dispatch(
      {
        type: 'graph.updateNode',
        payload: {
          nodeId: id,
          data: { title: nextTitle },
        },
      },
      { coalesceKey: `node.title:${id}` }
    );
  };

  return (
    <div className="group relative">
      <NodeFloatingToolbar nodeId={id} nodeType={data.type} selected={selected} />
      <div className={getNodeCardClassName(selected)}>
        <div className={nodeHeaderClassName}>
          <div className={nodeHeaderIconClassName}><FileText size={14} strokeWidth={ICON_STROKE_WIDTH} /></div>
          <input
            value={localTitle}
            disabled={readOnlyByAi}
            onChange={handleTitleChange}
            className={`${nodeTitleInputClassName} disabled:cursor-not-allowed disabled:opacity-65`}
            placeholder={t('nodeTypes.story.name')}
          />
          <OpenNodeTimelineButton nodeId={id} />
          {durationLabel && <div className="shrink-0 font-mono text-[11px] font-semibold text-openfmv-muted">{durationLabel}</div>}
          <div className={nodeTypeBadgeClassName}>{t('nodeTypes.story.name')}</div>
        </div>

        <EditorNodeCardBody nodeId={id} data={data} />
      </div>
      <div className="absolute left-[-10px] top-5 -translate-x-1/2">
        <CustomHandle type="target" position={Position.Left} className="!border-white/30 !bg-[#1f1e1d]" />
      </div>
    </div>
  );
};

export default memo(SceneNode);
