import { createPaseoApi } from '@getpaseo/client';
import { DaemonClient } from '@getpaseo/client/internal/daemon-client';

import type {
  PaseoCustomModel,
  PaseoDiscoveredProvider,
  PaseoProviderActionRequest,
  PaseoProviderActionResult,
  PaseoProviderUpdateCheck,
  PaseoSetProviderEnabledOptions,
  PaseoSetProviderEnabledResult,
} from '@/app/_core/ai/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_PASEO_URL = 'ws://127.0.0.1:6767/ws';
const CONNECT_TIMEOUT_MS = 3500;
const ACTION_TIMEOUT_MS = 4500;
const CUSTOM_PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]*$/;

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

const normalizeStatus = (status: unknown): PaseoDiscoveredProvider['status'] => {
  if (status === 'ready' || status === 'loading' || status === 'error' || status === 'unavailable') {
    return status;
  }
  return 'unavailable';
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

const mapAdditionalModels = (rawModels?: PaseoCustomModel[]): PaseoCustomModel[] => {
  if (!Array.isArray(rawModels)) return [];
  return rawModels
    .filter((model) => model && typeof model.id === 'string' && model.id.trim().length > 0)
    .map((model) => ({
      id: model.id.trim(),
      label: typeof model.label === 'string' && model.label.trim() ? model.label.trim() : model.id.trim(),
      ...(typeof model.description === 'string' && model.description.trim()
        ? { description: model.description.trim() }
        : {}),
      ...(model.isDefault === true ? { isDefault: true } : {}),
    }));
};

const fetchSingleProvider = async (
  daemonClient: DaemonClient,
  api: ReturnType<typeof createPaseoApi>,
  providerId: string
): Promise<PaseoDiscoveredProvider | null> => {
  let snapshot = await api.providers.snapshot();
  if (snapshot.entries.some((entry) => entry.provider === providerId && entry.status === 'loading')) {
    try {
      snapshot = await api.providers.waitForReady({ timeoutMs: ACTION_TIMEOUT_MS });
    } catch {
      // Keep snapshot on timeout
    }
  }

  const [daemonConfig, installPayload] = await Promise.all([
    withTimeout(api.config.get().then((res) => res.config).catch(() => null), 2500, null),
    withTimeout(daemonClient.inspectProviderInstallation(providerId).catch(() => null), 2500, null),
  ]);

  const entry = snapshot.entries.find((item) => item.provider === providerId);
  if (!entry) return null;

  const models = (entry.models ?? []).map((model) => ({
    id: model.id,
    label: model.label?.trim() || model.id,
    ...(model.description ? { description: model.description } : {}),
    ...(model.isDefault ? { isDefault: true } : {}),
  }));
  const status = normalizeStatus(entry.status);
  const inspection = installPayload?.installation?.inspection;
  const installed = inspection?.status === 'installed'
    ? true
    : inspection?.status === 'not_installed'
      ? false
      : status === 'ready' || status === 'loading' || models.length > 0;
  const version = inspection?.status === 'installed' && inspection.version?.trim()
    ? inspection.version.trim()
    : null;
  const configEntry = daemonConfig?.providers?.[entry.provider];

  return {
    id: entry.provider,
    label: entry.label?.trim() || entry.provider,
    ...(entry.description ? { description: entry.description } : {}),
    source: entry.source === 'custom' ? 'custom' : 'builtin',
    status,
    enabled: entry.enabled !== false,
    installed,
    version,
    fetchedAt: entry.fetchedAt ?? snapshot.fetchedAt?.[entry.provider] ?? snapshot.generatedAt ?? null,
    canUpdate: Boolean(installPayload?.installation?.canUpdate),
    installUrl: installPayload?.installation?.installUrl ?? null,
    updateUrl: installPayload?.installation?.updateUrl ?? null,
    docsUrl: entry.docsUrl ?? null,
    ...(entry.error ? { error: entry.error } : {}),
    models,
    shownModels: Array.isArray(entry.shownModels)
      ? entry.shownModels
      : Array.isArray(configEntry?.shownModels)
        ? configEntry.shownModels
        : [],
    additionalModels: mapAdditionalModels(configEntry?.additionalModels),
  };
};

export async function POST(request: Request) {
  let rawBody: Record<string, unknown> = {};
  try {
    const parsed: unknown = await request.json();
    if (typeof parsed === 'object' && parsed !== null) {
      rawBody = parsed as Record<string, unknown>;
    }
  } catch {
    rawBody = {};
  }

  const hasAction = typeof rawBody.action === 'string' && rawBody.action.trim().length > 0;
  const providerId = typeof rawBody.providerId === 'string' ? rawBody.providerId.trim() : '';

  if (!providerId) {
    if (hasAction) {
      const invalid: PaseoProviderActionResult = { ok: false, error: 'Provider ID is required' };
      return Response.json(invalid, { status: 400 });
    }
    const invalid: PaseoSetProviderEnabledResult = {
      ok: false,
      providerId: '',
      enabled: Boolean(rawBody.enabled),
      error: 'Provider ID is required',
    };
    return Response.json(invalid, { status: 400 });
  }

  const url = normalizePaseoWsUrl(
    (typeof rawBody.paseoUrl === 'string' ? rawBody.paseoUrl : undefined) ||
      process.env.OPENFMV_PASEO_URL ||
      DEFAULT_PASEO_URL
  );
  const password = typeof rawBody.password === 'string' && rawBody.password.trim()
    ? rawBody.password.trim()
    : undefined;

  const daemonClient = new DaemonClient({
    url,
    clientId: `openfmv-provider-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    clientType: 'cli',
    ...(password ? { password } : {}),
    connectTimeoutMs: CONNECT_TIMEOUT_MS,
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

    if (!hasAction) {
      const legacy = rawBody as Partial<PaseoSetProviderEnabledOptions>;
      const enabled = Boolean(legacy.enabled);
      await api.config.patch({
        providers: {
          [providerId]: { enabled },
        },
      });
      await withTimeout(api.providers.refresh({ providers: [providerId] }).catch(() => null), 2500, null);
      const okResult: PaseoSetProviderEnabledResult = {
        ok: true,
        providerId,
        enabled,
      };
      return Response.json(okResult);
    }

    const actionReq = rawBody as unknown as PaseoProviderActionRequest;

    switch (actionReq.action) {
      case 'check_updates': {
        const payload = await withTimeout(
          daemonClient.checkProviderUpdates(providerId, { refresh: Boolean(actionReq.refresh) }),
          5000,
          null
        );
        let updateCheck: PaseoProviderUpdateCheck;
        if (!payload) {
          updateCheck = { status: 'error', message: 'Update check timed out' };
        } else if (payload.error) {
          updateCheck = { status: 'error', message: payload.error };
        } else if (!payload.updateCheck) {
          updateCheck = { status: 'unknown' };
        } else if (payload.updateCheck.status === 'current') {
          updateCheck = { status: 'current' };
        } else if (payload.updateCheck.status === 'available') {
          updateCheck = {
            status: 'available',
            versions: payload.updateCheck.versions,
            message: payload.updateCheck.message,
          };
        } else if (payload.updateCheck.status === 'error') {
          updateCheck = { status: 'error', message: payload.updateCheck.message };
        } else {
          updateCheck = { status: 'unknown', message: payload.updateCheck.message };
        }
        return Response.json({ ok: true, updateCheck } satisfies PaseoProviderActionResult);
      }

      case 'run_update': {
        const payload = await daemonClient.updateProvider(providerId);
        if (payload.error) {
          return Response.json({ ok: false, error: payload.error } satisfies PaseoProviderActionResult);
        }
        const op = payload.update?.operation;
        const outputLines = (payload.update?.output ?? []).map((item) => item.text).filter(Boolean).join('\n');
        const message = (op && 'message' in op && op.message) ? op.message : outputLines || op?.status || 'Update started';
        if (op?.status === 'failed') {
          return Response.json({ ok: false, updateMessage: message, error: message } satisfies PaseoProviderActionResult);
        }
        return Response.json({ ok: true, updateMessage: message } satisfies PaseoProviderActionResult);
      }

      case 'refresh_models': {
        await withTimeout(api.providers.refresh({ providers: [providerId] }).catch(() => null), 4000, null);
        const provider = await fetchSingleProvider(daemonClient, api, providerId);
        return Response.json({ ok: true, provider } satisfies PaseoProviderActionResult);
      }

      case 'patch_config': {
        const patchEntry: {
          enabled?: boolean;
          shownModels?: string[];
          additionalModels?: Array<PaseoCustomModel & Record<string, unknown>>;
        } = {};
        if (typeof actionReq.enabled === 'boolean') {
          patchEntry.enabled = actionReq.enabled;
        }
        if (Array.isArray(actionReq.shownModels)) {
          patchEntry.shownModels = actionReq.shownModels.filter((id) => typeof id === 'string');
        }
        if (Array.isArray(actionReq.additionalModels)) {
          patchEntry.additionalModels = mapAdditionalModels(actionReq.additionalModels).map((model) => ({
            ...model,
          }));
        }
        await api.config.patch({
          providers: {
            [providerId]: patchEntry,
          },
        });
        await withTimeout(api.providers.refresh({ providers: [providerId] }).catch(() => null), 3000, null);
        const provider = await fetchSingleProvider(daemonClient, api, providerId);
        return Response.json({ ok: true, provider } satisfies PaseoProviderActionResult);
      }

      case 'add_custom_provider': {
        if (!CUSTOM_PROVIDER_ID_PATTERN.test(providerId)) {
          return Response.json(
            { ok: false, error: 'Provider ID must start with a lowercase letter and contain only a-z, 0-9, or -' } satisfies PaseoProviderActionResult,
            { status: 400 }
          );
        }
        const label = actionReq.label.trim();
        const command = Array.isArray(actionReq.command)
          ? actionReq.command.map((part) => part.trim()).filter(Boolean)
          : [];
        if (actionReq.extendsProvider === 'acp' && command.length === 0) {
          return Response.json(
            { ok: false, error: 'Command is required when extending acp' } satisfies PaseoProviderActionResult,
            { status: 400 }
          );
        }
        await api.config.patch({
          providers: {
            [providerId]: {
              label,
              extends: actionReq.extendsProvider,
              ...(command.length > 0 ? { command } : {}),
              enabled: true,
            } as Record<string, unknown>,
          },
        });
        await withTimeout(api.providers.refresh({ providers: [providerId] }).catch(() => null), 3000, null);
        const provider = await fetchSingleProvider(daemonClient, api, providerId);
        return Response.json({ ok: true, provider } satisfies PaseoProviderActionResult);
      }

      case 'remove_custom_provider': {
        await api.config.patch({
          removeProviders: [providerId],
        });
        await withTimeout(api.providers.refresh().catch(() => null), 3000, null);
        return Response.json({ ok: true } satisfies PaseoProviderActionResult);
      }

      case 'diagnostic': {
        const diagPayload = await api.providers.diagnostic(providerId);
        return Response.json({ ok: true, diagnostic: diagPayload.diagnostic } satisfies PaseoProviderActionResult);
      }

      default:
        return Response.json({ ok: false, error: 'Unsupported provider action' } satisfies PaseoProviderActionResult, {
          status: 400,
        });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (hasAction) {
      return Response.json({ ok: false, error: message } satisfies PaseoProviderActionResult, { status: 502 });
    }
    return Response.json(
      {
        ok: false,
        providerId,
        enabled: Boolean(rawBody.enabled),
        error: message,
      } satisfies PaseoSetProviderEnabledResult,
      { status: 502 }
    );
  } finally {
    await closeAll().catch(() => {});
  }
}
