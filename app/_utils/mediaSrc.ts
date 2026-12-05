import { getCachedBrowserAssetUrl, isBrowserAssetRef, resolveBrowserAssetRef } from './browserAssets';

export const OPENFMV_MEDIA_PROTOCOL_PREFIX = 'openfmv-media://local/asset';

const isAbsoluteWindowsPath = (value: string) => /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith('\\\\');

const supportsOpenFmvMediaProtocol = () => (
  typeof window !== 'undefined' &&
  Boolean((window as Window & { openfmv?: { supportsMediaProtocol?: boolean } }).openfmv?.supportsMediaProtocol)
);

export const resolveMediaSrc = (src?: string | null) => {
  if (!src) return undefined;
  if (src.startsWith('openfmv-media://')) return src;
  if (isBrowserAssetRef(src)) return getCachedBrowserAssetUrl(src);
  if (src.startsWith('file://') || isAbsoluteWindowsPath(src)) {
    const prefix = supportsOpenFmvMediaProtocol() ? OPENFMV_MEDIA_PROTOCOL_PREFIX : '/api/local-asset';
    return `${prefix}?src=${encodeURIComponent(src)}`;
  }
  return src;
};

export const resolveMediaSrcAsync = async (src?: string | null) => {
  if (!src) return undefined;
  if (isBrowserAssetRef(src)) return resolveBrowserAssetRef(src);
  return resolveMediaSrc(src);
};
