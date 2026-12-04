import { z } from 'zod';

import type {
  AiSessionStartOptions,
  AiSessionStatus,
} from '../app/_core/ai/types';
import type {
  GameExportConfig,
  OpenFMVAsset,
  OpenFMVConnectionTestResult,
  OpenFMVMediaProviderConfig,
  OpenFMVMediaProvidersConfig,
  OpenFMVProject,
} from '../app/_types';

const { mediaProviderDefinitions } = require('./ai-definitions') as {
  mediaProviderDefinitions: Array<{ id: OpenFMVMediaProviderConfig['providerId'] }>;
};

const nonEmptyString = z.string().min(1);
const recordSchema = z.record(z.string(), z.unknown());

const enumFrom = <T extends string>(values: T[]) => z.enum(values as [T, ...T[]]);

const mediaProviderIdSchema = enumFrom(mediaProviderDefinitions.map((provider) => provider.id));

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

const mediaProviderConfigSchema: z.ZodType<OpenFMVMediaProviderConfig> = z.object({
  providerId: mediaProviderIdSchema,
  apiKey: z.string(),
  baseUrl: z.string(),
  model: z.string(),
});

const mediaProvidersConfigSchema: z.ZodType<OpenFMVMediaProvidersConfig> = z.object({
  mediaProviders: z.array(mediaProviderConfigSchema),
});

const connectionTestResultSchema: z.ZodType<OpenFMVConnectionTestResult> = z.object({
  ok: z.boolean(),
  message: z.string(),
});

const outputDirectoryResultSchema = z.object({ outputDirectory: nonEmptyString });

const aiSessionStartOptionsSchema: z.ZodType<AiSessionStartOptions> = z.object({
  projectId: nonEmptyString,
  projectTitle: z.string().optional(),
  provider: z.string().optional(),
  paseoUrl: z.string().optional(),
  backend: enumFrom(['paseo', 'scripted']).optional(),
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
    args: z.tuple([projectSchema]),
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
    args: z.tuple([mediaProviderConfigSchema]),
    result: connectionTestResultSchema,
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
