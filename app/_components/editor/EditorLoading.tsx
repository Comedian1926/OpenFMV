'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';

const EditorLoading = () => {
  const t = useTranslations('editor.loading');
  const messages = useMemo(() => ['loadStoryEngine', 'organizeCanvas', 'calibrateConnections', 'prepareAssets', 'enterEditor'].map((key) => t(key)), [t]);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState(t('start'));

  useEffect(() => {
    const startTime = Date.now();
    const duration = 2200;
    const interval = window.setInterval(() => {
      const elapsed = Date.now() - startTime;
      const nextProgress = Math.min((elapsed / duration) * 100, 99);
      setProgress(nextProgress);
      const messageIndex = Math.floor((nextProgress / 100) * messages.length);
      if (messages[messageIndex]) setStatusText(messages[messageIndex]);
    }, 100);
    return () => window.clearInterval(interval);
  }, [messages]);

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden bg-white/[0.055] text-openfmv-text">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_30%,rgba(255,255,255,0.04),transparent_40%),linear-gradient(180deg,#161615,#111110)]" />
      <div className="relative mb-8 flex h-24 w-24 items-center justify-center rounded-[34px] border border-white/12 bg-white/[0.06] backdrop-blur-3xl shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
        <Image src="/logo.png" alt="OpenFMV Logo" width={72} height={72} className="rounded-[22px] object-cover" />
      </div>
      <div className="relative mb-3 text-xl font-semibold tracking-wide text-white">{statusText}</div>
      <div className="relative h-1.5 w-72 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-openfmv-accent transition-all duration-300 ease-out" style={{ width: `${progress}%` }} />
      </div>
      <div className="relative mt-3 font-mono text-xs text-openfmv-muted">{Math.round(progress)}%</div>
    </div>
  );
};

export default EditorLoading;



