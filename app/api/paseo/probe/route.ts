import { createPaseoApi } from '@getpaseo/client';
import { DaemonClient } from '@getpaseo/client/internal/daemon-client';

import type {
  PaseoCustomModel,
  PaseoDaemonProbeOptions,
  PaseoDaemonProbeResult,
  PaseoDiscoveredProvider,
  PaseoProbeConnectionStatus,
  PaseoUsageBalance,
  PaseoUsageReportItem,
  PaseoUsageWindow,
} from '@/app/_core/ai/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_PASEO_URL = 'ws://127.0.0.1:6767/ws';
const PROBE_CONNECT_TIMEOUT_MS = 3500;
const WAIT_FOR_READY_TIMEOUT_MS = 4000;
const INSTALL_INSPECT_TIMEOUT_MS = 2500;

const normalizePaseoWsUrl = (rawUrl?: string): string => {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return DEFAULT_PASEO_URL;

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

const classifyConnectFailure = (error: unknown): {
  status: PaseoProbeConnectionStatus;
  error: string;
} => {
  const reason =
    typeof error === 'object' && error !== null && 'reason' in error
      ? (error as { reason?: unknown }).reason
      : null;
  const message = error instanceof Error ? error.message : String(error || 'Connection failed');

  if (reason === 'password_required' || /password[\s_-]*required/i.test(message)) {
    return { status: 'auth_required', error: message };
  }
  if (
    reason === 'incorrect_password' ||
    /incorrect[\s_-]*password|invalid[\s_-]*password|unauthorized|auth/i.test(message)
  ) {
    return { status: 'auth_failed', error: message };
  }
  return { status: 'disconnected', error: message };
};

const normalizeStatus = (status: unknown): PaseoDiscoveredProvider['status'] => {
  if (status === 'ready' || status === 'loading' || status === 'error' || status === 'unavailable') {
    return status;
  }
  return 'unavailable';
};

const sanitizeExternalUrl = (rawUrl: string | null | undefined): string | null => {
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

const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number, fallbackValue: T): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallbackValue), timeoutMs);
    }),
  ]);
};

export async function POST(request: Request) {
  let rawBody: PaseoDaemonProbeOptions = {};
  try {
    const parsed: unknown = await request.json();
    if (typeof parsed === 'object' && parsed !== null) {
      rawBody = parsed as PaseoDaemonProbeOptions;
    }
  } catch {
    rawBody = {};
  }

  const url = normalizePaseoWsUrl(rawBody.paseoUrl || process.env.OPENFMV_PASEO_URL || DEFAULT_PASEO_URL);
  const password = typeof rawBody.password === 'string' && rawBody.password.trim()
    ? rawBody.password.trim()
    : undefined;

  const daemonClient = new DaemonClient({
    url,
    clientId: `openfmv-probe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    clientType: 'cli',
    ...(password ? { password } : {}),
    connectTimeoutMs: PROBE_CONNECT_TIMEOUT_MS,
    reconnect: { enabled: false },
  });
  const api = createPaseoApi(daemonClient);

  const closeAll = async () => {
    try {
      await api.dispose();
    } finally {
      await daemonClient.close();
    }
  };

  try {
    await daemonClient.connect();
  } catch (error) {
    await closeAll().catch(() => {});
    const failure = classifyConnectFailure(error);
    const result: PaseoDaemonProbeResult = {
      status: failure.status,
      url,
      providers: [],
      defaultProvider: null,
      usageReports: [],
      error: failure.error,
    };
    return Response.json(result);
  }

  try {
    let snapshot = await api.providers.snapshot();
    if (snapshot.entries.some((entry) => entry.status === 'loading')) {
      try {
        snapshot = await api.providers.waitForReady({ timeoutMs: WAIT_FOR_READY_TIMEOUT_MS });
      } catch {
        // Keep initial snapshot if lazy provider discovery times out
      }
    }

    const installationsByProvider = new Map<
      string,
      Awaited<ReturnType<DaemonClient['inspectProviderInstallation']>> | null
    >();

    const inspectPromise = Promise.allSettled(
      snapshot.entries.map(async (entry) => {
        const inspected = await withTimeout(
          daemonClient.inspectProviderInstallation(entry.provider).catch(() => null),
          INSTALL_INSPECT_TIMEOUT_MS,
          null
        );
        if (inspected) {
          installationsByProvider.set(entry.provider, inspected);
        }
      })
    );

    const usagePromise = withTimeout(
      daemonClient
        .listUsageReports({
          ...(rawBody.forceRefreshUsage ? { forceRefresh: true } : {}),
          ...(Array.isArray(rawBody.reportIds) && rawBody.reportIds.length > 0
            ? { reportIds: rawBody.reportIds }
            : {}),
        })
        .catch(() => ({ reports: [] })),
      WAIT_FOR_READY_TIMEOUT_MS,
      { reports: [] }
    );

    const configPromise = withTimeout(
      api.config.get().then((res) => res.config).catch(() => null),
      INSTALL_INSPECT_TIMEOUT_MS,
      null
    );

    const [, usagePayload, daemonConfig] = await Promise.all([inspectPromise, usagePromise, configPromise]);

    const providerConfigMap = daemonConfig?.providers ?? {};
    const fetchedAtMap = snapshot.fetchedAt ?? {};

    const providers: PaseoDiscoveredProvider[] = snapshot.entries.map((entry) => {
      const models = (entry.models ?? []).map((model) => ({
        id: model.id,
        label: model.label?.trim() || model.id,
        ...(model.description ? { description: model.description } : {}),
        ...(model.isDefault ? { isDefault: true } : {}),
      }));
      const status = normalizeStatus(entry.status);
      const installPayload = installationsByProvider.get(entry.provider);
      const inspection = installPayload?.installation?.inspection;
      const installed = inspection?.status === 'installed'
        ? true
        : inspection?.status === 'not_installed'
          ? false
          : status === 'ready' || status === 'loading' || models.length > 0;
      const version = inspection?.status === 'installed' && inspection.version?.trim()
        ? inspection.version.trim()
        : null;
      const configEntry = providerConfigMap[entry.provider];
      const shownModels = Array.isArray(entry.shownModels)
        ? entry.shownModels
        : Array.isArray(configEntry?.shownModels)
          ? configEntry.shownModels
          : [];
      const additionalModels: PaseoCustomModel[] = Array.isArray(configEntry?.additionalModels)
        ? configEntry.additionalModels.map((model) => ({
            id: model.id,
            label: model.label,
            ...(model.description ? { description: model.description } : {}),
            ...(model.isDefault ? { isDefault: true } : {}),
          }))
        : [];

      return {
        id: entry.provider,
        label: entry.label?.trim() || entry.provider,
        ...(entry.description ? { description: entry.description } : {}),
        source: entry.source === 'custom' ? 'custom' : 'builtin',
        status,
        enabled: entry.enabled !== false,
        installed,
        version,
        fetchedAt: entry.fetchedAt ?? fetchedAtMap[entry.provider] ?? snapshot.generatedAt ?? null,
        canUpdate: Boolean(installPayload?.installation?.canUpdate),
        installUrl: sanitizeExternalUrl(installPayload?.installation?.installUrl),
        updateUrl: sanitizeExternalUrl(installPayload?.installation?.updateUrl),
        docsUrl: sanitizeExternalUrl(entry.docsUrl),
        ...(entry.error ? { error: entry.error } : {}),
        models,
        shownModels,
        additionalModels,
      };
    });

    const usageReports: PaseoUsageReportItem[] = (usagePayload.reports ?? []).map((entry) => {
      const report = entry.report;
      const status: PaseoUsageReportItem['status'] =
        report.status === 'available' || report.status === 'error' ? report.status : 'unavailable';
      const windows: PaseoUsageWindow[] = report.status === 'available'
        ? report.windows.map((win) => ({
            id: win.id,
            label: win.label,
            usedPct: win.usedPct ?? null,
            remainingPct: win.remainingPct ?? null,
            resetsAt: win.resetsAt ?? null,
            tone: win.tone,
          }))
        : [];
      const balances: PaseoUsageBalance[] = report.status === 'available'
        ? (report.balances ?? []).map((bal) => ({
            id: bal.id,
            label: bal.label,
            used: bal.used ?? null,
            remaining: bal.remaining ?? null,
            limit: bal.limit ?? null,
            unit: bal.unit,
          }))
        : [];
      const errorMessage = report.status === 'error'
        ? report.error
        : report.status === 'unavailable' && report.problem.kind === 'no_quota'
          ? report.problem.detail
          : null;

      return {
        id: entry.id,
        sourceId: entry.sourceId,
        sourceLabel: entry.sourceLabel || entry.sourceId,
        accountLabel: entry.account?.label?.trim() || null,
        fetchedAt: entry.fetchedAt,
        status,
        planLabel: report.status === 'available' ? report.planLabel ?? null : null,
        windows,
        balances,
        error: errorMessage,
      };
    });

    let defaultProvider: string | null = null;
    for (const provider of providers) {
      if (!provider.enabled || provider.status === 'unavailable' || provider.status === 'error') {
        continue;
      }
      const chosenModel = provider.models.find((model) => model.isDefault) ?? provider.models[0];
      if (chosenModel) {
        defaultProvider = `${provider.id}/${chosenModel.id}`;
        break;
      }
    }

    const result: PaseoDaemonProbeResult = {
      status: 'connected',
      url,
      providers,
      defaultProvider,
      usageReports,
      error: null,
    };
    return Response.json(result);
  } catch (error) {
    const result: PaseoDaemonProbeResult = {
      status: 'connected',
      url,
      providers: [],
      defaultProvider: null,
      usageReports: [],
      error: error instanceof Error ? error.message : String(error),
    };
    return Response.json(result);
  } finally {
    await closeAll().catch(() => {});
  }
}
