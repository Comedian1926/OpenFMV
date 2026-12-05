'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';

import {
  Blocks,
  Bot,
  CheckCircle2,
  Globe2,
  Loader2,
  X,
} from 'lucide-react';

import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import {
  OpenFMVConnectionTestResult,
  OpenFMVMediaPluginConfig,
  OpenFMVMediaPluginDefinition,
  OpenFMVMediaProvidersConfig,
  OpenFMVMediaTestTarget,
} from '@/app/_types';
import { getLocalizedPath, stripLocaleFromPath } from '@/app/_utils/localePaths';
import { routing } from '@/i18n/routing';
import aiDefinitions from '@/shared/ai-definitions';
import MediaMcpPluginsPanel from './MediaMcpPluginsPanel';
import PaseoCoreEnginePanel from './PaseoCoreEnginePanel';

interface AppSettingsModalProps {
  onClose: () => void;
  initialSection?: SettingsSection;
}

export type SettingsSection = 'coreEngine' | 'mediaProviders' | 'language';

const MEDIA_PROVIDERS_STORAGE_KEY = 'openfmv-media-providers-v2';

const mediaPluginDefinitions = aiDefinitions.mediaPluginDefinitions as OpenFMVMediaPluginDefinition[];
const isMediaPluginReady = aiDefinitions.isMediaPluginReady as (
  plugin: OpenFMVMediaPluginConfig,
  definition: OpenFMVMediaPluginDefinition
) => boolean;

const getDefaultConfig = (): OpenFMVMediaProvidersConfig => (
  aiDefinitions.getDefaultMediaProvidersConfig() as OpenFMVMediaProvidersConfig
);

const normalizeConfig = (value: unknown): OpenFMVMediaProvidersConfig => (
  aiDefinitions.normalizeMediaProvidersConfig(value) as OpenFMVMediaProvidersConfig
);

const loadMediaProvidersConfig = async (): Promise<OpenFMVMediaProvidersConfig> => {
  if (typeof window !== 'undefined' && window.openfmv?.getMediaProvidersConfig) {
    return normalizeConfig(await window.openfmv.getMediaProvidersConfig());
  }
  if (typeof window === 'undefined') return getDefaultConfig();
  try {
    const raw = window.localStorage.getItem(MEDIA_PROVIDERS_STORAGE_KEY);
    return raw ? normalizeConfig(JSON.parse(raw)) : getDefaultConfig();
  } catch {
    return getDefaultConfig();
  }
};

const persistMediaProvidersConfig = async (
  config: OpenFMVMediaProvidersConfig
): Promise<OpenFMVMediaProvidersConfig> => {
  const normalized = normalizeConfig(config);
  if (typeof window !== 'undefined' && window.openfmv?.saveMediaProvidersConfig) {
    const saved = normalizeConfig(await window.openfmv.saveMediaProvidersConfig(normalized));
    window.dispatchEvent(new Event('openfmv:media-plugins-changed'));
    return saved;
  }
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(MEDIA_PROVIDERS_STORAGE_KEY, JSON.stringify(normalized));
    window.dispatchEvent(new Event('openfmv:media-plugins-changed'));
  }
  return normalized;
};

const runMediaPluginTest = async (
  target: OpenFMVMediaTestTarget
): Promise<OpenFMVConnectionTestResult> => {
  if (typeof window !== 'undefined' && window.openfmv?.testMediaProvider) {
    return window.openfmv.testMediaProvider(target);
  }
  if (target.kind === 'builtin') {
    const definition = mediaPluginDefinitions.find((item) => item.id === target.plugin.pluginId);
    if (!definition) return { ok: false, message: 'Unknown media plugin' };
    if (definition.requiresApiKey && !target.plugin.apiKey.trim()) {
      return { ok: false, message: 'Enter API key' };
    }
    if (definition.secondarySecretEnvVar && !target.plugin.secondarySecret.trim()) {
      return { ok: false, message: 'Enter Secret Key' };
    }
    return { ok: true, message: 'Configuration looks valid' };
  }
  if (target.server.transport === 'stdio' && !target.server.command.trim()) {
    return { ok: false, message: 'Command is required' };
  }
  if ((target.server.transport === 'http' || target.server.transport === 'sse') && !target.server.url.trim()) {
    return { ok: false, message: 'Enter MCP server URL' };
  }
  return { ok: true, message: 'Configuration looks valid' };
};

export default function AppSettingsModal({ onClose, initialSection }: AppSettingsModalProps) {
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations('settings');
  const localeT = useTranslations('locale');

  const [activeSection, setActiveSection] = useState<SettingsSection>(initialSection ?? 'coreEngine');

  useEffect(() => {
    if (initialSection) {
      setActiveSection(initialSection);
    }
  }, [initialSection]);

  const [config, setConfig] = useState<OpenFMVMediaProvidersConfig>(() => getDefaultConfig());
  const [isLoading, setIsLoading] = useState(true);
  const [savingState, setSavingState] = useState<'' | 'saving' | 'saved' | 'saveFailed'>('');

  const currentLocaleLabel = localeT(locale);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setIsLoading(true);
      try {
        const loaded = await loadMediaProvidersConfig();
        if (mounted) setConfig(loaded);
      } catch (error) {
        console.error('Failed to load media plugins config:', error);
      } finally {
        if (mounted) setIsLoading(false);
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const pluginDefinitionById = useMemo(
    () => new Map(mediaPluginDefinitions.map((item) => [item.id, item])),
    []
  );

  const configuredCount = useMemo(() => {
    const enabledBuiltIn = config.mediaPlugins.filter((plugin) => {
      const def = pluginDefinitionById.get(plugin.pluginId);
      return def ? isMediaPluginReady(plugin, def) : false;
    }).length;
    const enabledCustom = config.customMcpServers.filter((server) => (
      server.enabled && (server.transport === 'stdio' ? server.command.trim().length > 0 : server.url.trim().length > 0)
    )).length;
    return enabledBuiltIn + enabledCustom;
  }, [config.customMcpServers, config.mediaPlugins, pluginDefinitionById]);

  const totalPlugins = mediaPluginDefinitions.length + config.customMcpServers.length;

  const changeLocale = (nextLocale: string) => {
    const nextPath = getLocalizedPath(nextLocale, stripLocaleFromPath(pathname || '/projects'));
    const query = searchParams.toString();
    window.localStorage.setItem('openfmv.locale', nextLocale);
    document.cookie = `NEXT_LOCALE=${nextLocale}; path=/; max-age=31536000; SameSite=Lax`;
    router.replace(query ? `${nextPath}?${query}` : nextPath);
    router.refresh();
  };

  const handleSaveConfig = async (nextConfig: OpenFMVMediaProvidersConfig = config) => {
    setSavingState('saving');
    try {
      const saved = await persistMediaProvidersConfig(nextConfig);
      setConfig(saved);
      setSavingState('saved');
      window.setTimeout(() => setSavingState(''), 1500);
    } catch (error) {
      console.error('Failed to save media plugins config:', error);
      setSavingState('saveFailed');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[220] grid place-items-center bg-black/55 px-4 py-5 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={t('title')}
    >
      <section className="relative flex h-[min(760px,92vh)] w-full max-w-[1080px] overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#1e1e1c] shadow-[0_34px_120px_rgba(0,0,0,0.62)]">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-5 top-5 z-10 grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-openfmv-sub transition hover:bg-white/[0.07] hover:text-white"
          title={t('close')}
          aria-label={t('close')}
        >
          <X size={16} strokeWidth={ICON_STROKE_WIDTH} />
        </button>

        <aside className="flex w-[280px] shrink-0 flex-col border-r border-white/[0.08] bg-[#151514] p-5">
          <div className="mb-6">
            <div className="text-xs font-semibold uppercase tracking-[0.18em] text-openfmv-muted">{t('eyebrow')}</div>
            <h2 className="mt-2 text-xl font-semibold text-white">{t('title')}</h2>
            <div className="mt-1 text-xs text-openfmv-muted">{savingState ? t(savingState) : t('savedLocally')}</div>
          </div>

          <nav className="space-y-2">
            <SidebarButton
              active={activeSection === 'coreEngine'}
              icon={Bot}
              title={t('coreEngine')}
              subtitle={t('coreEngineSubtitle')}
              onClick={() => setActiveSection('coreEngine')}
            />
            <SidebarButton
              active={activeSection === 'mediaProviders'}
              icon={Blocks}
              title={t('mediaProviders')}
              subtitle={t('configuredCount', { count: configuredCount, total: totalPlugins })}
              onClick={() => setActiveSection('mediaProviders')}
            />
            <SidebarButton
              active={activeSection === 'language'}
              icon={Globe2}
              title={t('language')}
              subtitle={currentLocaleLabel}
              onClick={() => setActiveSection('language')}
            />
          </nav>
        </aside>

        <div className="min-w-0 flex-1 overflow-y-auto bg-[#1e1e1c]">
          {activeSection === 'coreEngine' ? (
            <PaseoCoreEnginePanel onSavingStateChange={setSavingState} />
          ) : activeSection === 'language' ? (
            <div className="p-7">
              <PanelHeader title={t('interfaceLanguage')} description={t('languageDescription')} />

              <section className="mt-6 rounded-[10px] border border-white/[0.08] bg-[#151514] p-4">
                <div className="grid gap-2">
                  {routing.locales.map((localeOption) => {
                    const isCurrentLocale = localeOption === locale;
                    return (
                      <button
                        key={localeOption}
                        type="button"
                        aria-current={isCurrentLocale ? 'true' : undefined}
                        onClick={() => changeLocale(localeOption)}
                        className={`flex min-h-[58px] items-center justify-between gap-4 rounded-[10px] border px-4 text-left transition ${
                          isCurrentLocale
                            ? 'border-[#d97757]/45 bg-[#d97757]/10 text-white'
                            : 'border-white/[0.08] bg-[#1e1e1c] text-openfmv-sub hover:border-white/[0.16] hover:bg-white/[0.05] hover:text-white'
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold">{localeT(localeOption)}</span>
                          <span className="mt-1 block text-xs text-openfmv-muted">{localeOption}</span>
                        </span>
                        {isCurrentLocale ? <CheckCircle2 size={16} strokeWidth={ICON_STROKE_WIDTH} className="shrink-0 text-[#d97757]" /> : null}
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>
          ) : isLoading ? (
            <div className="grid h-full min-h-[420px] place-items-center text-openfmv-sub">
              <Loader2 size={22} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" />
            </div>
          ) : (
            <MediaMcpPluginsPanel
              config={config}
              savingState={savingState}
              onChangeConfig={setConfig}
              onSaveConfig={handleSaveConfig}
              onTestTarget={runMediaPluginTest}
            />
          )}
        </div>
      </section>
    </div>
  );
}

function SidebarButton({
  active,
  icon: Icon,
  title,
  subtitle,
  onClick,
}: {
  active: boolean;
  icon: React.ElementType;
  title: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-[10px] px-3.5 py-2.5 text-left transition ${
        active ? 'bg-white/[0.09] text-white' : 'text-openfmv-sub hover:bg-white/[0.045] hover:text-white'
      }`}
    >
      <Icon size={16} strokeWidth={ICON_STROKE_WIDTH} />
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="mt-0.5 block truncate text-xs text-openfmv-muted">{subtitle}</span>
      </span>
    </button>
  );
}

function PanelHeader({ title, description }: { title: string; description: string }) {
  return (
    <div>
      <h2 className="text-2xl font-semibold text-white">{title}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-openfmv-muted">{description}</p>
    </div>
  );
}
