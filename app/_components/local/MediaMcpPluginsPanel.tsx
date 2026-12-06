'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import {
  CheckCircle2,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';

import { PluginAppIcon, PluginBrandSvg } from '@/app/_components/ai/PluginBrandIcon';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import {
  OpenFMVConnectionTestResult,
  OpenFMVCustomMediaMcpServer,
  OpenFMVMediaCliPluginAction,
  OpenFMVMediaCliPluginActionResult,
  OpenFMVMediaMcpTransport,
  OpenFMVMediaPluginConfig,
  OpenFMVMediaPluginDefinition,
  OpenFMVMediaPluginId,
  OpenFMVMediaProvidersConfig,
  OpenFMVMediaProviderType,
  OpenFMVMediaTestTarget,
} from '@/app/_types';
import aiDefinitions from '@/shared/ai-definitions';

type PluginPanelView =
  | { type: 'list' }
  | { type: 'builtin'; pluginId: OpenFMVMediaPluginId }
  | { type: 'custom'; serverId: string };

interface MediaMcpPluginsPanelProps {
  config: OpenFMVMediaProvidersConfig;
  savingState: '' | 'saving' | 'saved' | 'saveFailed';
  onChangeConfig: (updater: (current: OpenFMVMediaProvidersConfig) => OpenFMVMediaProvidersConfig) => void;
  onSaveConfig: (nextConfig?: OpenFMVMediaProvidersConfig) => Promise<void>;
  onTestTarget: (target: OpenFMVMediaTestTarget) => Promise<OpenFMVConnectionTestResult>;
}

const mediaPluginDefinitions = aiDefinitions.mediaPluginDefinitions as OpenFMVMediaPluginDefinition[];
const sanitizeMcpServerId = aiDefinitions.sanitizeMcpServerId as (raw: string, fallback?: string) => string;

const editableMediaTypes: OpenFMVMediaProviderType[] = ['image', 'video', 'audio'];
const transportOptions: OpenFMVMediaMcpTransport[] = ['stdio', 'http', 'sse'];

const PLUGIN_PUBLISHERS: Record<OpenFMVMediaPluginId, { author: string }> = {
  'jimeng-cli': { author: 'ByteDance' },
  'fal-mcp': { author: 'fal.ai' },
  'minimax-mcp': { author: 'MiniMax' },
  'elevenlabs-mcp': { author: 'ElevenLabs' },
  'kling-mcp': { author: 'Kling AI' },
  'volcengine-mcp': { author: 'Volcengine' },
  'comfyui-mcp': { author: 'Comfy Org' },
};

const formatKeyValueLines = (record: Record<string, string>, separator = '='): string => (
  Object.entries(record)
    .map(([key, value]) => `${key}${separator}${value}`)
    .join('\n')
);

const parseKeyValueLines = (raw: string, separator = '='): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(separator);
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + separator.length).trim();
    if (key) {
      result[key] = value;
    }
  }
  return result;
};

const parseArgsText = (raw: string): string[] => (
  raw
    .split(/\r?\n|\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
);

const hasRequiredCredentials = (
  definition: OpenFMVMediaPluginDefinition,
  plugin: OpenFMVMediaPluginConfig
): boolean => {
  if (definition.requiresApiKey && !plugin.apiKey.trim()) return false;
  if (definition.secondarySecretEnvVar && !plugin.secondarySecret.trim()) return false;
  return true;
};

export default function MediaMcpPluginsPanel({
  config,
  savingState,
  onChangeConfig,
  onSaveConfig,
  onTestTarget,
}: MediaMcpPluginsPanelProps) {
  const t = useTranslations('settings');
  const [view, setView] = useState<PluginPanelView>({ type: 'list' });
  const [testingKey, setTestingKey] = useState<string>('');
  const [testResults, setTestResults] = useState<Record<string, OpenFMVConnectionTestResult>>({});
  const [jimengStatus, setJimengStatus] = useState<OpenFMVMediaCliPluginActionResult | null>(null);
  const [jimengBusyAction, setJimengBusyAction] = useState<OpenFMVMediaCliPluginAction | ''>('');
  const wasJimengLoggedInRef = useRef(false);

  const pluginConfigById = useMemo(
    () => new Map(config.mediaPlugins.map((item) => [item.pluginId, item])),
    [config.mediaPlugins]
  );

  const hasDesktopCliBridge = typeof window !== 'undefined' && typeof window.openfmv?.mediaCliPluginAction === 'function';

  const autoEnableJimengIfReady = useCallback(
    (status: OpenFMVMediaCliPluginActionResult) => {
      if (!status.installed || !status.loggedIn) return;
      const existing = config.mediaPlugins.find((item) => item.pluginId === 'jimeng-cli');
      if (existing?.enabled) return;
      const nextConfig: OpenFMVMediaProvidersConfig = {
        ...config,
        mediaPlugins: config.mediaPlugins.map((plugin) => (
          plugin.pluginId === 'jimeng-cli' ? { ...plugin, enabled: true } : plugin
        )),
      };
      onChangeConfig((current) => ({
        ...current,
        mediaPlugins: current.mediaPlugins.map((plugin) => (
          plugin.pluginId === 'jimeng-cli' ? { ...plugin, enabled: true } : plugin
        )),
      }));
      void onSaveConfig(nextConfig);
    },
    [config, onChangeConfig, onSaveConfig]
  );

  const runJimengAction = useCallback(
    async (action: OpenFMVMediaCliPluginAction, options?: { silent?: boolean }) => {
      if (typeof window === 'undefined' || typeof window.openfmv?.mediaCliPluginAction !== 'function') {
        return null;
      }
      if (!options?.silent) {
        setJimengBusyAction(action);
      }
      try {
        const result = await window.openfmv.mediaCliPluginAction({
          pluginId: 'jimeng-cli',
          action,
        });
        const loggedInChanged = Boolean(result.loggedIn) !== wasJimengLoggedInRef.current;
        wasJimengLoggedInRef.current = Boolean(result.loggedIn);
        setJimengStatus(result);
        if (action === 'verify' || action === 'install' || action === 'login' || action === 'logout') {
          setTestResults((current) => ({
            ...current,
            'jimeng-cli': {
              ok: result.ok && (action === 'verify' ? Boolean(result.verified) : true),
              message: result.message || result.error || (result.ok ? t('enabledStatus') : t('testFailed')),
            },
          }));
        }
        if (result.loggedIn) {
          autoEnableJimengIfReady(result);
        }
        if (
          typeof window !== 'undefined' &&
          (
            (result.ok && (action === 'install' || action === 'login' || action === 'logout' || action === 'verify')) ||
            loggedInChanged
          )
        ) {
          window.dispatchEvent(new Event('openfmv:media-plugins-changed'));
        }
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : t('testFailed');
        setTestResults((current) => ({
          ...current,
          'jimeng-cli': { ok: false, message },
        }));
        return null;
      } finally {
        if (!options?.silent) {
          setJimengBusyAction('');
        }
      }
    },
    [autoEnableJimengIfReady, t]
  );

  useEffect(() => {
    if (!hasDesktopCliBridge) return;
    let active = true;
    const inspectInitial = async () => {
      if (!window.openfmv?.mediaCliPluginAction) return;
      try {
        const result = await window.openfmv.mediaCliPluginAction({
          pluginId: 'jimeng-cli',
          action: 'inspect',
        });
        if (active) {
          wasJimengLoggedInRef.current = Boolean(result.loggedIn);
          setJimengStatus(result);
        }
      } catch {
        // Keep panel usable if initial probe fails
      }
    };
    void inspectInitial();
    return () => {
      active = false;
    };
  }, [hasDesktopCliBridge]);

  useEffect(() => {
    if (!hasDesktopCliBridge || !jimengStatus?.waitActive || jimengStatus.loggedIn) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      void runJimengAction('inspect', { silent: true });
    }, 2500);
    return () => {
      window.clearInterval(timer);
    };
  }, [hasDesktopCliBridge, jimengStatus?.loggedIn, jimengStatus?.waitActive, runJimengAction]);

  const updateBuiltInPlugin = (
    pluginId: OpenFMVMediaPluginId,
    patch: Partial<OpenFMVMediaPluginConfig>,
    persistImmediately = false
  ) => {
    const nextConfig: OpenFMVMediaProvidersConfig = {
      ...config,
      mediaPlugins: config.mediaPlugins.map((plugin) => (
        plugin.pluginId === pluginId ? { ...plugin, ...patch } : plugin
      )),
    };
    onChangeConfig((current) => ({
      ...current,
      mediaPlugins: current.mediaPlugins.map((plugin) => (
        plugin.pluginId === pluginId ? { ...plugin, ...patch } : plugin
      )),
    }));
    if (persistImmediately) {
      void onSaveConfig(nextConfig);
    }
  };

  const handleBuiltInApiKeyChange = (
    definition: OpenFMVMediaPluginDefinition,
    currentPlugin: OpenFMVMediaPluginConfig,
    value: string
  ) => {
    const shouldAutoEnable = !currentPlugin.enabled &&
      value.trim().length > 0 &&
      (!definition.secondarySecretEnvVar || currentPlugin.secondarySecret.trim().length > 0);
    updateBuiltInPlugin(definition.id, {
      apiKey: value,
      ...(shouldAutoEnable ? { enabled: true } : {}),
    });
  };

  const handleBuiltInToggle = (
    definition: OpenFMVMediaPluginDefinition,
    plugin: OpenFMVMediaPluginConfig,
    persistImmediately = false
  ) => {
    const nextEnabled = !plugin.enabled;
    updateBuiltInPlugin(definition.id, { enabled: nextEnabled }, persistImmediately);
  };

  const handleAddCustomServer = () => {
    const existingIds = new Set([
      'openfmv',
      ...mediaPluginDefinitions.map((item) => item.id),
      ...config.customMcpServers.map((item) => item.id),
    ]);
    let index = config.customMcpServers.length + 1;
    let candidateId = `custom-media-${index}`;
    while (existingIds.has(candidateId)) {
      index += 1;
      candidateId = `custom-media-${index}`;
    }

    const newServer: OpenFMVCustomMediaMcpServer = {
      id: candidateId,
      name: `Custom Media MCP ${index}`,
      enabled: true,
      types: ['image', 'video'],
      transport: 'stdio',
      command: 'npx',
      args: [],
      env: {},
      url: '',
      headers: {},
    };

    onChangeConfig((current) => ({
      ...current,
      customMcpServers: [...current.customMcpServers, newServer],
    }));
    setView({ type: 'custom', serverId: candidateId });
  };

  const updateCustomServer = (
    serverIndex: number,
    patch: Partial<OpenFMVCustomMediaMcpServer>,
    persistImmediately = false
  ) => {
    const nextConfig: OpenFMVMediaProvidersConfig = {
      ...config,
      customMcpServers: config.customMcpServers.map((server, idx) => (
        idx === serverIndex ? { ...server, ...patch } : server
      )),
    };
    onChangeConfig((current) => ({
      ...current,
      customMcpServers: current.customMcpServers.map((server, idx) => (
        idx === serverIndex ? { ...server, ...patch } : server
      )),
    }));
    if (persistImmediately) {
      void onSaveConfig(nextConfig);
    }
  };

  const removeCustomServer = (serverIndex: number) => {
    const nextConfig: OpenFMVMediaProvidersConfig = {
      ...config,
      customMcpServers: config.customMcpServers.filter((_, idx) => idx !== serverIndex),
    };
    onChangeConfig((current) => ({
      ...current,
      customMcpServers: current.customMcpServers.filter((_, idx) => idx !== serverIndex),
    }));
    void onSaveConfig(nextConfig);
    setView({ type: 'list' });
  };

  const runTest = async (key: string, target: OpenFMVMediaTestTarget) => {
    setTestingKey(key);
    try {
      const result = await onTestTarget(target);
      setTestResults((current) => ({ ...current, [key]: result }));
    } catch (error) {
      setTestResults((current) => ({
        ...current,
        [key]: {
          ok: false,
          message: error instanceof Error ? error.message : t('testFailed'),
        },
      }));
    } finally {
      setTestingKey('');
    }
  };

  if (view.type === 'builtin') {
    const definition = mediaPluginDefinitions.find((item) => item.id === view.pluginId);
    if (definition) {
      const plugin = pluginConfigById.get(definition.id) ?? {
        pluginId: definition.id,
        enabled: false,
        apiKey: '',
        secondarySecret: '',
        endpoint: definition.defaultEndpoint,
      };
      const result = testResults[definition.id];
      const isTesting = testingKey === definition.id;
      const commandPreview = `${definition.command} ${definition.args.join(' ')}`.trim();

      return (
        <div className="p-7">
          <div className="flex items-center gap-2 pr-10 text-[20px] font-semibold tracking-tight">
            <button
              type="button"
              data-testid="media-breadcrumb-back"
              onClick={() => setView({ type: 'list' })}
              className="text-[#87867f] transition hover:text-[#faf9f5]"
            >
              {t('mediaProviders')}
            </button>
            <ChevronRight size={17} strokeWidth={ICON_STROKE_WIDTH} className="shrink-0 text-[#87867f]" />
            <span className="flex min-w-0 items-center gap-2.5 text-[#faf9f5]">
              <PluginAppIcon pluginId={definition.id} label={definition.name} size="sm" />
              <span className="truncate">{definition.name}</span>
            </span>
          </div>

          <section className="mt-5 rounded-[12px] border border-white/[0.08] bg-[#151514] p-4">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium text-[#faf9f5]">
                  {plugin.enabled ? t('paseoEnabledLabel') : t('paseoDisabledLabel')}
                </div>
                <p className="mt-1 text-xs leading-5 text-[#87867f]">
                  {t(`mediaPluginDesc.${definition.id}`)}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={plugin.enabled}
                aria-label={`${definition.name} ${plugin.enabled ? 'on' : 'off'}`}
                data-testid={`media-plugin-toggle-${definition.id}`}
                onClick={() => handleBuiltInToggle(definition, plugin)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition ${
                  plugin.enabled ? 'bg-emerald-600' : 'bg-white/[0.14]'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    plugin.enabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </section>

          <section className="mt-6">
            <div className="mb-2 px-0.5 text-xs font-medium text-[#87867f]">
              {t('pluginRuntimeSection')}
            </div>

            <div className="divide-y divide-white/[0.06] overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#151514]">
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="text-[13px] font-medium text-[#faf9f5]">{t('pluginCapabilitiesLabel')}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {definition.types.map((mediaType) => (
                    <span
                      key={mediaType}
                      className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-[#c2c0b6]"
                    >
                      {t(`providerFilter.${mediaType}`)}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="text-[13px] font-medium text-[#faf9f5]">{t('mcpTransport')}</span>
                <span className="font-mono text-xs uppercase text-[#c2c0b6]">
                  {definition.id === 'jimeng-cli' ? t('cliSkillMode') : definition.transport}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="text-[13px] font-medium text-[#faf9f5]">{t('mcpCommand')}</span>
                <code className="truncate font-mono text-xs text-[#c2c0b6]">{commandPreview}</code>
              </div>
              {definition.id === 'jimeng-cli' && (
                <>
                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <span className="text-[13px] font-medium text-[#faf9f5]">{t('jimengCli.versionLabel')}</span>
                    <span className="font-mono text-xs text-[#c2c0b6]">
                      {jimengStatus?.installed
                        ? t('jimengCli.installedVersion', { version: jimengStatus.version || 'ready' })
                        : t('jimengCli.notInstalled')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <span className="text-[13px] font-medium text-[#faf9f5]">{t('jimengCli.skillLabel')}</span>
                    <code className="max-w-[60%] truncate font-mono text-xs text-[#c2c0b6]">
                      {jimengStatus?.skillMdPath || 'jimeng-drama/SKILL.md'}
                    </code>
                  </div>
                </>
              )}
            </div>
          </section>

          {definition.id === 'jimeng-cli' ? (
            <section className="mt-6" data-testid="jimeng-cli-setup-section">
              <div className="mb-2 flex items-center justify-between gap-3 px-0.5">
                <span className="text-xs font-medium text-[#87867f]">{t('jimengCli.setupSection')}</span>
                <button
                  type="button"
                  data-testid="jimeng-cli-refresh-btn"
                  disabled={!hasDesktopCliBridge || jimengBusyAction !== ''}
                  onClick={() => void runJimengAction('inspect')}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#87867f] transition hover:text-[#faf9f5] disabled:opacity-45"
                >
                  <RefreshCw
                    size={12}
                    strokeWidth={ICON_STROKE_WIDTH}
                    className={jimengBusyAction === 'inspect' ? 'animate-spin' : ''}
                  />
                  <span>{t('jimengCli.refreshButton')}</span>
                </button>
              </div>

              <div className="space-y-4 rounded-[12px] border border-white/[0.08] bg-[#151514] p-4">
                <p className="text-xs leading-5 text-[#9e9d96]">{t('jimengCli.setupHint')}</p>

                {!hasDesktopCliBridge && (
                  <div className="rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] px-3 py-2 text-xs text-[#9e9d96]">
                    {t('jimengCli.desktopOnlyHint')}
                  </div>
                )}

                <div className="divide-y divide-white/[0.06] overflow-hidden rounded-[10px] border border-white/[0.07] bg-[#1a1a18]">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[13px] font-medium text-[#faf9f5]">
                        <span>{t('jimengCli.stepInstallTitle')}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            jimengStatus?.installed
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-white/[0.06] text-[#9e9d96]'
                          }`}
                        >
                          {jimengStatus?.installed
                            ? t('jimengCli.installedVersion', { version: jimengStatus.version || 'ready' })
                            : t('jimengCli.notInstalled')}
                        </span>
                      </div>
                      {jimengStatus?.binaryPath && (
                        <div className="mt-1 truncate font-mono text-[11px] text-[#87867f]">
                          {jimengStatus.binaryPath}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      data-testid="jimeng-cli-install-btn"
                      disabled={!hasDesktopCliBridge || jimengBusyAction !== ''}
                      onClick={() => void runJimengAction('install')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#d97757]/35 bg-[#d97757]/16 px-3.5 text-xs font-semibold text-[#eb9f85] transition hover:bg-[#d97757]/24 disabled:opacity-45"
                    >
                      {jimengBusyAction === 'install' ? (
                        <Loader2 size={13} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" />
                      ) : (
                        <Download size={13} strokeWidth={ICON_STROKE_WIDTH} />
                      )}
                      <span>
                        {jimengBusyAction === 'install'
                          ? t('jimengCli.installingButton')
                          : jimengStatus?.installed
                            ? t('jimengCli.reinstallButton')
                            : t('jimengCli.installButton')}
                      </span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-[#faf9f5]">
                        <span>{t('jimengCli.stepLoginTitle')}</span>
                        <span
                          data-testid="jimeng-cli-auth-badge"
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            jimengStatus?.loggedIn
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : jimengStatus?.waitActive
                                ? 'bg-amber-500/15 text-amber-200'
                                : 'bg-white/[0.06] text-[#9e9d96]'
                          }`}
                        >
                          {jimengStatus?.loggedIn
                            ? t('jimengCli.loggedInStatus')
                            : jimengStatus?.waitActive
                              ? t('jimengCli.waitingStatus')
                              : t('jimengCli.notLoggedInStatus')}
                        </span>
                      </div>
                      {jimengStatus?.loggedIn && (jimengStatus.accountName || typeof jimengStatus.creditBalance === 'number') && (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#9e9d96]">
                          {jimengStatus.accountName && <span>{jimengStatus.accountName}</span>}
                          {typeof jimengStatus.creditBalance === 'number' && (
                            <span>{t('jimengCli.creditsCount', { count: jimengStatus.creditBalance })}</span>
                          )}
                        </div>
                      )}
                      {jimengStatus?.waitActive && jimengStatus.verificationUrl && (
                        <a
                          href={jimengStatus.verificationUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1.5 inline-flex items-center gap-1 text-xs text-[#eb9f85] underline-offset-2 hover:underline"
                        >
                          <span>{t('jimengCli.reopenAuthLink')}</span>
                          <ExternalLink size={11} strokeWidth={ICON_STROKE_WIDTH} />
                        </a>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {jimengStatus?.loggedIn ? (
                        <button
                          type="button"
                          data-testid="jimeng-cli-logout-btn"
                          disabled={!hasDesktopCliBridge || jimengBusyAction !== ''}
                          onClick={() => void runJimengAction('logout')}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 text-xs font-medium text-[#c2c0b6] transition hover:bg-white/[0.09] hover:text-white disabled:opacity-45"
                        >
                          {jimengBusyAction === 'logout' ? (
                            <Loader2 size={13} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" />
                          ) : (
                            <LogOut size={13} strokeWidth={ICON_STROKE_WIDTH} />
                          )}
                          <span>{t('jimengCli.logoutButton')}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid="jimeng-cli-login-btn"
                          disabled={!hasDesktopCliBridge || !jimengStatus?.installed || jimengBusyAction !== ''}
                          onClick={() => void runJimengAction('login')}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.06] px-3.5 text-xs font-medium text-[#faf9f5] transition hover:bg-white/[0.12] disabled:opacity-45"
                        >
                          {jimengBusyAction === 'login' ? (
                            <Loader2 size={13} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" />
                          ) : (
                            <LogIn size={13} strokeWidth={ICON_STROKE_WIDTH} />
                          )}
                          <span>{t('jimengCli.loginButton')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <div className="min-w-0 flex-1 text-[13px] font-medium text-[#faf9f5]">
                      {t('jimengCli.stepVerifyTitle')}
                    </div>
                    <button
                      type="button"
                      data-testid="jimeng-cli-verify-btn"
                      disabled={!hasDesktopCliBridge || !jimengStatus?.installed || jimengBusyAction !== ''}
                      onClick={() => void runJimengAction('verify')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 text-xs font-medium text-[#c2c0b6] transition hover:bg-white/[0.09] hover:text-white disabled:opacity-45"
                    >
                      {jimengBusyAction === 'verify' ? (
                        <Loader2 size={13} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" />
                      ) : (
                        <ShieldCheck size={13} strokeWidth={ICON_STROKE_WIDTH} />
                      )}
                      <span>
                        {jimengBusyAction === 'verify'
                          ? t('jimengCli.verifyingButton')
                          : t('jimengCli.verifyButton')}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3.5">
                  <div className="flex items-center gap-2 text-xs">
                    {result ? (
                      <span className={`inline-flex items-center gap-1.5 ${result.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                        {result.ok ? (
                          <CheckCircle2 size={14} strokeWidth={ICON_STROKE_WIDTH} />
                        ) : (
                          <XCircle size={14} strokeWidth={ICON_STROKE_WIDTH} />
                        )}
                        <span>{result.message}</span>
                      </span>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    data-testid="media-plugins-save"
                    onClick={() => void onSaveConfig()}
                    disabled={savingState === 'saving'}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#d97757]/35 bg-[#d97757]/16 px-4 text-xs font-semibold text-[#eb9f85] transition hover:bg-[#d97757]/24 disabled:opacity-50"
                  >
                    {savingState === 'saving' ? (
                      <Loader2 size={13} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" />
                    ) : (
                      <Save size={13} strokeWidth={ICON_STROKE_WIDTH} />
                    )}
                    <span>{t('save')}</span>
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <section className="mt-6">
              <div className="mb-2 flex items-center justify-between gap-3 px-0.5">
                <span className="text-xs font-medium text-[#87867f]">{t('pluginCredentialsSection')}</span>
                <span className="text-[11px] text-[#87867f]">{t('mediaProvidersHint')}</span>
              </div>

              <div className="space-y-4 rounded-[12px] border border-white/[0.08] bg-[#151514] p-4">
                <div className="grid gap-3.5 md:grid-cols-2">
                  {definition.apiKeyEnvVar && (
                    <label className="block">
                      <span className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#c2c0b6]">
                        <span>{definition.requiresApiKey ? t('apiKey') : t('optionalToken')}</span>
                        <code className="font-mono text-[10px] text-[#87867f]">{definition.apiKeyEnvVar}</code>
                      </span>
                      <input
                        type="password"
                        data-testid={`media-plugin-apikey-${definition.id}`}
                        value={plugin.apiKey}
                        onChange={(event) => handleBuiltInApiKeyChange(definition, plugin, event.target.value)}
                        placeholder={t('apiKeyPlaceholder')}
                        className="h-9 w-full rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] px-3 text-sm text-white outline-none placeholder:text-[#87867f] focus:border-[#d97757]/50"
                      />
                    </label>
                  )}

                  {definition.secondarySecretEnvVar && (
                    <label className="block">
                      <span className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#c2c0b6]">
                        <span>{t('secretKey')}</span>
                        <code className="font-mono text-[10px] text-[#87867f]">{definition.secondarySecretEnvVar}</code>
                      </span>
                      <input
                        type="password"
                        data-testid={`media-plugin-secret-${definition.id}`}
                        value={plugin.secondarySecret}
                        onChange={(event) => updateBuiltInPlugin(definition.id, { secondarySecret: event.target.value })}
                        placeholder={t('secretKeyPlaceholder')}
                        className="h-9 w-full rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] px-3 text-sm text-white outline-none placeholder:text-[#87867f] focus:border-[#d97757]/50"
                      />
                    </label>
                  )}

                  {definition.endpointEnvVar && (
                    <label className="block">
                      <span className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#c2c0b6]">
                        <span>{t('endpointUrl')}</span>
                        <code className="font-mono text-[10px] text-[#87867f]">{definition.endpointEnvVar}</code>
                      </span>
                      <input
                        type="text"
                        data-testid={`media-plugin-endpoint-${definition.id}`}
                        value={plugin.endpoint}
                        onChange={(event) => updateBuiltInPlugin(definition.id, { endpoint: event.target.value })}
                        placeholder={definition.defaultEndpoint || t('baseUrlPlaceholder')}
                        className="h-9 w-full rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] px-3 text-sm text-white outline-none placeholder:text-[#87867f] focus:border-[#d97757]/50"
                      />
                    </label>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3.5">
                  <div className="flex items-center gap-2 text-xs">
                    {result ? (
                      <span className={`inline-flex items-center gap-1.5 ${result.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                        {result.ok ? (
                          <CheckCircle2 size={14} strokeWidth={ICON_STROKE_WIDTH} />
                        ) : (
                          <XCircle size={14} strokeWidth={ICON_STROKE_WIDTH} />
                        )}
                        <span>{result.message}</span>
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid={`media-plugin-test-${definition.id}`}
                      onClick={() => void runTest(definition.id, { kind: 'builtin', plugin })}
                      disabled={isTesting}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 text-xs font-medium text-[#c2c0b6] transition hover:bg-white/[0.09] hover:text-white disabled:opacity-50"
                    >
                      {isTesting ? <Loader2 size={13} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" /> : null}
                      <span>{t('test')}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="media-plugins-save"
                      onClick={() => void onSaveConfig()}
                      disabled={savingState === 'saving'}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#d97757]/35 bg-[#d97757]/16 px-4 text-xs font-semibold text-[#eb9f85] transition hover:bg-[#d97757]/24 disabled:opacity-50"
                    >
                      {savingState === 'saving' ? (
                        <Loader2 size={13} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" />
                      ) : (
                        <Save size={13} strokeWidth={ICON_STROKE_WIDTH} />
                      )}
                      <span>{t('save')}</span>
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      );
    }
  }

  if (view.type === 'custom') {
    const serverIndex = config.customMcpServers.findIndex((item) => item.id === view.serverId);
    const server = serverIndex >= 0 ? config.customMcpServers[serverIndex] : null;
    if (server) {
      const itemKey = `custom:${server.id}`;
      const result = testResults[itemKey];
      const isTesting = testingKey === itemKey;

      return (
        <div className="p-7" data-testid={`custom-mcp-card-${server.id}`}>
          <div className="flex items-center justify-between gap-3 pr-10">
            <div className="flex min-w-0 items-center gap-2 text-[20px] font-semibold tracking-tight">
              <button
                type="button"
                data-testid="media-breadcrumb-back"
                onClick={() => setView({ type: 'list' })}
                className="text-[#87867f] transition hover:text-[#faf9f5]"
              >
                {t('mediaProviders')}
              </button>
              <ChevronRight size={17} strokeWidth={ICON_STROKE_WIDTH} className="shrink-0 text-[#87867f]" />
              <span className="flex min-w-0 items-center gap-2.5 text-[#faf9f5]">
                <PluginAppIcon pluginId={server.id} label={server.name || server.id} size="sm" />
                <span className="truncate">{server.name || server.id}</span>
              </span>
            </div>

            <button
              type="button"
              data-testid={`custom-mcp-delete-${server.id}`}
              onClick={() => removeCustomServer(serverIndex)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-rose-400/25 bg-rose-500/10 px-3 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20"
            >
              <Trash2 size={13} strokeWidth={ICON_STROKE_WIDTH} />
              <span>{t('removeCustomMcp')}</span>
            </button>
          </div>

          <section className="mt-5 flex items-center justify-between rounded-[12px] border border-white/[0.08] bg-[#151514] px-4 py-3.5">
            <span className="text-[14px] font-medium text-[#faf9f5]">
              {server.enabled ? t('paseoEnabledLabel') : t('paseoDisabledLabel')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={server.enabled}
              aria-label={server.name || server.id}
              onClick={() => updateCustomServer(serverIndex, { enabled: !server.enabled })}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition ${
                server.enabled ? 'bg-emerald-600' : 'bg-white/[0.14]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  server.enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </section>

          <section className="mt-6 space-y-4 rounded-[12px] border border-white/[0.08] bg-[#151514] p-4">
            <div className="grid gap-3 md:grid-cols-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">{t('mcpServerName')}</span>
                <input
                  type="text"
                  value={server.name}
                  onChange={(event) => updateCustomServer(serverIndex, { name: event.target.value })}
                  className="h-9 w-full rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] px-3 text-sm text-white outline-none focus:border-[#d97757]/50"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">{t('mcpServerId')}</span>
                <input
                  type="text"
                  value={server.id}
                  onChange={(event) => {
                    const nextId = sanitizeMcpServerId(event.target.value, server.id);
                    updateCustomServer(serverIndex, { id: nextId });
                    setView({ type: 'custom', serverId: nextId });
                  }}
                  className="h-9 w-full rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] px-3 font-mono text-sm text-white outline-none focus:border-[#d97757]/50"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">{t('mcpTransport')}</span>
                <select
                  value={server.transport}
                  onChange={(event) => updateCustomServer(serverIndex, {
                    transport: event.target.value as OpenFMVMediaMcpTransport,
                  })}
                  className="openfmv-dark-select h-9 w-full rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] px-3 text-sm text-white outline-none focus:border-[#d97757]/50"
                >
                  {transportOptions.map((transport) => (
                    <option key={transport} value={transport}>
                      {transport.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[#c2c0b6]">{t('mcpCapabilities')}</span>
              {editableMediaTypes.map((mediaType) => {
                const selected = server.types.includes(mediaType);
                return (
                  <button
                    key={mediaType}
                    type="button"
                    onClick={() => {
                      const nextTypes = selected
                        ? server.types.filter((item) => item !== mediaType)
                        : [...server.types, mediaType];
                      updateCustomServer(serverIndex, {
                        types: nextTypes.length > 0 ? nextTypes : [mediaType],
                      });
                    }}
                    className={`h-7 rounded-full border px-2.5 text-xs font-medium transition ${
                      selected
                        ? 'border-[#d97757]/45 bg-[#d97757]/15 text-[#eb9f85]'
                        : 'border-white/[0.08] bg-[#1e1e1c] text-[#87867f] hover:text-white'
                    }`}
                  >
                    {t(`providerFilter.${mediaType}`)}
                  </button>
                );
              })}
            </div>

            {server.transport === 'stdio' ? (
              <div className="space-y-3">
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">{t('mcpCommand')}</span>
                    <input
                      type="text"
                      value={server.command}
                      onChange={(event) => updateCustomServer(serverIndex, { command: event.target.value })}
                      placeholder="npx"
                      className="h-9 w-full rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] px-3 font-mono text-sm text-white outline-none focus:border-[#d97757]/50"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">{t('mcpArgs')}</span>
                    <input
                      type="text"
                      value={server.args.join(' ')}
                      onChange={(event) => updateCustomServer(serverIndex, { args: parseArgsText(event.target.value) })}
                      placeholder="-y my-media-mcp-server"
                      className="h-9 w-full rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] px-3 font-mono text-sm text-white outline-none focus:border-[#d97757]/50"
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">{t('mcpEnvVars')}</span>
                  <textarea
                    rows={3}
                    value={formatKeyValueLines(server.env, '=')}
                    onChange={(event) => updateCustomServer(serverIndex, {
                      env: parseKeyValueLines(event.target.value, '='),
                    })}
                    placeholder="API_KEY=sk-..."
                    className="w-full rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] p-3 font-mono text-xs text-white outline-none focus:border-[#d97757]/50"
                  />
                </label>
              </div>
            ) : (
              <div className="space-y-3">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">{t('mcpServerUrl')}</span>
                  <input
                    type="text"
                    value={server.url}
                    onChange={(event) => updateCustomServer(serverIndex, { url: event.target.value })}
                    placeholder="https://mcp.example.com/mcp"
                    className="h-9 w-full rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] px-3 font-mono text-sm text-white outline-none focus:border-[#d97757]/50"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">{t('mcpHeaders')}</span>
                  <textarea
                    rows={3}
                    value={formatKeyValueLines(server.headers, ': ')}
                    onChange={(event) => updateCustomServer(serverIndex, {
                      headers: parseKeyValueLines(event.target.value, ':'),
                    })}
                    placeholder="Authorization: Bearer sk-..."
                    className="w-full rounded-[9px] border border-white/[0.08] bg-[#1e1e1c] p-3 font-mono text-xs text-white outline-none focus:border-[#d97757]/50"
                  />
                </label>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3.5">
              <div className="flex items-center gap-2 text-xs">
                {result ? (
                  <span className={`inline-flex items-center gap-1.5 ${result.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {result.ok ? (
                      <CheckCircle2 size={14} strokeWidth={ICON_STROKE_WIDTH} />
                    ) : (
                      <XCircle size={14} strokeWidth={ICON_STROKE_WIDTH} />
                    )}
                    <span>{result.message}</span>
                  </span>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void runTest(itemKey, { kind: 'custom', server })}
                  disabled={isTesting}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 text-xs font-medium text-[#c2c0b6] transition hover:bg-white/[0.09] hover:text-white disabled:opacity-50"
                >
                  {isTesting ? <Loader2 size={13} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" /> : null}
                  <span>{t('test')}</span>
                </button>
                <button
                  type="button"
                  data-testid="media-plugins-save"
                  onClick={() => void onSaveConfig()}
                  disabled={savingState === 'saving'}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#d97757]/35 bg-[#d97757]/16 px-4 text-xs font-semibold text-[#eb9f85] transition hover:bg-[#d97757]/24 disabled:opacity-50"
                >
                  {savingState === 'saving' ? (
                    <Loader2 size={13} strokeWidth={ICON_STROKE_WIDTH} className="animate-spin" />
                  ) : (
                    <Save size={13} strokeWidth={ICON_STROKE_WIDTH} />
                  )}
                  <span>{t('save')}</span>
                </button>
              </div>
            </div>
          </section>
        </div>
      );
    }
  }

  return (
    <div className="p-7">
      <div className="pr-10">
        <h3 className="text-[22px] font-semibold tracking-tight text-[#faf9f5]">
          {t('mediaProviders')}
        </h3>
      </div>

      <section className="mt-5">
        <div className="mb-2.5 flex items-center justify-between gap-3 px-0.5">
          <span className="text-xs font-medium text-[#87867f]">{t('allPluginsSection')}</span>
          <button
            type="button"
            data-testid="media-add-custom-mcp"
            onClick={handleAddCustomServer}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#c2c0b6] transition hover:text-[#faf9f5]"
          >
            <Plus size={14} strokeWidth={ICON_STROKE_WIDTH} />
            <span>{t('addPluginShort')}</span>
          </button>
        </div>

        <div className="divide-y divide-white/[0.06] overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#151514]">
          {mediaPluginDefinitions.map((definition) => {
            const plugin = pluginConfigById.get(definition.id) ?? {
              pluginId: definition.id,
              enabled: false,
              apiKey: '',
              secondarySecret: '',
              endpoint: definition.defaultEndpoint,
            };
            const isJimengCli = definition.id === 'jimeng-cli';
            const hasCredentials = isJimengCli
              ? Boolean(plugin.enabled || (jimengStatus?.installed && jimengStatus?.loggedIn))
              : hasRequiredCredentials(definition, plugin);
            const publisher = PLUGIN_PUBLISHERS[definition.id];
            const capabilitySummary = definition.types
              .map((mediaType) => t(`providerFilter.${mediaType}`))
              .join(' / ');
            const commandPreview = isJimengCli
              ? `${t('cliSkillMode')} · ${definition.command}`
              : `${definition.command} ${definition.args.join(' ')}`.trim();

            return (
              <div
                key={definition.id}
                data-testid={`media-plugin-card-${definition.id}`}
                className="flex items-center justify-between gap-4 px-4 py-3.5 transition hover:bg-white/[0.025]"
              >
                <button
                  type="button"
                  data-testid={`media-plugin-open-${definition.id}`}
                  onClick={() => setView({ type: 'builtin', pluginId: definition.id })}
                  className="flex min-w-0 flex-1 items-start gap-3.5 text-left"
                >
                  <div className="pt-0.5">
                    <PluginAppIcon pluginId={definition.id} label={definition.name} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-semibold text-[#faf9f5]">
                      {definition.name}
                    </div>
                    <div className="mt-0.5 truncate text-[12.5px] text-[#9e9d96]">
                      {t(`mediaPluginDesc.${definition.id}`)}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#87867f]">
                      <PluginBrandSvg pluginId={definition.id} className="h-3 w-3 shrink-0" />
                      <span>{publisher.author}</span>
                      <span aria-hidden="true">·</span>
                      <span>{capabilitySummary}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate font-mono text-[11px]">{commandPreview}</span>
                    </div>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-2.5">
                  {hasCredentials ? (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={plugin.enabled}
                      aria-label={`${definition.name} ${plugin.enabled ? 'on' : 'off'}`}
                      data-testid={`media-plugin-toggle-${definition.id}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        handleBuiltInToggle(definition, plugin, true);
                      }}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition ${
                        plugin.enabled ? 'bg-emerald-600' : 'bg-white/[0.14]'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                          plugin.enabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid={`media-plugin-configure-${definition.id}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        setView({ type: 'builtin', pluginId: definition.id });
                      }}
                      className="h-7 rounded-full border border-white/[0.12] bg-white/[0.04] px-3.5 text-xs font-medium text-[#faf9f5] transition hover:bg-white/[0.09]"
                    >
                      {t('configure')}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setView({ type: 'builtin', pluginId: definition.id })}
                    className="grid h-7 w-7 place-items-center rounded-[6px] text-[#87867f] transition hover:bg-white/[0.06] hover:text-[#faf9f5]"
                    aria-label={definition.name}
                  >
                    <ChevronRight size={15} strokeWidth={ICON_STROKE_WIDTH} />
                  </button>
                </div>
              </div>
            );
          })}

          {config.customMcpServers.map((server, serverIndex) => {
            const capabilitySummary = server.types
              .map((mediaType) => t(`providerFilter.${mediaType}`))
              .join(' / ');
            const endpointSummary = server.transport === 'stdio'
              ? `${server.command} ${server.args.join(' ')}`.trim() || server.id
              : server.url || server.id;

            return (
              <div
                key={server.id}
                data-testid={`custom-mcp-row-${server.id}`}
                className="flex items-center justify-between gap-4 px-4 py-3.5 transition hover:bg-white/[0.025]"
              >
                <button
                  type="button"
                  onClick={() => setView({ type: 'custom', serverId: server.id })}
                  className="flex min-w-0 flex-1 items-start gap-3.5 text-left"
                >
                  <div className="pt-0.5">
                    <PluginAppIcon pluginId={server.id} label={server.name || server.id} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-semibold text-[#faf9f5]">
                      {server.name || server.id}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[12px] text-[#9e9d96]">
                      {endpointSummary}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#87867f]">
                      <span
                        aria-hidden="true"
                        className="inline-block h-2 w-2 shrink-0 rounded-full bg-white/40"
                      />
                      <span>{t('pluginCustomAuthor')}</span>
                      <span aria-hidden="true">·</span>
                      <span className="uppercase">{server.transport}</span>
                      <span aria-hidden="true">·</span>
                      <span>{capabilitySummary}</span>
                    </div>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-2.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={server.enabled}
                    aria-label={server.name || server.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      updateCustomServer(serverIndex, { enabled: !server.enabled }, true);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition ${
                      server.enabled ? 'bg-emerald-600' : 'bg-white/[0.14]'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        server.enabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => setView({ type: 'custom', serverId: server.id })}
                    className="grid h-7 w-7 place-items-center rounded-[6px] text-[#87867f] transition hover:bg-white/[0.06] hover:text-[#faf9f5]"
                    aria-label={server.name || server.id}
                  >
                    <ChevronRight size={15} strokeWidth={ICON_STROKE_WIDTH} />
                  </button>
                </div>
              </div>
            );
          })}

          <button
            type="button"
            data-testid="media-add-custom-mcp-bottom"
            onClick={handleAddCustomServer}
            className="flex min-h-[52px] w-full items-center gap-3.5 px-4 text-left text-[13px] font-medium text-[#87867f] transition hover:bg-white/[0.025] hover:text-[#faf9f5]"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center">
              <Plus size={15} strokeWidth={ICON_STROKE_WIDTH} />
            </span>
            <span>{t('addCustomPluginRow')}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
