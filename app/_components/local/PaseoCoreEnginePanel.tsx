'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';

import {
  Check,
  ChevronRight,
  ExternalLink,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';

import {
  notifyPaseoSettingsChanged,
  PASEO_SETTINGS_STORAGE_KEY,
  PaseoSettings,
} from '@/app/_components/ai/EditorAiPanel';
import { PaseoProviderIcon } from '@/app/_components/ai/ProviderIcon';
import { ICON_STROKE_WIDTH } from '@/app/_components/ui/icons';
import type {
  PaseoCustomModel,
  PaseoCustomProviderBase,
  PaseoDaemonProbeOptions,
  PaseoDaemonProbeResult,
  PaseoDiscoveredProvider,
  PaseoProviderActionRequest,
  PaseoProviderActionResult,
  PaseoProviderUpdateCheck,
  PaseoSetProviderEnabledResult,
  PaseoUsageBalance,
  PaseoUsageReportItem,
} from '@/app/_core/ai/types';

type PaseoProbeUiState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'auth_required'
  | 'auth_failed';

type PanelView =
  | { type: 'list' }
  | { type: 'detail'; providerId: string }
  | { type: 'add_provider' };

interface PaseoCoreEnginePanelProps {
  onSavingStateChange?: (state: '' | 'saving' | 'saved' | 'saveFailed') => void;
}

const DEFAULT_PASEO_SETTINGS: PaseoSettings = {
  paseoUrl: 'ws://127.0.0.1:6767/ws',
  password: '',
  provider: 'auto',
};

const sanitizeExternalDocsUrl = (rawUrl: string | null | undefined): string | null => {
  if (!rawUrl || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.hostname === 'paseo.sh' || parsed.hostname.endsWith('.paseo.sh')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
};

const PASEO_CANONICAL_PROVIDERS: Array<{ id: string; label: string; docsUrl?: string }> = [
  { id: 'claude', label: 'Claude', docsUrl: 'https://docs.anthropic.com/en/docs/claude-code' },
  { id: 'codex', label: 'Codex', docsUrl: 'https://github.com/openai/codex' },
  { id: 'copilot', label: 'Copilot', docsUrl: 'https://docs.github.com/en/copilot' },
  { id: 'opencode', label: 'OpenCode', docsUrl: 'https://opencode.ai/docs' },
  { id: 'pi', label: 'Pi', docsUrl: 'https://github.com/badlogic/pi-mono' },
  { id: 'omp', label: 'Oh My Pi' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'muse-code', label: 'Muse Code' },
];

const CUSTOM_PROVIDER_BASES: Array<{ value: PaseoCustomProviderBase; label: string }> = [
  { value: 'codex', label: 'Codex' },
  { value: 'claude', label: 'Claude' },
  { value: 'opencode', label: 'OpenCode' },
  { value: 'copilot', label: 'Copilot' },
  { value: 'pi', label: 'Pi' },
  { value: 'omp', label: 'Oh My Pi' },
  { value: 'acp', label: 'ACP' },
];

const normalizePaseoUrlInput = (rawUrl: string): string => {
  const trimmed = rawUrl.trim();
  if (!trimmed) return DEFAULT_PASEO_SETTINGS.paseoUrl;
  let candidate = trimmed;
  if (/^https?:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^http/i, 'ws');
  } else if (!/^wss?:\/\//i.test(candidate)) {
    candidate = `ws://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (!parsed.pathname || parsed.pathname === '/') {
      parsed.pathname = '/ws';
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
};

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
      password: typeof parsed.password === 'string' ? parsed.password : '',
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
    paseoUrl: normalizePaseoUrlInput(settings.paseoUrl || DEFAULT_PASEO_SETTINGS.paseoUrl),
    password: typeof settings.password === 'string' ? settings.password.trim() : '',
    provider: settings.provider.trim() || 'auto',
  };
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(PASEO_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    notifyPaseoSettingsChanged();
  }
  return normalized;
};

const collectEnabledProviderModelKeys = (providers: PaseoDiscoveredProvider[]): string[] => {
  const keys: string[] = [];
  for (const provider of providers) {
    const isInstalled = Boolean(
      provider.installed || provider.status === 'ready' || provider.models.length > 0
    );
    if (
      !provider.enabled ||
      !isInstalled ||
      provider.status === 'unavailable' ||
      provider.status === 'error'
    ) {
      continue;
    }
    const seen = new Set<string>();
    for (const model of [...provider.models, ...(provider.additionalModels ?? [])]) {
      if (!model?.id || seen.has(model.id)) continue;
      seen.add(model.id);
      keys.push(`${provider.id}/${model.id}`);
    }
  }
  return keys;
};

const probePaseoClient = async (
  paseoUrl: string,
  password?: string,
  extra?: Pick<PaseoDaemonProbeOptions, 'forceRefreshUsage' | 'reportIds'>
): Promise<PaseoDaemonProbeResult> => {
  const normalizedUrl = normalizePaseoUrlInput(paseoUrl);
  const trimmedPassword = password?.trim() || undefined;
  const payload: PaseoDaemonProbeOptions = {
    paseoUrl: normalizedUrl,
    ...(trimmedPassword ? { password: trimmedPassword } : {}),
    ...(extra?.forceRefreshUsage ? { forceRefreshUsage: true } : {}),
    ...(extra?.reportIds && extra.reportIds.length > 0 ? { reportIds: extra.reportIds } : {}),
  };

  if (typeof window !== 'undefined' && window.openfmv?.aiProbeDaemon) {
    return window.openfmv.aiProbeDaemon(payload);
  }

  if (typeof fetch !== 'function') {
    return {
      status: 'disconnected',
      url: normalizedUrl,
      providers: [],
      defaultProvider: null,
      usageReports: [],
      error: 'Fetch API unavailable',
    };
  }

  const response = await fetch('/api/paseo/probe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    return {
      status: 'disconnected',
      url: normalizedUrl,
      providers: [],
      defaultProvider: null,
      usageReports: [],
      error: `HTTP ${response.status}`,
    };
  }
  return (await response.json()) as PaseoDaemonProbeResult;
};

const patchPaseoProviderEnabled = async (
  paseoUrl: string,
  password: string | undefined,
  providerId: string,
  enabled: boolean
): Promise<PaseoSetProviderEnabledResult> => {
  const normalizedUrl = normalizePaseoUrlInput(paseoUrl);
  const trimmedPassword = password?.trim() || undefined;
  const payload = {
    paseoUrl: normalizedUrl,
    ...(trimmedPassword ? { password: trimmedPassword } : {}),
    providerId,
    enabled,
  };

  if (typeof window !== 'undefined' && window.openfmv?.aiSetProviderEnabled) {
    return window.openfmv.aiSetProviderEnabled(payload);
  }

  if (typeof fetch !== 'function') {
    return { ok: false, providerId, enabled, error: 'Fetch API unavailable' };
  }

  const response = await fetch('/api/paseo/provider', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await response.json()) as PaseoSetProviderEnabledResult;
};

const callPaseoProviderAction = async (
  paseoUrl: string,
  password: string | undefined,
  request: PaseoProviderActionRequest
): Promise<PaseoProviderActionResult> => {
  const normalizedUrl = normalizePaseoUrlInput(paseoUrl);
  const trimmedPassword = password?.trim() || undefined;
  const payload: PaseoProviderActionRequest = {
    ...request,
    paseoUrl: normalizedUrl,
    ...(trimmedPassword ? { password: trimmedPassword } : {}),
  };

  if (typeof window !== 'undefined' && window.openfmv?.aiProviderAction) {
    return window.openfmv.aiProviderAction(payload);
  }

  if (typeof fetch !== 'function') {
    return { ok: false, error: 'Fetch API unavailable' };
  }

  const response = await fetch('/api/paseo/provider', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await response.json()) as PaseoProviderActionResult;
};

const formatRelativeReset = (
  isoDate: string | null | undefined,
  locale: string
): { relative: string; absolute: string } | null => {
  if (!isoDate) return null;
  const target = new Date(isoDate);
  if (Number.isNaN(target.getTime())) return null;

  const diffMs = Math.max(0, target.getTime() - Date.now());
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  let relative = '';
  if (locale.startsWith('zh')) {
    if (days > 0) relative = `${days}天${hours}小时`;
    else if (hours > 0) relative = `${hours}小时${minutes}分钟`;
    else relative = `${Math.max(1, minutes)}分钟`;
  } else if (locale.startsWith('ja')) {
    if (days > 0) relative = `${days}日${hours}時間`;
    else if (hours > 0) relative = `${hours}時間${minutes}分`;
    else relative = `${Math.max(1, minutes)}分`;
  } else if (locale.startsWith('ko')) {
    if (days > 0) relative = `${days}일 ${hours}시간`;
    else if (hours > 0) relative = `${hours}시간 ${minutes}분`;
    else relative = `${Math.max(1, minutes)}분`;
  } else {
    if (days > 0) relative = `${days}d ${hours}h`;
    else if (hours > 0) relative = `${hours}h ${minutes}m`;
    else relative = `${Math.max(1, minutes)}m`;
  }

  const absolute = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(target);

  return { relative, absolute };
};

const formatCheckedAgo = (
  isoDate: string | null | undefined,
  justNowLabel: string,
  locale: string
): string => {
  if (!isoDate) return justNowLabel;
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return justNowLabel;
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return justNowLabel;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    if (locale.startsWith('zh')) return `${diffMin}分钟前`;
    if (locale.startsWith('ja')) return `${diffMin}分前`;
    if (locale.startsWith('ko')) return `${diffMin}분 전`;
    return `${diffMin}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (locale.startsWith('zh')) return `${diffHours}小时前`;
  if (locale.startsWith('ja')) return `${diffHours}時間前`;
  if (locale.startsWith('ko')) return `${diffHours}시간 전`;
  return `${diffHours}h ago`;
};

const formatBalanceRemaining = (balance: PaseoUsageBalance): string => {
  const value = balance.remaining ?? 0;
  if (balance.unit === 'usd') {
    return `$${value.toFixed(2)}`;
  }
  return String(value);
};

const slugifyProviderId = (value: string): string => (
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^[^a-z]+/, '')
);

export default function PaseoCoreEnginePanel({ onSavingStateChange }: PaseoCoreEnginePanelProps) {
  const locale = useLocale();
  const t = useTranslations('settings');

  const [paseoSettings, setPaseoSettings] = useState<PaseoSettings>(() => loadPaseoSettings());
  const [probeState, setProbeState] = useState<PaseoProbeUiState>('idle');
  const [probeResult, setProbeResult] = useState<PaseoDaemonProbeResult | null>(null);
  const [view, setView] = useState<PanelView>({ type: 'list' });
  const [togglingProviderId, setTogglingProviderId] = useState<string>('');
  const [refreshingUsageId, setRefreshingUsageId] = useState<string>('');

  const [modelSearch, setModelSearch] = useState('');
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [patchingConfig, setPatchingConfig] = useState(false);

  const [updateCheckByProvider, setUpdateCheckByProvider] = useState<
    Record<string, { loading: boolean; result: PaseoProviderUpdateCheck | null }>
  >({});
  const [runningUpdate, setRunningUpdate] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<string | null>(null);

  const [showCustomModelForm, setShowCustomModelForm] = useState(false);
  const [customModelId, setCustomModelId] = useState('');
  const [customModelLabel, setCustomModelLabel] = useState('');
  const [customModelDesc, setCustomModelDesc] = useState('');

  const [diagnosticOpen, setDiagnosticOpen] = useState(false);
  const [diagnosticLoading, setDiagnosticLoading] = useState(false);
  const [diagnosticText, setDiagnosticText] = useState<string | null>(null);

  const [newProviderLabel, setNewProviderLabel] = useState('');
  const [newProviderId, setNewProviderId] = useState('');
  const [newProviderIdTouched, setNewProviderIdTouched] = useState(false);
  const [newProviderBase, setNewProviderBase] = useState<PaseoCustomProviderBase>('codex');
  const [newProviderCommand, setNewProviderCommand] = useState('');
  const [newProviderError, setNewProviderError] = useState<string | null>(null);
  const [creatingProvider, setCreatingProvider] = useState(false);

  const notifySaved = (state: '' | 'saving' | 'saved' | 'saveFailed') => {
    onSavingStateChange?.(state);
    if (state === 'saved') {
      window.setTimeout(() => onSavingStateChange?.(''), 1500);
    }
  };

  const upsertProviderInState = (updated: PaseoDiscoveredProvider) => {
    setProbeResult((current) => {
      if (!current) return current;
      const exists = current.providers.some((item) => item.id === updated.id);
      return {
        ...current,
        providers: exists
          ? current.providers.map((item) => (item.id === updated.id ? { ...item, ...updated } : item))
          : [...current.providers, updated],
      };
    });
  };

  const applyConnectedDefaults = (result: PaseoDaemonProbeResult) => {
    if (result.status !== 'connected') {
      return;
    }
    const enabledModelKeys = collectEnabledProviderModelKeys(result.providers);
    if (enabledModelKeys.length === 0) {
      return;
    }
    const enabledModelSet = new Set(enabledModelKeys);
    const fallbackProvider =
      result.defaultProvider && enabledModelSet.has(result.defaultProvider)
        ? result.defaultProvider
        : enabledModelKeys[0];

    setPaseoSettings((current) => {
      if (current.provider && current.provider !== 'auto' && enabledModelSet.has(current.provider)) {
        return current;
      }
      return persistPaseoSettings({
        ...current,
        provider: fallbackProvider,
      });
    });
  };

  const runProbe = async (
    targetUrl: string,
    targetPassword?: string,
    extra?: Pick<PaseoDaemonProbeOptions, 'forceRefreshUsage' | 'reportIds'>
  ) => {
    if (extra?.reportIds?.length === 1) {
      setRefreshingUsageId(extra.reportIds[0]);
    } else if (extra?.forceRefreshUsage) {
      setRefreshingUsageId('__all__');
    } else {
      setProbeState('connecting');
    }

    try {
      const result = await probePaseoClient(targetUrl, targetPassword, extra);
      setProbeResult((current) => {
        if (extra?.reportIds?.length && current && result.status === 'connected') {
          const updatedById = new Map((result.usageReports ?? []).map((item) => [item.id, item]));
          const mergedReports = (current.usageReports ?? []).map((item) => updatedById.get(item.id) ?? item);
          return {
            ...current,
            usageReports: mergedReports,
          };
        }
        return result;
      });
      setProbeState(result.status);
      applyConnectedDefaults(result);
    } catch (error) {
      if (!extra?.forceRefreshUsage) {
        setProbeResult({
          status: 'disconnected',
          url: normalizePaseoUrlInput(targetUrl),
          providers: [],
          defaultProvider: null,
          usageReports: [],
          error: error instanceof Error ? error.message : 'Connection failed',
        });
        setProbeState('disconnected');
      }
    } finally {
      setRefreshingUsageId('');
    }
  };

  useEffect(() => {
    let active = true;
    const initial = loadPaseoSettings();

    const init = async () => {
      setProbeState('connecting');
      try {
        const result = await probePaseoClient(initial.paseoUrl, initial.password);
        if (!active) return;
        setProbeResult(result);
        setProbeState(result.status);
        if (result.status === 'connected') {
          const enabledModelKeys = collectEnabledProviderModelKeys(result.providers);
          if (enabledModelKeys.length > 0) {
            const enabledModelSet = new Set(enabledModelKeys);
            const fallbackProvider =
              result.defaultProvider && enabledModelSet.has(result.defaultProvider)
                ? result.defaultProvider
                : enabledModelKeys[0];
            setPaseoSettings((current) => {
              if (current.provider && current.provider !== 'auto' && enabledModelSet.has(current.provider)) {
                return current;
              }
              return persistPaseoSettings({
                ...current,
                provider: fallbackProvider,
              });
            });
          }
        }
      } catch (error) {
        if (!active) return;
        setProbeResult({
          status: 'disconnected',
          url: normalizePaseoUrlInput(initial.paseoUrl),
          providers: [],
          defaultProvider: null,
          usageReports: [],
          error: error instanceof Error ? error.message : 'Connection failed',
        });
        setProbeState('disconnected');
      }
    };

    void init();
    return () => {
      active = false;
    };
  }, []);

  const mergedProviders = useMemo<PaseoDiscoveredProvider[]>(() => {
    const discovered = probeResult?.providers ?? [];
    const byId = new Map(discovered.map((entry) => [entry.id, entry]));
    const rows: PaseoDiscoveredProvider[] = [];

    for (const canonical of PASEO_CANONICAL_PROVIDERS) {
      const live = byId.get(canonical.id);
      if (live) {
        rows.push({
          ...live,
          label: live.label || canonical.label,
          installUrl: sanitizeExternalDocsUrl(live.installUrl),
          updateUrl: sanitizeExternalDocsUrl(live.updateUrl),
          docsUrl: sanitizeExternalDocsUrl(live.docsUrl) ?? canonical.docsUrl ?? null,
        });
        byId.delete(canonical.id);
      } else {
        rows.push({
          id: canonical.id,
          label: canonical.label,
          source: 'builtin',
          status: 'unavailable',
          enabled: false,
          installed: false,
          version: null,
          fetchedAt: null,
          docsUrl: canonical.docsUrl ?? null,
          models: [],
          shownModels: [],
          additionalModels: [],
        });
      }
    }

    for (const extra of byId.values()) {
      rows.push({
        ...extra,
        installUrl: sanitizeExternalDocsUrl(extra.installUrl),
        updateUrl: sanitizeExternalDocsUrl(extra.updateUrl),
        docsUrl: sanitizeExternalDocsUrl(extra.docsUrl),
      });
    }

    return rows;
  }, [probeResult]);

  const isConnected = probeState === 'connected';
  const selectedProvider = view.type === 'detail'
    ? mergedProviders.find((item) => item.id === view.providerId) ?? null
    : null;
  const selectedProviderId = selectedProvider?.id ?? '';
  const selectedProviderInstalled = Boolean(
    selectedProvider &&
      (selectedProvider.installed || selectedProvider.status === 'ready' || selectedProvider.models.length > 0)
  );

  useEffect(() => {
    if (!selectedProviderId || !isConnected || !selectedProviderInstalled) {
      return;
    }
    let active = true;
    const settingsSnapshot = loadPaseoSettings();

    const checkUpdates = async () => {
      setUpdateCheckByProvider((current) => ({
        ...current,
        [selectedProviderId]: { loading: true, result: current[selectedProviderId]?.result ?? null },
      }));
      try {
        const res = await callPaseoProviderAction(
          settingsSnapshot.paseoUrl,
          settingsSnapshot.password,
          { action: 'check_updates', providerId: selectedProviderId }
        );
        if (!active) return;
        setUpdateCheckByProvider((current) => ({
          ...current,
          [selectedProviderId]: {
            loading: false,
            result: res.updateCheck ?? (res.error ? { status: 'error', message: res.error } : { status: 'unknown' }),
          },
        }));
      } catch (error) {
        if (!active) return;
        setUpdateCheckByProvider((current) => ({
          ...current,
          [selectedProviderId]: {
            loading: false,
            result: {
              status: 'error',
              message: error instanceof Error ? error.message : String(error),
            },
          },
        }));
      }
    };

    void checkUpdates();
    return () => {
      active = false;
    };
  }, [selectedProviderId, isConnected, selectedProviderInstalled]);

  const openProviderDetail = (providerId: string) => {
    setModelSearch('');
    setShowCustomModelForm(false);
    setCustomModelId('');
    setCustomModelLabel('');
    setCustomModelDesc('');
    setDiagnosticOpen(false);
    setDiagnosticText(null);
    setUpdateFeedback(null);
    setView({ type: 'detail', providerId });
  };

  const openAddProvider = () => {
    setNewProviderLabel('');
    setNewProviderId('');
    setNewProviderIdTouched(false);
    setNewProviderBase('codex');
    setNewProviderCommand('');
    setNewProviderError(null);
    setView({ type: 'add_provider' });
  };

  const handleSelectDefaultModel = (providerModelValue: string) => {
    notifySaved('saving');
    try {
      const saved = persistPaseoSettings({
        ...paseoSettings,
        provider: providerModelValue,
      });
      setPaseoSettings(saved);
      notifySaved('saved');
    } catch (error) {
      console.error('Failed to save Paseo default model:', error);
      notifySaved('saveFailed');
    }
  };

  const handleToggleProvider = async (providerId: string, nextEnabled: boolean) => {
    setTogglingProviderId(providerId);
    setProbeResult((current) => {
      if (!current) return current;
      return {
        ...current,
        providers: current.providers.map((item) =>
          item.id === providerId ? { ...item, enabled: nextEnabled } : item
        ),
      };
    });

    try {
      const result = await patchPaseoProviderEnabled(
        paseoSettings.paseoUrl,
        paseoSettings.password,
        providerId,
        nextEnabled
      );
      if (result.ok) {
        notifyPaseoSettingsChanged();
      } else {
        setProbeResult((current) => {
          if (!current) return current;
          return {
            ...current,
            providers: current.providers.map((item) =>
              item.id === providerId ? { ...item, enabled: !nextEnabled } : item
            ),
          };
        });
      }
    } catch (error) {
      console.error('Failed to toggle Paseo provider:', error);
      setProbeResult((current) => {
        if (!current) return current;
        return {
          ...current,
          providers: current.providers.map((item) =>
            item.id === providerId ? { ...item, enabled: !nextEnabled } : item
          ),
        };
      });
    } finally {
      setTogglingProviderId('');
    }
  };

  const handleRefreshProviderModels = async (providerId: string) => {
    setRefreshingModels(true);
    try {
      const res = await callPaseoProviderAction(
        paseoSettings.paseoUrl,
        paseoSettings.password,
        { action: 'refresh_models', providerId }
      );
      if (res.ok && res.provider) {
        upsertProviderInState(res.provider);
      }
    } catch (error) {
      console.error('Failed to refresh provider models:', error);
    } finally {
      setRefreshingModels(false);
    }
  };

  const handlePatchShownModels = async (provider: PaseoDiscoveredProvider, nextShownModels: string[]) => {
    const previous = provider.shownModels ?? [];
    setPatchingConfig(true);
    upsertProviderInState({ ...provider, shownModels: nextShownModels });
    try {
      const res = await callPaseoProviderAction(
        paseoSettings.paseoUrl,
        paseoSettings.password,
        { action: 'patch_config', providerId: provider.id, shownModels: nextShownModels }
      );
      if (res.ok && res.provider) {
        upsertProviderInState(res.provider);
        notifyPaseoSettingsChanged();
      } else if (res.ok) {
        notifyPaseoSettingsChanged();
      } else if (!res.ok) {
        upsertProviderInState({ ...provider, shownModels: previous });
      }
    } catch (error) {
      console.error('Failed to update shownModels:', error);
      upsertProviderInState({ ...provider, shownModels: previous });
    } finally {
      setPatchingConfig(false);
    }
  };

  const handleSaveCustomModel = async (provider: PaseoDiscoveredProvider) => {
    const trimmedId = customModelId.trim();
    if (!trimmedId) return;
    const nextModel: PaseoCustomModel = {
      id: trimmedId,
      label: customModelLabel.trim() || trimmedId,
      ...(customModelDesc.trim() ? { description: customModelDesc.trim() } : {}),
    };
    const existing = provider.additionalModels ?? [];
    const nextAdditional = [
      ...existing.filter((item) => item.id !== nextModel.id),
      nextModel,
    ];

    setPatchingConfig(true);
    notifySaved('saving');
    try {
      const res = await callPaseoProviderAction(
        paseoSettings.paseoUrl,
        paseoSettings.password,
        { action: 'patch_config', providerId: provider.id, additionalModels: nextAdditional }
      );
      if (res.ok) {
        if (res.provider) {
          upsertProviderInState(res.provider);
        } else {
          upsertProviderInState({ ...provider, additionalModels: nextAdditional });
        }
        setCustomModelId('');
        setCustomModelLabel('');
        setCustomModelDesc('');
        setShowCustomModelForm(false);
        notifyPaseoSettingsChanged();
        notifySaved('saved');
      } else {
        notifySaved('saveFailed');
      }
    } catch (error) {
      console.error('Failed to add custom model:', error);
      notifySaved('saveFailed');
    } finally {
      setPatchingConfig(false);
    }
  };

  const handleRemoveCustomModel = async (provider: PaseoDiscoveredProvider, modelId: string) => {
    const nextAdditional = (provider.additionalModels ?? []).filter((item) => item.id !== modelId);
    setPatchingConfig(true);
    try {
      const res = await callPaseoProviderAction(
        paseoSettings.paseoUrl,
        paseoSettings.password,
        { action: 'patch_config', providerId: provider.id, additionalModels: nextAdditional }
      );
      if (res.ok) {
        if (res.provider) {
          upsertProviderInState(res.provider);
        } else {
          upsertProviderInState({ ...provider, additionalModels: nextAdditional });
        }
        notifyPaseoSettingsChanged();
      }
    } catch (error) {
      console.error('Failed to remove custom model:', error);
    } finally {
      setPatchingConfig(false);
    }
  };

  const handleRunProviderUpdate = async (provider: PaseoDiscoveredProvider) => {
    setRunningUpdate(true);
    setUpdateFeedback(null);
    try {
      const res = await callPaseoProviderAction(
        paseoSettings.paseoUrl,
        paseoSettings.password,
        { action: 'run_update', providerId: provider.id }
      );
      setUpdateFeedback(res.updateMessage || res.error || null);
      if (res.ok) {
        void runProbe(paseoSettings.paseoUrl, paseoSettings.password);
      }
    } catch (error) {
      setUpdateFeedback(error instanceof Error ? error.message : String(error));
    } finally {
      setRunningUpdate(false);
    }
  };

  const handleToggleDiagnostic = async (providerId: string) => {
    if (diagnosticOpen) {
      setDiagnosticOpen(false);
      return;
    }
    setDiagnosticOpen(true);
    setDiagnosticLoading(true);
    try {
      const res = await callPaseoProviderAction(
        paseoSettings.paseoUrl,
        paseoSettings.password,
        { action: 'diagnostic', providerId }
      );
      setDiagnosticText(res.diagnostic || res.error || '');
    } catch (error) {
      setDiagnosticText(error instanceof Error ? error.message : String(error));
    } finally {
      setDiagnosticLoading(false);
    }
  };

  const handleCreateCustomProvider = async () => {
    const label = newProviderLabel.trim();
    const id = (newProviderId.trim() || slugifyProviderId(label)).toLowerCase();
    const command = newProviderCommand.trim()
      ? newProviderCommand.trim().split(/\s+/).filter(Boolean)
      : undefined;

    if (!label || !id) {
      setNewProviderError('Name and Provider ID are required');
      return;
    }
    setCreatingProvider(true);
    setNewProviderError(null);
    notifySaved('saving');
    try {
      const res = await callPaseoProviderAction(
        paseoSettings.paseoUrl,
        paseoSettings.password,
        {
          action: 'add_custom_provider',
          providerId: id,
          label,
          extendsProvider: newProviderBase,
          ...(command ? { command } : {}),
        }
      );
      if (res.ok) {
        if (res.provider) {
          upsertProviderInState(res.provider);
        } else {
          void runProbe(paseoSettings.paseoUrl, paseoSettings.password);
        }
        notifyPaseoSettingsChanged();
        notifySaved('saved');
        openProviderDetail(id);
      } else {
        setNewProviderError(res.error || 'Failed to add provider');
        notifySaved('saveFailed');
      }
    } catch (error) {
      setNewProviderError(error instanceof Error ? error.message : String(error));
      notifySaved('saveFailed');
    } finally {
      setCreatingProvider(false);
    }
  };

  const handleRemoveCustomProvider = async (providerId: string) => {
    setPatchingConfig(true);
    try {
      const res = await callPaseoProviderAction(
        paseoSettings.paseoUrl,
        paseoSettings.password,
        { action: 'remove_custom_provider', providerId }
      );
      if (res.ok) {
        setProbeResult((current) => {
          if (!current) return current;
          return {
            ...current,
            providers: current.providers.filter((item) => item.id !== providerId),
          };
        });
        notifyPaseoSettingsChanged();
        setView({ type: 'list' });
      }
    } catch (error) {
      console.error('Failed to remove custom provider:', error);
    } finally {
      setPatchingConfig(false);
    }
  };

  const availableUsageReports = useMemo<PaseoUsageReportItem[]>(
    () => (probeResult?.usageReports ?? []).filter((entry) => entry.status === 'available'),
    [probeResult]
  );

  if (view.type === 'add_provider') {
    return (
      <div className="p-7">
        <div className="flex items-center gap-2 pr-10 text-[20px] font-semibold tracking-tight">
          <button
            type="button"
            data-testid="paseo-breadcrumb-back"
            onClick={() => setView({ type: 'list' })}
            className="text-[#87867f] transition hover:text-[#faf9f5]"
          >
            {t('paseoProvidersTitle')}
          </button>
          <ChevronRight size={17} strokeWidth={ICON_STROKE_WIDTH} className="text-[#87867f]" />
          <span className="text-[#faf9f5]">{t('paseoAddProvider')}</span>
        </div>

        <section className="mt-6 space-y-4 rounded-[12px] border border-white/[0.08] bg-[#151514] p-5">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">
                {t('paseoCustomProviderLabel')}
              </span>
              <input
                type="text"
                data-testid="paseo-custom-provider-label"
                value={newProviderLabel}
                onChange={(event) => {
                  const next = event.target.value;
                  setNewProviderLabel(next);
                  if (!newProviderIdTouched) {
                    setNewProviderId(slugifyProviderId(next));
                  }
                }}
                placeholder="My Codex"
                className="h-9 w-full rounded-[8px] border border-white/[0.08] bg-[#1e1e1c] px-3 text-sm text-white outline-none placeholder:text-[#87867f] focus:border-[#d97757]/50"
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">
                {t('paseoCustomProviderId')}
              </span>
              <input
                type="text"
                data-testid="paseo-custom-provider-id"
                value={newProviderId}
                onChange={(event) => {
                  setNewProviderIdTouched(true);
                  setNewProviderId(event.target.value);
                }}
                placeholder="my-codex"
                className="h-9 w-full rounded-[8px] border border-white/[0.08] bg-[#1e1e1c] px-3 font-mono text-sm text-white outline-none placeholder:text-[#87867f] focus:border-[#d97757]/50"
              />
            </label>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">
                {t('paseoCustomProviderExtends')}
              </span>
              <select
                value={newProviderBase}
                onChange={(event) => setNewProviderBase(event.target.value as PaseoCustomProviderBase)}
                className="openfmv-dark-select h-9 w-full rounded-[8px] border border-white/[0.08] bg-[#1e1e1c] px-3 text-sm text-white outline-none focus:border-[#d97757]/50"
              >
                {CUSTOM_PROVIDER_BASES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[#c2c0b6]">
                {t('paseoCustomProviderCommand')}
              </span>
              <input
                type="text"
                value={newProviderCommand}
                onChange={(event) => setNewProviderCommand(event.target.value)}
                placeholder="codex --profile work"
                className="h-9 w-full rounded-[8px] border border-white/[0.08] bg-[#1e1e1c] px-3 font-mono text-sm text-white outline-none placeholder:text-[#87867f] focus:border-[#d97757]/50"
              />
            </label>
          </div>

          {newProviderError && (
            <p className="text-xs text-rose-300">{newProviderError}</p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setView({ type: 'list' })}
              className="h-8 rounded-[8px] border border-white/[0.08] bg-white/[0.04] px-3.5 text-xs font-medium text-[#c2c0b6] transition hover:bg-white/[0.08] hover:text-white"
            >
              {t('paseoCancelButton')}
            </button>
            <button
              type="button"
              data-testid="paseo-custom-provider-submit"
              disabled={creatingProvider || !isConnected}
              onClick={() => void handleCreateCustomProvider()}
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[#d97757]/35 bg-[#d97757]/16 px-4 text-xs font-semibold text-[#eb9f85] transition hover:bg-[#d97757]/24 disabled:opacity-50"
            >
              {creatingProvider && <Loader2 size={13} className="animate-spin" />}
              <span>{t('save')}</span>
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (view.type === 'detail' && selectedProvider) {
    const provider = selectedProvider;
    const isInstalled = selectedProviderInstalled;
    const isToggling = togglingProviderId === provider.id;
    const shownModels = provider.shownModels ?? [];
    const shownModelSet = new Set(shownModels);
    const additionalModels = provider.additionalModels ?? [];
    const normalizedSearch = modelSearch.trim().toLowerCase();

    const filteredModels = provider.models.filter((model) => {
      if (!normalizedSearch) return true;
      return (
        model.label.toLowerCase().includes(normalizedSearch) ||
        model.id.toLowerCase().includes(normalizedSearch) ||
        (model.description?.toLowerCase().includes(normalizedSearch) ?? false)
      );
    });

    const updateState = updateCheckByProvider[provider.id];
    const updateCheck = updateState?.result ?? null;
    const checkedWhen = formatCheckedAgo(provider.fetchedAt, t('paseoJustNow'), locale);

    return (
      <div className="p-7">
        <div className="flex items-center justify-between gap-3 pr-10">
          <div className="flex min-w-0 items-center gap-2 text-[20px] font-semibold tracking-tight">
            <button
              type="button"
              data-testid="paseo-breadcrumb-back"
              onClick={() => setView({ type: 'list' })}
              className="text-[#87867f] transition hover:text-[#faf9f5]"
            >
              {t('paseoProvidersTitle')}
            </button>
            <ChevronRight size={17} strokeWidth={ICON_STROKE_WIDTH} className="shrink-0 text-[#87867f]" />
            <span className="flex min-w-0 items-center gap-2 text-[#faf9f5]">
              <PaseoProviderIcon providerId={provider.id} className="h-5 w-5 shrink-0" />
              <span className="truncate">{provider.label}</span>
            </span>
          </div>

          {provider.source === 'custom' && (
            <button
              type="button"
              disabled={patchingConfig}
              onClick={() => void handleRemoveCustomProvider(provider.id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-rose-400/25 bg-rose-500/10 px-3 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Trash2 size={13} strokeWidth={ICON_STROKE_WIDTH} />
              <span>{t('paseoRemoveCustomProvider')}</span>
            </button>
          )}
        </div>

        <section className="mt-5 flex items-center justify-between rounded-[12px] border border-white/[0.08] bg-[#151514] px-4 py-3.5">
          <span className="text-[14px] font-medium text-[#faf9f5]">
            {provider.enabled ? t('paseoEnabledLabel') : t('paseoDisabledLabel')}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={provider.enabled}
            aria-label={provider.label}
            data-testid="paseo-detail-enable-toggle"
            disabled={!isConnected || !isInstalled || isToggling}
            onClick={() => void handleToggleProvider(provider.id, !provider.enabled)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition ${
              provider.enabled && isInstalled ? 'bg-emerald-600' : 'bg-white/[0.14]'
            } disabled:opacity-45`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                provider.enabled && isInstalled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </section>

        <section className="mt-6">
          <div className="mb-2 px-0.5 text-xs font-medium text-[#87867f]">
            {t('paseoInstallationSection')}
          </div>

          <div className="divide-y divide-white/[0.06] overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#151514]">
            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <span className="text-[13px] font-medium text-[#faf9f5]">{t('paseoVersionLabel')}</span>
              <span
                data-testid="paseo-detail-version"
                className="font-mono text-xs text-[#c2c0b6]"
              >
                {provider.version || t('paseoNotInstalled')}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-[#faf9f5]">{t('paseoUpdateLabel')}</div>
                {isInstalled ? (
                  <div data-testid="paseo-detail-update-status" className="mt-1 space-y-0.5 text-xs text-[#87867f]">
                    {updateState?.loading ? (
                      <div>{t('paseoCheckingUpdates')}</div>
                    ) : updateCheck?.status === 'current' ? (
                      <div>{t('paseoUpToDate')}</div>
                    ) : updateCheck?.status === 'available' ? (
                      <>
                        <div className="text-emerald-300">
                          {t('paseoUpdateAvailable', { version: updateCheck.versions?.[0] || '' })}
                        </div>
                        {updateCheck.message && <div className="break-all">{updateCheck.message}</div>}
                      </>
                    ) : updateCheck?.status === 'error' ? (
                      <>
                        <div>{t('paseoUpdateCheckFailed')}</div>
                        {updateCheck.message && <div className="break-all">{updateCheck.message}</div>}
                      </>
                    ) : updateCheck?.message ? (
                      <div className="break-all">{updateCheck.message}</div>
                    ) : null}
                    {updateFeedback && (
                      <div className="break-all text-[#eb9f85]">{updateFeedback}</div>
                    )}
                  </div>
                ) : (
                  <div className="mt-1 text-xs text-[#87867f]">{t('paseoNotInstalledHint')}</div>
                )}
              </div>

              {isInstalled ? (
                <button
                  type="button"
                  data-testid="paseo-detail-update-btn"
                  disabled={!isConnected || runningUpdate}
                  onClick={() => void handleRunProviderUpdate(provider)}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 text-xs font-medium text-[#faf9f5] transition hover:bg-white/[0.09] disabled:opacity-45"
                >
                  {runningUpdate && <Loader2 size={12} className="animate-spin" />}
                  <span>{t('paseoUpdateAction')}</span>
                </button>
              ) : (provider.installUrl || provider.docsUrl) ? (
                <a
                  href={provider.installUrl || provider.docsUrl || '#'}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-3.5 text-xs font-medium text-[#faf9f5] transition hover:bg-white/[0.09]"
                >
                  <span>{t('paseoDocsLink')}</span>
                  <ExternalLink size={12} strokeWidth={ICON_STROKE_WIDTH} />
                </a>
              ) : null}
            </div>
          </div>
        </section>

        <section className="mt-6">
          <div className="mb-2 flex items-center justify-between gap-3 px-0.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#87867f]">
              <span>{t('paseoModelsSection')}</span>
              <span title={t('paseoModelsInfoTooltip')} className="inline-flex cursor-help text-[#87867f]">
                <Info size={13} strokeWidth={ICON_STROKE_WIDTH} />
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs text-[#87867f]">
              <span>
                {t('paseoCheckedMeta', {
                  count: provider.models.length,
                  when: checkedWhen,
                })}
              </span>
              <button
                type="button"
                data-testid="paseo-detail-models-refresh"
                disabled={!isConnected || refreshingModels}
                onClick={() => void handleRefreshProviderModels(provider.id)}
                className="grid h-6 w-6 place-items-center rounded-[6px] text-[#87867f] transition hover:bg-white/[0.06] hover:text-[#faf9f5] disabled:opacity-40"
                title={t('paseoReconnect')}
                aria-label={t('paseoReconnect')}
              >
                <RefreshCw
                  size={13}
                  strokeWidth={ICON_STROKE_WIDTH}
                  className={refreshingModels ? 'animate-spin' : undefined}
                />
              </button>
            </div>
          </div>

          <div className="relative">
            <Search
              size={14}
              strokeWidth={ICON_STROKE_WIDTH}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#87867f]"
            />
            <input
              type="text"
              data-testid="paseo-detail-models-search"
              value={modelSearch}
              onChange={(event) => setModelSearch(event.target.value)}
              placeholder={t('paseoSearchModelsPlaceholder')}
              className="h-9 w-full rounded-[10px] border border-white/[0.08] bg-[#151514] pl-9 pr-3 text-xs text-[#faf9f5] outline-none placeholder:text-[#87867f] focus:border-[#d97757]/50"
            />
          </div>

          <div className="mt-2.5 divide-y divide-white/[0.06] overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#151514]">
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="text-[13px] font-medium text-[#faf9f5]">
                {shownModels.length === 0
                  ? t('paseoShowAllModels')
                  : t('paseoShowingFilteredModels', {
                      shown: shownModels.length,
                      total: provider.models.length,
                    })}
              </span>
              <button
                type="button"
                data-testid="paseo-detail-models-reset"
                disabled={!isConnected || patchingConfig || shownModels.length === 0}
                onClick={() => void handlePatchShownModels(provider, [])}
                className="h-7 rounded-full bg-white/[0.07] px-3 text-xs font-medium text-[#c2c0b6] transition hover:bg-white/[0.13] hover:text-white disabled:opacity-40"
              >
                {t('paseoResetButton')}
              </button>
            </div>

            {filteredModels.length > 0 ? (
              filteredModels.map((model) => {
                const fullId = `${provider.id}/${model.id}`;
                const isChecked = shownModelSet.has(model.id);
                const isSelectedDefault = paseoSettings.provider === fullId;

                return (
                  <div
                    key={model.id}
                    data-testid={`paseo-detail-model-row-${model.id}`}
                    className="group flex items-center gap-3 px-4 py-2.5 transition hover:bg-white/[0.025]"
                  >
                    <input
                      type="checkbox"
                      data-testid={`paseo-detail-model-check-${model.id}`}
                      checked={isChecked}
                      disabled={!isConnected || patchingConfig}
                      onChange={() => {
                        const next = isChecked
                          ? shownModels.filter((id) => id !== model.id)
                          : [...shownModels, model.id];
                        void handlePatchShownModels(provider, next);
                      }}
                      aria-label={model.label}
                      className="h-4 w-4 shrink-0 cursor-pointer rounded border border-white/[0.2] bg-transparent accent-[#d97757] disabled:cursor-not-allowed disabled:opacity-45"
                    />

                    <button
                      type="button"
                      data-testid={`paseo-detail-model-default-${model.id}`}
                      onClick={() => handleSelectDefaultModel(fullId)}
                      className="flex min-w-0 flex-1 items-baseline gap-2.5 text-left"
                    >
                      <span className="shrink-0 text-[13px] font-medium text-[#faf9f5]">
                        {model.label}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-[#87867f]">
                        {model.id}
                      </span>
                      {model.description && (
                        <span className="min-w-0 truncate text-[12px] text-[#87867f]">
                          {model.description}
                        </span>
                      )}
                    </button>

                    {isSelectedDefault ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#d97757]/35 bg-[#d97757]/12 px-2 py-0.5 text-[10px] font-medium text-[#eb9f85]">
                        <Check size={11} strokeWidth={2.2} />
                        <span>{t('paseoDefaultBadge')}</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSelectDefaultModel(fullId)}
                        className="shrink-0 rounded-full border border-transparent px-2 py-0.5 text-[11px] text-[#87867f] opacity-0 transition hover:border-white/[0.1] hover:bg-white/[0.05] hover:text-[#faf9f5] group-hover:opacity-100 focus:opacity-100"
                      >
                        {t('paseoSetDefaultModel')}
                      </button>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="px-4 py-4 text-xs text-[#87867f]">
                {t('paseoNoMatchingModels')}
              </div>
            )}
          </div>
        </section>

        <section className="mt-6">
          <div className="mb-2 flex items-center justify-between px-0.5">
            <span className="text-xs font-medium text-[#87867f]">
              {t('paseoCustomModelsSection')}
            </span>
            <button
              type="button"
              data-testid="paseo-detail-add-custom-model"
              disabled={!isConnected}
              onClick={() => setShowCustomModelForm((current) => !current)}
              className="grid h-6 w-6 place-items-center rounded-[6px] text-[#87867f] transition hover:bg-white/[0.06] hover:text-[#faf9f5] disabled:opacity-40"
              aria-label={t('paseoCustomModelsSection')}
            >
              <Plus size={14} strokeWidth={ICON_STROKE_WIDTH} />
            </button>
          </div>

          {showCustomModelForm && (
            <div className="mb-2.5 space-y-2.5 rounded-[12px] border border-white/[0.08] bg-[#151514] p-3.5">
              <div className="grid gap-2.5 md:grid-cols-2">
                <input
                  type="text"
                  data-testid="paseo-custom-model-id-input"
                  value={customModelId}
                  onChange={(event) => setCustomModelId(event.target.value)}
                  placeholder={t('paseoCustomModelIdPlaceholder')}
                  className="h-8 rounded-[8px] border border-white/[0.08] bg-[#1e1e1c] px-2.5 font-mono text-xs text-white outline-none placeholder:text-[#87867f] focus:border-[#d97757]/50"
                />
                <input
                  type="text"
                  data-testid="paseo-custom-model-label-input"
                  value={customModelLabel}
                  onChange={(event) => setCustomModelLabel(event.target.value)}
                  placeholder={t('paseoCustomModelLabelPlaceholder')}
                  className="h-8 rounded-[8px] border border-white/[0.08] bg-[#1e1e1c] px-2.5 text-xs text-white outline-none placeholder:text-[#87867f] focus:border-[#d97757]/50"
                />
              </div>
              <input
                type="text"
                value={customModelDesc}
                onChange={(event) => setCustomModelDesc(event.target.value)}
                placeholder={t('paseoCustomModelDescPlaceholder')}
                className="h-8 w-full rounded-[8px] border border-white/[0.08] bg-[#1e1e1c] px-2.5 text-xs text-white outline-none placeholder:text-[#87867f] focus:border-[#d97757]/50"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCustomModelForm(false)}
                  className="h-7 rounded-[7px] border border-white/[0.08] bg-white/[0.04] px-3 text-xs text-[#c2c0b6] hover:bg-white/[0.08] hover:text-white"
                >
                  {t('paseoCancelButton')}
                </button>
                <button
                  type="button"
                  data-testid="paseo-custom-model-submit"
                  disabled={patchingConfig || !customModelId.trim()}
                  onClick={() => void handleSaveCustomModel(provider)}
                  className="h-7 rounded-[7px] border border-[#d97757]/35 bg-[#d97757]/16 px-3 text-xs font-medium text-[#eb9f85] hover:bg-[#d97757]/24 disabled:opacity-45"
                >
                  {t('paseoAddButton')}
                </button>
              </div>
            </div>
          )}

          <div className="divide-y divide-white/[0.06] overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#151514]">
            {additionalModels.length > 0 ? (
              additionalModels.map((model) => {
                const fullId = `${provider.id}/${model.id}`;
                const isSelectedDefault = paseoSettings.provider === fullId;
                return (
                  <div
                    key={model.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectDefaultModel(fullId)}
                      className="flex min-w-0 flex-1 items-baseline gap-2.5 text-left"
                    >
                      <span className="shrink-0 text-[13px] font-medium text-[#faf9f5]">{model.label}</span>
                      <span className="shrink-0 font-mono text-[11px] text-[#87867f]">{model.id}</span>
                      {model.description && (
                        <span className="min-w-0 truncate text-[12px] text-[#87867f]">{model.description}</span>
                      )}
                    </button>
                    <div className="flex shrink-0 items-center gap-2">
                      {isSelectedDefault && (
                        <span className="rounded-full border border-[#d97757]/35 bg-[#d97757]/12 px-2 py-0.5 text-[10px] font-medium text-[#eb9f85]">
                          {t('paseoDefaultBadge')}
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={patchingConfig}
                        onClick={() => void handleRemoveCustomModel(provider, model.id)}
                        className="grid h-6 w-6 place-items-center rounded-[6px] text-[#87867f] transition hover:bg-white/[0.06] hover:text-rose-300"
                        aria-label={t('paseoRemoveCustomProvider')}
                      >
                        <Trash2 size={13} strokeWidth={ICON_STROKE_WIDTH} />
                      </button>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="px-4 py-3.5 text-[13px] text-[#87867f]">
                {t('paseoNoCustomModels')}
              </div>
            )}
          </div>
        </section>

        <section className="mt-6">
          <div className="mb-2 px-0.5 text-xs font-medium text-[#87867f]">
            {t('paseoTroubleshootingSection')}
          </div>

          <div className="overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#151514]">
            <button
              type="button"
              data-testid="paseo-detail-diagnostic-btn"
              onClick={() => void handleToggleDiagnostic(provider.id)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-white/[0.025]"
            >
              <span className="text-[13px] font-medium text-[#faf9f5]">
                {t('paseoDiagnosticReport')}
              </span>
              <ChevronRight
                size={15}
                strokeWidth={ICON_STROKE_WIDTH}
                className={`text-[#87867f] transition-transform ${diagnosticOpen ? 'rotate-90' : ''}`}
              />
            </button>

            {diagnosticOpen && (
              <div
                data-testid="paseo-detail-diagnostic-output"
                className="border-t border-white/[0.06] bg-[#111110] px-4 py-3"
              >
                {diagnosticLoading ? (
                  <div className="flex items-center gap-2 text-xs text-[#87867f]">
                    <Loader2 size={13} className="animate-spin" />
                    <span>{t('paseoDiagnosticLoading')}</span>
                  </div>
                ) : (
                  <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[#c2c0b6]">
                    {diagnosticText?.trim() || t('paseoDiagnosticEmpty')}
                  </pre>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="p-7">
      <div className="pr-10">
        <h3 className="text-[22px] font-semibold tracking-tight text-[#faf9f5]">
          {t('paseoProvidersTitle')}
        </h3>
      </div>

      <section className="mt-5">
        <div className="mb-2.5 flex items-center justify-between gap-3 px-0.5">
          <span className="text-xs font-medium text-[#87867f]">{t('paseoProvidersSection')}</span>
          <button
            type="button"
            data-testid="paseo-add-provider-top"
            onClick={openAddProvider}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#c2c0b6] transition hover:text-[#faf9f5]"
          >
            <Plus size={14} strokeWidth={ICON_STROKE_WIDTH} />
            <span>{t('paseoAddProviderShort')}</span>
          </button>
        </div>

        <div className="divide-y divide-white/[0.06] overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#151514]">
          {mergedProviders.map((provider) => {
            const isInstalled = Boolean(provider.installed || provider.status === 'ready' || provider.models.length > 0);
            const isToggling = togglingProviderId === provider.id;

            const subtitleText = !isConnected || !isInstalled
              ? t('paseoNotInstalled')
              : provider.version
                ? t('paseoVersionAndModels', { version: provider.version, count: provider.models.length })
                : t('paseoModelCount', { count: provider.models.length });

            return (
              <div
                key={provider.id}
                data-testid={`paseo-provider-row-${provider.id}`}
                className="flex min-h-[62px] items-center justify-between gap-3.5 px-4 py-3 transition hover:bg-white/[0.025]"
              >
                <button
                  type="button"
                  data-testid={`paseo-provider-open-${provider.id}`}
                  onClick={() => openProviderDetail(provider.id)}
                  className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                >
                  <span
                    className={`grid h-8 w-8 shrink-0 place-items-center rounded-[8px] ${
                      isInstalled ? 'text-[#faf9f5]' : 'text-[#87867f]'
                    }`}
                  >
                    <PaseoProviderIcon providerId={provider.id} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium text-[#faf9f5]">
                      {provider.label}
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-[#87867f]">
                      {subtitleText}
                    </div>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-3">
                  {isConnected && isInstalled && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={provider.enabled}
                      aria-label={`${provider.label} ${provider.enabled ? 'on' : 'off'}`}
                      data-testid={`paseo-provider-toggle-${provider.id}`}
                      disabled={isToggling}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleToggleProvider(provider.id, !provider.enabled);
                      }}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition ${
                        provider.enabled ? 'bg-emerald-600' : 'bg-white/[0.14]'
                      } disabled:opacity-55`}
                    >
                      <span
                        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                          provider.enabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => openProviderDetail(provider.id)}
                    className="grid h-7 w-7 place-items-center rounded-[6px] text-[#87867f] transition hover:bg-white/[0.06] hover:text-[#faf9f5]"
                    aria-label={provider.label}
                  >
                    <ChevronRight size={15} strokeWidth={ICON_STROKE_WIDTH} />
                  </button>
                </div>
              </div>
            );
          })}

          <button
            type="button"
            data-testid="paseo-add-provider-bottom"
            onClick={openAddProvider}
            className="flex min-h-[52px] w-full items-center gap-3.5 px-4 text-left text-[13px] font-medium text-[#87867f] transition hover:bg-white/[0.025] hover:text-[#faf9f5]"
          >
            <span className="grid h-8 w-8 shrink-0 place-items-center">
              <Plus size={15} strokeWidth={ICON_STROKE_WIDTH} />
            </span>
            <span>{t('paseoAddProvider')}</span>
          </button>
        </div>
      </section>

      <section className="mt-8">
        <h3 className="text-[20px] font-semibold tracking-tight text-[#faf9f5]">
          {t('paseoUsageTitle')}
        </h3>

        <div className="mb-2.5 mt-3 flex items-center justify-between px-0.5">
          <span className="text-xs font-medium text-[#87867f]">{t('paseoUsageSubtitle')}</span>
          <button
            type="button"
            data-testid="paseo-usage-refresh"
            disabled={!isConnected || refreshingUsageId.length > 0}
            onClick={() => void runProbe(paseoSettings.paseoUrl, paseoSettings.password, { forceRefreshUsage: true })}
            className="grid h-7 w-7 place-items-center rounded-[7px] text-[#87867f] transition hover:bg-white/[0.06] hover:text-[#faf9f5] disabled:opacity-40"
            title={t('paseoReconnect')}
            aria-label={t('paseoReconnect')}
          >
            <RefreshCw
              size={14}
              strokeWidth={ICON_STROKE_WIDTH}
              className={refreshingUsageId === '__all__' ? 'animate-spin' : undefined}
            />
          </button>
        </div>

        {availableUsageReports.length > 0 ? (
          <div className="space-y-3">
            {availableUsageReports.map((usage) => {
              const isCardRefreshing = refreshingUsageId === usage.id;
              return (
                <article
                  key={usage.id}
                  data-testid={`paseo-usage-card-${usage.sourceId}`}
                  className="space-y-4 rounded-[12px] border border-white/[0.08] bg-[#151514] p-5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="text-[#c2c0b6]">
                        <PaseoProviderIcon providerId={usage.sourceId} className="h-[18px] w-[18px]" />
                      </span>
                      <span className="truncate text-[15px] font-semibold text-[#faf9f5]">
                        {usage.sourceLabel}
                      </span>
                      {usage.planLabel && (
                        <span className="rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-[#c2c0b6]">
                          {usage.planLabel}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={isCardRefreshing}
                      onClick={() =>
                        void runProbe(paseoSettings.paseoUrl, paseoSettings.password, {
                          forceRefreshUsage: true,
                          reportIds: [usage.id],
                        })
                      }
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-[7px] text-[#87867f] transition hover:bg-white/[0.06] hover:text-[#faf9f5] disabled:opacity-45"
                      title={t('paseoReconnect')}
                      aria-label={t('paseoReconnect')}
                    >
                      <RefreshCw
                        size={14}
                        strokeWidth={ICON_STROKE_WIDTH}
                        className={isCardRefreshing ? 'animate-spin' : undefined}
                      />
                    </button>
                  </div>

                  {usage.windows.length > 0 && (
                    <div className="space-y-3.5">
                      {usage.windows.map((win) => {
                        const rawPct = typeof win.usedPct === 'number'
                          ? win.usedPct
                          : typeof win.remainingPct === 'number'
                            ? Math.max(0, 100 - win.remainingPct)
                            : 0;
                        const clampedPct = Math.min(100, Math.max(0, Math.round(rawPct)));
                        const barColor = win.tone === 'danger' || clampedPct >= 95
                          ? 'bg-rose-400'
                          : win.tone === 'warning' || clampedPct >= 80
                            ? 'bg-amber-400'
                            : 'bg-emerald-500';
                        const resetInfo = formatRelativeReset(win.resetsAt, locale);

                        return (
                          <div key={win.id} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-[13px]">
                              <span className="font-medium text-[#faf9f5]">{win.label}</span>
                              <span className="font-medium text-[#c2c0b6]">
                                {t('paseoUsedPercent', { percent: clampedPct })}
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                              <div
                                className={`h-full rounded-full transition-all ${barColor}`}
                                style={{ width: `${Math.max(clampedPct > 0 ? 2 : 0, clampedPct)}%` }}
                              />
                            </div>
                            {resetInfo && (
                              <div className="text-[12px] text-[#87867f]">
                                {t('paseoResetsIn', {
                                  relative: resetInfo.relative,
                                  absolute: resetInfo.absolute,
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {usage.balances.length > 0 && (
                    <div className="space-y-2 pt-1">
                      {usage.balances.map((balance) => (
                        <div key={balance.id} className="flex items-center justify-between gap-2 text-[13px]">
                          <span className="font-medium text-[#faf9f5]">{balance.label}</span>
                          <span className="font-medium text-[#c2c0b6]">
                            {t('paseoRemaining', { value: formatBalanceRemaining(balance) })}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {usage.accountLabel && (
                    <div className="pt-0.5 text-[12px] text-[#87867f]">
                      {usage.accountLabel}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="rounded-[12px] border border-white/[0.07] bg-[#151514] px-4 py-4 text-xs text-[#87867f]">
            {isConnected ? t('paseoNoUsage') : t('paseoUsageOffline')}
          </div>
        )}
      </section>
    </div>
  );
}
