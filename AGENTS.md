# OpenFMV Development Guide

OpenFMV is a local-first visual non-linear storytelling editor. The current codebase is a Next.js + Electron desktop app that stores projects and imported assets locally.

## Project Scope

- Framework: Next.js 16 App Router, TypeScript, React, React Flow
- Desktop shell: Electron
- State: Zustand (`app/_core/store.ts` for project state, local stores for ephemeral UI/playback state) and local browser storage
- Persistence: local OpenFMV project JSON files (`schemaVersion: 2`) and local asset copies
- Authentication: none
- Database: none
- Cloud storage: none

Do not add account, user sync, or hosted backend code unless the user explicitly asks for those features.

## Current Architecture

OpenFMV has two editing surfaces:

- `/editor` is the Blueprint graph editor. It owns story flow structure: nodes, edges, handles, rules, and node text/prompt metadata.
- `/nodes` is the node-level multi-track editor. It owns each node's independent `NodeTimeline v3`.

All project data mutations MUST go through `useProjectStore.getState().dispatch(command)` in `app/_core/store.ts`:

- Core schema, defaults, and Zod validation live in `app/_core/schema.ts` (`schemaVersion: 2`, timeline `version: 3`).
- Pure command handlers live in `app/_core/commands/` (`graph.ts`, `timeline.ts`, `assets.ts`, `project.ts`, `index.ts`).
- Pure graph/timeline rules and geometry helpers live in `app/_core/rules/` (`graphRules.ts`, `timelineOutputEdges.ts`, `snapping.ts`, `placement.ts`, `previewSnapping.ts`, `ruler.ts`, `zoom.ts`, `buttonStyle.ts`, `constants.ts`, `edgeScroll.ts`, `waveform.ts`).
- Project state, snapshot-based undo/redo, `readOnlyByAi` lock, and debounced autosave live in `app/_core/store.ts`.
- Electron and browser project persistence live in `app/_core/persistence.ts`. Opening a project with `schemaVersion !== 2` is rejected with an unsupported-version error.

`NodeTimeline v3` is the primary media and interaction model. Store node media and time-based interaction behavior in `node.data.timeline`, not in legacy node-level media fields.

Timeline model rules:

- Timeline UI is split into modular components under `app/_components/timeline/` (`TimelineWorkspace.tsx`, `PreviewStage.tsx`, `InteractionLayer.tsx`, `TrackHeaders.tsx`, `TrackArea.tsx`, `ClipInspector.tsx`, `AssetBin.tsx`, `usePlayback.ts`, `useTimelineView.ts`).
- `usePlayback.ts` isolates 60fps `playheadTime` updates: only the playhead cursor, `PreviewStage`, and `InteractionLayer` subscribe to `playheadTime`; `TrackArea` and `ClipInspector` must not subscribe to it.
- `playheadTime` and `zoom` are ephemeral UI state and are not persisted in `NodeTimeline v3`.
- Timeline tracks are `media` and `interaction`.
- Media clips are `video`, `image`, and `audio`.
- Interaction clips are `button` (`mode: 'normal' | 'qte'`).
- Do not reintroduce a separate `logic` track.
- Do not reintroduce `AppNode.data.video`, `AppNode.data.image`, `AppNode.data.videoPlaybackId`, or `AppNode.data.videoThumbnail`.

Runtime and Player rules:

- Playback and standalone export compile from `node.data.timeline` (`version: 3`).
- Shared runtime logic lives in `shared/runtimeCore.mjs` (and `shared/graphRuntimeCore.mjs`); TypeScript-facing wrappers live in `app/_utils/graphRuntime.ts` and `app/_utils/graphRuntimeCore.d.ts`.
- Player UI lives in `app/_components/player/` and is split into `PlayerOverlay.tsx`, `MediaStageLayer.tsx`, `usePlayerSession.ts`, and `timelineClock.ts`. It consumes runtime effects rather than reading node data directly.
- `app/_components/timeline/InteractionLayer.tsx` is shared between timeline edit preview (`PreviewStage.tsx`) and runtime playback (`PlayerOverlay.tsx`).
- Electron export (`electron/exporter.js`) validates `schemaVersion === 2`, copies/rewrites v3 timeline clip `src`, `poster`, `style.backgroundImageSrc`, and optional `metadata.bakedNodes` paths, and bundles the standalone runtime.

## Commands

```bash
npm run dev
npm run desktop
npm run desktop:dev
npm run desktop:standalone
npm run ipc:build
npm run locale:guard
npm run build
npm run package:desktop
npm run lint
npm run test:run
```

Run a single test file:

```bash
npx vitest run path/to/test.test.ts
```

Run a single named test:

```bash
npx vitest run path/to/test.test.ts -t "test name"
```

## TypeScript

- Keep TypeScript strict mode compatible (`npx tsc --noEmit`).
- Use the `@/*` path alias for app-root imports where the surrounding code already does.
- Shared types live in `app/_types/index.ts` and `app/_core/schema.ts`.
- Interfaces and types use PascalCase, for example `BranchRule`, `NodeType`, `AppNode`, and `ProjectCommand`.

## Imports

Group imports in this order, with a blank line between groups:

1. React and Next.js
2. Third-party libraries
3. Project modules

```typescript
import React, { memo, useEffect, useState } from 'react';
import Image from 'next/image';

import { NodeProps, Position } from '@xyflow/react';

import { useProjectStore } from '@/app/_core/store';
import { AppNode } from '../../_types';
import { CustomHandle } from './CustomHandle';
```

## Comments

Do not add code comments unless the user explicitly requests them or a short comment is needed to clarify non-obvious logic. Type definition comments are acceptable when they explain complex fields.

## Components

Node components should be wrapped with `React.memo`:

```typescript
const StoryNode = ({ id, data }: NodeProps<AppNode>) => {
  return null;
};

export default memo(StoryNode);
```

Component file order:

1. Imports
2. Local type definitions
3. Component definition
4. Export

React Flow node rules:

- Do not hide handles with `display: none`.
- Use opacity or visibility transitions for handles.
- Add `nodrag` to inputs inside nodes.
- Add `nowheel` to textareas or scrollable form controls inside nodes.

```tsx
<div className="opacity-0 transition-opacity group-hover:opacity-100">
  <CustomHandle type="source" position={Position.Right} />
</div>

<input className="nodrag" />
<textarea className="nodrag nowheel" />
```

## Error Handling

Use `try`/`catch` for async user-facing operations and log useful failures.

```typescript
try {
  const result = await someAsyncOperation();
  if (result.error) {
    console.error('Operation failed:', result.error);
    alert('Operation failed: ' + result.error);
  }
} catch (error) {
  console.error('Operation failed:', error);
  alert('Operation failed');
}
```

## Styling

- Use Tailwind CSS.
- Custom colors are defined in `app/globals.css`.
- Use the `openfmv-*` color namespace where applicable.

```tsx
<div className="border-openfmv-border bg-openfmv-node text-openfmv-text" />
```

## Directory Map

```text
app/
  _core/                Domain schema, pure commands, rules, project store & persistence
    schema.ts           OpenFMVProject v2 & NodeTimeline v3 types, defaults, Zod schemas
    commands/           Pure command executors (graph, timeline, assets, project, index)
    rules/              Graph rules, output handles, snapping, placement, ruler, styles
    store.ts            useProjectStore (dispatch, snapshot undo/redo, autosave, readOnlyByAi)
    persistence.ts      Electron & browser project persistence and asset collection
  _components/          React components
    assets/             Asset Studio UI
    editor/             Blueprint graph editor UI & canvas helpers
    local/              Desktop window frame, navigation, settings modal, project list
    modals/             Shared confirmation/rename modals
    nodes/              React Flow node components
    player/             Split runtime player (PlayerOverlay, MediaStageLayer, usePlayerSession)
    timeline/           Modular NodeTimeline v3 editor & shared InteractionLayer
    ui/                 Shared UI primitives
    video/              Video playback wrapper
  _hooks/               React hooks
  _registry/            Node type definitions registry
  _types/               Shared TypeScript types
  _utils/               Runtime wrappers and pure path/media/locale utilities
  api/                  Local Next.js API routes
  editor/               Blueprint editor page
  nodes/                Node timeline editor page
  play/[id]/            Player page
  projects/             Project management page
  asset-studio/         Asset studio page
  assets/               Asset page
  globals.css           Global styles and CSS variables
  layout.tsx            Root layout
  page.tsx              Home page
electron/
  main.js               Electron main process and IPC
  preload.js            Exposed preload API
  exporter.js           v2/v3 exported game packager
  auto-updates.js       Desktop auto-update handler
shared/
  runtimeCore.mjs       Shared v3 runtime used by player and exporter
  graphRuntimeCore.mjs  Graph runtime core helpers
  ipc-contract.ts       IPC contract source (compiled via npm run ipc:build)
  assetPaths.js         Shared asset path normalization
  ai-definitions.js     Media provider definitions
messages/
  *.json                next-intl locale files (guarded by npm run locale:guard)
__tests__/
  unit/                 Vitest unit tests
```

## Environment

The current local-first client does not require environment variables.

## Notes

- Selection state in Blueprint and Timeline stays in local/view stores rather than dirtying project state or pushing undo snapshots.
- Imported project assets should stay local and be copied into project/export folders when needed.
- File upload/import limits should stay aligned with desktop performance constraints.
- Blueprint asset binding should only write compatible node metadata such as text or prompts. Media assets belong in `/nodes` timeline clips.
- When changing timeline schema, commands, or runtime compilation, update `__tests__/unit/nodeTimeline.test.ts`, `__tests__/unit/graphRuntime.test.ts`, and related exporter/project persistence tests.
