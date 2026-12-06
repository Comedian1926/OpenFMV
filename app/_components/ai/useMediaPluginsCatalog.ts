'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from 'next-intl';

import type { OpenFMVMediaProvidersConfig } from '@/app/_types';
import aiDefinitions from '@/shared/ai-definitions';
import { buildPluginMentionCatalog, PluginMentionOption } from './pluginMentions';

export const MEDIA_PROVIDERS_STORAGE_KEY = 'openfmv-media-providers-v2';
export const MEDIA_PLUGINS_CHANGED_EVENT = 'openfmv:media-plugins-changed';

const getDefaultConfig = (): OpenFMVMediaProvidersConfig =>
  aiDefinitions.getDefaultMediaProvidersConfig() as OpenFMVMediaProvidersConfig;

const normalizeConfig = (value: unknown): OpenFMVMediaProvidersConfig =>
  aiDefinitions.normalizeMediaProvidersConfig(value) as OpenFMVMediaProvidersConfig;

const readStoredMediaConfig = (): OpenFMVMediaProvidersConfig => {
  if (typeof window === 'undefined') return getDefaultConfig();
  try {
    const raw = window.localStorage.getItem(MEDIA_PROVIDERS_STORAGE_KEY);
    return raw ? normalizeConfig(JSON.parse(raw)) : getDefaultConfig();
  } catch {
    return getDefaultConfig();
  }
};

export const useMediaPluginsCatalog = () => {
  const locale = useLocale();
  const [config, setConfig] = useState<OpenFMVMediaProvidersConfig>(() => readStoredMediaConfig());
  const [jimengInstalled, setJimengInstalled] = useState<boolean | null>(null);
  const inspectedJimengRef = useRef(false);

  const loadConfig = useCallback(async () => {
    if (typeof window === 'undefined') return;
    if (window.openfmv?.getMediaProvidersConfig) {
      try {
        const loaded = normalizeConfig(await window.openfmv.getMediaProvidersConfig());
        setConfig(loaded);
        return;
      } catch {
        // Fallback to localStorage config
      }
    }
    setConfig(readStoredMediaConfig());
  }, []);

  useEffect(() => {
    void loadConfig();
    if (typeof window === 'undefined') return undefined;

    const handleChanged = () => {
      inspectedJimengRef.current = false;
      void loadConfig();
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key && event.key !== MEDIA_PROVIDERS_STORAGE_KEY) return;
      handleChanged();
    };

    window.addEventListener(MEDIA_PLUGINS_CHANGED_EVENT, handleChanged);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(MEDIA_PLUGINS_CHANGED_EVENT, handleChanged);
      window.removeEventListener('storage', handleStorage);
    };
  }, [loadConfig]);

  const inspectJimengOnce = useCallback(() => {
    if (inspectedJimengRef.current) return;
    if (typeof window === 'undefined' || !window.openfmv?.mediaCliPluginAction) return;
    inspectedJimengRef.current = true;
    void window.openfmv
      .mediaCliPluginAction({ pluginId: 'jimeng-cli', action: 'inspect' })
      .then((res) => {
        setJimengInstalled(Boolean(res?.installed));
      })
      .catch(() => {
        // Keep config-derived readiness
      });
  }, []);

  const options = useMemo<PluginMentionOption[]>(
    () => buildPluginMentionCatalog(config, { jimengInstalled, locale }),
    [config, jimengInstalled, locale]
  );

  const optionsById = useMemo(
    () => new Map(options.map((item) => [item.id, item])),
    [options]
  );

  const knownPluginIds = useMemo(
    () => new Set(options.map((item) => item.id)),
    [options]
  );

  return {
    config,
    options,
    optionsById,
    knownPluginIds,
    inspectJimengOnce,
  };
};
