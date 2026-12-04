'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';

import PlayerOverlay from '@/app/_components/player/PlayerOverlay';
import { usePlayerSessionStore } from '@/app/_components/player/usePlayerSession';
import { loadProject } from '@/app/_core/persistence';
import { getEntryNodeId } from '@/app/_utils/graphRuntime';
import { getLocalizedPath } from '@/app/_utils/localePaths';

export default function GameClient({ projectId }: { projectId: string }) {
  const router = useRouter();
  const locale = useLocale();
  const t = useTranslations('player');
  const isPlaying = usePlayerSessionStore((state) => state.isPlaying);
  const startSession = usePlayerSessionStore((state) => state.start);
  const stopSession = usePlayerSessionStore((state) => state.stop);
  const setIsPlaying = usePlayerSessionStore((state) => state.setIsPlaying);
  const setCurrentNode = usePlayerSessionStore((state) => state.setCurrentNode);
  const resetSession = usePlayerSessionStore((state) => state.reset);
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    const project = loadProject(projectId);
    const graphData = project?.graphData;
    if (!graphData) {
      setInitialized(true);
      return;
    }

    const entryNodeId = getEntryNodeId(graphData, project.metadata?.entryNodeId);
    const startNode = graphData.nodes.find((node) => node.id === entryNodeId) ?? graphData.nodes[0];
    resetSession();
    if (startNode) {
      startSession(graphData, {
        entryNodeId,
        bakedNodes: project.metadata?.bakedNodes,
      });
      setCurrentNode(startNode.id);
      setIsPlaying(true);
    }
    setInitialized(true);

    return () => {
      setIsPlaying(false);
      resetSession();
      stopSession();
    };
  }, [projectId, resetSession, setCurrentNode, setIsPlaying, startSession, stopSession]);

  useEffect(() => {
    if (initialized && !isPlaying) {
      router.push(getLocalizedPath(locale, '/projects'));
    }
  }, [initialized, isPlaying, locale, router]);

  return (
    <div className="flex h-full w-full items-center justify-center overflow-hidden bg-black">
      {!initialized && <div className="animate-pulse text-white">{t('loadingGame')}</div>}
      {initialized && !isPlaying && <div className="text-sm text-white/60">{t('projectUnavailable')}</div>}
      <PlayerOverlay />
    </div>
  );
}
