const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const {
  buildMediaMcpServersMap,
  isCliSkillPluginEnabled,
  mediaPluginDefinitions,
  normalizeMediaProvidersConfig,
} = require('../../shared/ai-definitions');
const {
  OPENFMV_AI_TOOL_NAMES,
  SANDBOX_ROOT,
  buildOpenFMVSystemPrompt,
  cleanupSandboxDirectory,
  createSandboxDirectory,
  isPathInside,
  normalizeOpenFMVToolName,
} = require('./agent-backend');
const {
  OPENFMV_DIRECTOR_SKILL_CONTRACT,
  OPENFMV_MCP_TOOL_GROUPS,
  buildOpenFMVDirectorSkillPrompt,
} = require('./director-skill');
const {
  JIMENG_PLUGIN_ID,
  JIMENG_SKILL_NAME,
  inspectJimengCli,
  installJimengCli,
  logoutJimengCli,
  parseJimengJsonOutput,
  resetJimengLoginWaitState,
  resolveJimengCliInstallation,
  runJimengCliPluginAction,
  startJimengCliLogin,
  verifyJimengCli,
} = require('./jimeng-cli');
const {
  OPENFMV_MCP_TOOLS,
  createLoopbackMcpServer,
  getOpenFMVMcpToolsByGroup,
} = require('./mcp-server');
const {
  DEFAULT_PASEO_PROVIDER,
  DEFAULT_PASEO_URL,
  PaseoAgentBackend,
  isSafeCliSkillShellCommand,
  normalizePaseoWsUrl,
  probePaseoDaemon,
  runPaseoProviderAction,
  setPaseoProviderEnabled,
} = require('./paseo-backend');
const { ScriptedAgentBackend } = require('./scripted-backend');

const MAX_AI_IMPORT_BYTES = 512 * 1024 * 1024;
const AI_IMPORT_FETCH_TIMEOUT_MS = 60000;

const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac']);

const MIME_TO_EXT = Object.freeze({
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/ogg': '.ogg',
  'audio/aac': '.aac',
  'audio/flac': '.flac',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
});

const MEDIA_TYPE_DEFAULT_EXT = Object.freeze({
  video: '.mp4',
  image: '.png',
  audio: '.mp3',
});

const mediaTypeFromExt = (ext) => {
  const lower = String(ext || '').toLowerCase();
  if (VIDEO_EXTS.has(lower)) return 'video';
  if (IMAGE_EXTS.has(lower)) return 'image';
  if (AUDIO_EXTS.has(lower)) return 'audio';
  return null;
};

const isAllowedImportUrl = (parsedUrl) => {
  if (parsedUrl.protocol === 'https:') return true;
  if (parsedUrl.protocol === 'http:') {
    const host = parsedUrl.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  }
  return false;
};

const inferMediaExt = ({ pathOrPathname, name, contentType, mediaTypeHint }) => {
  const fromPath = path.extname(String(pathOrPathname || '')).toLowerCase();
  if (mediaTypeFromExt(fromPath)) return fromPath;
  const fromName = path.extname(String(name || '')).toLowerCase();
  if (mediaTypeFromExt(fromName)) return fromName;
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (mime && MIME_TO_EXT[mime]) return MIME_TO_EXT[mime];
  if (mediaTypeHint && MEDIA_TYPE_DEFAULT_EXT[mediaTypeHint]) {
    return MEDIA_TYPE_DEFAULT_EXT[mediaTypeHint];
  }
  return null;
};

const readResponseBufferWithLimit = async (response, maxBytes) => {
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const chunk = Buffer.from(value);
      total += chunk.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Media download exceeded ${Math.round(maxBytes / (1024 * 1024))}MB limit`);
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.length > maxBytes) {
    throw new Error(`Media download exceeded ${Math.round(maxBytes / (1024 * 1024))}MB limit`);
  }
  return buffer;
};

const materializeAiSessionAsset = async ({
  args,
  sandboxCwd,
  getAssetDir,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
}) => {
  const rawSourcePath = typeof args?.sourcePath === 'string' ? args.sourcePath.trim() : '';
  const rawSourceUrl = typeof args?.sourceUrl === 'string' ? args.sourceUrl.trim() : '';
  const rawName = typeof args?.name === 'string' ? args.name.trim() : '';
  const mediaTypeHint = args?.mediaType === 'image' || args?.mediaType === 'video' || args?.mediaType === 'audio'
    ? args.mediaType
    : null;

  if (!rawSourcePath && !rawSourceUrl) {
    return { ok: false, error: 'Either sourcePath or sourceUrl is required' };
  }

  const assetDir = await getAssetDir();
  await fs.promises.mkdir(assetDir, { recursive: true });

  if (rawSourcePath) {
    if (!sandboxCwd) {
      return { ok: false, error: 'No active AI session sandbox directory' };
    }
    const candidatePath = path.isAbsolute(rawSourcePath)
      ? path.resolve(rawSourcePath)
      : path.resolve(sandboxCwd, rawSourcePath);

    if (!isPathInside(sandboxCwd, candidatePath)) {
      return { ok: false, error: 'sourcePath must be inside the active AI session sandbox directory' };
    }

    let stat;
    try {
      stat = await fs.promises.stat(candidatePath);
    } catch {
      return { ok: false, error: `Generated file not found in sandbox: ${rawSourcePath}` };
    }

    if (!stat.isFile()) {
      return { ok: false, error: 'sourcePath must reference a regular file' };
    }
    if (stat.size <= 0) {
      return { ok: false, error: 'Generated media file is empty' };
    }
    if (stat.size > MAX_AI_IMPORT_BYTES) {
      return { ok: false, error: 'Generated media file exceeds 512MB limit' };
    }

    const [realSandbox, realCandidate] = await Promise.all([
      fs.promises.realpath(sandboxCwd),
      fs.promises.realpath(candidatePath),
    ]);
    if (!isPathInside(realSandbox, realCandidate)) {
      return { ok: false, error: 'sourcePath resolves outside the active AI session sandbox directory' };
    }

    const ext = inferMediaExt({
      pathOrPathname: candidatePath,
      name: rawName,
      mediaTypeHint,
    });
    const assetType = mediaTypeFromExt(ext);
    if (!ext || !assetType) {
      return { ok: false, error: 'Unsupported media file format for project.import_asset' };
    }

    const displayBase = rawName || path.basename(candidatePath);
    const displayName = path.extname(displayBase) ? displayBase : `${displayBase}${ext}`;
    const targetPath = path.join(assetDir, `${crypto.randomUUID()}${ext}`);
    await fs.promises.copyFile(realCandidate, targetPath);

    return {
      ok: true,
      asset: {
        id: crypto.randomUUID(),
        type: assetType,
        name: displayName,
        path: targetPath,
        relativePath: pathToFileURL(targetPath).href,
        importedAt: new Date().toISOString(),
        metadata: {
          size: stat.size,
          importedBy: 'ai',
        },
      },
    };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(rawSourceUrl);
  } catch {
    return { ok: false, error: 'sourceUrl must be a valid URL' };
  }

  if (!isAllowedImportUrl(parsedUrl)) {
    return { ok: false, error: 'sourceUrl must use https:// or a local loopback http://127.0.0.1 / localhost URL' };
  }

  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: 'HTTP fetch is unavailable in this runtime' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_IMPORT_FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(parsedUrl.toString(), {
      method: 'GET',
      signal: controller.signal,
    });
    if (!response || !response.ok) {
      return { ok: false, error: `Failed to download media URL (HTTP ${response?.status ?? 'unknown'})` };
    }

    const contentType = typeof response.headers?.get === 'function'
      ? response.headers.get('content-type') || ''
      : '';
    const ext = inferMediaExt({
      pathOrPathname: parsedUrl.pathname,
      name: rawName,
      contentType,
      mediaTypeHint,
    });
    const assetType = mediaTypeFromExt(ext);
    if (!ext || !assetType) {
      return { ok: false, error: 'Unable to determine a supported image/video/audio format from sourceUrl' };
    }

    const buffer = await readResponseBufferWithLimit(response, MAX_AI_IMPORT_BYTES);
    if (buffer.length <= 0) {
      return { ok: false, error: 'Downloaded media file is empty' };
    }

    const urlBaseName = decodeURIComponent(parsedUrl.pathname.split('/').filter(Boolean).pop() || '');
    const displayBase = rawName || urlBaseName || `ai-${assetType}${ext}`;
    const displayName = path.extname(displayBase) ? displayBase : `${displayBase}${ext}`;
    const targetPath = path.join(assetDir, `${crypto.randomUUID()}${ext}`);
    await fs.promises.writeFile(targetPath, buffer);

    return {
      ok: true,
      asset: {
        id: crypto.randomUUID(),
        type: assetType,
        name: displayName,
        path: targetPath,
        relativePath: pathToFileURL(targetPath).href,
        importedAt: new Date().toISOString(),
        metadata: {
          size: buffer.length,
          importedBy: 'ai',
          sourceUrl: parsedUrl.toString(),
        },
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
};

const MENTION_BOUNDARY_BEFORE = /[\s(\[（【，。！？、,:;'"“‘]/;

const collectKnownPluginMetadata = (mediaConfig) => {
  const byId = new Map();
  for (const def of mediaPluginDefinitions) {
    byId.set(def.id, {
      id: def.id,
      name: def.name,
      kind: def.kind === 'cli-skill' || def.transport === 'cli' ? 'cli-skill' : 'mcp',
    });
  }
  const normalized = mediaConfig ? normalizeMediaProvidersConfig(mediaConfig) : null;
  if (normalized && Array.isArray(normalized.customMcpServers)) {
    for (const custom of normalized.customMcpServers) {
      if (custom?.id && !byId.has(custom.id)) {
        byId.set(custom.id, {
          id: custom.id,
          name: custom.name || custom.id,
          kind: 'mcp',
        });
      }
    }
  }
  return byId;
};

const extractMentionedPluginIdsFromPrompt = (promptText, mediaConfig = null) => {
  if (typeof promptText !== 'string' || !promptText.includes('@')) return [];
  const knownById = collectKnownPluginMetadata(mediaConfig);
  const found = [];
  const seen = new Set();
  const pattern = /@([a-zA-Z0-9_-]+)/g;
  let match = pattern.exec(promptText);
  while (match) {
    const startIndex = match.index;
    const prevChar = startIndex > 0 ? promptText[startIndex - 1] : '';
    const pluginId = match[1];
    const nextChar = promptText[startIndex + match[0].length] || '';
    const validBefore = startIndex === 0 || MENTION_BOUNDARY_BEFORE.test(prevChar);
    const validAfter = !nextChar || !/[a-zA-Z0-9_-]/.test(nextChar);
    if (validBefore && validAfter && knownById.has(pluginId) && !seen.has(pluginId)) {
      seen.add(pluginId);
      found.push(pluginId);
    }
    match = pattern.exec(promptText);
  }
  return found;
};

const buildTurnPromptWithPluginMentions = (
  rawPrompt,
  {
    enabledMediaServers = [],
    enabledCliSkills = [],
    mediaConfig = null,
    jimengInstalled = false,
  } = {}
) => {
  const prompt = typeof rawPrompt === 'string' ? rawPrompt : String(rawPrompt || '');
  const mentionedIds = extractMentionedPluginIdsFromPrompt(prompt, mediaConfig);
  if (mentionedIds.length === 0) {
    return prompt;
  }

  const knownById = collectKnownPluginMetadata(mediaConfig);
  const activeServers = new Set(Array.isArray(enabledMediaServers) ? enabledMediaServers : []);
  const activeSkills = new Set(
    (Array.isArray(enabledCliSkills) ? enabledCliSkills : [])
      .map((skill) => (typeof skill === 'string' ? skill : skill?.id))
      .filter(Boolean)
  );

  const lines = [];
  for (const pluginId of mentionedIds) {
    const meta = knownById.get(pluginId);
    const displayName = meta?.name || pluginId;
    if (pluginId === JIMENG_PLUGIN_ID) {
      if (activeSkills.has(JIMENG_PLUGIN_ID) || jimengInstalled) {
        lines.push(
          `- User explicitly invoked @${JIMENG_PLUGIN_ID} (${displayName}). Use the configured jimeng-novel CLI & Skill workflow inside your sandbox directory to fulfill media/short-drama generation for this request, then register generated files via project_import_asset.`
        );
      } else {
        lines.push(
          `- User explicitly invoked @${JIMENG_PLUGIN_ID} (${displayName}), which is not installed on this machine yet. Briefly tell the user to open Settings -> Media Plugins -> Jimeng Short Drama (CLI & Skill) to click One-Click Install & Sign In first.`
        );
      }
      continue;
    }

    if (activeServers.has(pluginId)) {
      lines.push(
        `- User explicitly invoked @${pluginId} (${displayName}). Prioritize MCP tools from server "${pluginId}" for media generation in this turn, then import generated outputs via project_import_asset.`
      );
    } else {
      lines.push(
        `- User explicitly invoked @${pluginId} (${displayName}), which is not configured yet (missing required API key or server configuration). Briefly inform the user to configure "${displayName}" in Settings -> Media Plugins.`
      );
    }
  }

  return `${prompt}\n\n[Explicit Plugin Invocation]\n${lines.join('\n')}`;
};

const sanitizeSandboxUploadName = (rawName, fallbackBase) => {
  const base = path.basename(String(rawName || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  const safe = base && base !== '.' && base !== '..' ? base : fallbackBase;
  return safe || 'upload.bin';
};

const stagePromptAttachmentsIntoSandbox = async (
  promptText,
  { sandboxCwd, getAssetDir } = {}
) => {
  if (
    typeof promptText !== 'string' ||
    !promptText.includes('[Attached Files Context]') ||
    !sandboxCwd ||
    typeof getAssetDir !== 'function'
  ) {
    return promptText;
  }

  let assetDir;
  try {
    assetDir = await getAssetDir();
  } catch {
    return promptText;
  }
  if (!assetDir) return promptText;

  const uploadsDir = path.join(sandboxCwd, 'uploads');
  const lines = promptText.split('\n');
  let uploadsDirCreated = false;
  const usedNames = new Set();

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const storedMatch = /\bstoredFile="([^"]+)"/.exec(line);
    if (!storedMatch) continue;

    const safeStoredBase = path.basename(storedMatch[1]);
    if (!safeStoredBase || safeStoredBase === '.' || safeStoredBase === '..') continue;

    const sourcePath = path.resolve(assetDir, safeStoredBase);
    if (!isPathInside(assetDir, sourcePath)) continue;

    try {
      const stat = await fs.promises.stat(sourcePath);
      if (!stat.isFile()) continue;

      const nameMatch = /\bname="([^"]+)"/.exec(line);
      let targetName = sanitizeSandboxUploadName(nameMatch?.[1], safeStoredBase);
      if (usedNames.has(targetName.toLowerCase())) {
        const parsed = path.parse(targetName);
        let suffix = 2;
        while (usedNames.has(`${parsed.name}-${suffix}${parsed.ext}`.toLowerCase())) {
          suffix += 1;
        }
        targetName = `${parsed.name}-${suffix}${parsed.ext}`;
      }
      usedNames.add(targetName.toLowerCase());

      if (!uploadsDirCreated) {
        await fs.promises.mkdir(uploadsDir, { recursive: true });
        uploadsDirCreated = true;
      }

      const destPath = path.join(uploadsDir, targetName);
      if (!isPathInside(sandboxCwd, destPath)) continue;

      await fs.promises.copyFile(sourcePath, destPath);
      lines[index] = `${line} sandboxPath="./uploads/${targetName}"`;
    } catch {
      // Ignore missing or inaccessible source asset files
    }
  }

  return lines.join('\n');
};

const createAiControlPlane = ({
  sendEventToRenderer = () => {},
  invokeRendererTool,
  defaultBackend = process.env.OPENFMV_AI_BACKEND || 'paseo',
  backendFactory,
  getAssetDir,
  getMediaProvidersConfig,
  getForbiddenPaths,
  resolveJimengCli = resolveJimengCliInstallation,
  fetchImpl,
} = {}) => {
  let activeBackend = null;
  let activeUnsubscribe = null;
  let activeSessionId = null;
  let activeSandboxCwd = null;
  let activeProjectId = null;
  let activeEnabledMediaServers = [];
  let activeEnabledCliSkills = [];
  let activeMediaConfig = null;

  const resolveAssetDir = async () => {
    if (typeof getAssetDir === 'function') {
      return getAssetDir();
    }
    const fallbackDir = path.join(os.tmpdir(), 'openfmv-ai-imported-assets');
    await fs.promises.mkdir(fallbackDir, { recursive: true });
    return fallbackDir;
  };

  const mcpServer = createLoopbackMcpServer({
    onToolCall: async (toolName, args) => {
      if (typeof invokeRendererTool !== 'function') {
        return { ok: false, error: 'No active editor tool bridge connected' };
      }

      const canonicalToolName = normalizeOpenFMVToolName(toolName) || toolName;

      if (canonicalToolName === 'project.import_asset') {
        const materialized = await materializeAiSessionAsset({
          args,
          sandboxCwd: activeSandboxCwd,
          getAssetDir: resolveAssetDir,
          fetchImpl,
        });
        if (!materialized.ok) {
          return materialized;
        }

        const forwardedArgs = {
          ...(args && typeof args === 'object' && args.expectedWriteEpoch !== undefined
            ? { expectedWriteEpoch: args.expectedWriteEpoch }
            : {}),
          asset: materialized.asset,
        };
        const result = await invokeRendererTool({
          requestId: crypto.randomUUID(),
          sessionId: activeSessionId || undefined,
          toolName: canonicalToolName,
          args: forwardedArgs,
        });
        if (!result || !result.ok) {
          await fs.promises.unlink(materialized.asset.path).catch(() => {});
        }
        return result;
      }

      return invokeRendererTool({
        requestId: crypto.randomUUID(),
        sessionId: activeSessionId || undefined,
        toolName: canonicalToolName,
        args,
      });
    },
  });

  const createBackendInstance = (backendType) => {
    if (typeof backendFactory === 'function') {
      return backendFactory(backendType);
    }
    if (backendType === 'scripted') {
      return new ScriptedAgentBackend();
    }
    return new PaseoAgentBackend();
  };

  const getIdleStatus = () => ({
    active: false,
    sessionId: null,
    backend: activeBackend ? activeBackend.backendName : defaultBackend,
    state: 'idle',
    projectId: null,
    mcpUrl: mcpServer.getUrl(),
    sandboxCwd: null,
    error: null,
  });

  const stopSession = async (reason = 'stopped') => {
    const backendToStop = activeBackend;
    const unsubscribe = activeUnsubscribe;
    const sandboxToClean = activeSandboxCwd;

    activeBackend = null;
    activeUnsubscribe = null;
    activeSessionId = null;
    activeSandboxCwd = null;
    activeProjectId = null;
    activeEnabledMediaServers = [];
    activeEnabledCliSkills = [];
    activeMediaConfig = null;

    if (backendToStop) {
      try {
        await backendToStop.stopSession(reason);
      } catch {
        // Best-effort backend stop
      }
    }

    if (unsubscribe) {
      unsubscribe();
    }

    if (mcpServer.isRunning()) {
      mcpServer.rotateToken();
    }

    if (sandboxToClean) {
      cleanupSandboxDirectory(sandboxToClean);
    }

    return {
      active: false,
      sessionId: null,
      backend: backendToStop ? backendToStop.backendName : defaultBackend,
      state: 'stopped',
      projectId: null,
      mcpUrl: mcpServer.getUrl(),
      sandboxCwd: null,
      error: null,
    };
  };

  const startSession = async (options) => {
    if (!options || typeof options.projectId !== 'string' || !options.projectId.trim()) {
      throw new Error('Cannot start AI session without an open project');
    }

    // Enforce at most 1 active session at a time
    if (activeBackend) {
      await stopSession('replaced');
    }

    const mcpInfo = await mcpServer.start();
    const mcpToken = mcpServer.rotateToken();
    const sessionId = crypto.randomUUID();
    const sandboxCwd = createSandboxDirectory(sessionId);
    const backendType = options.backend || defaultBackend;
    const backend = createBackendInstance(backendType);

    activeBackend = backend;
    activeSessionId = sessionId;
    activeSandboxCwd = sandboxCwd;
    activeProjectId = options.projectId;
    activeUnsubscribe = backend.onEvent((event) => {
      sendEventToRenderer(event);
    });

    try {
      const mediaConfig = options.mediaPluginsConfig
        ?? (typeof getMediaProvidersConfig === 'function'
          ? await getMediaProvidersConfig().catch(() => null)
          : null);
      const forcePluginIds = Array.isArray(options.mentionedPluginIds)
        ? Array.from(
            new Set(
              options.mentionedPluginIds
                .map((id) => (typeof id === 'string' ? id.trim() : ''))
                .filter(Boolean)
            )
          )
        : [];
      const extraMcpServers = options.extraMcpServers && typeof options.extraMcpServers === 'object'
        ? options.extraMcpServers
        : (mediaConfig || forcePluginIds.length > 0
            ? buildMediaMcpServersMap(mediaConfig, { sandboxCwd, forcePluginIds })
            : {});
      const enabledMediaServers = Object.keys(extraMcpServers).filter((name) => name !== 'openfmv');

      let enabledCliSkills = Array.isArray(options.enabledCliSkills)
        ? options.enabledCliSkills.filter((skill) => skill && typeof skill === 'object')
        : [];
      if (
        enabledCliSkills.length === 0 &&
        isCliSkillPluginEnabled(mediaConfig, JIMENG_PLUGIN_ID, { forcePluginIds })
      ) {
        const installation = resolveJimengCli();
        if (installation?.installed && installation.binaryPath) {
          enabledCliSkills = [
            {
              id: JIMENG_PLUGIN_ID,
              name: 'Jimeng Short Drama (jimeng-novel)',
              commandName: 'jimeng-novel',
              binaryPath: installation.binaryPath,
              releaseDir: installation.releaseDir,
              skillDir: installation.skillDir,
              skillMdPath: installation.skillMdPath,
            },
          ];
        }
      }

      activeEnabledMediaServers = enabledMediaServers;
      activeEnabledCliSkills = enabledCliSkills;
      activeMediaConfig = mediaConfig;

      for (const skill of enabledCliSkills) {
        if (skill.id === JIMENG_PLUGIN_ID && skill.skillDir) {
          const sandboxSkillTarget = path.join(sandboxCwd, '.agents', 'skills', JIMENG_SKILL_NAME);
          try {
            await fs.promises.mkdir(path.dirname(sandboxSkillTarget), { recursive: true });
            await fs.promises.symlink(
              skill.skillDir,
              sandboxSkillTarget,
              process.platform === 'win32' ? 'junction' : 'dir'
            );
          } catch {
            // Best-effort workspace skill link; absolute skillMdPath is also passed in systemPrompt
          }
        }
      }

      const forbiddenPaths = Array.isArray(options.forbiddenPaths)
        ? options.forbiddenPaths
        : (typeof getForbiddenPaths === 'function' ? await Promise.resolve(getForbiddenPaths()).catch(() => []) : []);

      const toolNameFormat = backendType === 'paseo' ? 'underscore' : 'canonical';
      mcpServer.setToolNameFormat(toolNameFormat);

      const status = await backend.createSession({
        sessionId,
        projectId: options.projectId,
        projectTitle: options.projectTitle,
        sandboxCwd,
        mcpUrl: mcpInfo.url,
        mcpToken,
        provider: options.provider,
        paseoUrl: options.paseoUrl,
        paseoPassword: options.paseoPassword,
        extraMcpServers,
        enabledMediaServers,
        enabledCliSkills,
        forbiddenPaths,
        toolNameFormat,
        conversationContext: options.conversationContext,
        systemPrompt: buildOpenFMVSystemPrompt(options.projectTitle, enabledMediaServers, {
          toolNameFormat,
          conversationContext: options.conversationContext,
          enabledCliSkills,
        }),
      });
      return status;
    } catch (error) {
      await stopSession('start_failed');
      throw error;
    }
  };

  const sendMessage = async (text) => {
    if (!activeBackend || !activeSessionId) {
      return { ok: false, error: 'No active AI session' };
    }
    try {
      const stagedText = activeSandboxCwd && typeof text === 'string' && text.includes('[Attached Files Context]')
        ? await stagePromptAttachmentsIntoSandbox(text, {
            sandboxCwd: activeSandboxCwd,
            getAssetDir: resolveAssetDir,
          })
        : text;
      const outboundText = activeBackend.backendName === 'paseo'
        ? buildTurnPromptWithPluginMentions(stagedText, {
            enabledMediaServers: activeEnabledMediaServers,
            enabledCliSkills: activeEnabledCliSkills,
            mediaConfig: activeMediaConfig,
          })
        : stagedText;
      await activeBackend.sendMessage(outboundText);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const getStatus = () => {
    if (!activeBackend) {
      return getIdleStatus();
    }
    return {
      ...activeBackend.getStatus(),
      projectId: activeProjectId,
    };
  };

  const dispose = async () => {
    await stopSession('disposed');
    await mcpServer.stop();
  };

  return {
    mcpServer,
    startSession,
    sendMessage,
    stopSession,
    getStatus,
    dispose,
  };
};

module.exports = {
  DEFAULT_PASEO_PROVIDER,
  DEFAULT_PASEO_URL,
  JIMENG_PLUGIN_ID,
  JIMENG_SKILL_NAME,
  OPENFMV_AI_TOOL_NAMES,
  OPENFMV_DIRECTOR_SKILL_CONTRACT,
  OPENFMV_MCP_TOOL_GROUPS,
  OPENFMV_MCP_TOOLS,
  PaseoAgentBackend,
  SANDBOX_ROOT,
  ScriptedAgentBackend,
  buildOpenFMVDirectorSkillPrompt,
  buildTurnPromptWithPluginMentions,
  createAiControlPlane,
  createLoopbackMcpServer,
  extractMentionedPluginIdsFromPrompt,
  getOpenFMVMcpToolsByGroup,
  inspectJimengCli,
  installJimengCli,
  isSafeCliSkillShellCommand,
  logoutJimengCli,
  materializeAiSessionAsset,
  normalizePaseoWsUrl,
  parseJimengJsonOutput,
  probePaseoDaemon,
  resetJimengLoginWaitState,
  resolveJimengCliInstallation,
  runJimengCliPluginAction,
  runPaseoProviderAction,
  setPaseoProviderEnabled,
  stagePromptAttachmentsIntoSandbox,
  startJimengCliLogin,
  verifyJimengCli,
};
