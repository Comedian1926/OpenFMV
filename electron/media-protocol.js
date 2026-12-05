const fsSync = require('fs');
const fs = require('fs/promises');
const path = require('path');
const { Readable } = require('stream');
const { fileURLToPath } = require('url');
const { classifyAssetSource } = require('../shared/assetPaths');

const OPENFMV_MEDIA_SCHEME = 'openfmv-media';

const OPENFMV_MEDIA_PRIVILEGES = Object.freeze({
  scheme: OPENFMV_MEDIA_SCHEME,
  privileges: Object.freeze({
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
    bypassCSP: true,
  }),
});

const MEDIA_CONTENT_TYPES = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
});

const CORS_HEADERS = Object.freeze({
  'Access-Control-Allow-Origin': '*',
});

const getRangeHeader = (request) => {
  if (!request || !request.headers) return null;
  if (typeof request.headers.get === 'function') {
    return request.headers.get('range');
  }
  for (const [key, value] of Object.entries(request.headers)) {
    if (key.toLowerCase() === 'range') {
      return Array.isArray(value) ? value[0] : value;
    }
  }
  return null;
};

const parseRangeHeader = (rangeHeader, fileSize) => {
  if (typeof rangeHeader !== 'string' || !rangeHeader.trim()) return null;
  const trimmed = rangeHeader.trim();
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match) {
    return /^bytes=/i.test(trimmed) ? 'invalid' : null;
  }

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return 'invalid';

  let start;
  let end;

  if (!rawStart) {
    const suffixLength = Number(rawEnd);
    if (!Number.isInteger(suffixLength) || suffixLength <= 0 || fileSize <= 0) {
      return 'invalid';
    }
    start = Math.max(fileSize - suffixLength, 0);
    end = fileSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : fileSize - 1;
  }

  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= fileSize) {
    return 'invalid';
  }

  return {
    start,
    end: Math.min(end, fileSize - 1),
  };
};

const registerOpenFmvMediaPrivileges = (protocol) => {
  if (!protocol || typeof protocol.registerSchemesAsPrivileged !== 'function') {
    return false;
  }
  protocol.registerSchemesAsPrivileged([OPENFMV_MEDIA_PRIVILEGES]);
  return true;
};

const handleOpenFmvMediaRequest = async (request) => {
  let parsedUrl;
  try {
    parsedUrl = new URL(request?.url);
  } catch {
    return new Response('Invalid media URL', { status: 400, headers: CORS_HEADERS });
  }

  if (parsedUrl.hostname !== 'local') {
    return new Response('Invalid media host', { status: 400, headers: CORS_HEADERS });
  }

  const src = parsedUrl.searchParams.get('src');
  if (!src || !src.trim() || src.includes('\0')) {
    return new Response('Invalid asset source', { status: 400, headers: CORS_HEADERS });
  }

  const sourceKind = classifyAssetSource(src);
  if (sourceKind !== 'absolutePath' && sourceKind !== 'fileUrl') {
    return new Response('Invalid asset source', { status: 400, headers: CORS_HEADERS });
  }

  let filePath;
  try {
    filePath = sourceKind === 'fileUrl' ? fileURLToPath(src) : path.resolve(src);
  } catch {
    return new Response('Invalid local path', { status: 400, headers: CORS_HEADERS });
  }

  if (!filePath || filePath.includes('\0')) {
    return new Response('Invalid local path', { status: 400, headers: CORS_HEADERS });
  }

  const contentType = MEDIA_CONTENT_TYPES[path.extname(filePath).toLowerCase()];
  if (!contentType) {
    return new Response('Forbidden media type', { status: 403, headers: CORS_HEADERS });
  }

  let fileStat;
  try {
    fileStat = await fs.stat(filePath);
  } catch {
    return new Response('Not found', { status: 404, headers: CORS_HEADERS });
  }

  if (!fileStat.isFile()) {
    return new Response('Not found', { status: 404, headers: CORS_HEADERS });
  }

  const baseHeaders = {
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'private, max-age=3600',
  };

  const range = parseRangeHeader(getRangeHeader(request), fileStat.size);
  if (range === 'invalid') {
    return new Response(null, {
      status: 416,
      headers: {
        ...baseHeaders,
        'Content-Range': `bytes */${fileStat.size}`,
      },
    });
  }

  if (range) {
    const body = request?.method === 'HEAD'
      ? null
      : Readable.toWeb(fsSync.createReadStream(filePath, { start: range.start, end: range.end }));
    return new Response(body, {
      status: 206,
      headers: {
        ...baseHeaders,
        'Content-Length': String(range.end - range.start + 1),
        'Content-Range': `bytes ${range.start}-${range.end}/${fileStat.size}`,
      },
    });
  }

  const body = request?.method === 'HEAD'
    ? null
    : Readable.toWeb(fsSync.createReadStream(filePath));
  return new Response(body, {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(fileStat.size),
    },
  });
};

const registerOpenFmvMediaProtocol = (protocol) => {
  if (!protocol || typeof protocol.handle !== 'function') {
    return false;
  }
  protocol.handle(OPENFMV_MEDIA_SCHEME, handleOpenFmvMediaRequest);
  return true;
};

module.exports = {
  OPENFMV_MEDIA_SCHEME,
  OPENFMV_MEDIA_PRIVILEGES,
  registerOpenFmvMediaPrivileges,
  handleOpenFmvMediaRequest,
  registerOpenFmvMediaProtocol,
};
