'use client';

import React, { useId } from 'react';

export const BUILTIN_BRAND_IDS = new Set([
  'jimeng-cli',
  'fal-mcp',
  'minimax-mcp',
  'elevenlabs-mcp',
  'kling-mcp',
  'volcengine-mcp',
  'comfyui-mcp',
]);

export function PluginBrandSvg({
  pluginId,
  className = 'h-5 w-5',
}: {
  pluginId: string;
  className?: string;
}) {
  const uid = useId();

  if (pluginId === 'jimeng-cli') {
    const jm0 = `${uid}-jm0`;
    const jm1 = `${uid}-jm1`;
    const jm2 = `${uid}-jm2`;
    const jm3 = `${uid}-jm3`;
    return (
      <svg aria-hidden="true" fill="none" viewBox="0 0 24 24" className={className}>
        <g clipPath={`url(#${jm0})`}>
          <g transform="matrix(-0.009271 -0.017448 0.0215011 -0.0134883 13.0472 18.2292)">
            <rect fill={`url(#${jm1})`} height="666.506" opacity="1" shapeRendering="crispEdges" width="1077.71" x="0" y="0" />
            <rect fill={`url(#${jm1})`} height="666.506" opacity="1" shapeRendering="crispEdges" transform="scale(1 -1)" width="1077.71" x="0" y="0" />
            <rect fill={`url(#${jm1})`} height="666.506" opacity="1" shapeRendering="crispEdges" transform="scale(-1 1)" width="1077.71" x="0" y="0" />
            <rect fill={`url(#${jm1})`} height="666.506" opacity="1" shapeRendering="crispEdges" transform="scale(-1)" width="1077.71" x="0" y="0" />
          </g>
        </g>
        <g clipPath={`url(#${jm2})`}>
          <g transform="matrix(-0.00282575 -0.00489434 0.00971874 -0.00561112 16.5909 23.2227)">
            <rect fill={`url(#${jm3})`} height="1485.61" opacity="1" shapeRendering="crispEdges" width="4828.03" x="0" y="0" />
            <rect fill={`url(#${jm3})`} height="1485.61" opacity="1" shapeRendering="crispEdges" transform="scale(1 -1)" width="4828.03" x="0" y="0" />
            <rect fill={`url(#${jm3})`} height="1485.61" opacity="1" shapeRendering="crispEdges" transform="scale(-1 1)" width="4828.03" x="0" y="0" />
            <rect fill={`url(#${jm3})`} height="1485.61" opacity="1" shapeRendering="crispEdges" transform="scale(-1)" width="4828.03" x="0" y="0" />
          </g>
        </g>
        <defs>
          <clipPath id={jm0}>
            <path d="M5.25711 1.80765C8.76812 6.74075 14.4314 9.45056 20.0636 8.40323C20.4619 8.32917 20.8947 8.19661 21.3451 8.02311C22.2001 7.69374 23.3197 9.03389 22.6709 9.68084C22.2415 10.1091 21.8312 10.5013 21.4634 10.8278C18.9269 13.0793 16.1264 15.1096 13.0744 16.8717C10.003 18.6449 6.8237 20.0618 3.58429 21.1352C3.13145 21.2853 2.60446 21.4391 2.038 21.5917C1.15348 21.8301 0.554197 20.1919 1.2674 19.617C1.6464 19.3114 1.98071 19.0005 2.246 18.6902C5.96908 14.3363 6.29888 8.17371 3.71732 2.69665C3.6056 2.45961 3.48162 2.17153 3.35287 1.85684C2.99465 0.981289 4.04156 0.335123 4.65576 1.05462C4.89891 1.33945 5.10904 1.5996 5.25711 1.80765Z" />
          </clipPath>
          <clipPath id={jm2}>
            <path d="M19.529 13.6948C17.2056 16.5579 16.7138 19.6388 17.1514 22.2781C17.1594 22.3264 17.1678 22.3799 17.1763 22.4375C17.2926 23.2284 16.3596 23.7154 15.7279 23.2254C15.6957 23.2004 15.6645 23.1765 15.6347 23.1538C13.5149 21.5401 11.0142 20.326 7.68635 20.7079C9.70085 20.1175 11.7605 19.243 13.7728 18.0812C15.9822 16.8056 17.9201 15.3074 19.529 13.6948Z" />
          </clipPath>
          <linearGradient gradientUnits="userSpaceOnUse" id={jm1} x1="0" x2="500" y1="0" y2="500">
            <stop stopColor="#27B2F0" />
            <stop offset="0.203234" stopColor="#26DFFB" />
            <stop offset="0.406468" stopColor="#30F5FE" />
            <stop offset="0.652506" stopColor="#F0FEFC" />
            <stop offset="0.863327" stopColor="#FBC610" />
            <stop offset="1" stopColor="#FD9C22" />
          </linearGradient>
          <linearGradient gradientUnits="userSpaceOnUse" id={jm3} x1="0" x2="500" y1="0" y2="500">
            <stop stopColor="#1C6FFF" />
            <stop offset="1" stopColor="#24B5EF" />
          </linearGradient>
        </defs>
      </svg>
    );
  }

  if (pluginId === 'fal-mcp') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
        <path
          clipRule="evenodd"
          fillRule="evenodd"
          fill="#EC0648"
          d="M15.477 0c.415 0 .749.338.788.752a7.775 7.775 0 006.985 6.984c.413.04.752.373.752.788v6.952c0 .415-.338.748-.752.788a7.775 7.775 0 00-6.985 6.984c-.04.414-.373.752-.788.752H8.525c-.416 0-.749-.338-.789-.752a7.775 7.775 0 00-6.984-6.984c-.414-.04-.752-.373-.752-.788V8.524c0-.415.338-.748.752-.788A7.775 7.775 0 007.736.752C7.776.338 8.11 0 8.526 0h6.95zM4.819 11.98a7.226 7.226 0 007.223 7.23 7.226 7.226 0 007.223-7.23c0-3.994-3.234-7.23-7.223-7.23a7.227 7.227 0 00-7.223 7.23z"
        />
      </svg>
    );
  }

  if (pluginId === 'minimax-mcp') {
    const gradId = `${uid}-mm`;
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
        <defs>
          <linearGradient id={gradId} x1="0%" x2="100.182%" y1="50.057%" y2="50.057%">
            <stop offset="0%" stopColor="#E2167E" />
            <stop offset="100%" stopColor="#FE603C" />
          </linearGradient>
        </defs>
        <path
          fill={`url(#${gradId})`}
          fillRule="nonzero"
          d="M16.278 2c1.156 0 2.093.927 2.093 2.07v12.501a.74.74 0 00.744.709.74.74 0 00.743-.709V9.099a2.06 2.06 0 012.071-2.049A2.06 2.06 0 0124 9.1v6.561a.649.649 0 01-.652.645.649.649 0 01-.653-.645V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v7.472a2.037 2.037 0 01-2.048 2.026 2.037 2.037 0 01-2.048-2.026v-12.5a.785.785 0 00-.788-.753.785.785 0 00-.789.752l-.001 15.904A2.037 2.037 0 0113.441 22a2.037 2.037 0 01-2.048-2.026V18.04c0-.356.292-.645.652-.645.36 0 .652.289.652.645v1.934c0 .263.142.506.372.638.23.131.514.131.744 0a.734.734 0 00.372-.638V4.07c0-1.143.937-2.07 2.093-2.07zm-5.674 0c1.156 0 2.093.927 2.093 2.07v11.523a.648.648 0 01-.652.645.648.648 0 01-.652-.645V4.07a.785.785 0 00-.789-.78.785.785 0 00-.789.78v14.013a2.06 2.06 0 01-2.07 2.048 2.06 2.06 0 01-2.071-2.048V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v3.8a2.06 2.06 0 01-2.071 2.049A2.06 2.06 0 010 12.9v-1.378c0-.357.292-.646.652-.646.36 0 .653.29.653.646V12.9c0 .418.343.757.766.757s.766-.339.766-.757V9.099a2.06 2.06 0 012.07-2.048 2.06 2.06 0 012.071 2.048v8.984c0 .419.343.758.767.758.423 0 .766-.339.766-.758V4.07c0-1.143.937-2.07 2.093-2.07z"
        />
      </svg>
    );
  }

  if (pluginId === 'elevenlabs-mcp') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
        <path fill="#FAF9F5" fillRule="evenodd" d="M5 0h5v24H5V0zM14 0h5v24h-5V0z" />
      </svg>
    );
  }

  if (pluginId === 'kling-mcp') {
    const kl0 = `${uid}-kl0`;
    const kl1 = `${uid}-kl1`;
    const kl2 = `${uid}-kl2`;
    const kl3 = `${uid}-kl3`;
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
        <defs>
          <radialGradient
            id={kl0}
            cx="0"
            cy="0"
            r="1"
            gradientUnits="userSpaceOnUse"
            gradientTransform="matrix(7.47772 -12.51022 17.14368 10.24728 5.173 13.637)"
          >
            <stop offset=".095" stopColor="#FFF959" />
            <stop offset=".326" stopColor="#0DF35E" />
            <stop offset=".64" stopColor="#0BF2F9" />
            <stop offset="1" stopColor="#04A6F0" />
          </radialGradient>
          <radialGradient
            id={kl1}
            cx="0"
            cy="0"
            r="1"
            gradientUnits="userSpaceOnUse"
            gradientTransform="rotate(120.868 6.491 10.491) scale(14.5747 19.9728)"
          >
            <stop offset=".095" stopColor="#FFF959" />
            <stop offset=".326" stopColor="#0DF35E" />
            <stop offset=".64" stopColor="#0BF2F9" />
            <stop offset="1" stopColor="#04A6F0" />
          </radialGradient>
          <linearGradient id={kl2} gradientUnits="userSpaceOnUse" x1="15.578" x2="18.062" y1="1.798" y2="9.861">
            <stop stopColor="#003EFF" />
            <stop offset="1" stopColor="#0BFFE7" />
          </linearGradient>
          <linearGradient id={kl3} gradientUnits="userSpaceOnUse" x1="8.422" x2="5.938" y1="22.142" y2="14.079">
            <stop stopColor="#003EFF" />
            <stop offset="1" stopColor="#0BFFE7" />
          </linearGradient>
        </defs>
        <path
          fill={`url(#${kl0})`}
          d="M5.412 13.775A23.193 23.193 0 017.41 9.32c3.17-5.492 7.795-8.757 10.33-7.294C12.038-1.266 4.598.944 1.122 6.964A13.378 13.378 0 00.085 9.22c-.259.739.092 1.534.77 1.926l4.557 2.63z"
        />
        <path
          fill={`url(#${kl1})`}
          d="M18.588 10.164a23.188 23.188 0 01-1.999 4.455c-3.17 5.492-7.795 8.758-10.33 7.294 5.703 3.293 13.143 1.082 16.619-4.938a13.392 13.392 0 001.037-2.255c.259-.738-.092-1.534-.77-1.925l-4.557-2.63z"
        />
        <path
          fill={`url(#${kl2})`}
          d="M16.59 14.62c3.17-5.492 3.686-11.13 1.15-12.594C15.207.563 10.582 3.83 7.41 9.32c2.074-3.59 5.809-5.315 8.344-3.852 2.534 1.464 2.908 5.56.835 9.151z"
        />
        <path
          fill={`url(#${kl3})`}
          d="M7.41 9.32c-3.17 5.492-3.686 11.13-1.15 12.593 2.534 1.464 7.159-1.802 10.33-7.294-2.074 3.591-5.809 5.316-8.344 3.852-2.534-1.463-2.908-5.56-.835-9.15z"
        />
      </svg>
    );
  }

  if (pluginId === 'volcengine-mcp') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
        <path
          fill="#00E5E5"
          d="M19.44 10.153l-2.936 11.586a.215.215 0 00.214.261h5.87a.215.215 0 00.214-.261l-2.95-11.586a.214.214 0 00-.412 0zM3.28 12.778l-2.275 8.96A.214.214 0 001.22 22h4.532a.212.212 0 00.214-.165.214.214 0 000-.097l-2.276-8.96a.214.214 0 00-.41 0z"
        />
        <path
          fill="#006EFF"
          d="M7.29 5.359L3.148 21.738a.215.215 0 00.203.261h8.29a.214.214 0 00.215-.261L7.7 5.358a.214.214 0 00-.41 0z"
        />
        <path
          fill="#006EFF"
          d="M14.44.15a.214.214 0 00-.41 0L8.366 21.739a.214.214 0 00.214.261H19.9a.216.216 0 00.171-.078.214.214 0 00.044-.183L14.439.15z"
        />
        <path
          fill="#00E5E5"
          d="M10.278 7.741L6.685 21.736a.214.214 0 00.214.264h7.17a.215.215 0 00.214-.264L10.688 7.741a.214.214 0 00-.41 0z"
        />
      </svg>
    );
  }

  if (pluginId === 'comfyui-mcp') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
        <path
          fill="#F0FF41"
          d="M5.485 23.76c-.568 0-1.026-.207-1.325-.598-.307-.402-.387-.964-.22-1.54l.672-2.315a.605.605 0 00-.1-.536.622.622 0 00-.494-.243H2.085c-.568 0-1.026-.207-1.325-.598-.307-.403-.387-.964-.22-1.54l2.31-7.917.255-.87c.343-1.18 1.592-2.14 2.786-2.14h2.313c.276 0 .519-.18.595-.442l.764-2.633C9.906 1.208 11.155.249 12.35.249l4.945-.008h3.62c.568 0 1.027.206 1.325.597.307.402.387.964.22 1.54l-1.035 3.566c-.343 1.178-1.593 2.137-2.787 2.137l-4.956.01H11.37a.618.618 0 00-.594.441l-1.928 6.604a.605.605 0 00.1.537c.118.153.3.243.495.243l3.275-.006h3.61c.568 0 1.026.206 1.325.598.307.402.387.964.22 1.54l-1.036 3.565c-.342 1.179-1.592 2.138-2.786 2.138l-4.957.01h-3.61z"
        />
      </svg>
    );
  }

  return null;
}

export function PluginAppIcon({
  pluginId,
  label,
  size = 'md',
}: {
  pluginId: string;
  label?: string;
  size?: 'xs' | 'sm' | 'md';
}) {
  const boxClass =
    size === 'xs'
      ? 'h-3.5 w-3.5 rounded-[4px]'
      : size === 'sm'
        ? 'h-6 w-6 rounded-[6px]'
        : 'h-9 w-9 rounded-[9px]';
  const svgClass =
    size === 'xs'
      ? 'h-2.5 w-2.5'
      : size === 'sm'
        ? 'h-3.5 w-3.5'
        : 'h-5 w-5';

  if (BUILTIN_BRAND_IDS.has(pluginId)) {
    return (
      <span
        className={`inline-grid shrink-0 place-items-center border border-white/[0.09] bg-[#1e1e1c] ${boxClass}`}
      >
        <PluginBrandSvg pluginId={pluginId} className={svgClass} />
      </span>
    );
  }

  const initial = (label || pluginId || 'M').trim().charAt(0).toUpperCase() || 'M';
  const textClass =
    size === 'xs'
      ? 'text-[8px]'
      : size === 'sm'
        ? 'text-[11px]'
        : 'text-[13px]';

  return (
    <span
      className={`inline-grid shrink-0 place-items-center border border-white/[0.09] bg-white/[0.04] font-semibold text-[#c2c0b6] ${boxClass} ${textClass}`}
    >
      {initial}
    </span>
  );
}
