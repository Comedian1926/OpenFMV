'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';

import {
  Bot,
  CheckCircle2,
  Globe2,
  Loader2,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';

import { PASEO_SETTINGS_STORAGE_KEY, PaseoSettings } from '@/app/_components/ai/EditorAiPanel';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import {
  OpenFMVConnectionTestResult,
  OpenFMVMediaProviderConfig,
  OpenFMVMediaProviderId,
  OpenFMVMediaProvidersConfig,
  OpenFMVMediaProviderType,
} from '@/app/_types';
import { getLocalizedPath, stripLocaleFromPath } from '@/app/_utils/localePaths';
import { routing } from '@/i18n/routing';
import aiDefinitions from '@/shared/ai-definitions';

interface OpenFMVMediaProviderDefinition {
  id: OpenFMVMediaProviderId;
  name: string;
  types: OpenFMVMediaProviderType[];
  defaultBaseUrl: string;
  defaultModel: string;
}

interface AppSettingsModalProps {
  onClose: () => void;
}

type SettingsSection = 'coreEngine' | 'mediaProviders' | 'language';
type ProviderTypeFilter = 'all' | OpenFMVMediaProviderType;

const MEDIA_PROVIDERS_STORAGE_KEY = 'openfmv-media-providers-v2';

const DEFAULT_PASEO_SETTINGS: PaseoSettings = {
  paseoUrl: 'ws://127.0.0.1:6767/ws',
  provider: 'claude/claude-sonnet-4-5',
};

const PASEO_PROVIDER_PRESETS = [
  'auto',
  'claude/claude-sonnet-4-5',
  'claude/claude-opus-4-1',
  'openai/gpt-5',
  'gemini/gemini-2.5-pro',
];

const mediaProviderDefinitions = aiDefinitions.mediaProviderDefinitions as OpenFMVMediaProviderDefinition[];

const getDefaultConfig = (): OpenFMVMediaProvidersConfig => (
  aiDefinitions.getDefaultMediaProvidersConfig() as OpenFMVMediaProvidersConfig
);

const normalizeConfig = (value: unknown): OpenFMVMediaProvidersConfig => (
  aiDefinitions.normalizeMediaProvidersConfig(value) as OpenFMVMediaProvidersConfig
);

const loadPaseoSettings = (): PaseoSettings => {
  if (typeof window === 'undefined') return { ...DEFAULT_PASEO_SETTINGS };
  try {
    const raw = window.localStorage.getItem(PASEO_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PASEO_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<PaseoSettings>;
    return {
      paseoUrl: typeof parsed.paseoUrl === 'string' && parsed.paseoUrl.trim()
        ? parsed.paseoUrl.trim()
        : DEFAULT_PASEO_SETTINGS.paseoUrl,
      provider: typeof parsed.provider === 'string' && parsed.provider.trim()
        ? parsed.provider.trim()
        : DEFAULT_PASEO_SETTINGS.provider,
    };
  } catch {
    return { ...DEFAULT_PASEO_SETTINGS };
  }
};

const persistPaseoSettings = (settings: PaseoSettings): PaseoSettings => {
  const normalized: PaseoSettings = {
    paseoUrl: settings.paseoUrl.trim() || DEFAULT_PASEO_SETTINGS.paseoUrl,
    provider: settings.provider.trim() || 'auto',
  };
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(PASEO_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
  }
  return normalized;
};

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
    return normalizeConfig(await window.openfmv.saveMediaProvidersConfig(normalized));
  }
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(MEDIA_PROVIDERS_STORAGE_KEY, JSON.stringify(normalized));
  }
  return normalized;
};

const runMediaProviderTest = async (
  provider: OpenFMVMediaProviderConfig
): Promise<OpenFMVConnectionTestResult> => {
  if (typeof window !== 'undefined' && window.openfmv?.testMediaProvider) {
    return window.openfmv.testMediaProvider(provider);
  }
  if (!provider.apiKey.trim()) {
    return { ok: false, message: 'Enter API key' };
  }
  if (!provider.model.trim()) {
    return { ok: false, message: 'Enter a default model' };
  }
  return { ok: true, message: 'Configuration looks valid' };
};

const providerTypeFilters: ProviderTypeFilter[] = ['all', 'image', 'video', 'audio'];

export default function AppSettingsModal({ onClose }: AppSettingsModalProps) {
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations('settings');
  const localeT = useTranslations('locale');

  const [activeSection, setActiveSection] = useState<SettingsSection>('coreEngine');
  const [paseoSettings, setPaseoSettings] = useState<PaseoSettings>(() => loadPaseoSettings());
  const [config, setConfig] = useState<OpenFMVMediaProvidersConfig>(() => getDefaultConfig());
  const [isLoading, setIsLoading] = useState(true);
  const [savingState, setSavingState] = useState<'' | 'saving' | 'saved' | 'saveFailed'>('');
  const [typeFilter, setTypeFilter] = useState<ProviderTypeFilter>('all');
  const [expandedProviderId, setExpandedProviderId] = useState<OpenFMVMediaProviderId | ''>(
    mediaProviderDefinitions[0]?.id ?? ''
  );
  const [testingId, setTestingId] = useState<OpenFMVMediaProviderId | ''>('');
  const [testResults, setTestResults] = useState<Partial<Record<OpenFMVMediaProviderId, OpenFMVConnectionTestResult>>>({});

  const currentLocaleLabel = localeT(locale);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setIsLoading(true);
      try {
        const loaded = await loadMediaProvidersConfig();
        if (mounted) setConfig(loaded);
      } catch (error) {
        console.error('Failed to load media providers config:', error);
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

  const providerConfigById = useMemo(
    () => new Map(config.mediaProviders.map((item) => [item.providerId, item])),
    [config.mediaProviders]
  );

  const configuredCount = useMemo(
    () => config.mediaProviders.filter((item) => item.apiKey.trim().length > 0).length,
    [config.mediaProviders]
  );

  const filteredDefinitions = useMemo(
    () => mediaProviderDefinitions.filter((definition) => (
      typeFilter === 'all' || definition.types.includes(typeFilter)
    )),
    [typeFilter]
  );

  const changeLocale = (nextLocale: string) => {
    const nextPath = getLocalizedPath(nextLocale, stripLocaleFromPath(pathname || '/projects'));
    const query = searchParams.toString();
    window.localStorage.setItem('openfmv.locale', nextLocale);
    document.cookie = `NEXT_LOCALE=${nextLocale}; path=/; max-age=31536000; SameSite=Lax`;
    router.replace(query ? `${nextPath}?${query}` : nextPath);
    router.refresh();
  };

  const handleSavePaseoSettings = (nextSettings: PaseoSettings = paseoSettings) => {
    setSavingState('saving');
    try {
      const saved = persistPaseoSettings(nextSettings);
      setPaseoSettings(saved);
      setSavingState('saved');
      window.setTimeout(() => setSavingState(''), 1500);
    } catch (error) {
      console.error('Failed to save Paseo settings:', error);
      setSavingState('saveFailed');
    }
  };

  const handleResetPaseoSettings = () => {
    handleSavePaseoSettings({ ...DEFAULT_PASEO_SETTINGS });
  };

  const updateProviderField = (
    providerId: OpenFMVMediaProviderId,
    field: 'apiKey' | 'baseUrl' | 'model',
    value: string
  ) => {
    setConfig((current) => ({
      mediaProviders: current.mediaProviders.map((provider) => (
        provider.providerId === providerId ? { ...provider, [field]: value } : provider
      )),
    }));
  };

  const handleSaveConfig = async (nextConfig: OpenFMVMediaProvidersConfig = config) => {
    setSavingState('saving');
    try {
      const saved = await persistMediaProvidersConfig(nextConfig);
      setConfig(saved);
      setSavingState('saved');
      window.setTimeout(() => setSavingState(''), 1500);
    } catch (error) {
      console.error('Failed to save media providers config:', error);
      setSavingState('saveFailed');
    }
  };

  const handleTestProvider = async (providerId: OpenFMVMediaProviderId) => {
    const provider = providerConfigById.get(providerId);
    if (!provider) return;
    setTestingId(providerId);
    try {
      const result = await runMediaProviderTest(provider);
      setTestResults((current) => ({ ...current, [providerId]: result }));
    } catch (error) {
      console.error('Failed to test media provider:', error);
      setTestResults((current) => ({
        ...current,
        [providerId]: {
          ok: false,
          message: error instanceof Error ? error.message : t('testFailed'),
        },
      }));
    } finally {
      setTestingId('');
    }
  };

  const providerSelectValue = PASEO_PROVIDER_PRESETS.includes(paseoSettings.provider)
    ? paseoSettings.provider
    : '__custom__';

  return (
    <div
      className="fixed inset-0 z-[220] grid place-items-center bg-black/55 px-4 py-5 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={t('title')}
    >
      <section className="relative flex h-[min(760px,92vh)] w-full max-w-[1080px] overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#18181b] shadow-[0_34px_120px_rgba(0,0,0,0.62)]">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-5 top-5 z-10 grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-openfmv-sub transition hover:bg-white/[0.07] hover:text-white"
          title={t('close')}
          aria-label={t('close')}
        >
          <X size={16} strokeWidth={ICON_STROKE_WIDTH} />
        </button>

        <aside className="flex w-[280px] shrink-0 flex-col border-r border-white/[0.08] bg-[#141416] p-5">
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
              icon={SlidersHorizontal}
              title={t('mediaProviders')}
              subtitle={t('configuredCount', { count: configuredCount, total: mediaProviderDefinitions.length })}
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

          <div className="mt-auto space-y-3">
            <div className="rounded-[10px] border border-white/[0.08] bg-white/[0.03] p-4">
              <div className="flex items-center justify-between text-xs text-openfmv-muted">
                <span>{t('configuredProviders')}</span>
                <span className="font-semibold text-white">
                  {configuredCount} / {mediaProviderDefinitions.length}
                </span>
              </div>
              <p className="mt-2 text-xs leading-6 text-openfmv-muted">{t('paseoSummaryHint')}</p>
            </div>
          </div>
        </aside>

        <div className="min-w-0 flex-1 overflow-y-auto bg-[#18181b]">
          {activeSection === 'coreEngine' ? (
            <div className="p-7">
              <div className="flex flex-wrap items-start justify-between gap-4 pr-10">
                <PanelHeader title={t('coreEngine')} description={t('coreEngineDescription')} />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleResetPaseoSettings}
                    className="inline-flex h-9 items-center gap-2 rounded-[10px] border border-white/[0.08] bg-white/[0.04] px-3 text-sm font-semibold text-openfmv-sub transition hover:bg-white/[0.08] hover:text-white"
                  >
                    <RotateCcw size={14} strokeWidth={ICON_STROKE_WIDTH} />
                    {t('resetDefault')}
                  </button>
                  <button
                    type="button"
                    data-testid="paseo-settings-save"
                    onClick={() => handleSavePaseoSettings()}
                    className="inline-flex h-9 items-center gap-2 rounded-[10px] border border-[#f08c3a]/35 bg-[#f08c3a]/14 px-3.5 text-sm font-semibold text-[#f5b06b] transition hover:bg-[#f08c3a]/22"
                  >
                    <Save size={15} strokeWidth={ICON_STROKE_WIDTH} />
                    {t('save')}
                  </button>
                </div>
              </div>

              <section className="mt-6 space-y-4 rounded-[10px] border border-white/[0.08] bg-[#141416] p-4">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-openfmv-sub">{t('paseoDaemonUrl')}</span>
                  <input
                    type="text"
                    data-testid="paseo-url-input"
                    value={paseoSettings.paseoUrl}
                    onChange={(event) => setPaseoSettings((current) => ({ ...current, paseoUrl: event.target.value }))}
                    placeholder={t('paseoDaemonUrlPlaceholder')}
                    className="h-10 w-full rounded-[10px] border border-white/[0.08] bg-[#18181b] px-3 text-sm text-white outline-none placeholder:text-openfmv-muted focus:border-[#f08c3a]/50"
                  />
                </label>

                <div className="grid gap-3 md:grid-cols-2">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-semibold text-openfmv-sub">{t('paseoProvider')}</span>
                    <select
                      data-testid="paseo-provider-select"
                      value={providerSelectValue}
                      onChange={(event) => {
                        const next = event.target.value;
                        if (next !== '__custom__') {
                          setPaseoSettings((current) => ({ ...current, provider: next }));
                        }
                      }}
                      className="h-10 w-full rounded-[10px] border border-white/[0.08] bg-[#18181b] px-3 text-sm text-white outline-none focus:border-[#f08c3a]/50"
                    >
                      <option value="auto">{t('paseoProviderAuto')}</option>
                      <option value="claude/claude-sonnet-4-5">claude/claude-sonnet-4-5</option>
                      <option value="claude/claude-opus-4-1">claude/claude-opus-4-1</option>
                      <option value="openai/gpt-5">openai/gpt-5</option>
                      <option value="gemini/gemini-2.5-pro">gemini/gemini-2.5-pro</option>
                      {providerSelectValue === '__custom__' && (
                        <option value="__custom__">{paseoSettings.provider}</option>
                      )}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1.5 block text-xs font-semibold text-openfmv-sub">{t('model')}</span>
                    <input
                      type="text"
                      data-testid="paseo-provider-input"
                      value={paseoSettings.provider}
                      onChange={(event) => setPaseoSettings((current) => ({ ...current, provider: event.target.value }))}
                      placeholder={t('paseoProviderPlaceholder')}
                      className="h-10 w-full rounded-[10px] border border-white/[0.08] bg-[#18181b] px-3 text-sm text-white outline-none placeholder:text-openfmv-muted focus:border-[#f08c3a]/50"
                    />
                  </label>
                </div>
              </section>

              <section className="mt-4 rounded-[10px] border border-white/[0.08] bg-[#141416] p-4">
                <div className="flex items-start gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] border border-white/[0.08] bg-white/[0.04] text-[#f08c3a]">
                    <Terminal size={16} strokeWidth={ICON_STROKE_WIDTH} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-white">{t('paseoStatusHintTitle')}</div>
                    <p className="mt-1 text-xs leading-6 text-openfmv-muted">{t('paseoStatusHint')}</p>
                    <div className="mt-3 inline-flex items-center rounded-[8px] border border-white/[0.08] bg-black/30 px-3 py-1.5 font-mono text-xs text-white/85">
                      paseo daemon start
                    </div>
                  </div>
                </div>
              </section>
            </div>
          ) : activeSection === 'language' ? (
            <div className="p-7">
              <PanelHeader title={t('interfaceLanguage')} description={t('languageDescription')} />

              <section className="mt-6 rounded-[10px] border border-white/[0.08] bg-[#141416] p-4">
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
                            ? 'border-[#f08c3a]/45 bg-[#f08c3a]/10 text-white'
                            : 'border-white/[0.08] bg-[#18181b] text-openfmv-sub hover:border-white/[0.16] hover:bg-white/[0.05] hover:text-white'
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold">{localeT(localeOption)}</span>
                          <span className="mt-1 block text-xs text-openfmv-muted">{localeOption}</span>
                        </span>
                        {isCurrentLocale ? <CheckCircle2 size={16} strokeWidth={ICON_STROKE_WIDTH} className="shrink-0 text-[#f08c3a]" /> : null}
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
            <div className="p-7">
              <div className="flex flex-wrap items-start justify-between gap-4 pr-10">
                <PanelHeader title={t('mediaProviders')} description={t('mediaProvidersDescription')} />
                <button
                  type="button"
                  onClick={() => void handleSaveConfig()}
                  disabled={savingState === 'saving'}
                  className="inline-flex h-9 items-center gap-2 rounded-[10px] border border-[#f08c3a]/35 bg-[#f08c3a]/14 px-3.5 text-sm font-semibold text-[#f5b06b] transition hover:bg-[#f08c3a]/22 disabled:opacity-50"
                >
                  {savingState === 'saving' ? (
                    <Loader2 size={15} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" />
                  ) : (
                    <Save size={15} strokeWidth={ICON_STROKE_WIDTH} />
                  )}
                  {t('save')}
                </button>
              </div>

              <div className="mt-5 flex flex-wrap gap-2">
                {providerTypeFilters.map((filterValue) => (
                  <button
                    key={filterValue}
                    type="button"
                    onClick={() => setTypeFilter(filterValue)}
                    className={`h-8 rounded-[10px] border px-3.5 text-xs font-semibold transition ${
                      typeFilter === filterValue
                        ? 'border-white/[0.14] bg-white/[0.12] text-white'
                        : 'border-white/[0.08] bg-[#141416] text-openfmv-sub hover:bg-white/[0.07] hover:text-white'
                    }`}
                  >
                    {t(`providerFilter.${filterValue}`)}
                  </button>
                ))}
              </div>

              <section className="mt-5 space-y-3">
                {filteredDefinitions.map((definition) => {
                  const provider = providerConfigById.get(definition.id) ?? {
                    providerId: definition.id,
                    apiKey: '',
                    baseUrl: definition.defaultBaseUrl,
                    model: definition.defaultModel,
                  };
                  const isExpanded = expandedProviderId === definition.id;
                  const isConfigured = provider.apiKey.trim().length > 0;
                  const result = testResults[definition.id];
                  const isTesting = testingId === definition.id;

                  return (
                    <article
                      key={definition.id}
                      className="overflow-hidden rounded-[10px] border border-white/[0.08] bg-[#141416]"
                    >
                      <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() => setExpandedProviderId((current) => (current === definition.id ? '' : definition.id))}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-white">{definition.name}</span>
                              {definition.types.map((mediaType) => (
                                <span
                                  key={mediaType}
                                  className="rounded-full border border-white/[0.08] bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium text-openfmv-sub"
                                >
                                  {t(`providerFilter.${mediaType}`)}
                                </span>
                              ))}
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                  isConfigured
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-white/[0.06] text-openfmv-muted'
                                }`}
                              >
                                {isConfigured ? t('configured') : t('notConfigured')}
                              </span>
                            </div>
                            <div className="mt-1 truncate text-xs text-openfmv-muted">
                              {provider.model || definition.defaultModel}
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setExpandedProviderId((current) => (current === definition.id ? '' : definition.id))}
                          className="h-8 rounded-[10px] border border-white/[0.08] bg-white/[0.04] px-3 text-xs font-semibold text-openfmv-sub transition hover:bg-white/[0.09] hover:text-white"
                        >
                          {t('configure')}
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="space-y-3 border-t border-white/[0.08] bg-[#18181b]/80 p-4">
                          <div className="grid gap-3 md:grid-cols-2">
                            <label className="block">
                              <span className="mb-1.5 block text-xs font-medium text-openfmv-sub">{t('apiKey')}</span>
                              <input
                                type="password"
                                value={provider.apiKey}
                                onChange={(event) => updateProviderField(definition.id, 'apiKey', event.target.value)}
                                placeholder={t('apiKeyPlaceholder')}
                                className="h-9 w-full rounded-[10px] border border-white/[0.08] bg-[#141416] px-3 text-sm text-white outline-none placeholder:text-openfmv-muted focus:border-[#f08c3a]/50"
                              />
                            </label>
                            <label className="block">
                              <span className="mb-1.5 block text-xs font-medium text-openfmv-sub">{t('model')}</span>
                              <input
                                type="text"
                                value={provider.model}
                                onChange={(event) => updateProviderField(definition.id, 'model', event.target.value)}
                                placeholder={definition.defaultModel}
                                className="h-9 w-full rounded-[10px] border border-white/[0.08] bg-[#141416] px-3 text-sm text-white outline-none placeholder:text-openfmv-muted focus:border-[#f08c3a]/50"
                              />
                            </label>
                          </div>

                          <label className="block">
                            <span className="mb-1.5 block text-xs font-medium text-openfmv-sub">{t('baseUrl')}</span>
                            <input
                              type="text"
                              value={provider.baseUrl}
                              onChange={(event) => updateProviderField(definition.id, 'baseUrl', event.target.value)}
                              placeholder={definition.defaultBaseUrl || t('baseUrlPlaceholder')}
                              className="h-9 w-full rounded-[10px] border border-white/[0.08] bg-[#141416] px-3 text-sm text-white outline-none placeholder:text-openfmv-muted focus:border-[#f08c3a]/50"
                            />
                          </label>

                          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                            <div className="flex items-center gap-2 text-xs">
                              {result ? (
                                <span className={`inline-flex items-center gap-1.5 ${result.ok ? 'text-emerald-300' : 'text-red-300'}`}>
                                  {result.ok ? <CheckCircle2 size={14} strokeWidth={ICON_STROKE_WIDTH} /> : <XCircle size={14} strokeWidth={ICON_STROKE_WIDTH} />}
                                  {result.message}
                                </span>
                              ) : null}
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleTestProvider(definition.id)}
                                disabled={isTesting}
                                className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-white/[0.08] bg-white/[0.04] px-3 text-xs font-semibold text-openfmv-sub transition hover:bg-white/[0.09] hover:text-white disabled:opacity-50"
                              >
                                {isTesting ? <Loader2 size={13} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" /> : null}
                                {t('test')}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSaveConfig()}
                                disabled={savingState === 'saving'}
                                className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-[#f08c3a]/35 bg-[#f08c3a]/14 px-3 text-xs font-semibold text-[#f5b06b] transition hover:bg-[#f08c3a]/22 disabled:opacity-50"
                              >
                                <Save size={13} strokeWidth={ICON_STROKE_WIDTH} />
                                {t('save')}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </section>
            </div>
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
