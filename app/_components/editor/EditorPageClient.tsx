'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';

import EditorAiPanel from '@/app/_components/ai/EditorAiPanel';
import PlayerOverlay from '@/app/_components/player/PlayerOverlay';
import TopBar from './TopBar';

const EditorCanvas = dynamic(() => import('./EditorCanvas'), {
  ssr: false,
  loading: () => null,
});

export default function EditorPageClient({ projectId }: { projectId?: string }) {
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false);

  return (
    <main className="openfmv-editor-shell relative h-full w-full overflow-hidden bg-[#020202]">
      <TopBar
        isAiPanelOpen={isAiPanelOpen}
        onToggleAiPanel={() => setIsAiPanelOpen((value) => !value)}
      />
      <div className="absolute inset-0">
        <EditorCanvas projectId={projectId} />
      </div>
      <EditorAiPanel isOpen={isAiPanelOpen} onClose={() => setIsAiPanelOpen(false)} />
      <PlayerOverlay />
    </main>
  );
}
