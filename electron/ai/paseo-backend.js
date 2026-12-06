const path = require('path');

const {
  BaseAgentBackend,
  OPENFMV_AI_TOOL_NAMES,
  OPENFMV_UNDERSCORE_TOOL_NAMES,
  assertSandboxDirectory,
  buildOpenFMVSystemPrompt,
  isPathInside,
  normalizeOpenFMVToolName,
} = require('./agent-backend');

const DEFAULT_PASEO_URL = 'ws://127.0.0.1:6767/ws';
const DEFAULT_PASEO_PROVIDER = 'claude/claude-sonnet-4-5';
const DEFAULT_CONNECT_TIMEOUT_MS = 5000;
const DEFAULT_PROBE_TIMEOUT_MS = 3500;
const DEFAULT_WAIT_FOR_READY_TIMEOUT_MS = 4000;
const DEFAULT_INSTALL_INSPECT_TIMEOUT_MS = 2500;

const defaultLoadPaseoClientModule = async () => {
  return import('@getpaseo/client');
};

const defaultLoadPaseoDaemonClientModule = async () => {
  return import('@getpaseo/client/internal/daemon-client');
};

const withTimeout = (promise, timeoutMs, fallbackValue) => {
  let timer = null;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallbackValue), timeoutMs);
    }),
  ]);
};

const mapUsageReports = (rawPayload) => {
  const reports = Array.isArray(rawPayload?.reports) ? rawPayload.reports : [];
  return reports
    .filter((entry) => entry && typeof entry.id === 'string' && typeof entry.sourceId === 'string')
    .map((entry) => {
      const report = entry.report && typeof entry.report === 'object' ? entry.report : { status: 'unavailable' };
      const status = report.status === 'available' || report.status === 'error' ? report.status : 'unavailable';
      const windows = status === 'available' && Array.isArray(report.windows)
        ? report.windows
          .filter((win) => win && typeof win.id === 'string' && typeof win.label === 'string')
          .map((win) => ({
            id: win.id,
            label: win.label,
            ...(typeof win.usedPct === 'number' || win.usedPct === null ? { usedPct: win.usedPct } : {}),
            ...(typeof win.remainingPct === 'number' || win.remainingPct === null ? { remainingPct: win.remainingPct } : {}),
            ...(typeof win.resetsAt === 'string' || win.resetsAt === null ? { resetsAt: win.resetsAt } : {}),
            ...(win.tone === 'default' || win.tone === 'warning' || win.tone === 'danger' || win.tone === 'ok'
              ? { tone: win.tone }
              : {}),
          }))
        : [];
      const balances = status === 'available' && Array.isArray(report.balances)
        ? report.balances
          .filter((bal) => bal && typeof bal.id === 'string' && typeof bal.label === 'string')
          .map((bal) => ({
            id: bal.id,
            label: bal.label,
            ...(typeof bal.used === 'number' || bal.used === null ? { used: bal.used } : {}),
            ...(typeof bal.remaining === 'number' || bal.remaining === null ? { remaining: bal.remaining } : {}),
            ...(typeof bal.limit === 'number' || bal.limit === null ? { limit: bal.limit } : {}),
            unit:
              bal.unit === 'tokens' || bal.unit === 'usd' || bal.unit === 'credits' || bal.unit === 'requests'
                ? bal.unit
                : 'credits',
          }))
        : [];
      const errorMessage = status === 'error'
        ? (typeof report.error === 'string' ? report.error : null)
        : status === 'unavailable' && report.problem && typeof report.problem.detail === 'string'
          ? report.problem.detail
          : null;
      return {
        id: entry.id,
        sourceId: entry.sourceId,
        sourceLabel: typeof entry.sourceLabel === 'string' && entry.sourceLabel.trim()
          ? entry.sourceLabel.trim()
          : entry.sourceId,
        accountLabel: typeof entry.account?.label === 'string' && entry.account.label.trim()
          ? entry.account.label.trim()
          : null,
        fetchedAt: typeof entry.fetchedAt === 'string' ? entry.fetchedAt : new Date().toISOString(),
        status,
        planLabel: status === 'available' && typeof report.planLabel === 'string' && report.planLabel.trim()
          ? report.planLabel.trim()
          : null,
        windows,
        balances,
        error: errorMessage,
      };
    });
};

const normalizePaseoWsUrl = (rawUrl) => {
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

const stripRestrictedDocsUrl = (rawUrl) => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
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

const formatDaemonUnavailableError = (url, cause) => {
  const detail = cause instanceof Error ? cause.message : String(cause || 'Connection failed');
  return new Error(
    `Cannot reach local Agent daemon at ${url}. Ensure the local Agent daemon service is running and reachable. (${detail})`
  );
};

const extractSnapshotEntries = (snapshot) => {
  if (Array.isArray(snapshot?.entries)) return snapshot.entries;
  if (Array.isArray(snapshot?.providers)) return snapshot.providers;
  return [];
};

const normalizeProviderStatus = (status) => {
  if (status === 'ready' || status === 'loading' || status === 'error' || status === 'unavailable') {
    return status;
  }
  return 'unavailable';
};

const mapAdditionalModels = (rawModels) => {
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

const mapSnapshotToDiscoveredProviders = (snapshot, installationsByProvider = new Map(), daemonConfig = null) => {
  const providerConfigs = daemonConfig && typeof daemonConfig.providers === 'object' && daemonConfig.providers !== null
    ? daemonConfig.providers
    : {};
  const snapshotFetchedAtMap = snapshot && typeof snapshot.fetchedAt === 'object' && snapshot.fetchedAt !== null
    ? snapshot.fetchedAt
    : {};
  const generatedAt = typeof snapshot?.generatedAt === 'string' ? snapshot.generatedAt : null;

  return extractSnapshotEntries(snapshot)
    .filter((entry) => entry && typeof entry.provider === 'string' && entry.provider.length > 0)
    .map((entry) => {
      const models = Array.isArray(entry.models)
        ? entry.models
          .filter((model) => model && typeof model.id === 'string' && model.id.length > 0)
          .map((model) => ({
            id: model.id,
            label: typeof model.label === 'string' && model.label.trim() ? model.label.trim() : model.id,
            ...(typeof model.description === 'string' && model.description.trim()
              ? { description: model.description.trim() }
              : {}),
            ...(model.isDefault === true ? { isDefault: true } : {}),
          }))
        : [];
      const status = normalizeProviderStatus(entry.status);
      const installPayload = installationsByProvider.get(entry.provider);
      const inspection = installPayload?.installation?.inspection;
      const installed = inspection?.status === 'installed'
        ? true
        : inspection?.status === 'not_installed'
          ? false
          : status === 'ready' || status === 'loading' || models.length > 0;
      const version = inspection?.status === 'installed' && typeof inspection.version === 'string' && inspection.version.trim()
        ? inspection.version.trim()
        : null;
      const configEntry = providerConfigs[entry.provider];
      const shownModels = Array.isArray(entry.shownModels)
        ? entry.shownModels.filter((id) => typeof id === 'string')
        : Array.isArray(configEntry?.shownModels)
          ? configEntry.shownModels.filter((id) => typeof id === 'string')
          : [];
      const additionalModels = mapAdditionalModels(configEntry?.additionalModels);
      const fetchedAt = typeof entry.fetchedAt === 'string'
        ? entry.fetchedAt
        : typeof snapshotFetchedAtMap[entry.provider] === 'string'
          ? snapshotFetchedAtMap[entry.provider]
          : generatedAt;

      return {
        id: entry.provider,
        label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : entry.provider,
        ...(typeof entry.description === 'string' && entry.description.trim()
          ? { description: entry.description.trim() }
          : {}),
        source: entry.source === 'custom' ? 'custom' : 'builtin',
        status,
        enabled: entry.enabled !== false,
        installed,
        version,
        fetchedAt,
        canUpdate: Boolean(installPayload?.installation?.canUpdate),
        installUrl: stripRestrictedDocsUrl(installPayload?.installation?.installUrl),
        updateUrl: stripRestrictedDocsUrl(installPayload?.installation?.updateUrl),
        docsUrl: stripRestrictedDocsUrl(entry.docsUrl),
        ...(typeof entry.error === 'string' && entry.error.trim() ? { error: entry.error.trim() } : {}),
        models,
        shownModels,
        additionalModels,
      };
    });
};

const isReadyProviderEntry = (entry) => Boolean(
  entry &&
  typeof entry.provider === 'string' &&
  entry.provider.length > 0 &&
  entry.enabled !== false &&
  entry.status !== 'unavailable' &&
  entry.status !== 'error'
);

const getProviderAdditionalModels = (daemonConfig, providerId) => {
  const raw = daemonConfig && typeof daemonConfig.providers === 'object' && daemonConfig.providers !== null
    ? daemonConfig.providers[providerId]?.additionalModels
    : null;
  return mapAdditionalModels(raw);
};

const pickModelIdForProviderEntry = (entry, daemonConfig = null) => {
  const models = Array.isArray(entry?.models) ? entry.models : [];
  const defaultModel = models.find((model) => model?.isDefault && typeof model.id === 'string' && model.id.trim())
    || models.find((model) => typeof model?.id === 'string' && model.id.trim());
  if (defaultModel?.id) {
    return defaultModel.id.trim();
  }
  const additional = getProviderAdditionalModels(daemonConfig, entry?.provider);
  const customDefault = additional.find((model) => model.isDefault) || additional[0];
  return customDefault?.id || null;
};

const pickDefaultProviderFromSnapshot = (snapshot, daemonConfig = null) => {
  const entries = extractSnapshotEntries(snapshot);
  for (const entry of entries) {
    if (!isReadyProviderEntry(entry)) {
      continue;
    }
    const modelId = pickModelIdForProviderEntry(entry, daemonConfig);
    if (entry.provider && modelId) {
      return `${entry.provider}/${modelId}`;
    }
  }
  return null;
};

const classifyConnectFailure = (error) => {
  const reason = error && typeof error === 'object' ? error.reason : null;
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

const fetchProvidersSnapshot = async (client, waitTimeoutMs = DEFAULT_WAIT_FOR_READY_TIMEOUT_MS) => {
  if (!client?.providers || typeof client.providers.snapshot !== 'function') {
    return { entries: [] };
  }
  let snapshot = await client.providers.snapshot();
  const entries = extractSnapshotEntries(snapshot);
  if (
    entries.some((entry) => entry?.status === 'loading') &&
    typeof client.providers.waitForReady === 'function'
  ) {
    try {
      snapshot = await client.providers.waitForReady({ timeoutMs: waitTimeoutMs });
    } catch {
      // Keep initial snapshot if lazy discovery times out
    }
  }
  return snapshot;
};

const createProbeSessionClient = async ({
  url,
  password,
  timeoutMs,
  loadClientModule,
  loadDaemonClientModule,
}) => {
  if (typeof loadClientModule === 'function') {
    const paseoModule = await loadClientModule();
    if (!paseoModule || typeof paseoModule.createPaseoClient !== 'function') {
      throw new Error('@getpaseo/client does not export createPaseoClient');
    }
    const client = paseoModule.createPaseoClient({
      url,
      ...(password ? { password } : {}),
      connectTimeoutMs: timeoutMs,
      reconnect: { enabled: false },
    });
    return {
      connect: () => client.connect(),
      close: () => client.close?.() ?? Promise.resolve(),
      api: client,
      daemonClient: client.daemonClient || null,
    };
  }

  const [paseoModule, daemonModule] = await Promise.all([
    defaultLoadPaseoClientModule(),
    (loadDaemonClientModule || defaultLoadPaseoDaemonClientModule)(),
  ]);

  if (
    daemonModule &&
    typeof daemonModule.DaemonClient === 'function' &&
    paseoModule &&
    typeof paseoModule.createPaseoApi === 'function'
  ) {
    const daemonClient = new daemonModule.DaemonClient({
      url,
      clientId: `openfmv-probe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      clientType: 'cli',
      ...(password ? { password } : {}),
      connectTimeoutMs: timeoutMs,
      reconnect: { enabled: false },
    });
    const api = paseoModule.createPaseoApi(daemonClient);
    return {
      connect: () => daemonClient.connect(),
      close: async () => {
        try {
          await api.dispose?.();
        } finally {
          await daemonClient.close?.();
        }
      },
      api,
      daemonClient,
    };
  }

  const client = paseoModule.createPaseoClient({
    url,
    ...(password ? { password } : {}),
    connectTimeoutMs: timeoutMs,
    reconnect: { enabled: false },
  });
  return {
    connect: () => client.connect(),
    close: () => client.close?.() ?? Promise.resolve(),
    api: client,
    daemonClient: null,
  };
};

const probePaseoDaemon = async (options = {}) => {
  const url = normalizePaseoWsUrl(options?.paseoUrl || process.env.OPENFMV_PASEO_URL || DEFAULT_PASEO_URL);
  const password = typeof options?.password === 'string' && options.password.trim()
    ? options.password.trim()
    : undefined;
  const timeoutMs = typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_PROBE_TIMEOUT_MS;

  let session;
  try {
    session = await createProbeSessionClient({
      url,
      password,
      timeoutMs,
      loadClientModule: options?.loadClientModule,
      loadDaemonClientModule: options?.loadDaemonClientModule,
    });
  } catch (error) {
    return {
      status: 'disconnected',
      url,
      providers: [],
      defaultProvider: null,
      usageReports: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }

  try {
    await session.connect();
  } catch (error) {
    await session.close().catch(() => {});
    const failure = classifyConnectFailure(error);
    return {
      status: failure.status,
      url,
      providers: [],
      defaultProvider: null,
      usageReports: [],
      error: failure.error,
    };
  }

  try {
    const snapshot = await fetchProvidersSnapshot(session.api, DEFAULT_WAIT_FOR_READY_TIMEOUT_MS);
    const entries = extractSnapshotEntries(snapshot);
    const installationsByProvider = new Map();

    const inspectPromise = session.daemonClient && typeof session.daemonClient.inspectProviderInstallation === 'function'
      ? Promise.allSettled(
        entries
          .filter((entry) => entry && typeof entry.provider === 'string')
          .map(async (entry) => {
            const inspected = await withTimeout(
              session.daemonClient.inspectProviderInstallation(entry.provider).catch(() => null),
              DEFAULT_INSTALL_INSPECT_TIMEOUT_MS,
              null
            );
            if (inspected) {
              installationsByProvider.set(entry.provider, inspected);
            }
          })
      )
      : Promise.resolve();

    const usagePromise = session.daemonClient && typeof session.daemonClient.listUsageReports === 'function'
      ? withTimeout(
        session.daemonClient
          .listUsageReports({
            ...(options?.forceRefreshUsage ? { forceRefresh: true } : {}),
            ...(Array.isArray(options?.reportIds) && options.reportIds.length > 0
              ? { reportIds: options.reportIds }
              : {}),
          })
          .catch(() => ({ reports: [] })),
        DEFAULT_WAIT_FOR_READY_TIMEOUT_MS,
        { reports: [] }
      )
      : Promise.resolve({ reports: [] });

    const configPromise = session.api?.config && typeof session.api.config.get === 'function'
      ? withTimeout(
        session.api.config.get().then((res) => res?.config ?? {}).catch(() => ({})),
        DEFAULT_INSTALL_INSPECT_TIMEOUT_MS,
        {}
      )
      : Promise.resolve({});

    const [, rawUsage, daemonConfig] = await Promise.all([inspectPromise, usagePromise, configPromise]);
    const providers = mapSnapshotToDiscoveredProviders(snapshot, installationsByProvider, daemonConfig);
    const defaultProvider = pickDefaultProviderFromSnapshot(snapshot, daemonConfig);
    const usageReports = mapUsageReports(rawUsage);

    return {
      status: 'connected',
      url,
      providers,
      defaultProvider,
      usageReports,
      error: null,
    };
  } catch (error) {
    return {
      status: 'connected',
      url,
      providers: [],
      defaultProvider: null,
      usageReports: [],
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await session.close().catch(() => {});
  }
};

const setPaseoProviderEnabled = async (options = {}) => {
  const providerId = typeof options?.providerId === 'string' ? options.providerId.trim() : '';
  const enabled = Boolean(options?.enabled);
  if (!providerId) {
    return { ok: false, providerId: '', enabled, error: 'Provider ID is required' };
  }

  const url = normalizePaseoWsUrl(options?.paseoUrl || process.env.OPENFMV_PASEO_URL || DEFAULT_PASEO_URL);
  const password = typeof options?.password === 'string' && options.password.trim()
    ? options.password.trim()
    : undefined;
  const timeoutMs = typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_PROBE_TIMEOUT_MS;

  let session;
  try {
    session = await createProbeSessionClient({
      url,
      password,
      timeoutMs,
      loadClientModule: options?.loadClientModule,
      loadDaemonClientModule: options?.loadDaemonClientModule,
    });
    await session.connect();
    await session.api.config.patch({
      providers: {
        [providerId]: { enabled },
      },
    });
    if (session.api.providers && typeof session.api.providers.refresh === 'function') {
      await withTimeout(
        session.api.providers.refresh({ providers: [providerId] }).catch(() => null),
        2500,
        null
      );
    }
    return { ok: true, providerId, enabled };
  } catch (error) {
    return {
      ok: false,
      providerId,
      enabled,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await session?.close().catch(() => {});
  }
};

const CUSTOM_PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]*$/;

const fetchSingleDiscoveredProvider = async (session, providerId) => {
  const [snapshot, daemonConfig, inspected] = await Promise.all([
    fetchProvidersSnapshot(session.api, DEFAULT_WAIT_FOR_READY_TIMEOUT_MS),
    session.api?.config && typeof session.api.config.get === 'function'
      ? withTimeout(
        session.api.config.get().then((res) => res?.config ?? {}).catch(() => ({})),
        DEFAULT_INSTALL_INSPECT_TIMEOUT_MS,
        {}
      )
      : Promise.resolve({}),
    session.daemonClient && typeof session.daemonClient.inspectProviderInstallation === 'function'
      ? withTimeout(
        session.daemonClient.inspectProviderInstallation(providerId).catch(() => null),
        DEFAULT_INSTALL_INSPECT_TIMEOUT_MS,
        null
      )
      : Promise.resolve(null),
  ]);
  const installationsByProvider = new Map();
  if (inspected) {
    installationsByProvider.set(providerId, inspected);
  }
  const providers = mapSnapshotToDiscoveredProviders(snapshot, installationsByProvider, daemonConfig);
  return providers.find((item) => item.id === providerId) || null;
};

const normalizeUpdateCheckResult = (payload) => {
  if (!payload || typeof payload !== 'object') {
    return { status: 'unknown', message: 'No update information available' };
  }
  if (typeof payload.error === 'string' && payload.error.trim()) {
    return { status: 'error', message: payload.error.trim() };
  }
  const check = payload.updateCheck;
  if (!check || typeof check !== 'object') {
    return { status: 'unknown' };
  }
  if (check.status === 'current') {
    return { status: 'current' };
  }
  if (check.status === 'available') {
    return {
      status: 'available',
      ...(Array.isArray(check.versions) ? { versions: check.versions.filter((v) => typeof v === 'string') } : {}),
      ...(typeof check.message === 'string' && check.message.trim() ? { message: check.message.trim() } : {}),
    };
  }
  if (check.status === 'error') {
    return {
      status: 'error',
      message: typeof check.message === 'string' && check.message.trim() ? check.message.trim() : 'Update check failed',
    };
  }
  return {
    status: 'unknown',
    ...(typeof check.message === 'string' && check.message.trim() ? { message: check.message.trim() } : {}),
  };
};

const runPaseoProviderAction = async (options = {}) => {
  const action = typeof options?.action === 'string' ? options.action.trim() : '';
  const providerId = typeof options?.providerId === 'string' ? options.providerId.trim() : '';
  if (!action || !providerId) {
    return { ok: false, error: 'Action and providerId are required' };
  }

  const url = normalizePaseoWsUrl(options?.paseoUrl || process.env.OPENFMV_PASEO_URL || DEFAULT_PASEO_URL);
  const password = typeof options?.password === 'string' && options.password.trim()
    ? options.password.trim()
    : undefined;
  const timeoutMs = typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_PROBE_TIMEOUT_MS;

  let session;
  try {
    session = await createProbeSessionClient({
      url,
      password,
      timeoutMs,
      loadClientModule: options?.loadClientModule,
      loadDaemonClientModule: options?.loadDaemonClientModule,
    });
    await session.connect();

    switch (action) {
      case 'check_updates': {
        const fn = session.daemonClient?.checkProviderUpdates || session.api?.checkProviderUpdates;
        if (typeof fn !== 'function') {
          return {
            ok: true,
            updateCheck: { status: 'unknown', message: 'Update checking is not supported by this daemon' },
          };
        }
        const payload = await withTimeout(
          fn.call(session.daemonClient || session.api, providerId, { refresh: Boolean(options.refresh) }),
          5000,
          { error: 'Update check timed out' }
        );
        return {
          ok: true,
          updateCheck: normalizeUpdateCheckResult(payload),
        };
      }

      case 'run_update': {
        const fn = session.daemonClient?.updateProvider || session.api?.updateProvider;
        if (typeof fn !== 'function') {
          return { ok: false, error: 'Provider updates are not supported by this daemon' };
        }
        const payload = await fn.call(session.daemonClient || session.api, providerId);
        if (payload?.error) {
          return { ok: false, error: String(payload.error) };
        }
        const op = payload?.update?.operation;
        const outputLines = Array.isArray(payload?.update?.output)
          ? payload.update.output.map((item) => item?.text).filter(Boolean).join('\n')
          : '';
        const message = op?.message || outputLines || op?.status || 'Update started';
        if (op?.status === 'failed') {
          return { ok: false, updateMessage: message, error: message };
        }
        return { ok: true, updateMessage: message };
      }

      case 'refresh_models': {
        if (session.api?.providers && typeof session.api.providers.refresh === 'function') {
          await withTimeout(
            session.api.providers.refresh({ providers: [providerId] }).catch(() => null),
            4000,
            null
          );
        }
        const provider = await fetchSingleDiscoveredProvider(session, providerId);
        return { ok: true, provider };
      }

      case 'patch_config': {
        const providerPatch = {};
        if (typeof options.enabled === 'boolean') {
          providerPatch.enabled = options.enabled;
        }
        if (Array.isArray(options.shownModels)) {
          providerPatch.shownModels = options.shownModels.filter((id) => typeof id === 'string');
        }
        if (Array.isArray(options.additionalModels)) {
          providerPatch.additionalModels = mapAdditionalModels(options.additionalModels);
        }
        await session.api.config.patch({
          providers: {
            [providerId]: providerPatch,
          },
        });
        if (session.api?.providers && typeof session.api.providers.refresh === 'function') {
          await withTimeout(
            session.api.providers.refresh({ providers: [providerId] }).catch(() => null),
            3000,
            null
          );
        }
        const provider = await fetchSingleDiscoveredProvider(session, providerId);
        return { ok: true, provider };
      }

      case 'add_custom_provider': {
        if (!CUSTOM_PROVIDER_ID_PATTERN.test(providerId)) {
          return { ok: false, error: 'Provider ID must start with a lowercase letter and contain only a-z, 0-9, or -' };
        }
        const label = typeof options.label === 'string' ? options.label.trim() : '';
        const extendsProvider = typeof options.extendsProvider === 'string' ? options.extendsProvider.trim() : '';
        const command = Array.isArray(options.command)
          ? options.command.map((part) => String(part).trim()).filter(Boolean)
          : [];
        if (!label || !extendsProvider) {
          return { ok: false, error: 'Label and base provider are required' };
        }
        if (extendsProvider === 'acp' && command.length === 0) {
          return { ok: false, error: 'Command is required when extending acp' };
        }
        await session.api.config.patch({
          providers: {
            [providerId]: {
              label,
              extends: extendsProvider,
              ...(command.length > 0 ? { command } : {}),
              enabled: true,
            },
          },
        });
        if (session.api?.providers && typeof session.api.providers.refresh === 'function') {
          await withTimeout(
            session.api.providers.refresh({ providers: [providerId] }).catch(() => null),
            3000,
            null
          );
        }
        const provider = await fetchSingleDiscoveredProvider(session, providerId);
        return { ok: true, provider };
      }

      case 'remove_custom_provider': {
        await session.api.config.patch({
          removeProviders: [providerId],
        });
        if (session.api?.providers && typeof session.api.providers.refresh === 'function') {
          await withTimeout(
            session.api.providers.refresh().catch(() => null),
            3000,
            null
          );
        }
        return { ok: true };
      }

      case 'diagnostic': {
        let diagPayload = null;
        if (session.api?.providers && typeof session.api.providers.diagnostic === 'function') {
          diagPayload = await session.api.providers.diagnostic(providerId);
        } else if (session.daemonClient && typeof session.daemonClient.getProviderDiagnostic === 'function') {
          diagPayload = await session.daemonClient.getProviderDiagnostic(providerId);
        }
        const diagnosticText = typeof diagPayload?.diagnostic === 'string' ? diagPayload.diagnostic : '';
        return { ok: true, diagnostic: diagnosticText };
      }

      default:
        return { ok: false, error: `Unsupported provider action: ${action}` };
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await session?.close().catch(() => {});
  }
};

const isPlainRecord = (value) => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const extractToolCallDetails = (item) => {
  const detail = isPlainRecord(item?.detail) ? item.detail : null;
  const detailType = typeof detail?.type === 'string' ? detail.type : undefined;
  let displayToolName = normalizeOpenFMVToolName(item.name) || item.name || 'Tool';
  let summary;
  let args;
  let result;

  if (detail) {
    switch (detail.type) {
      case 'unknown':
        if (isPlainRecord(detail.input)) {
          args = detail.input;
        } else if (detail.input !== undefined) {
          args = { input: detail.input };
        }
        if (detail.output !== undefined) {
          result = detail.output;
        }
        break;

      case 'sub_agent':
        displayToolName = typeof detail.subAgentType === 'string' && detail.subAgentType.trim()
          ? detail.subAgentType.trim()
          : (displayToolName || 'Sub-agent');
        if (typeof detail.description === 'string' && detail.description.trim()) {
          summary = detail.description.trim();
          args = { description: summary };
        }
        if (typeof detail.log === 'string' && detail.log.trim()) {
          result = detail.log;
        } else if (Array.isArray(detail.actions) && detail.actions.length > 0) {
          result = detail.actions;
        }
        break;

      case 'shell':
        if (typeof detail.command === 'string' && detail.command.trim()) {
          summary = detail.command.trim();
          args = {
            command: summary,
            ...(typeof detail.cwd === 'string' && detail.cwd.trim() ? { cwd: detail.cwd.trim() } : {}),
          };
        }
        if (detail.output !== undefined || detail.exitCode !== undefined) {
          result = {
            ...(detail.output !== undefined ? { output: detail.output } : {}),
            ...(detail.exitCode !== undefined ? { exitCode: detail.exitCode } : {}),
          };
        }
        break;

      case 'read':
      case 'edit':
      case 'write':
        if (typeof detail.filePath === 'string' && detail.filePath.trim()) {
          summary = detail.filePath.trim();
          args = { filePath: summary };
        }
        break;

      case 'search':
        if (typeof detail.query === 'string' && detail.query.trim()) {
          summary = detail.query.trim();
          args = { query: summary };
        }
        break;

      case 'fetch':
        if (typeof detail.url === 'string' && detail.url.trim()) {
          summary = detail.url.trim();
          args = { url: summary };
        }
        if (detail.result !== undefined) {
          result = detail.result;
        }
        break;

      case 'plan':
        if (typeof detail.text === 'string' && detail.text.trim()) {
          summary = detail.text.trim();
          result = { plan: detail.text };
        }
        break;

      case 'plain_text':
        if (typeof detail.label === 'string' && detail.label.trim()) {
          summary = detail.label.trim();
        }
        if (typeof detail.text === 'string' && detail.text.trim()) {
          result = detail.text;
        }
        break;

      default:
        break;
    }
  }

  return {
    displayToolName,
    detailType,
    summary,
    args,
    result,
  };
};

const normalizeFsPathForMatch = (rawPath) => {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return '';
  const trimmed = rawPath.trim();
  const collapsed = trimmed.startsWith('\\\\')
    ? `\\\\${trimmed.slice(2).replace(/[\\/]+/g, path.sep)}`
    : trimmed.replace(/[\\/]+/g, path.sep);
  return path.resolve(collapsed);
};

const isSameOrInsidePath = (parentDir, candidatePath) => {
  if (!parentDir || !candidatePath) return false;
  const resolvedParent = normalizeFsPathForMatch(parentDir);
  const resolvedCandidate = normalizeFsPathForMatch(candidatePath);
  const normalize = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
  if (normalize(resolvedParent) === normalize(resolvedCandidate)) {
    return true;
  }
  return isPathInside(resolvedParent, resolvedCandidate);
};

const isPathInForbiddenList = (candidatePath, forbiddenPaths = []) => {
  if (!candidatePath || !Array.isArray(forbiddenPaths) || forbiddenPaths.length === 0) {
    return false;
  }
  return forbiddenPaths.some((forbidden) => isSameOrInsidePath(forbidden, candidatePath));
};

const looksLikeAbsolutePath = (token) => (
  typeof token === 'string' && (/^[a-zA-Z]:[\\/]/.test(token) || token.startsWith('/') || token.startsWith('\\\\'))
);

const hasPathTraversal = (value) => (
  typeof value === 'string' && /(?:^|[=:\\/])\.\.(?:$|[\\/])/.test(value)
);

// Uses Windows CommandLineToArgvW backslash rules inside double quotes so Windows paths keep literal backslashes while \" unescapes to ".
const readDoubleQuotedSegment = (source, startIndex, options = {}) => {
  let token = '';
  let i = startIndex + 1;
  while (i < source.length) {
    const ch = source[i];
    if (options.rejectInterpolation) {
      if (ch === '`') return null;
      if (ch === '$' && source[i + 1] === '(') return null;
    }
    if (ch === '\\') {
      let bsCount = 0;
      while (i + bsCount < source.length && source[i + bsCount] === '\\') {
        bsCount += 1;
      }
      if (source[i + bsCount] === '"') {
        token += '\\'.repeat(Math.floor(bsCount / 2));
        if (bsCount % 2 === 1) {
          token += '"';
          i += bsCount + 1;
          continue;
        }
        return { text: token, endIndex: i + bsCount };
      }
      token += '\\'.repeat(bsCount);
      i += bsCount;
      continue;
    }
    if (ch === '"') {
      return { text: token, endIndex: i };
    }
    token += ch;
    i += 1;
  }
  return null;
};

const tokenizeTopLevelArgv = (command) => {
  if (typeof command !== 'string') return null;
  const trimmed = command.trim();
  if (!trimmed) return null;
  const tokens = [];
  let current = '';
  let hasToken = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "'") {
      const closeIdx = trimmed.indexOf("'", i + 1);
      if (closeIdx < 0) return null;
      current += trimmed.slice(i + 1, closeIdx);
      hasToken = true;
      i = closeIdx;
      continue;
    }
    if (ch === '"') {
      const parsed = readDoubleQuotedSegment(trimmed, i, { rejectInterpolation: false });
      if (!parsed) return null;
      current += parsed.text;
      hasToken = true;
      i = parsed.endIndex;
      continue;
    }
    if (
      ch === ';' || ch === '|' || ch === '&' || ch === '>' || ch === '<' ||
      ch === '`' || ch === '\r' || ch === '\n' || (ch === '$' && trimmed[i + 1] === '(')
    ) {
      return null;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }

  if (hasToken) tokens.push(current);
  return tokens.length > 0 ? tokens : null;
};

const getExecutableBaseName = (token) => {
  if (typeof token !== 'string' || !token.trim()) return '';
  const normalized = token.trim().replace(/\\/g, '/');
  const base = normalized.split('/').pop() || '';
  return base.toLowerCase().replace(/\.exe$/, '');
};

const POWERSHELL_SAFE_ZERO_ARG_FLAGS = new Set([
  '-nologo',
  '-noprofile',
  '-nop',
  '-noninteractive',
  '-noni',
  '-sta',
  '-mta',
]);

const POWERSHELL_SAFE_EXEC_POLICIES = new Set([
  'bypass',
  'unrestricted',
  'remotesigned',
  'default',
]);

const unwrapShellWrapperArgv = (tokens) => {
  if (!Array.isArray(tokens) || tokens.length < 3) return null;
  const exe = getExecutableBaseName(tokens[0]);

  if (exe === 'powershell' || exe === 'pwsh') {
    let idx = 1;
    while (idx < tokens.length) {
      const lower = String(tokens[idx] || '').toLowerCase();
      if (POWERSHELL_SAFE_ZERO_ARG_FLAGS.has(lower)) {
        idx += 1;
        continue;
      }
      if (lower === '-executionpolicy' || lower === '-ep') {
        const policy = String(tokens[idx + 1] || '').toLowerCase();
        if (!POWERSHELL_SAFE_EXEC_POLICIES.has(policy)) return null;
        idx += 2;
        continue;
      }
      if (lower === '-inputformat' || lower === '-outputformat') {
        const format = String(tokens[idx + 1] || '').toLowerCase();
        if (format !== 'text') return null;
        idx += 2;
        continue;
      }
      if (lower === '-command' || lower === '-c') {
        if (idx + 2 !== tokens.length) return null;
        return String(tokens[idx + 1] || '').trim() || null;
      }
      return null;
    }
    return null;
  }

  if (exe === 'cmd') {
    let idx = 1;
    while (idx < tokens.length) {
      const lower = String(tokens[idx] || '').toLowerCase();
      if (lower === '/d' || lower === '/s' || lower === '/q') {
        idx += 1;
        continue;
      }
      if (lower === '/c') {
        if (idx + 2 !== tokens.length) return null;
        let inner = String(tokens[idx + 1] || '').trim();
        if (inner.length >= 2 && inner.startsWith('"') && inner.endsWith('"')) {
          const unwrappedQuote = readDoubleQuotedSegment(inner, 0, { rejectInterpolation: false });
          if (unwrappedQuote && unwrappedQuote.endIndex === inner.length - 1) {
            inner = unwrappedQuote.text.trim();
          }
        }
        return inner || null;
      }
      return null;
    }
    return null;
  }

  if (exe === 'bash' || exe === 'sh' || exe === 'zsh') {
    let idx = 1;
    while (idx < tokens.length) {
      const lower = String(tokens[idx] || '').toLowerCase();
      if (lower === '-l' || lower === '--login' || lower === '--noprofile' || lower === '--norc') {
        idx += 1;
        continue;
      }
      if (lower === '-c' || lower === '-lc' || lower === '-cl') {
        if (idx + 2 !== tokens.length) return null;
        return String(tokens[idx + 1] || '').trim() || null;
      }
      return null;
    }
    return null;
  }

  return null;
};

const unwrapShellWrapperCommand = (rawCommand) => {
  let current = rawCommand.trim();
  let shell = '';
  for (let depth = 0; depth < 2; depth += 1) {
    const tokens = tokenizeTopLevelArgv(current);
    if (!tokens) break;
    const inner = unwrapShellWrapperArgv(tokens);
    if (!inner) break;
    shell = getExecutableBaseName(tokens[0]);
    current = inner;
  }
  return { command: current, shell };
};

const parseShellCommandSegments = (command) => {
  if (typeof command !== 'string') return null;
  const trimmed = command.trim();
  if (!trimmed) return null;

  const segments = [];
  let currentTokens = [];
  let currentToken = '';
  let hasToken = false;
  let currentPipedOutNull = false;

  const pushToken = () => {
    if (hasToken) {
      currentTokens.push(currentToken);
      currentToken = '';
      hasToken = false;
    }
  };
  const pushSegment = () => {
    pushToken();
    if (currentTokens.length > 0) {
      segments.push({ tokens: currentTokens, pipedOutNull: currentPipedOutNull });
      currentTokens = [];
      currentPipedOutNull = false;
    } else if (currentPipedOutNull) {
      currentPipedOutNull = false;
    }
  };

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    const next = trimmed[i + 1] || '';

    if (ch === "'") {
      const closeIdx = trimmed.indexOf("'", i + 1);
      if (closeIdx < 0) return null;
      currentToken += trimmed.slice(i + 1, closeIdx);
      hasToken = true;
      i = closeIdx;
      continue;
    }

    if (ch === '"') {
      const parsed = readDoubleQuotedSegment(trimmed, i, { rejectInterpolation: true });
      if (!parsed) return null;
      currentToken += parsed.text;
      hasToken = true;
      i = parsed.endIndex;
      continue;
    }

    if (
      !hasToken &&
      trimmed.slice(i, i + 4) === '2>&1' &&
      (!trimmed[i + 4] || /[\s;\r\n&|]/.test(trimmed[i + 4]))
    ) {
      i += 3;
      continue;
    }

    if (ch === '|') {
      const restMatch = /^\s*out-null(?=\s*(?:$|[;\r\n]|&&))/i.exec(trimmed.slice(i + 1));
      if (!restMatch) return null;
      pushToken();
      if (currentTokens.length === 0) return null;
      currentPipedOutNull = true;
      i += restMatch[0].length;
      continue;
    }

    if (ch === '`' || ch === '>' || ch === '<') {
      return null;
    }
    if (ch === '$' && next === '(') {
      return null;
    }
    if (ch === ';' || ch === '\r' || ch === '\n') {
      pushSegment();
      continue;
    }
    if (ch === '&' && next === '&') {
      pushSegment();
      i += 1;
      continue;
    }
    if (ch === '&') {
      if (currentTokens.length === 0 && !hasToken) {
        currentTokens.push('&');
        continue;
      }
      return null;
    }
    if (/\s/.test(ch)) {
      pushToken();
      continue;
    }
    currentToken += ch;
    hasToken = true;
  }

  pushSegment();
  return segments.length > 0 ? segments : null;
};

const normalizeCommandToken = (value) => (
  process.platform === 'win32' ? String(value || '').trim().toLowerCase() : String(value || '').trim()
);

const UTF8_ENCODING_STATEMENT_PATTERN =
  /^(?:\$OutputEncoding\s*=\s*)?\[(?:System\.)?Console\]::(?:Output|Input)Encoding\s*=\s*(?:\[(?:System\.)?Text\.Encoding\]::UTF8|\[(?:System\.)?Text\.UTF8Encoding\]::new\(\$(?:false|true)\))$/i;

const SAFE_PS_ENV_NAME_PATTERN = /^\$env:(?:JIMENG_NOVEL_[A-Z0-9_]+|METRICS_LOG_LEVEL)$/i;
const SAFE_PS_ENV_ASSIGN_PATTERN = /^\$env:(?:JIMENG_NOVEL_[A-Z0-9_]+|METRICS_LOG_LEVEL)=/i;

const isSafeAbsolutePathForCli = (candidatePath, sandboxCwd, allowedReadRoots, forbiddenPaths) => (
  !isPathInForbiddenList(candidatePath, forbiddenPaths) &&
  (
    isSameOrInsidePath(sandboxCwd, candidatePath) ||
    allowedReadRoots.some((root) => isSameOrInsidePath(root, candidatePath))
  )
);

const isSafeGetContentArgs = (args, baseCwd, sandboxCwd, allowedReadRoots, forbiddenPaths) => {
  const targetPaths = [];
  for (let idx = 0; idx < args.length; idx += 1) {
    const arg = args[idx];
    const lower = arg.toLowerCase();
    if (lower === '-raw') continue;
    if (lower === '-encoding') {
      const enc = args[idx + 1];
      if (!enc || !/^[a-z0-9_-]+$/i.test(enc)) return false;
      idx += 1;
      continue;
    }
    if (lower === '-totalcount' || lower === '-head' || lower === '-tail') {
      const count = args[idx + 1];
      if (!count || !/^\d+$/.test(count)) return false;
      idx += 1;
      continue;
    }
    if (lower === '-path' || lower === '-literalpath') {
      const target = args[idx + 1];
      if (!target) return false;
      targetPaths.push(target);
      idx += 1;
      continue;
    }
    if (arg.startsWith('-')) return false;
    targetPaths.push(arg);
  }
  if (targetPaths.length === 0) return false;
  return targetPaths.every((target) => {
    if (hasPathTraversal(target)) return false;
    const resolved = looksLikeAbsolutePath(target)
      ? normalizeFsPathForMatch(target)
      : path.resolve(baseCwd || sandboxCwd, target);
    return isSafeAbsolutePathForCli(resolved, sandboxCwd, allowedReadRoots, forbiddenPaths);
  });
};

const isSafeCliSkillShellCommand = (command, cwd, options = {}) => {
  const sandboxCwd = options?.sandboxCwd;
  const enabledCliSkills = Array.isArray(options?.enabledCliSkills) ? options.enabledCliSkills : [];
  const forbiddenPaths = Array.isArray(options?.forbiddenPaths) ? options.forbiddenPaths : [];

  if (!sandboxCwd || enabledCliSkills.length === 0 || typeof command !== 'string') {
    return false;
  }
  if (cwd && !isSameOrInsidePath(sandboxCwd, cwd)) {
    return false;
  }

  const { command: unwrappedCommand, shell } = unwrapShellWrapperCommand(command);
  if (!unwrappedCommand) return false;
  const isDirectoryCommand = (token) => {
    const name = normalizeCommandToken(token);
    return name === 'mkdir' || name === 'new-item' ||
      ((shell === 'powershell' || shell === 'pwsh') && name.toLowerCase() === 'new-item');
  };

  const normalizedCommandTexts = [
    command.toLowerCase().replace(/[\\/]+/g, '/'),
    unwrappedCommand.toLowerCase().replace(/[\\/]+/g, '/'),
  ];
  for (const forbidden of forbiddenPaths) {
    if (!forbidden) continue;
    const normalizedForbidden = normalizeFsPathForMatch(forbidden).toLowerCase().replace(/[\\/]+/g, '/');
    if (normalizedCommandTexts.some((text) => text.includes(normalizedForbidden))) {
      return false;
    }
  }

  const segments = parseShellCommandSegments(unwrappedCommand);
  if (!segments) return false;

  const allowedBinaryTokens = new Set();
  const allowedSkillDirs = [];
  const allowedReadRoots = [];
  for (const skill of enabledCliSkills) {
    if (!skill || typeof skill !== 'object') continue;
    if (typeof skill.commandName === 'string' && skill.commandName.trim()) {
      const base = skill.commandName.trim();
      allowedBinaryTokens.add(normalizeCommandToken(base));
      allowedBinaryTokens.add(normalizeCommandToken(`${base}.exe`));
    }
    if (typeof skill.binaryPath === 'string' && skill.binaryPath.trim()) {
      const resolvedBin = normalizeFsPathForMatch(skill.binaryPath.trim());
      allowedBinaryTokens.add(normalizeCommandToken(resolvedBin));
      allowedBinaryTokens.add(normalizeCommandToken(resolvedBin.replace(/\\/g, '/')));
      allowedBinaryTokens.add(normalizeCommandToken(path.basename(resolvedBin)));
    }
    if (typeof skill.skillDir === 'string' && skill.skillDir.trim()) {
      const resolvedSkillDir = normalizeFsPathForMatch(skill.skillDir.trim());
      allowedSkillDirs.push(resolvedSkillDir);
      allowedReadRoots.push(resolvedSkillDir);
    }
    if (typeof skill.releaseDir === 'string' && skill.releaseDir.trim()) {
      allowedReadRoots.push(normalizeFsPathForMatch(skill.releaseDir.trim()));
    }
  }

  if (allowedBinaryTokens.size === 0) return false;

  for (const segment of segments) {
    const rawSegment = segment.tokens;
    const pipedOutNull = segment.pipedOutNull;
    const joinedSegment = rawSegment.join(' ').trim();

    if (!pipedOutNull && UTF8_ENCODING_STATEMENT_PATTERN.test(joinedSegment)) {
      continue;
    }

    if (
      !pipedOutNull &&
      (
        (rawSegment.length === 1 && /^\$erroractionpreference=(?:stop|continue|silentlycontinue)$/i.test(rawSegment[0])) ||
        (
          rawSegment.length === 3 &&
          rawSegment[0].toLowerCase() === '$erroractionpreference' &&
          rawSegment[1] === '=' &&
          /^(?:stop|continue|silentlycontinue)$/i.test(rawSegment[2])
        )
      )
    ) {
      continue;
    }

    if (
      !pipedOutNull &&
      (
        (rawSegment.length === 1 && SAFE_PS_ENV_ASSIGN_PATTERN.test(rawSegment[0])) ||
        (rawSegment.length === 3 && SAFE_PS_ENV_NAME_PATTERN.test(rawSegment[0]) && rawSegment[1] === '=')
      )
    ) {
      const assignedVal = rawSegment.length === 3
        ? rawSegment[2]
        : rawSegment[0].slice(rawSegment[0].indexOf('=') + 1);
      if (hasPathTraversal(assignedVal)) return false;
      if (
        looksLikeAbsolutePath(assignedVal) &&
        !isSafeAbsolutePathForCli(assignedVal, sandboxCwd, allowedReadRoots, forbiddenPaths)
      ) {
        return false;
      }
      continue;
    }

    let idx = 0;
    while (idx < rawSegment.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawSegment[idx])) {
      const envAssignment = rawSegment[idx];
      if (!/^(?:JIMENG_NOVEL_[A-Z0-9_]+|METRICS_LOG_LEVEL)=/i.test(envAssignment)) {
        return false;
      }
      idx += 1;
    }
    if (
      rawSegment[idx] &&
      rawSegment[idx].toLowerCase() === '$null' &&
      rawSegment[idx + 1] === '=' &&
      rawSegment[idx + 2] &&
      isDirectoryCommand(rawSegment[idx + 2])
    ) {
      idx += 2;
    }
    if (rawSegment[idx] === '&') {
      idx += 1;
    }
    const head = rawSegment[idx];
    if (!head) return false;
    const args = rawSegment.slice(idx + 1);
    const normalizedHead = normalizeCommandToken(head);

    if (normalizedHead === 'chcp' || normalizedHead === 'chcp.com') {
      if (args.length !== 1 || args[0] !== '65001') return false;
      continue;
    }

    if (pipedOutNull && !isDirectoryCommand(head)) {
      return false;
    }

    if (normalizedHead === 'cd' || normalizedHead === 'set-location') {
      const target = args[0];
      if (!target || args.length > 1 || hasPathTraversal(target)) return false;
      if (looksLikeAbsolutePath(target) && !isSameOrInsidePath(sandboxCwd, target)) return false;
      continue;
    }

    if (isDirectoryCommand(head)) {
      for (const arg of args) {
        if (hasPathTraversal(arg)) return false;
        if (looksLikeAbsolutePath(arg) && !isSameOrInsidePath(sandboxCwd, arg)) return false;
      }
      continue;
    }

    if (normalizedHead === 'get-content') {
      if (!isSafeGetContentArgs(args, cwd, sandboxCwd, allowedReadRoots, forbiddenPaths)) {
        return false;
      }
      continue;
    }

    if (normalizedHead === 'where' || normalizedHead === 'where.exe' || normalizedHead === 'which' || normalizedHead === 'get-command') {
      if (args.length !== 1) return false;
      const targetToken = normalizeCommandToken(args[0]);
      if (!allowedBinaryTokens.has(targetToken)) return false;
      continue;
    }

    if (normalizedHead === 'python' || normalizedHead === 'python3' || normalizedHead === 'py') {
      const scriptIdx = args[0] === '-3' ? 1 : 0;
      const scriptPath = args[scriptIdx];
      if (!scriptPath || !scriptPath.toLowerCase().endsWith('.py') || hasPathTraversal(scriptPath)) {
        return false;
      }
      if (!allowedSkillDirs.some((dir) => isSameOrInsidePath(dir, scriptPath))) {
        return false;
      }
      for (const restArg of args.slice(scriptIdx + 1)) {
        if (hasPathTraversal(restArg)) return false;
        if (
          looksLikeAbsolutePath(restArg) &&
          !isSafeAbsolutePathForCli(restArg, sandboxCwd, allowedReadRoots, forbiddenPaths)
        ) {
          return false;
        }
      }
      continue;
    }

    const resolvedHead = looksLikeAbsolutePath(head) ? normalizeFsPathForMatch(head) : '';
    const headMatchesBinary =
      allowedBinaryTokens.has(normalizedHead) ||
      allowedBinaryTokens.has(normalizeCommandToken(head.replace(/[\\/]+/g, '/'))) ||
      (resolvedHead && (
        allowedBinaryTokens.has(normalizeCommandToken(resolvedHead)) ||
        allowedBinaryTokens.has(normalizeCommandToken(resolvedHead.replace(/\\/g, '/')))
      ));
    if (!headMatchesBinary) {
      return false;
    }

    for (let argIdx = 0; argIdx < args.length; argIdx += 1) {
      const arg = args[argIdx];
      if (hasPathTraversal(arg)) return false;

      if (arg === '--out' || arg === '-o' || arg === '--output') {
        const outTarget = args[argIdx + 1];
        if (!outTarget || hasPathTraversal(outTarget)) return false;
        if (
          looksLikeAbsolutePath(outTarget) &&
          (isPathInForbiddenList(outTarget, forbiddenPaths) || !isSameOrInsidePath(sandboxCwd, outTarget))
        ) {
          return false;
        }
        argIdx += 1;
        continue;
      }

      if (arg.startsWith('--out=') || arg.startsWith('--output=')) {
        const outTarget = arg.slice(arg.indexOf('=') + 1);
        if (!outTarget || hasPathTraversal(outTarget)) return false;
        if (
          looksLikeAbsolutePath(outTarget) &&
          (isPathInForbiddenList(outTarget, forbiddenPaths) || !isSameOrInsidePath(sandboxCwd, outTarget))
        ) {
          return false;
        }
        continue;
      }

      const filePrefixMatch = /^(?:[^=]+=)?file:(.+)$/i.exec(arg);
      if (filePrefixMatch && filePrefixMatch[1]) {
        const refPath = filePrefixMatch[1];
        if (hasPathTraversal(refPath)) return false;
        if (
          looksLikeAbsolutePath(refPath) &&
          !isSafeAbsolutePathForCli(refPath, sandboxCwd, allowedReadRoots, forbiddenPaths)
        ) {
          return false;
        }
        continue;
      }

      const eqIndex = arg.indexOf('=');
      if (eqIndex > 0) {
        const rhs = arg.slice(eqIndex + 1);
        if (
          looksLikeAbsolutePath(rhs) &&
          !isSafeAbsolutePathForCli(rhs, sandboxCwd, allowedReadRoots, forbiddenPaths)
        ) {
          return false;
        }
      }

      if (looksLikeAbsolutePath(arg)) {
        if (!isSafeAbsolutePathForCli(arg, sandboxCwd, allowedReadRoots, forbiddenPaths)) {
          return false;
        }
      }
    }
  }

  return true;
};

const SHELL_TOOL_NAME_PATTERN =
  /^(?:bash|sh|zsh|powershell|pwsh|cmd|shell|exec_command|shell_command|command_execution|run_command|execute_command|terminal)$/i;

const quoteArgForCommandLine = (part) => {
  if (!/[\s"'&;|<>]/.test(part)) return part;
  return `"${part.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
};

const extractShellPermissionCommand = (request) => {
  if (!request || typeof request !== 'object') return null;
  const detailCwd = typeof request.detail?.cwd === 'string' ? request.detail.cwd : undefined;
  const inputCwd =
    (typeof request.input?.cwd === 'string' && request.input.cwd) ||
    (typeof request.input?.workdir === 'string' && request.input.workdir) ||
    detailCwd;

  if (request.detail?.type === 'shell' && typeof request.detail.command === 'string') {
    return { command: request.detail.command, cwd: inputCwd };
  }

  const rawName = typeof request.name === 'string' ? request.name.trim() : '';
  if (!SHELL_TOOL_NAME_PATTERN.test(rawName) || !request.input || typeof request.input !== 'object') {
    return null;
  }

  if (typeof request.input.command === 'string') {
    return { command: request.input.command, cwd: inputCwd };
  }

  if (Array.isArray(request.input.command) && request.input.command.length > 0) {
    const argv = request.input.command.filter((part) => typeof part === 'string');
    if (argv.length !== request.input.command.length) return null;
    const unwrapped = unwrapShellWrapperArgv(argv);
    if (unwrapped) {
      return { command: unwrapped, cwd: inputCwd };
    }
    return {
      command: argv.map(quoteArgForCommandLine).join(' '),
      cwd: inputCwd,
    };
  }

  if (typeof request.input.cmd === 'string') {
    return { command: request.input.cmd, cwd: inputCwd };
  }

  return null;
};

class PaseoAgentBackend extends BaseAgentBackend {
  constructor(options = {}) {
    super('paseo');
    this.loadClientModule = options.loadClientModule || defaultLoadPaseoClientModule;
    this.defaultPaseoUrl = options.paseoUrl || process.env.OPENFMV_PASEO_URL || DEFAULT_PASEO_URL;
    this.defaultProvider = options.provider || process.env.OPENFMV_PASEO_PROVIDER || null;
    this.connectTimeoutMs = options.connectTimeoutMs || DEFAULT_CONNECT_TIMEOUT_MS;

    this.client = null;
    this.agentHandle = null;
    this.timelineSubscription = null;
    this.sessionConfig = null;
    this.turnActive = false;
    this.allowedMcpServers = new Set(['openfmv']);
    this.enabledCliSkills = [];
    this.forbiddenPaths = [];
    this.handledPermissionIds = new Set();
  }

  async resolveProvider(client, requestedProvider) {
    const rawCandidate = requestedProvider || this.defaultProvider;
    const candidate = typeof rawCandidate === 'string' ? rawCandidate.trim() : '';

    let snapshot = { entries: [] };
    let daemonConfig = {};
    try {
      snapshot = await fetchProvidersSnapshot(client, DEFAULT_WAIT_FOR_READY_TIMEOUT_MS);
    } catch {
      snapshot = { entries: [] };
    }
    if (client?.config && typeof client.config.get === 'function') {
      daemonConfig = await withTimeout(
        client.config.get().then((res) => res?.config ?? {}).catch(() => ({})),
        DEFAULT_INSTALL_INSPECT_TIMEOUT_MS,
        {}
      );
    }

    const entries = extractSnapshotEntries(snapshot);

    if (candidate && candidate !== 'auto') {
      if (entries.length === 0) {
        if (candidate.includes('/')) {
          return candidate;
        }
      } else if (candidate.includes('/')) {
        const slashIndex = candidate.indexOf('/');
        const providerId = candidate.slice(0, slashIndex).trim();
        const modelId = candidate.slice(slashIndex + 1).trim();
        const entry = entries.find((item) => item && item.provider === providerId);
        if (isReadyProviderEntry(entry)) {
          const discoveredIds = Array.isArray(entry.models)
            ? entry.models.map((m) => m?.id).filter((id) => typeof id === 'string' && id.trim())
            : [];
          const customIds = getProviderAdditionalModels(daemonConfig, providerId).map((m) => m.id);
          const knownIds = [...discoveredIds, ...customIds];
          if (knownIds.length === 0 || (modelId && knownIds.includes(modelId))) {
            return `${providerId}/${modelId}`;
          }
          const fallbackModelId = pickModelIdForProviderEntry(entry, daemonConfig);
          if (fallbackModelId) {
            return `${providerId}/${fallbackModelId}`;
          }
        }
      } else {
        const entry = entries.find((item) => item && item.provider === candidate);
        if (isReadyProviderEntry(entry)) {
          const fallbackModelId = pickModelIdForProviderEntry(entry, daemonConfig);
          if (fallbackModelId) {
            return `${entry.provider}/${fallbackModelId}`;
          }
        }
      }
    }

    const discovered = pickDefaultProviderFromSnapshot(snapshot, daemonConfig);
    if (discovered) {
      return discovered;
    }

    if (entries.length > 0) {
      throw new Error(
        'No enabled Agent provider is ready. Enable an installed provider in Settings -> Core Engine.'
      );
    }

    return DEFAULT_PASEO_PROVIDER;
  }

  isSafePermissionRequest(request) {
    if (!request || typeof request !== 'object') return false;

    const candidateServer =
      (typeof request.metadata?.server === 'string' && request.metadata.server.trim()) ||
      (typeof request.metadata?.serverName === 'string' && request.metadata.serverName.trim()) ||
      (typeof request.input?.server === 'string' && request.input.server.trim()) ||
      null;
    if (candidateServer && this.allowedMcpServers.has(candidateServer)) {
      return true;
    }

    const rawName = typeof request.name === 'string' ? request.name.trim() : '';
    if (rawName) {
      if (normalizeOpenFMVToolName(rawName) !== null) {
        return true;
      }
      const mcpMatch = /^mcp__([^_]+(?:-[^_]+)*)__/i.exec(rawName);
      if (mcpMatch && mcpMatch[1] && this.allowedMcpServers.has(mcpMatch[1])) {
        return true;
      }
      for (const allowedServer of this.allowedMcpServers) {
        if (
          rawName.startsWith(`mcp__${allowedServer}__`) ||
          rawName.startsWith(`${allowedServer}:`) ||
          rawName.startsWith(`${allowedServer}/`)
        ) {
          return true;
        }
      }
    }

    const sandboxCwd = this.sessionConfig?.sandboxCwd;
    if (sandboxCwd && request.detail && typeof request.detail === 'object') {
      if (
        (request.detail.type === 'read' || request.detail.type === 'write' || request.detail.type === 'edit') &&
        typeof request.detail.filePath === 'string' &&
        request.detail.filePath.trim()
      ) {
        const targetPath = request.detail.filePath.trim();
        if (isPathInForbiddenList(targetPath, this.forbiddenPaths)) {
          return false;
        }
        if (isPathInside(sandboxCwd, targetPath)) {
          return true;
        }
        if (request.detail.type === 'read' && this.enabledCliSkills.length > 0) {
          return this.enabledCliSkills.some((skill) => (
            isSameOrInsidePath(skill.skillDir, targetPath) ||
            isSameOrInsidePath(skill.releaseDir, targetPath)
          ));
        }
        return false;
      }

      if (request.detail.type === 'search' && this.enabledCliSkills.length > 0) {
        const searchPath =
          (typeof request.input?.path === 'string' && request.input.path.trim()) ||
          (typeof request.input?.directory === 'string' && request.input.directory.trim()) ||
          null;
        if (!searchPath) return true;
        if (isPathInForbiddenList(searchPath, this.forbiddenPaths)) return false;
        return (
          isSameOrInsidePath(sandboxCwd, searchPath) ||
          this.enabledCliSkills.some((skill) => (
            isSameOrInsidePath(skill.skillDir, searchPath) ||
            isSameOrInsidePath(skill.releaseDir, searchPath)
          ))
        );
      }

      if (request.detail.type === 'shell' && typeof request.detail.command === 'string') {
        const shellPayload = extractShellPermissionCommand(request);
        if (shellPayload) {
          return isSafeCliSkillShellCommand(shellPayload.command, shellPayload.cwd, {
            sandboxCwd,
            enabledCliSkills: this.enabledCliSkills,
            forbiddenPaths: this.forbiddenPaths,
          });
        }
      }
    }

    if (sandboxCwd && this.enabledCliSkills.length > 0) {
      if (
        /^(?:read|read_file|view_file)$/i.test(rawName) &&
        request.input &&
        typeof request.input === 'object'
      ) {
        const inputPath =
          (typeof request.input.file_path === 'string' && request.input.file_path.trim()) ||
          (typeof request.input.filePath === 'string' && request.input.filePath.trim()) ||
          (typeof request.input.path === 'string' && request.input.path.trim()) ||
          '';
        if (inputPath && !isPathInForbiddenList(inputPath, this.forbiddenPaths)) {
          return (
            isPathInside(sandboxCwd, inputPath) ||
            this.enabledCliSkills.some((skill) => (
              isSameOrInsidePath(skill.skillDir, inputPath) ||
              isSameOrInsidePath(skill.releaseDir, inputPath)
            ))
          );
        }
      }

      const shellPayload = extractShellPermissionCommand(request);
      if (shellPayload) {
        return isSafeCliSkillShellCommand(shellPayload.command, shellPayload.cwd, {
          sandboxCwd,
          enabledCliSkills: this.enabledCliSkills,
          forbiddenPaths: this.forbiddenPaths,
        });
      }
    }

    return false;
  }

  async handlePermissionRequest(request) {
    const requestId = request && typeof request.id === 'string' ? request.id : '';
    if (!requestId || !this.agentHandle || typeof this.agentHandle.respondToPermission !== 'function') {
      return false;
    }
    if (this.handledPermissionIds.has(requestId)) {
      return false;
    }
    this.handledPermissionIds.add(requestId);

    const allow = this.isSafePermissionRequest(request);
    const actions = Array.isArray(request.actions) ? request.actions : [];
    const matchedAction = allow
      ? (actions.find((action) => action?.behavior === 'allow' && action?.variant === 'primary') ||
          actions.find((action) => action?.behavior === 'allow'))
      : actions.find((action) => action?.behavior === 'deny');
    const selectedActionId =
      matchedAction && typeof matchedAction.id === 'string' && matchedAction.id.trim()
        ? matchedAction.id.trim()
        : undefined;

    try {
      await this.agentHandle.respondToPermission({
        requestId,
        response: allow
          ? {
              behavior: 'allow',
              ...(selectedActionId ? { selectedActionId } : {}),
            }
          : {
              behavior: 'deny',
              ...(selectedActionId ? { selectedActionId } : {}),
              message: 'Operation outside isolated sandbox is not permitted. Use the openfmv MCP tools to inspect and edit the project.',
            },
      });
      return true;
    } catch {
      return false;
    }
  }

  handleTimelineEvent(streamPayload) {
    const sessionId = this.sessionConfig?.sessionId || this.status.sessionId;
    if (!sessionId || !streamPayload || !streamPayload.event) return;

    const event = streamPayload.event;
    switch (event.type) {
      case 'turn_started':
        this.turnActive = true;
        this.setStatus({ state: 'running', error: null });
        this.emitEvent({
          type: 'turn_started',
          sessionId,
          turnId: event.turnId,
        });
        break;

      case 'turn_completed':
        this.turnActive = false;
        this.setStatus({ state: 'ready', error: null });
        this.emitEvent({
          type: 'turn_completed',
          sessionId,
          turnId: event.turnId,
        });
        break;

      case 'turn_failed':
        this.turnActive = false;
        this.setStatus({ state: 'error', error: event.error || 'AI turn failed' });
        this.emitEvent({
          type: 'turn_failed',
          sessionId,
          turnId: event.turnId,
          error: event.error || 'AI turn failed',
        });
        break;

      case 'turn_canceled':
        this.turnActive = false;
        this.setStatus({ state: 'ready', error: null });
        this.emitEvent({
          type: 'turn_failed',
          sessionId,
          turnId: event.turnId,
          error: event.reason || 'AI turn canceled',
        });
        break;

      case 'timeline': {
        const item = event.item;
        if (!item || typeof item !== 'object') break;
        if (item.type === 'assistant_message' && typeof item.text === 'string') {
          if (item.text.length > 0) {
            this.emitEvent({
              type: 'message_delta',
              sessionId,
              text: item.text,
              messageId: item.messageId,
            });
          }
        } else if (item.type === 'reasoning' && typeof item.text === 'string') {
          if (item.text.length > 0) {
            this.emitEvent({
              type: 'reasoning_delta',
              sessionId,
              text: item.text,
            });
          }
        } else if (item.type === 'tool_call') {
          const isCanceled = item.status === 'canceled';
          const mappedStatus = item.status === 'failed' || isCanceled
            ? 'failed'
            : item.status === 'completed'
              ? 'completed'
              : 'running';
          if (!this.turnActive && mappedStatus === 'running') {
            break;
          }
          const extracted = extractToolCallDetails(item);
          const errorText = item.error
            ? (typeof item.error === 'string'
                ? item.error
                : (isPlainRecord(item.error) && typeof item.error.content === 'string'
                    ? item.error.content
                    : String(item.error)))
            : (isCanceled ? 'Canceled' : undefined);
          this.emitEvent({
            type: 'tool_call',
            sessionId,
            callId: item.callId,
            toolName: extracted.displayToolName,
            status: mappedStatus,
            ...(extracted.summary ? { summary: extracted.summary } : {}),
            ...(extracted.detailType ? { detailType: extracted.detailType } : {}),
            ...(extracted.args ? { args: extracted.args } : {}),
            ...(extracted.result !== undefined ? { result: extracted.result } : {}),
            ...(errorText ? { error: errorText } : {}),
          });
        } else if (item.type === 'error' && typeof item.message === 'string') {
          this.emitEvent({
            type: 'error',
            sessionId,
            error: item.message,
          });
        }
        break;
      }

      case 'permission_requested':
        if (event.request) {
          void this.handlePermissionRequest(event.request);
        }
        break;

      case 'error':
        this.emitEvent({
          type: 'error',
          sessionId,
          error: event.error || 'Agent stream error',
        });
        break;

      default:
        break;
    }
  }

  async createSession(config) {
    assertSandboxDirectory(config?.sandboxCwd);

    // Enforce at most 1 active session at a time
    if (this.agentHandle || this.client) {
      await this.stopSession('replaced');
    }

    const paseoUrl = normalizePaseoWsUrl(config.paseoUrl || this.defaultPaseoUrl);
    const paseoPassword = typeof config.paseoPassword === 'string' && config.paseoPassword.trim()
      ? config.paseoPassword.trim()
      : undefined;
    this.sessionConfig = { ...config, paseoUrl };
    this.setStatus({
      active: false,
      sessionId: config.sessionId,
      state: 'starting',
      projectId: config.projectId,
      mcpUrl: config.mcpUrl,
      sandboxCwd: config.sandboxCwd,
      error: null,
    });

    const paseoModule = await this.loadClientModule();
    if (!paseoModule || typeof paseoModule.createPaseoClient !== 'function') {
      throw new Error('@getpaseo/client does not export createPaseoClient');
    }

    const client = paseoModule.createPaseoClient({
      url: paseoUrl,
      ...(paseoPassword ? { password: paseoPassword } : {}),
      connectTimeoutMs: this.connectTimeoutMs,
      reconnect: { enabled: false },
    });

    try {
      await client.connect();
    } catch (error) {
      await client.close().catch(() => {});
      const friendlyError = formatDaemonUnavailableError(paseoUrl, error);
      this.setStatus({
        active: false,
        sessionId: null,
        state: 'error',
        error: friendlyError.message,
      });
      this.emitEvent({
        type: 'error',
        sessionId: config.sessionId,
        error: friendlyError.message,
      });
      throw friendlyError;
    }

    this.client = client;

    try {
      const provider = await this.resolveProvider(client, config.provider);
      const toolNameFormat = config.toolNameFormat === 'underscore' ? 'underscore' : 'canonical';
      const enabledCliSkills = Array.isArray(config.enabledCliSkills)
        ? config.enabledCliSkills.filter((skill) => skill && typeof skill === 'object')
        : [];
      const forbiddenPaths = Array.isArray(config.forbiddenPaths)
        ? config.forbiddenPaths.filter((entry) => typeof entry === 'string' && entry.trim())
        : [];
      const systemPrompt = config.systemPrompt || buildOpenFMVSystemPrompt(
        config.projectTitle,
        config.enabledMediaServers,
        { toolNameFormat, enabledCliSkills }
      );
      const safeExtraMcpServers = {};
      if (config.extraMcpServers && typeof config.extraMcpServers === 'object') {
        for (const [serverKey, serverConfig] of Object.entries(config.extraMcpServers)) {
          if (serverKey && serverKey !== 'openfmv' && serverConfig && typeof serverConfig === 'object') {
            safeExtraMcpServers[serverKey] = serverConfig;
          }
        }
      }
      this.allowedMcpServers = new Set(['openfmv', ...Object.keys(safeExtraMcpServers)]);
      this.enabledCliSkills = enabledCliSkills;
      this.forbiddenPaths = forbiddenPaths;
      this.handledPermissionIds = new Set();

      const preapprovedTools = toolNameFormat === 'underscore'
        ? OPENFMV_UNDERSCORE_TOOL_NAMES
        : OPENFMV_AI_TOOL_NAMES;

      const handle = await client.agents.create({
        cwd: config.sandboxCwd,
        title: config.projectTitle ? `OpenFMV: ${config.projectTitle}` : 'OpenFMV AI Session',
        config: {
          provider,
          systemPrompt,
          mcpServers: {
            ...safeExtraMcpServers,
            openfmv: {
              type: 'http',
              url: config.mcpUrl,
              headers: {
                Authorization: `Bearer ${config.mcpToken}`,
              },
              alwaysLoad: true,
            },
          },
          toolPolicy: {
            preapproved: preapprovedTools.map((tool) => ({
              kind: 'mcp',
              server: 'openfmv',
              tool,
            })),
          },
        },
      });

      this.agentHandle = handle;

      if (handle.timeline && typeof handle.timeline.subscribe === 'function') {
        const subscription = handle.timeline.subscribe((event) => {
          this.handleTimelineEvent(event);
        });
        this.timelineSubscription = subscription;
        if (subscription && subscription.ready && typeof subscription.ready.then === 'function') {
          await subscription.ready;
        }
      }

      const status = this.setStatus({
        active: true,
        sessionId: config.sessionId,
        state: 'ready',
        projectId: config.projectId,
        provider,
        mcpUrl: config.mcpUrl,
        sandboxCwd: config.sandboxCwd,
        error: null,
      });

      this.emitEvent({
        type: 'session_started',
        sessionId: config.sessionId,
        provider,
      });

      return status;
    } catch (error) {
      await this.stopSession('init_failed');
      const message = error instanceof Error ? error.message : String(error);
      this.setStatus({
        active: false,
        sessionId: null,
        state: 'error',
        error: message,
      });
      throw error;
    }
  }

  async sendMessage(text) {
    if (!this.agentHandle || !this.sessionConfig) {
      throw new Error('No active AI session');
    }
    const prompt = String(text || '').trim();
    if (!prompt) {
      throw new Error('Prompt message cannot be empty');
    }

    const sessionId = this.sessionConfig.sessionId;
    this.turnActive = true;
    this.setStatus({ state: 'running', error: null });
    this.emitEvent({
      type: 'turn_started',
      sessionId,
    });

    try {
      if (typeof this.agentHandle.run === 'function') {
        let result = await this.agentHandle.run(prompt);
        let permissionRoundTrips = 0;
        while (
          this.turnActive &&
          result?.status === 'permission' &&
          permissionRoundTrips < 100 &&
          typeof this.agentHandle.waitForFinish === 'function'
        ) {
          permissionRoundTrips += 1;
          const pendingPermissions = Array.isArray(result.final?.pendingPermissions)
            ? result.final.pendingPermissions
            : [];
          let handledAny = false;
          for (const perm of pendingPermissions) {
            const handled = await this.handlePermissionRequest(perm);
            if (handled) handledAny = true;
          }
          if (!handledAny) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          result = await this.agentHandle.waitForFinish();
        }

        if (result?.status === 'error' || result?.status === 'timeout') {
          throw new Error(
            result.error || (result.status === 'timeout' ? 'AI turn timed out' : 'AI turn failed')
          );
        }

        if (this.turnActive) {
          this.turnActive = false;
          this.setStatus({ state: 'ready', error: null });
          const finalText = typeof result?.finalText === 'string'
            ? result.finalText
            : (typeof result?.lastMessage === 'string' ? result.lastMessage : undefined);
          this.emitEvent({
            type: 'turn_completed',
            sessionId,
            finalText,
          });
        }
        return;
      }

      await this.agentHandle.send(prompt);
    } catch (error) {
      this.turnActive = false;
      const message = error instanceof Error ? error.message : String(error);
      this.setStatus({ state: 'error', error: message });
      this.emitEvent({
        type: 'turn_failed',
        sessionId,
        error: message,
      });
      throw error;
    }
  }

  async stopSession(reason = 'stopped') {
    const previousSessionId = this.sessionConfig?.sessionId || this.status.sessionId;
    const wasTurnActive = this.turnActive;
    const subscription = this.timelineSubscription;
    const handle = this.agentHandle;
    const client = this.client;

    this.timelineSubscription = null;
    this.agentHandle = null;
    this.client = null;
    this.sessionConfig = null;
    this.turnActive = false;
    this.allowedMcpServers = new Set(['openfmv']);
    this.enabledCliSkills = [];
    this.forbiddenPaths = [];
    this.handledPermissionIds = new Set();

    if (wasTurnActive && handle?.id && client?.daemonClient && typeof client.daemonClient.cancelAgent === 'function') {
      await client.daemonClient.cancelAgent(handle.id).catch(() => {});
    }

    if (subscription) {
      try {
        if (typeof subscription.release === 'function') {
          await subscription.release();
        } else if (typeof subscription === 'function') {
          subscription();
        }
      } catch {
        // Ignore cleanup failures
      }
    }

    if (handle) {
      try {
        if (typeof handle.archive === 'function') {
          await handle.archive();
        } else if (typeof handle.detach === 'function') {
          await handle.detach();
        }
      } catch {
        if (typeof handle.detach === 'function') {
          await handle.detach().catch(() => {});
        }
      }
    }

    if (client && typeof client.close === 'function') {
      await client.close().catch(() => {});
    }

    this.setStatus({
      active: false,
      sessionId: null,
      state: 'stopped',
      projectId: null,
      mcpUrl: null,
      sandboxCwd: null,
      error: null,
    });

    if (previousSessionId) {
      this.emitEvent({
        type: 'session_stopped',
        sessionId: previousSessionId,
        reason,
      });
    }
  }
}

module.exports = {
  DEFAULT_PASEO_PROVIDER,
  DEFAULT_PASEO_URL,
  PaseoAgentBackend,
  formatDaemonUnavailableError,
  isSafeCliSkillShellCommand,
  normalizePaseoWsUrl,
  probePaseoDaemon,
  runPaseoProviderAction,
  setPaseoProviderEnabled,
};
