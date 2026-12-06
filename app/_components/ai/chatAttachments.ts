import type { StoredChatAttachment } from '@/app/_core/ai';
import type { OpenFMVAsset } from '@/app/_types';

const MAX_ATTACHMENT_TEXT_CHARS = 8000;

const extractStoredBasename = (rawPath: string | undefined): string | undefined => {
  if (!rawPath || typeof rawPath !== 'string') return undefined;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('openfmv-idb://') || trimmed.startsWith('blob:')) {
    return undefined;
  }
  const withoutProtocol = trimmed.replace(/^file:\/\/\/?/i, '');
  const segments = withoutProtocol.split(/[\\/]/).filter(Boolean);
  const last = segments[segments.length - 1];
  return last && last !== '.' && last !== '..' ? last : undefined;
};

export const assetToChatAttachment = (asset: OpenFMVAsset): StoredChatAttachment => {
  const localPath = extractStoredBasename(asset.path);
  const duration =
    typeof asset.metadata?.duration === 'number' && Number.isFinite(asset.metadata.duration) && asset.metadata.duration > 0
      ? asset.metadata.duration
      : undefined;
  const textContent =
    asset.type === 'text' && typeof asset.metadata?.content === 'string' && asset.metadata.content.length > 0
      ? asset.metadata.content.slice(0, MAX_ATTACHMENT_TEXT_CHARS)
      : undefined;

  return {
    id: `${asset.id}-${Date.now().toString(36)}`,
    assetId: asset.id,
    name: asset.name,
    type: asset.type,
    ...(localPath ? { localPath } : {}),
    ...(duration !== undefined ? { duration } : {}),
    ...(textContent ? { textContent } : {}),
  };
};

export const formatPromptWithAttachments = (
  rawPrompt: string,
  attachments: StoredChatAttachment[]
): string => {
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return rawPrompt;
  }

  const lines: string[] = [
    'The user attached the following local files (already registered in project.assets; for media assets you can attach them directly via timeline.add_media_clip using assetId):',
  ];

  for (const att of attachments) {
    const safeName = att.name.replace(/"/g, "'");
    const parts = [
      `name="${safeName}"`,
      `type="${att.type}"`,
      `assetId="${att.assetId}"`,
    ];
    if (typeof att.duration === 'number' && att.duration > 0) {
      parts.push(`duration=${att.duration}s`);
    }
    if (att.localPath) {
      parts.push(`storedFile="${att.localPath.replace(/"/g, '')}"`);
    }
    lines.push(`- ${parts.join(' ')}`);
    if (att.type === 'text' && att.textContent) {
      lines.push('```text');
      lines.push(att.textContent.slice(0, MAX_ATTACHMENT_TEXT_CHARS));
      lines.push('```');
    }
  }

  return `${rawPrompt}\n\n[Attached Files Context]\n${lines.join('\n')}`;
};
