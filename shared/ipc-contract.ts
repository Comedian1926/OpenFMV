import { z } from 'zod';

import type {
  AiSessionStartOptions,
  AiSessionStatus,
  PaseoDaemonProbeOptions,
  PaseoDaemonProbeResult,
  PaseoProviderActionRequest,
  PaseoProviderActionResult,
  PaseoSetProviderEnabledOptions,
  PaseoSetProviderEnabledResult,
} from '../app/_core/ai/types';
import type {
  GameExportConfig,
  OpenFMVAsset,
  OpenFMVConnectionTestResult,
  OpenFMVCustomMediaMcpServer,
  OpenFMVMediaCliPluginActionRequest,
  OpenFMVMediaCliPluginActionResult,
  OpenFMVMediaMcpTransport,
  OpenFMVMediaPluginConfig,
  OpenFMVMediaProvidersConfig,
  OpenFMVMediaProviderType,
  OpenFMVMediaTestTarget,
  OpenFMVProject,
} from '../app/_types';

const { mediaPluginDefinitions } = require('./ai-definitions') as {
  mediaPluginDefinitions: Array<{ id: OpenFMVMediaPluginConfig['pluginId'] }>;
};

const nonEmptyString = z.string().min(1);
const recordSchema = z.record(z.string(), z.unknown());

const enumFrom = <T extends string>(values: T[]) => z.enum(values as [T, ...T[]]);

const mediaPluginIdSchema = enumFrom(mediaPluginDefinitions.map((plugin) => plugin.id));
const mediaProviderTypeSchema = enumFrom<OpenFMVMediaProviderType>(['image', 'video', 'audio']);
const mediaMcpTransportSchema = enumFrom<OpenFMVMediaMcpTransport>(['stdio', 'http', 'sse']);

const assetSchema: z.ZodType<OpenFMVAsset> = z.object({
  id: nonEmptyString,
  type: enumFrom(['image', 'video', 'audio', 'text']),
  name: z.string(),
  path: nonEmptyString,
  relativePath: nonEmptyString,
  importedAt: nonEmptyString,
  metadata: recordSchema.optional(),
});

const projectSchema: z.ZodType<OpenFMVProject> = z.object({
  schemaVersion: z.literal(2),
  id: nonEmptyString,
  title: nonEmptyString,
  graphData: z.object({
    nodes: z.array(z.unknown()),
    edges: z.array(z.unknown()),
  }) as z.ZodType<OpenFMVProject['graphData']>,
  assets: z.array(assetSchema),
  metadata: recordSchema as z.ZodType<OpenFMVProject['metadata']>,
  createdAt: nonEmptyString,
  updatedAt: nonEmptyString,
});

const openProjectResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), project: projectSchema }),
  z.object({ status: z.literal('canceled') }),
  z.object({ status: z.literal('unsupported_version') }),
  z.object({ status: z.literal('invalid_file'), message: z.string().optional() }),
]);

export type OpenProjectIpcResult = z.output<typeof openProjectResultSchema>;

const gameExportConfigSchema: z.ZodType<GameExportConfig> = z.object({
  gameTitle: nonEmptyString,
  outputDirectory: nonEmptyString,
  locale: z.string().optional(),
  entryNodeId: z.string().optional(),
  windowMode: enumFrom(['windowed', 'fullscreen', 'borderless']),
  resolution: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  includeDebugOverlay: z.boolean(),
});

const mediaPluginConfigSchema: z.ZodType<OpenFMVMediaPluginConfig> = z.object({
  pluginId: mediaPluginIdSchema,
  enabled: z.boolean(),
  apiKey: z.string(),
  secondarySecret: z.string(),
  endpoint: z.string(),
});

const customMediaMcpServerSchema: z.ZodType<OpenFMVCustomMediaMcpServer> = z.object({
  id: nonEmptyString,
  name: z.string(),
  enabled: z.boolean(),
  types: z.array(mediaProviderTypeSchema),
  transport: mediaMcpTransportSchema,
  command: z.string(),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  url: z.string(),
  headers: z.record(z.string(), z.string()),
});

const mediaProvidersConfigSchema: z.ZodType<OpenFMVMediaProvidersConfig> = z.object({
  mediaPlugins: z.array(mediaPluginConfigSchema),
  customMcpServers: z.array(customMediaMcpServerSchema),
});

const mediaTestTargetSchema: z.ZodType<OpenFMVMediaTestTarget> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('builtin'), plugin: mediaPluginConfigSchema }),
  z.object({ kind: z.literal('custom'), server: customMediaMcpServerSchema }),
]);

const connectionTestResultSchema: z.ZodType<OpenFMVConnectionTestResult> = z.object({
  ok: z.boolean(),
  message: z.string(),
});

const mediaCliPluginActionRequestSchema: z.ZodType<OpenFMVMediaCliPluginActionRequest> = z.object({
  pluginId: z.literal('jimeng-cli'),
  action: enumFrom(['inspect', 'install', 'login', 'verify', 'logout']),
});

const mediaCliPluginActionResultSchema: z.ZodType<OpenFMVMediaCliPluginActionResult> = z.object({
  ok: z.boolean(),
  pluginId: z.literal('jimeng-cli'),
  installed: z.boolean(),
  version: z.string().nullable(),
  binaryPath: z.string().nullable(),
  skillMdPath: z.string().nullable(),
  loggedIn: z.boolean(),
  authStatus: enumFrom(['not_installed', 'not_logged_in', 'waiting', 'logged_in', 'error']),
  waitActive: z.boolean(),
  verificationUrl: z.string().nullable().optional(),
  userCode: z.string().nullable().optional(),
  accountName: z.string().nullable().optional(),
  creditBalance: z.number().nullable().optional(),
  availableModelCount: z.number().nullable().optional(),
  verified: z.boolean().optional(),
  message: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
});

const outputDirectoryResultSchema = z.object({ outputDirectory: nonEmptyString });

const aiSessionStartOptionsSchema: z.ZodType<AiSessionStartOptions> = z.object({
  projectId: nonEmptyString,
  projectTitle: z.string().optional(),
  provider: z.string().optional(),
  paseoUrl: z.string().optional(),
  paseoPassword: z.string().optional(),
  backend: enumFrom(['paseo', 'scripted']).optional(),
  conversationContext: z.string().optional(),
  mentionedPluginIds: z.array(z.string()).optional(),
});

const paseoDaemonProbeOptionsSchema: z.ZodType<PaseoDaemonProbeOptions> = z.object({
  paseoUrl: z.string().optional(),
  password: z.string().optional(),
  forceRefreshUsage: z.boolean().optional(),
  reportIds: z.array(z.string()).optional(),
});

const paseoDiscoveredModelSchema = z.object({
  id: nonEmptyString,
  label: nonEmptyString,
  description: z.string().optional(),
  isDefault: z.boolean().optional(),
});

const paseoCustomModelSchema = z.object({
  id: nonEmptyString,
  label: nonEmptyString,
  description: z.string().optional(),
  isDefault: z.boolean().optional(),
});

const paseoProviderUpdateCheckSchema = z.object({
  status: enumFrom(['current', 'available', 'unknown', 'error']),
  versions: z.array(z.string()).optional(),
  message: z.string().optional(),
});

const paseoDiscoveredProviderSchema = z.object({
  id: nonEmptyString,
  label: nonEmptyString,
  description: z.string().optional(),
  source: enumFrom(['builtin', 'custom']).optional(),
  status: enumFrom(['ready', 'loading', 'error', 'unavailable']),
  enabled: z.boolean(),
  installed: z.boolean().optional(),
  version: z.string().nullable().optional(),
  fetchedAt: z.string().nullable().optional(),
  canUpdate: z.boolean().optional(),
  installUrl: z.string().nullable().optional(),
  updateUrl: z.string().nullable().optional(),
  docsUrl: z.string().nullable().optional(),
  error: z.string().optional(),
  models: z.array(paseoDiscoveredModelSchema),
  shownModels: z.array(z.string()).optional(),
  additionalModels: z.array(paseoCustomModelSchema).optional(),
});

const paseoUsageWindowSchema = z.object({
  id: nonEmptyString,
  label: nonEmptyString,
  usedPct: z.number().nullable().optional(),
  remainingPct: z.number().nullable().optional(),
  resetsAt: z.string().nullable().optional(),
  tone: enumFrom(['default', 'warning', 'danger', 'ok']).optional(),
});

const paseoUsageBalanceSchema = z.object({
  id: nonEmptyString,
  label: nonEmptyString,
  used: z.number().nullable().optional(),
  remaining: z.number().nullable().optional(),
  limit: z.number().nullable().optional(),
  unit: enumFrom(['tokens', 'usd', 'credits', 'requests']),
});

const paseoUsageReportItemSchema = z.object({
  id: nonEmptyString,
  sourceId: nonEmptyString,
  sourceLabel: nonEmptyString,
  accountLabel: z.string().nullable().optional(),
  fetchedAt: z.string(),
  status: enumFrom(['available', 'unavailable', 'error']),
  planLabel: z.string().nullable().optional(),
  windows: z.array(paseoUsageWindowSchema),
  balances: z.array(paseoUsageBalanceSchema),
  error: z.string().nullable().optional(),
});

const paseoDaemonProbeResultSchema: z.ZodType<PaseoDaemonProbeResult> = z.object({
  status: enumFrom(['connected', 'disconnected', 'auth_required', 'auth_failed']),
  url: nonEmptyString,
  providers: z.array(paseoDiscoveredProviderSchema),
  defaultProvider: z.string().nullable(),
  usageReports: z.array(paseoUsageReportItemSchema).optional(),
  error: z.string().nullable().optional(),
});

const paseoSetProviderEnabledOptionsSchema: z.ZodType<PaseoSetProviderEnabledOptions> = z.object({
  paseoUrl: z.string().optional(),
  password: z.string().optional(),
  providerId: nonEmptyString,
  enabled: z.boolean(),
});

const paseoSetProviderEnabledResultSchema: z.ZodType<PaseoSetProviderEnabledResult> = z.object({
  ok: z.boolean(),
  providerId: z.string(),
  enabled: z.boolean(),
  error: z.string().optional(),
});

const paseoCustomProviderBaseSchema = enumFrom(['claude', 'codex', 'copilot', 'opencode', 'pi', 'omp', 'acp']);

const paseoProviderActionRequestSchema: z.ZodType<PaseoProviderActionRequest> = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('check_updates'),
    paseoUrl: z.string().optional(),
    password: z.string().optional(),
    providerId: nonEmptyString,
    refresh: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('run_update'),
    paseoUrl: z.string().optional(),
    password: z.string().optional(),
    providerId: nonEmptyString,
  }),
  z.object({
    action: z.literal('refresh_models'),
    paseoUrl: z.string().optional(),
    password: z.string().optional(),
    providerId: nonEmptyString,
  }),
  z.object({
    action: z.literal('patch_config'),
    paseoUrl: z.string().optional(),
    password: z.string().optional(),
    providerId: nonEmptyString,
    enabled: z.boolean().optional(),
    shownModels: z.array(z.string()).optional(),
    additionalModels: z.array(paseoCustomModelSchema).optional(),
  }),
  z.object({
    action: z.literal('add_custom_provider'),
    paseoUrl: z.string().optional(),
    password: z.string().optional(),
    providerId: nonEmptyString,
    label: nonEmptyString,
    extendsProvider: paseoCustomProviderBaseSchema,
    command: z.array(nonEmptyString).optional(),
  }),
  z.object({
    action: z.literal('remove_custom_provider'),
    paseoUrl: z.string().optional(),
    password: z.string().optional(),
    providerId: nonEmptyString,
  }),
  z.object({
    action: z.literal('diagnostic'),
    paseoUrl: z.string().optional(),
    password: z.string().optional(),
    providerId: nonEmptyString,
  }),
]);

const paseoProviderActionResultSchema: z.ZodType<PaseoProviderActionResult> = z.object({
  ok: z.boolean(),
  provider: paseoDiscoveredProviderSchema.nullable().optional(),
  updateCheck: paseoProviderUpdateCheckSchema.nullable().optional(),
  updateMessage: z.string().nullable().optional(),
  diagnostic: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
});

const aiSessionStatusSchema: z.ZodType<AiSessionStatus> = z.object({
  active: z.boolean(),
  sessionId: z.string().nullable(),
  backend: nonEmptyString,
  state: enumFrom(['idle', 'starting', 'ready', 'running', 'error', 'stopped']),
  projectId: z.string().nullable(),
  provider: z.string().optional(),
  mcpUrl: z.string().nullable().optional(),
  sandboxCwd: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
});

const aiSendMessageResultSchema = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
});

export const AI_EVENT_CHANNEL = 'openfmv:ai-event';
export const AI_TOOL_REQUEST_CHANNEL = 'openfmv:ai-tool-request';
export const AI_TOOL_RESPONSE_CHANNEL = 'openfmv:ai-tool-response';

export const openfmvIpcContract = {
  openProject: {
    channel: 'openfmv:open-project',
    args: z.tuple([]),
    result: openProjectResultSchema,
  },
  saveProject: {
    channel: 'openfmv:save-project',
    args: z.tuple([projectSchema, nonEmptyString.optional()]),
    result: projectSchema,
  },
  importAsset: {
    channel: 'openfmv:import-asset',
    args: z.tuple([nonEmptyString]),
    result: assetSchema,
  },
  selectAsset: {
    channel: 'openfmv:select-asset',
    args: z.tuple([]),
    result: assetSchema.nullable(),
  },
  exportGame: {
    channel: 'openfmv:export-game',
    args: z.tuple([projectSchema, gameExportConfigSchema]),
    result: outputDirectoryResultSchema,
  },
  selectDirectory: {
    channel: 'openfmv:select-directory',
    args: z.tuple([]),
    result: z.string().nullable(),
  },
  minimizeWindow: {
    channel: 'openfmv:minimize-window',
    args: z.tuple([]),
    result: z.void(),
  },
  toggleMaximizeWindow: {
    channel: 'openfmv:toggle-maximize-window',
    args: z.tuple([]),
    result: z.void(),
  },
  closeWindow: {
    channel: 'openfmv:close-window',
    args: z.tuple([]),
    result: z.void(),
  },
  getMediaProvidersConfig: {
    channel: 'openfmv:get-media-providers-config',
    args: z.tuple([]),
    result: mediaProvidersConfigSchema,
  },
  saveMediaProvidersConfig: {
    channel: 'openfmv:save-media-providers-config',
    args: z.tuple([mediaProvidersConfigSchema]),
    result: mediaProvidersConfigSchema,
  },
  testMediaProvider: {
    channel: 'openfmv:test-media-provider',
    args: z.tuple([mediaTestTargetSchema]),
    result: connectionTestResultSchema,
  },
  mediaCliPluginAction: {
    channel: 'openfmv:media-cli-plugin-action',
    args: z.tuple([mediaCliPluginActionRequestSchema]),
    result: mediaCliPluginActionResultSchema,
  },
  aiStartSession: {
    channel: 'openfmv:ai-start-session',
    args: z.tuple([aiSessionStartOptionsSchema]),
    result: aiSessionStatusSchema,
  },
  aiSendMessage: {
    channel: 'openfmv:ai-send-message',
    args: z.tuple([nonEmptyString]),
    result: aiSendMessageResultSchema,
  },
  aiStopSession: {
    channel: 'openfmv:ai-stop-session',
    args: z.tuple([]),
    result: aiSessionStatusSchema,
  },
  aiGetStatus: {
    channel: 'openfmv:ai-get-status',
    args: z.tuple([]),
    result: aiSessionStatusSchema,
  },
  aiProbeDaemon: {
    channel: 'openfmv:ai-probe-daemon',
    args: z.tuple([paseoDaemonProbeOptionsSchema]),
    result: paseoDaemonProbeResultSchema,
  },
  aiSetProviderEnabled: {
    channel: 'openfmv:ai-set-provider-enabled',
    args: z.tuple([paseoSetProviderEnabledOptionsSchema]),
    result: paseoSetProviderEnabledResultSchema,
  },
  aiProviderAction: {
    channel: 'openfmv:ai-provider-action',
    args: z.tuple([paseoProviderActionRequestSchema]),
    result: paseoProviderActionResultSchema,
  },
} as const;

export type OpenFMVBridgeMethod = keyof typeof openfmvIpcContract;
type ContractArgs<Method extends OpenFMVBridgeMethod> = z.output<(typeof openfmvIpcContract)[Method]['args']>;
type ContractResult<Method extends OpenFMVBridgeMethod> = z.output<(typeof openfmvIpcContract)[Method]['result']>;

export type OpenFMVBridgeMethods = {
  [Method in OpenFMVBridgeMethod]: (...args: ContractArgs<Method>) => Promise<ContractResult<Method>>;
};

export type OpenFMVBridge = OpenFMVBridgeMethods;

export const openfmvBridgeMethods = Object.freeze(Object.keys(openfmvIpcContract) as OpenFMVBridgeMethod[]);

const formatValidationIssues = (issues: z.core.$ZodIssue[]) => issues
  .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
  .join('; ');

const getContractEntry = <Method extends OpenFMVBridgeMethod>(method: Method) => {
  return openfmvIpcContract[method];
};

export const validateIpcArgs = <Method extends OpenFMVBridgeMethod>(
  method: Method,
  args: unknown[]
): ContractArgs<Method> => {
  const entry = getContractEntry(method);
  const result = entry.args.safeParse(args);
  if (!result.success) {
    throw new TypeError(`Invalid OpenFMV IPC args for ${method}: ${formatValidationIssues(result.error.issues)}`);
  }
  return result.data as ContractArgs<Method>;
};

export const validateIpcResult = <Method extends OpenFMVBridgeMethod>(
  method: Method,
  value: unknown
): ContractResult<Method> => {
  const entry = getContractEntry(method);
  const result = entry.result.safeParse(value);
  if (!result.success) {
    throw new TypeError(`Invalid OpenFMV IPC result for ${method}: ${formatValidationIssues(result.error.issues)}`);
  }
  return result.data as ContractResult<Method>;
};

export const createOpenFMVBridge = (
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
): OpenFMVBridgeMethods => {
  return Object.fromEntries(openfmvBridgeMethods.map((method) => {
    const { channel } = openfmvIpcContract[method];
    return [method, (...args: unknown[]) => Promise.resolve().then(async () => {
      const parsedArgs = validateIpcArgs(method, args);
      const result = await invoke(channel, ...parsedArgs);
      return validateIpcResult(method, result);
    })];
  })) as OpenFMVBridgeMethods;
};

type IpcMainLike = {
  handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => void;
};

export const registerIpcHandler = <Method extends OpenFMVBridgeMethod>(
  ipcMain: IpcMainLike,
  method: Method,
  handler: (event: unknown, ...args: ContractArgs<Method>) => ContractResult<Method> | Promise<ContractResult<Method>>
) => {
  const { channel } = getContractEntry(method);
  ipcMain.handle(channel, async (event, ...args) => {
    const parsedArgs = validateIpcArgs(method, args);
    const result = await handler(event, ...parsedArgs);
    return validateIpcResult(method, result);
  });
};
