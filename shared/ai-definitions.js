const mediaPluginDefinitions = [
  {
    id: 'jimeng-cli',
    name: 'Jimeng Short Drama (CLI & Skill)',
    kind: 'cli-skill',
    types: ['image', 'video', 'audio'],
    transport: 'cli',
    command: 'jimeng-novel',
    args: [],
    requiresApiKey: false,
    apiKeyEnvVar: '',
    secondarySecretEnvVar: '',
    endpointEnvVar: '',
    defaultEndpoint: '',
  },
  {
    id: 'fal-mcp',
    name: 'Fal Media Hub (MCP)',
    kind: 'mcp',
    types: ['image', 'video', 'audio'],
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'fal-mcp-server'],
    requiresApiKey: true,
    apiKeyEnvVar: 'FAL_KEY',
    secondarySecretEnvVar: '',
    endpointEnvVar: '',
    defaultEndpoint: '',
  },
  {
    id: 'minimax-mcp',
    name: 'MiniMax Multimodal (MCP)',
    types: ['video', 'audio', 'image'],
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'minimax-mcp-js'],
    requiresApiKey: true,
    apiKeyEnvVar: 'MINIMAX_API_KEY',
    secondarySecretEnvVar: '',
    endpointEnvVar: 'MINIMAX_API_HOST',
    defaultEndpoint: 'https://api.minimax.io',
  },
  {
    id: 'elevenlabs-mcp',
    name: 'ElevenLabs Audio (MCP)',
    types: ['audio'],
    transport: 'stdio',
    command: 'uvx',
    args: ['elevenlabs-mcp'],
    requiresApiKey: true,
    apiKeyEnvVar: 'ELEVENLABS_API_KEY',
    secondarySecretEnvVar: '',
    endpointEnvVar: '',
    defaultEndpoint: '',
  },
  {
    id: 'kling-mcp',
    name: 'Kling Video (MCP)',
    types: ['video', 'image'],
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'mcp-kling@latest'],
    requiresApiKey: true,
    apiKeyEnvVar: 'KLING_ACCESS_KEY',
    secondarySecretEnvVar: 'KLING_SECRET_KEY',
    endpointEnvVar: '',
    defaultEndpoint: '',
  },
  {
    id: 'volcengine-mcp',
    name: 'Volcengine / Doubao Media (MCP)',
    types: ['image', 'video'],
    transport: 'stdio',
    command: 'npx',
    args: ['-y', 'mcp-video-gen'],
    requiresApiKey: true,
    apiKeyEnvVar: 'ARK_API_KEY',
    secondarySecretEnvVar: '',
    endpointEnvVar: 'ARK_BASE_URL',
    defaultEndpoint: 'https://ark.cn-beijing.volces.com/api/v3',
  },
  {
    id: 'comfyui-mcp',
    name: 'ComfyUI Local Workflow (MCP)',
    types: ['image', 'video', 'audio'],
    transport: 'stdio',
    command: 'uvx',
    args: ['comfyui-mcp-server'],
    requiresApiKey: false,
    apiKeyEnvVar: 'COMFYUI_API_KEY',
    secondarySecretEnvVar: '',
    endpointEnvVar: 'COMFYUI_URL',
    defaultEndpoint: 'http://127.0.0.1:8188',
  },
];

const SUPPORTED_MEDIA_TYPES = new Set(['image', 'video', 'audio']);
const SUPPORTED_TRANSPORTS = new Set(['stdio', 'http', 'sse']);

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const textValue = (value) => (typeof value === 'string' ? value : '');

const sanitizeMcpServerId = (raw, fallback = 'custom-media-mcp') => {
  const cleaned = textValue(raw)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleaned || cleaned === 'openfmv') {
    return fallback;
  }
  return cleaned;
};

const normalizeStringArray = (value) => {
  if (!Array.isArray(value)) return [];
  return value.map((item) => textValue(item).trim()).filter(Boolean);
};

const normalizeStringRecord = (value) => {
  if (!isRecord(value)) return {};
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    const trimmedKey = key.trim();
    if (!trimmedKey) continue;
    result[trimmedKey] = textValue(entry);
  }
  return result;
};

const normalizeMediaTypes = (value) => {
  if (!Array.isArray(value)) return ['image', 'video'];
  const filtered = Array.from(
    new Set(value.filter((item) => typeof item === 'string' && SUPPORTED_MEDIA_TYPES.has(item)))
  );
  return filtered.length > 0 ? filtered : ['image', 'video'];
};

const normalizeCustomMcpServer = (raw, index = 0) => {
  const source = isRecord(raw) ? raw : {};
  const fallbackId = `custom-media-${index + 1}`;
  const id = sanitizeMcpServerId(source.id, fallbackId);
  const transport = SUPPORTED_TRANSPORTS.has(source.transport) ? source.transport : 'stdio';
  return {
    id,
    name: textValue(source.name).trim() || id,
    enabled: Boolean(source.enabled),
    types: normalizeMediaTypes(source.types),
    transport,
    command: textValue(source.command).trim(),
    args: normalizeStringArray(source.args),
    env: normalizeStringRecord(source.env),
    url: textValue(source.url).trim(),
    headers: normalizeStringRecord(source.headers),
  };
};

const getDefaultMediaProvidersConfig = () => ({
  mediaPlugins: mediaPluginDefinitions.map((definition) => ({
    pluginId: definition.id,
    enabled: false,
    apiKey: '',
    secondarySecret: '',
    endpoint: definition.defaultEndpoint,
  })),
  customMcpServers: [],
});

const migrateLegacyMediaProviders = (rawMediaProviders) => {
  const defaults = getDefaultMediaProvidersConfig();
  const byLegacyId = new Map();
  for (const entry of rawMediaProviders) {
    if (isRecord(entry) && typeof entry.providerId === 'string') {
      byLegacyId.set(entry.providerId, entry);
    }
  }

  const pickLegacy = (...legacyIds) => {
    for (const id of legacyIds) {
      const candidate = byLegacyId.get(id);
      if (candidate && textValue(candidate.apiKey).trim()) {
        return candidate;
      }
    }
    return null;
  };

  return {
    mediaPlugins: defaults.mediaPlugins.map((fallback) => {
      let legacy = null;
      if (fallback.pluginId === 'minimax-mcp') {
        legacy = pickLegacy('minimax-video', 'minimax-tts');
      } else if (fallback.pluginId === 'elevenlabs-mcp') {
        legacy = pickLegacy('elevenlabs-audio');
      } else if (fallback.pluginId === 'volcengine-mcp') {
        legacy = pickLegacy('doubao-video', 'doubao-image');
      } else if (fallback.pluginId === 'kling-mcp') {
        legacy = pickLegacy('kling-video');
      }
      if (!legacy) return fallback;
      const apiKey = textValue(legacy.apiKey).trim();
      const baseUrl = textValue(legacy.baseUrl).trim();
      const endpoint = fallback.pluginId === 'minimax-mcp'
        ? baseUrl.replace(/\/v1\/?$/i, '') || fallback.endpoint
        : baseUrl || fallback.endpoint;
      return {
        ...fallback,
        apiKey,
        endpoint,
        enabled: fallback.pluginId === 'kling-mcp' ? false : Boolean(apiKey),
      };
    }),
    customMcpServers: [],
  };
};

const normalizeMediaProvidersConfig = (value) => {
  const defaults = getDefaultMediaProvidersConfig();
  if (!isRecord(value)) return defaults;

  if (!Array.isArray(value.mediaPlugins) && Array.isArray(value.mediaProviders)) {
    return migrateLegacyMediaProviders(value.mediaProviders);
  }

  const rawPlugins = Array.isArray(value.mediaPlugins) ? value.mediaPlugins.filter(isRecord) : [];
  const rawCustom = Array.isArray(value.customMcpServers) ? value.customMcpServers.filter(isRecord) : [];

  const seenIds = new Set(['openfmv', ...mediaPluginDefinitions.map((item) => item.id)]);
  const customMcpServers = [];
  rawCustom.forEach((entry, index) => {
    const normalized = normalizeCustomMcpServer(entry, index);
    let uniqueId = normalized.id;
    let suffix = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${normalized.id}-${suffix}`;
      suffix += 1;
    }
    seenIds.add(uniqueId);
    customMcpServers.push({
      ...normalized,
      id: uniqueId,
    });
  });

  return {
    mediaPlugins: defaults.mediaPlugins.map((fallback) => {
      const incoming = rawPlugins.find((item) => item.pluginId === fallback.pluginId);
      if (!incoming) return fallback;
      return {
        pluginId: fallback.pluginId,
        enabled: Boolean(incoming.enabled),
        apiKey: textValue(incoming.apiKey),
        secondarySecret: textValue(incoming.secondarySecret),
        endpoint: textValue(incoming.endpoint) || fallback.endpoint,
      };
    }),
    customMcpServers,
  };
};

const hasMediaPluginCredentials = (plugin, definition) => {
  if (!definition) return false;
  if (definition.requiresApiKey && !textValue(plugin?.apiKey).trim()) return false;
  if (definition.secondarySecretEnvVar && !textValue(plugin?.secondarySecret).trim()) return false;
  return true;
};

const isMediaPluginReady = (plugin, definition) => {
  if (!plugin || !definition || !plugin.enabled) return false;
  return hasMediaPluginCredentials(plugin, definition);
};

const isValidHttpUrl = (rawUrl) => {
  const trimmed = textValue(rawUrl).trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const normalizeForcePluginIds = (forcePluginIds) => {
  if (!forcePluginIds) return new Set();
  const list = Array.isArray(forcePluginIds)
    ? forcePluginIds
    : (typeof forcePluginIds[Symbol.iterator] === 'function' ? Array.from(forcePluginIds) : []);
  return new Set(list.map((id) => textValue(id).trim()).filter(Boolean));
};

const buildMediaMcpServersMap = (config, options = {}) => {
  const normalized = normalizeMediaProvidersConfig(config);
  const forceIds = normalizeForcePluginIds(options?.forcePluginIds);
  const sandboxCwd = textValue(options?.sandboxCwd).trim();
  const sandboxEnv = sandboxCwd
    ? {
        OPENFMV_SANDBOX_DIR: sandboxCwd,
        MCP_OUTPUT_DIR: sandboxCwd,
        OUTPUT_DIR: sandboxCwd,
        MINIMAX_MCP_BASE_PATH: sandboxCwd,
        ELEVENLABS_MCP_OUTPUT_PATH: sandboxCwd,
      }
    : {};

  const servers = {};

  for (const definition of mediaPluginDefinitions) {
    if (definition.kind === 'cli-skill' || definition.transport === 'cli') continue;
    const plugin = normalized.mediaPlugins.find((item) => item.pluginId === definition.id) || {
      pluginId: definition.id,
      enabled: false,
      apiKey: '',
      secondarySecret: '',
      endpoint: definition.defaultEndpoint,
    };
    const forced = forceIds.has(definition.id);
    if (!isMediaPluginReady(plugin, definition) && !(forced && hasMediaPluginCredentials(plugin, definition))) {
      continue;
    }

    const env = { ...sandboxEnv };
    const apiKey = textValue(plugin.apiKey).trim();
    const secondarySecret = textValue(plugin.secondarySecret).trim();
    const endpoint = textValue(plugin.endpoint).trim() || definition.defaultEndpoint;

    if (definition.apiKeyEnvVar && apiKey) {
      env[definition.apiKeyEnvVar] = apiKey;
    }
    if (definition.secondarySecretEnvVar && secondarySecret) {
      env[definition.secondarySecretEnvVar] = secondarySecret;
    }
    if (definition.endpointEnvVar && endpoint) {
      env[definition.endpointEnvVar] = endpoint;
    }

    servers[definition.id] = {
      type: 'stdio',
      command: definition.command,
      args: [...definition.args],
      ...(Object.keys(env).length > 0 ? { env } : {}),
      alwaysLoad: true,
    };
  }

  for (const custom of normalized.customMcpServers) {
    const serverId = sanitizeMcpServerId(custom.id, '');
    if (!serverId || serverId === 'openfmv' || servers[serverId]) continue;
    if (!custom.enabled && !forceIds.has(serverId)) continue;

    if (custom.transport === 'stdio') {
      if (!custom.command.trim()) continue;
      const customSandboxEnv = sandboxCwd
        ? {
            OPENFMV_SANDBOX_DIR: sandboxCwd,
            MCP_OUTPUT_DIR: sandboxCwd,
            OUTPUT_DIR: sandboxCwd,
          }
        : {};
      const env = { ...customSandboxEnv, ...custom.env };
      servers[serverId] = {
        type: 'stdio',
        command: custom.command.trim(),
        ...(custom.args.length > 0 ? { args: [...custom.args] } : {}),
        ...(Object.keys(env).length > 0 ? { env } : {}),
        alwaysLoad: true,
      };
    } else if (custom.transport === 'http' || custom.transport === 'sse') {
      if (!isValidHttpUrl(custom.url)) continue;
      servers[serverId] = {
        type: custom.transport,
        url: custom.url.trim(),
        ...(Object.keys(custom.headers).length > 0 ? { headers: { ...custom.headers } } : {}),
        alwaysLoad: true,
      };
    }
  }

  return servers;
};

const isCliSkillPluginEnabled = (config, pluginId = 'jimeng-cli', options = {}) => {
  const normalized = normalizeMediaProvidersConfig(config);
  const definition = mediaPluginDefinitions.find(
    (item) => item.id === pluginId && (item.kind === 'cli-skill' || item.transport === 'cli')
  );
  if (!definition) return false;
  const forceIds = normalizeForcePluginIds(options?.forcePluginIds);
  if (forceIds.has(pluginId)) return true;
  const plugin = normalized.mediaPlugins.find((item) => item.pluginId === pluginId);
  return Boolean(plugin && plugin.enabled);
};

module.exports = {
  mediaPluginDefinitions,
  getDefaultMediaProvidersConfig,
  normalizeMediaProvidersConfig,
  hasMediaPluginCredentials,
  isMediaPluginReady,
  isCliSkillPluginEnabled,
  buildMediaMcpServersMap,
  sanitizeMcpServerId,
};
