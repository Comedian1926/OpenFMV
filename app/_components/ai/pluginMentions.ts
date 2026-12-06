import type {
  OpenFMVMediaPluginConfig,
  OpenFMVMediaPluginDefinition,
  OpenFMVMediaPluginId,
  OpenFMVMediaProvidersConfig,
  OpenFMVMediaProviderType,
} from '@/app/_types';
import aiDefinitions from '@/shared/ai-definitions';

export interface PluginMentionOption {
  id: string;
  name: string;
  shortName: string;
  kind: 'mcp' | 'cli-skill';
  source: 'builtin' | 'custom';
  types: OpenFMVMediaProviderType[];
  enabled: boolean;
  ready: boolean;
  keywords: string[];
}

export interface ActiveMentionQuery {
  start: number;
  end: number;
  query: string;
}

export type MentionTextToken =
  | { type: 'text'; value: string }
  | { type: 'mention'; value: string; pluginId: string };

const mediaPluginDefinitions = aiDefinitions.mediaPluginDefinitions as OpenFMVMediaPluginDefinition[];
const normalizeMediaProvidersConfig = aiDefinitions.normalizeMediaProvidersConfig as (
  value: unknown
) => OpenFMVMediaProvidersConfig;
const hasMediaPluginCredentials = aiDefinitions.hasMediaPluginCredentials as (
  plugin: OpenFMVMediaPluginConfig | undefined,
  definition: OpenFMVMediaPluginDefinition
) => boolean;

const MENTION_BOUNDARY_BEFORE = /[\s(\[（【，。！？、,:;'"“‘]/;
const MENTION_QUERY_CHARS = /^[a-zA-Z0-9_\-\u4e00-\u9fa5]*$/;

export const BUILTIN_PLUGIN_SHORT_NAMES: Record<OpenFMVMediaPluginId, { zh: string; en: string }> = {
  'jimeng-cli': { zh: '即梦短剧', en: 'Jimeng Drama' },
  'fal-mcp': { zh: 'Fal 媒体中心', en: 'Fal Media' },
  'minimax-mcp': { zh: 'MiniMax 海螺', en: 'MiniMax' },
  'elevenlabs-mcp': { zh: 'ElevenLabs 音频', en: 'ElevenLabs' },
  'kling-mcp': { zh: '可灵视频', en: 'Kling Video' },
  'volcengine-mcp': { zh: '火山 / 豆包', en: 'Volcengine' },
  'comfyui-mcp': { zh: 'ComfyUI 本地', en: 'ComfyUI' },
};

export const BUILTIN_PLUGIN_SEARCH_KEYWORDS: Record<OpenFMVMediaPluginId, string[]> = {
  'jimeng-cli': ['jimeng', 'novel', 'drama', 'cli', 'skill', '即梦', '短剧', '剧本', '分镜', '字节'],
  'fal-mcp': ['fal', 'flux', 'veo', 'seedream', 'seedance', 'media', '生图', '视频'],
  'minimax-mcp': ['minimax', 'hailuo', 'speech', 'tts', '海螺', '配音', '语音', '视频'],
  'elevenlabs-mcp': ['elevenlabs', 'audio', 'tts', 'sfx', 'voice', '音频', '配音', '音效', '旁白'],
  'kling-mcp': ['kling', 'video', 'lip', '可灵', '快手', '视频', '口型'],
  'volcengine-mcp': ['volcengine', 'doubao', 'ark', 'seedream', 'seedance', '火山', '豆包', '方舟'],
  'comfyui-mcp': ['comfyui', 'comfy', 'workflow', 'local', '工作流', '本地'],
};

const isValidHttpUrl = (rawUrl: string): boolean => {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

export const buildPluginMentionCatalog = (
  rawConfig?: OpenFMVMediaProvidersConfig | null,
  options?: { jimengInstalled?: boolean | null; locale?: string }
): PluginMentionOption[] => {
  const normalized = normalizeMediaProvidersConfig(rawConfig);
  const isZh = Boolean(options?.locale && options.locale.toLowerCase().startsWith('zh'));
  const items: PluginMentionOption[] = [];

  for (const definition of mediaPluginDefinitions) {
    const plugin = normalized.mediaPlugins.find((entry) => entry.pluginId === definition.id);
    const kind = definition.kind === 'cli-skill' || definition.transport === 'cli' ? 'cli-skill' : 'mcp';
    const enabled = Boolean(plugin?.enabled);
    const ready =
      definition.id === 'jimeng-cli'
        ? options?.jimengInstalled === false
          ? false
          : options?.jimengInstalled === true || enabled
        : hasMediaPluginCredentials(plugin, definition);
    const shortNames = BUILTIN_PLUGIN_SHORT_NAMES[definition.id];
    const shortName = isZh ? shortNames.zh : shortNames.en;

    items.push({
      id: definition.id,
      name: definition.name,
      shortName,
      kind,
      source: 'builtin',
      types: [...definition.types],
      enabled,
      ready,
      keywords: [
        definition.id,
        definition.name,
        shortNames.zh,
        shortNames.en,
        ...(BUILTIN_PLUGIN_SEARCH_KEYWORDS[definition.id] ?? []),
      ],
    });
  }

  for (const custom of normalized.customMcpServers) {
    const ready =
      custom.transport === 'stdio'
        ? Boolean(custom.command.trim())
        : isValidHttpUrl(custom.url);
    items.push({
      id: custom.id,
      name: custom.name || custom.id,
      shortName: custom.name || custom.id,
      kind: 'mcp',
      source: 'custom',
      types: [...custom.types],
      enabled: Boolean(custom.enabled),
      ready,
      keywords: [custom.id, custom.name, custom.transport, 'mcp', 'custom', '自定义'],
    });
  }

  return items.sort((a, b) => {
    const rank = (item: PluginMentionOption) => (item.enabled && item.ready ? 0 : item.ready ? 1 : 2);
    return rank(a) - rank(b);
  });
};

export const detectActiveMentionQuery = (
  text: string,
  cursorIndex: number
): ActiveMentionQuery | null => {
  if (typeof text !== 'string') return null;
  const safeCursor = Math.max(0, Math.min(cursorIndex, text.length));
  const beforeCursor = text.slice(0, safeCursor);
  const atIndex = beforeCursor.lastIndexOf('@');
  if (atIndex < 0) return null;

  if (atIndex > 0 && !MENTION_BOUNDARY_BEFORE.test(beforeCursor[atIndex - 1])) {
    return null;
  }

  const query = beforeCursor.slice(atIndex + 1);
  if (!MENTION_QUERY_CHARS.test(query)) {
    return null;
  }

  return {
    start: atIndex,
    end: safeCursor,
    query,
  };
};

export const filterPluginMentionOptions = (
  options: PluginMentionOption[],
  query: string
): PluginMentionOption[] => {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return options;

  const scored: Array<{ item: PluginMentionOption; score: number }> = [];
  for (const item of options) {
    const idLower = item.id.toLowerCase();
    const shortLower = item.shortName.toLowerCase();
    const nameLower = item.name.toLowerCase();
    const keywordsLower = item.keywords.map((kw) => kw.toLowerCase());

    let score = 0;
    if (idLower === normalizedQuery || shortLower === normalizedQuery) {
      score = 100;
    } else if (idLower.startsWith(normalizedQuery) || shortLower.startsWith(normalizedQuery)) {
      score = 80;
    } else if (keywordsLower.some((kw) => kw.startsWith(normalizedQuery))) {
      score = 65;
    } else if (
      idLower.includes(normalizedQuery) ||
      shortLower.includes(normalizedQuery) ||
      nameLower.includes(normalizedQuery) ||
      keywordsLower.some((kw) => kw.includes(normalizedQuery))
    ) {
      score = 40;
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
};

export const applyPluginMentionSelection = (
  text: string,
  range: { start: number; end: number },
  pluginId: string
): { text: string; caretIndex: number } => {
  const before = text.slice(0, range.start);
  const after = text.slice(range.end);
  const needsSpace = !after.startsWith(' ');
  const inserted = `@${pluginId}${needsSpace ? ' ' : ''}`;
  const nextText = `${before}${inserted}${after}`;
  const caretIndex = before.length + inserted.length + (needsSpace ? 0 : 1);
  return {
    text: nextText,
    caretIndex: Math.min(caretIndex, nextText.length),
  };
};

export const insertAtTrigger = (
  text: string,
  selectionStart: number,
  selectionEnd: number
): { text: string; caretIndex: number } => {
  const start = Math.max(0, Math.min(selectionStart, text.length));
  const end = Math.max(start, Math.min(selectionEnd, text.length));
  const before = text.slice(0, start);
  const after = text.slice(end);
  const needsLeadingSpace =
    before.length > 0 && !MENTION_BOUNDARY_BEFORE.test(before[before.length - 1]);
  const inserted = `${needsLeadingSpace ? ' ' : ''}@`;
  const nextText = `${before}${inserted}${after}`;
  return {
    text: nextText,
    caretIndex: before.length + inserted.length,
  };
};

export const tokenizeTextWithPluginMentions = (
  text: string,
  knownIds: ReadonlySet<string>
): MentionTextToken[] => {
  if (!text) return [];
  if (!text.includes('@') || knownIds.size === 0) {
    return [{ type: 'text', value: text }];
  }

  const tokens: MentionTextToken[] = [];
  const pattern = /@([a-zA-Z0-9_-]+)/g;
  let lastIndex = 0;
  let match = pattern.exec(text);

  while (match) {
    const startIndex = match.index;
    const endIndex = startIndex + match[0].length;
    const pluginId = match[1];
    const prevChar = startIndex > 0 ? text[startIndex - 1] : '';
    const nextChar = endIndex < text.length ? text[endIndex] : '';
    const validBefore = startIndex === 0 || MENTION_BOUNDARY_BEFORE.test(prevChar);
    const validAfter = !nextChar || !/[a-zA-Z0-9_-]/.test(nextChar);

    if (validBefore && validAfter && knownIds.has(pluginId)) {
      if (startIndex > lastIndex) {
        tokens.push({ type: 'text', value: text.slice(lastIndex, startIndex) });
      }
      tokens.push({ type: 'mention', value: match[0], pluginId });
      lastIndex = endIndex;
    }

    match = pattern.exec(text);
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return tokens;
};

export const extractMentionedPluginIds = (
  text: string,
  knownIds: ReadonlySet<string>
): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of tokenizeTextWithPluginMentions(text, knownIds)) {
    if (token.type === 'mention' && !seen.has(token.pluginId)) {
      seen.add(token.pluginId);
      result.push(token.pluginId);
    }
  }
  return result;
};

export const findAtomicMentionBeforeCaret = (
  text: string,
  caretIndex: number,
  knownIds: ReadonlySet<string>
): { start: number; end: number; pluginId: string } | null => {
  if (!text || caretIndex <= 1 || knownIds.size === 0) return null;
  let cursor = 0;
  for (const token of tokenizeTextWithPluginMentions(text, knownIds)) {
    const end = cursor + token.value.length;
    if (token.type === 'mention' && end === caretIndex) {
      return { start: cursor, end, pluginId: token.pluginId };
    }
    cursor = end;
  }
  return null;
};

export const removePluginMentionById = (text: string, pluginId: string): string => {
  if (!text || !pluginId) return text;
  const known = new Set([pluginId]);
  const tokens = tokenizeTextWithPluginMentions(text, known);
  let output = '';
  for (const token of tokens) {
    if (token.type === 'mention' && token.pluginId === pluginId) {
      continue;
    }
    output += token.value;
  }
  return output.replace(/[ \t]{2,}/g, ' ').replace(/^[ \t]+/, '');
};
