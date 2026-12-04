'use client';

import React, { useState } from 'react';
import { usePathname } from 'next/navigation';

import AppNavigation from './AppNavigation';
import AppSettingsModal from './AppSettingsModal';
import { stripLocaleFromPath } from '@/app/_utils/localePaths';

export default function AppWindowFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const pathWithoutLocale = stripLocaleFromPath(pathname || '/');
  const [showSettings, setShowSettings] = useState(false);

  if (pathWithoutLocale.startsWith('/asset-studio')) {
    return (
      <div className="relative h-[100dvh] overflow-hidden bg-[#111] text-openfmv-text">
        <AppNavigation onOpenSettings={() => setShowSettings(true)} />
        <div className="h-[calc(100dvh-3.5rem)] overflow-hidden">{children}</div>
        {showSettings && <AppSettingsModal onClose={() => setShowSettings(false)} />}
      </div>
    );
  }

  return (
    <div className="h-[100dvh] overflow-hidden bg-[#181818] text-openfmv-text">
      <AppNavigation onOpenSettings={() => setShowSettings(true)} />
      <div className="relative h-[calc(100dvh-3.5rem)] overflow-hidden">
        {children}
        {showSettings && <AppSettingsModal onClose={() => setShowSettings(false)} />}
      </div>
    </div>
  );
}
