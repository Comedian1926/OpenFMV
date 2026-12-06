# OpenFMV

<p align="center">
  <img src="./public/logo.png" alt="OpenFMV Logo" width="120" />
</p>

<p align="center">
  <strong>Local-first, AI-native visual non-linear storytelling &amp; interactive FMV editor.</strong>
</p>

<p align="center">
  <mark><strong>This project is evolving quickly. Stay tuned.</strong></mark>
</p>

<p align="center">
  English · <a href="./README.zh-CN.md">简体中文</a> · <a href="./README.ja.md">日本語</a> · <a href="./README.ko.md">한국어</a>
</p>

OpenFMV is a desktop-first editor built with **Next.js 16 + Electron** for crafting interactive videos (FMV), branching narratives, QTE-driven interactive short dramas, and standalone playable story packages.

It separates high-level story structure from scene-level media and interaction timing across two focused workspaces: the **Blueprint Graph (`/editor`)** for branching narrative flow and **NodeTimeline v3 (`/nodes`)** for multi-track compositing, 6-channel color grading, and interactive choice / QTE authoring. A built-in **OpenReel client media engine** powers real-time preview and deterministic WebM segment baking, while an **AI-native control plane (Paseo + Loopback MCP)** lets local AI agents inspect, author, and wire scenes through the exact same state dispatch pipeline as manual editing. All projects (`schemaVersion: 2`), copied media assets, and exported packages stay 100% local on your machine — with zero accounts, zero cloud databases, and zero hosted storage dependencies.

![OpenFMV Blueprint Editor and AI Director](./public/readme/openfmv-editor-overview.png)

## Product Highlights

<table>
  <tr>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-blueprint.png" alt="Blueprint Story Graph" width="100%" />
      <br />
      <strong>Blueprint Story Graph</strong><br />
      Connect <code>start</code>, <code>scene</code>, and <code>end</code> nodes with deterministic choice and QTE handles, smart snapping, and in-node live preview.
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-preview.png" alt="NodeTimeline v3 & QTE" width="100%" />
      <br />
      <strong>NodeTimeline v3 &amp; QTE</strong><br />
      Compose multi-track video, image, and audio with keyframes, 6-channel color grading, multi-take switching, freeze-frame buttons, and timed QTEs.
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-assets.png" alt="Local Assets & Studio" width="100%" />
      <br />
      <strong>Local Assets &amp; Studio</strong><br />
      Stream local video, image, audio, and text via <code>openfmv-media://</code> and organize visuals on a <code>tldraw</code> infinite canvas.
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-export.png" alt="WebM-Baked Export" width="100%" />
      <br />
      <strong>WebM-Baked Export</strong><br />
      Slice timelines at pause and QTE boundaries into pre-rendered WebM segments for lightweight, zero-overhead standalone playback.
    </td>
  </tr>
</table>

## Core Capabilities

### 1. Blueprint Story Graph (`/editor`) & In-Node Live Preview
- **Nonlinear Story Topology**: Author `start`, `scene`, and `end` nodes on a React Flow canvas with deterministic handle wiring (`node:default`, `button:<id>:click`, `button:<id>:timeout`), automatic dangling-edge cleanup, and canvas snapping.
- **In-Node Live Preview**: Play and inspect scenes directly inside Blueprint node cards via `InNodeLiveStage` and `NodeFloatingToolbar` without switching views.
- **Clean Separation of Concerns**: `/editor` owns story flow, handles, connection rules, and node text/prompt metadata, keeping scene media strictly inside `node.data.timeline`.

### 2. Multi-Track Scene Timeline (`/nodes` · `NodeTimeline v3`)
- **Independent Scene Timelines**: Every node carries its own `NodeTimeline v3` composed of `media` tracks (`main`, `overlay`, `audio`) and `interaction` tracks.
- **Rich Media Editing**: Layer `video`, `image`, and `audio` clips with keyframed animation (`opacity`, `rotation`, `x`, `y`, `width`, `height`, `volume` with `linear` / `hold` interpolation), playback rate and pitch preservation, freeze frames, audio detachment, bookmarks, and **multi-take switching (`takes`)** per scene.
- **Interactive Choice & QTE Buttons** *(quick presets in `/nodes`: Button, Pause Wait, QTE · Click, QTE · Key)*:
  - **`normal` Choice Buttons**: Optional `pauseOnShow` decision freeze-frames, normalized `rect` placement, and customizable styles (`solid`, `outline`, `glass`, `ghost` presets; `rounded`, `pill`, `square`, `oval`, `diamond`, `hexagon` shapes; custom colors, borders, shadows, and background images) exposing `button:<id>:click`.
  - **`qte` Action Buttons**: Timed action windows (`click` count or `space` key input, custom prompt, countdown & cue overlays) exposing dual `button:<id>:click` (success) and `button:<id>:timeout` (failure) branch outputs.

### 3. OpenReel Client Media Engine & Real-Time Color Grading
- **Multi-Track Canvas Compositing (`OpenReelCompositor`)**: Deterministic z-order compositing of `main` and `overlay` visual tracks onto Canvas2D / OffscreenCanvas for both `/nodes` edit preview and live runtime playback.
- **60fps Scrubbing (`MediaElementPool`)**: Smart seek coalescing eliminates `<video>` seek storms during rapid playhead scrubbing while keeping `TrackArea` and `ClipInspector` isolated from 60fps `playheadTime` subscriptions.
- **Web Audio Mixing (`OpenReelAudioMixer`)**: Multi-track mixing across video and audio clips with per-track / per-clip mute, keyframed gain (`[0..2]`), playback rate, and pitch preservation.
- **6-Channel Color Grading**: Per-clip real-time `brightness`, `contrast`, `saturation`, `temperature`, `tint`, and `blur` sliders directly inside `ClipInspector`.

### 4. AI-Native Control Plane (Paseo + Loopback MCP + Director Skill)
- **Paseo Agent Runtime (`@getpaseo/client`)**: Connects local coding and agent providers (Claude Code, Codex, GitHub Copilot, OpenCode, Pi, OMP, ACP, and custom providers) inside an isolated temporary sandbox `cwd` — never directly mutating your project directory.
- **Editor AI Drawer (`EditorAiPanel`)**: Multi-session `@assistant-ui/react` chat panel available inside `/editor` and `/nodes` with reasoning inspection, structured tool-call cards, and `@` plugin mentions.
- **11-Tool Loopback Streamable HTTP MCP Server**: Electron Main hosts a loopback-only (`127.0.0.1:0`) MCP server secured with per-session rotated 256-bit bearer tokens, exposing 11 tools across 3 tiers:
  - *Inspection & Validation*: `graph.get`, `timeline.get`, `project.list_assets`
  - *Graph Structure*: `graph.add_node`, `graph.update_node`, `graph.connect`, `graph.remove_node`
  - *Timeline & Assets*: `timeline.add_media_clip`, `timeline.split_clip`, `timeline.add_button`, `project.import_asset`
- **Unified Dispatch & Safety Guards**: Every AI mutation routes through `useProjectStore.getState().dispatch(command, { source: 'ai' })` with optimistic concurrency (`writeEpoch` / `expectedWriteEpoch`), active-turn `readOnlyByAi` UI locking, and one-click `revertLastAiTurn()` rollback.
- **Interactive FMV Director Skill & Media Plugins**: Built-in `openfmv-interactive-fmv-director` skill decomposes story outlines into playable branching graphs, freeze-frame decisions, and QTE beats, and works with external **Media MCP servers** and the **Jimeng Short Drama CLI (`jimeng-novel`)** plugin to generate media and import assets straight onto canvas nodes and timelines.

### 5. Local Workspace, Asset Library & Infinite Canvas Studio
- **Project Workspace (`/projects`)**: Manage local `schemaVersion: 2` projects with search, sort, duplicate, import/export backup, and write-protected atomic saves.
- **Local Asset Library (`/assets`)**: Manage project-scoped `video`, `image`, `audio`, and `text` files copied into local project folders and streamed in Electron via the custom `openfmv-media://` protocol.
- **Asset Studio (`/asset-studio`)**: Infinite canvas powered by `tldraw` for visually laying out and inspecting project images, videos, and script notes.

### 6. Deterministic WebM-Baked Standalone Export
- **Segment Baking (`segmentBaker.ts` + `electron/exporter.js`)**: Automatically computes segment cut boundaries at `pauseOnShow` buttons and QTE windows, bakes multi-track composited and color-graded `.webm` segments into `metadata.bakedNodes`, copies local assets, and packages a self-contained playable HTML runtime bundle with zero real-time compositing overhead.

## Creative Workflow

1. **Create or open a local project** in `/projects` (stored locally as `schemaVersion: 2` JSON plus copied asset files).
2. **Import or generate assets** into `/assets` — either from local disk or via Media MCP / Jimeng CLI plugins inside the AI drawer.
3. **Map story structure in `/editor`** by creating and connecting `start`, `scene`, and `end` nodes (manually or via the AI Director skill).
4. **Edit each scene in `/nodes`** using `NodeTimeline v3` to layer video/image/audio clips, animate keyframes, switch takes, apply 6-channel color grading, and place `normal` or `qte` interaction buttons.
5. **Wire branch outputs and preview** — connect every `button:<id>:click` and `button:<id>:timeout` handle in `/editor`, test directly inside node cards with In-Node Live Preview, or run full-screen interactive playback in `/play/[id]`.
6. **Export a standalone playable package** with WebM segment baking and local asset bundling ready for local sharing, playtesting, or downstream desktop distribution.

## Product Tour

### AI-Native Blueprint & Director Agent (`/editor`)

Watch the AI Director build a full branching sci-fi FMV (`The Last Lamp on the Far Side of the Moon`) live on the canvas: `AgentWorkspaceAura` indicates active creation while `readOnlyByAi` guards the graph, `@jimeng-cli` quotes credits before generating 4 scene videos, and 11 loopback MCP tools wire every choice and QTE branch before unlocking `NodeFloatingToolbar` (`In-Node Live Preview` & `+ Add Interaction Button`).

![OpenFMV AI Director Agent Creating Branching FMV](./public/readme/openfmv-ai-director.png)

### Scene Timeline & QTE Presets (`/nodes` · `NodeTimeline v3`)

Switch seamlessly between the **Interaction Palette** (`Button`, `Pause Wait`, `QTE · Click`, `QTE · Key`) and the **Scene Asset Bin** to layer video, image, audio, keyframes, and 6-channel color grading inside each node's independent multi-track timeline.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./public/readme/openfmv-timeline-interactions.jpg" alt="NodeTimeline v3 Interaction Presets" width="100%" />
      <br />
      <strong>Interaction Palette</strong> — Drop normal choice buttons, pause-wait gates, click QTEs, and key QTEs directly onto the interaction track.
    </td>
    <td width="50%" valign="top">
      <img src="./public/readme/openfmv-timeline-assets.jpg" alt="NodeTimeline v3 Asset Bin and Inspector" width="100%" />
      <br />
      <strong>Asset Bin &amp; Multi-Track Stage</strong> — Import and drag local media into timeline tracks with real-time OpenReel preview and inspector controls.
    </td>
  </tr>
</table>

### Local Agent Engine & Multimodal MCP Plugins (`Settings`)

Configure local Paseo Agent engines alongside multimodal MCP and CLI media plugins — including **Fal Media Hub**, **MiniMax Multimodal**, **ElevenLabs Audio**, **Kling Video**, **Volcengine / Doubao Media**, **ComfyUI Local Workflow**, and **Jimeng Short Drama CLI (`@jimeng-cli`)**.

![OpenFMV Local Agent Engine and Media MCP Plugins](./public/readme/openfmv-ai-plugins.jpg)

### Local Project Workspace (`/projects`)

Start from a prompt with the Agent, create or import local `schemaVersion: 2` projects, jump into any workflow module (`FLOW`, `TRACKS`, `PLAY`, `CANVAS`, `PLUGINS`, `BUNDLE`), and resume recent projects or AI sessions — completely offline on your machine.

![OpenFMV Local Project Workspace](./public/readme/openfmv-projects.jpg)

## System Architecture & Design Boundaries

```mermaid
flowchart LR
    UI["UI Surfaces<br/>/projects · /editor · /nodes · /assets · /asset-studio"] --> Store["useProjectStore.dispatch(command)<br/>app/_core/ (Schema v2 · Timeline v3 · Rules · Undo/Redo)"]
    AI["AI Control Plane<br/>Paseo Sandbox + 11-Tool Loopback MCP"] --> Store
    Store --> Persist["Local Persistence<br/>Project JSON + openfmv-media:// Assets"]
    Store --> Media["OpenReel Media Engine<br/>Compositor · MediaPool · AudioMixer · ColorGrading"]
    Store --> Runtime["Shared Runtime<br/>shared/runtimeCore.mjs"]
    Media --> Preview["Live Preview & /play"]
    Runtime --> Preview
    Media --> Export["WebM Segment Baker & Exporter<br/>electron/exporter.js"]
    Runtime --> Export
```

### Core Architectural Invariants
- **Single Mutation Pipeline**: All project edits — both user actions and AI MCP tool calls — flow exclusively through `useProjectStore.getState().dispatch(command)` with Zod validation (`schemaVersion: 2`, `NodeTimeline v3`), snapshot-based undo/redo, and `writeEpoch` optimistic concurrency.
- **Strict Local-First Boundaries**: OpenFMV intentionally has **no user accounts, no cloud sync, no hosted database, and no cloud media hosting**. Projects, assets, and exports stay under user control on local disk.
- **Timeline as Single Source of Media & Interaction Truth**: Scene media and time-based interactions live exclusively in `node.data.timeline` (`version: 3`). Live playback and standalone export both compile from the shared runtime in `shared/runtimeCore.mjs`.
- **Unsupported Legacy Projects**: Opening project files with `schemaVersion !== 2` is explicitly rejected rather than silently migrated.

## Tech Stack

- **Framework**: Next.js 16 (App Router), React 19, TypeScript (strict mode)
- **Desktop Shell**: Electron 42, Electron Builder, `electron-updater`
- **Graph & Canvas**: `@xyflow/react` 12 (Blueprint Editor), `dagre`, `tldraw` 5 (Asset Studio)
- **State & Validation**: Zustand 5, Zod 4
- **Media Engine**: OpenReel Canvas2D / OffscreenCanvas compositor, Web Audio API mixer, MediaRecorder WebM baker
- **AI Control Plane**: `@getpaseo/client`, `@assistant-ui/react`, Loopback Streamable HTTP MCP
- **Styling & i18n**: Tailwind CSS (`openfmv-*` warm stone dark design tokens), Radix UI, Lucide icons, `next-intl` (`en`, `zh-CN`, `ja`, `ko`)
- **Testing**: Vitest, Happy DOM

## Quickstart

### Requirements
- Node.js 20 or newer
- npm
- Windows is currently the primary desktop packaging target

### Install dependencies

```bash
npm install
```

### Start the web app

```bash
npm run dev
```

Open `http://localhost:3000`.

### Start the desktop app in development

```bash
npm run desktop:dev
```

### Build the Next.js app

```bash
npm run build
```

### Build a packaged desktop app

```bash
npm run package:desktop
```

The packaged desktop app boots an embedded local Next.js standalone server in the background and opens the main window once ready. If the local service cannot be reached, OpenFMV displays a diagnostic screen with the runtime log path.

## Common Commands

```bash
npm run dev                 # Build IPC contract and start Next.js dev server
npm run desktop             # Build IPC contract and launch Electron
npm run desktop:dev         # Desktop development mode
npm run desktop:standalone  # Launch Electron against Next.js standalone build
npm run ipc:build           # Compile shared/ipc-contract.ts
npm run locale:guard        # Verify next-intl message parity across all 4 locales
npm run build               # Build IPC contract and production Next.js bundle
npm run package:desktop     # Build app and package desktop installer via Electron Builder
npm run lint                # Run ESLint across app, electron, shared, scripts, and tests
npm run test:run            # Build IPC contract and run full Vitest suite once
```

Run a single test file:

```bash
npx vitest run path/to/test.test.ts
```

Run a single named test:

```bash
npx vitest run path/to/test.test.ts -t "test name"
```

## Project Structure

```text
app/
  _core/                Domain schema (v2/v3), pure commands, rules, AI bridge, media engine & store
    schema.ts           OpenFMVProject v2 & NodeTimeline v3 types, defaults, Zod schemas
    store.ts            useProjectStore (dispatch, snapshot undo/redo, autosave, readOnlyByAi, writeEpoch)
    persistence.ts      Electron & browser project persistence and local asset collection
    commands/           Pure command handlers (graph, timeline, assets, project)
    rules/              Graph rules, output handles, snapping, placement, ruler, styles
    ai/                 AgentBackend types, session storage & 11-tool MCP -> dispatch bridge
    media-engine/       OpenReel compositor, color grading, media pool, audio mixer, WebM baker
  _components/          Modular React UI components
    ai/                 Editor-scoped Paseo AI drawer, AssistantThread, tool/reasoning parts
    assets/             tldraw infinite canvas Asset Studio UI
    editor/             Blueprint graph editor & in-node preview store
    local/              Desktop window frame, navigation, Paseo/Media plugin settings, project list
    modals/             Shared confirmation & rename modals
    nodes/              React Flow node cards, InNodeLiveStage & NodeFloatingToolbar
    player/             Split runtime player (PlayerOverlay, MediaStageLayer, usePlayerSession)
    timeline/           Modular NodeTimeline v3 editor, CompositorCanvasStage & InteractionLayer
    ui/                 Shared UI primitives & unified icon system
  _hooks/               Shared React hooks
  _registry/            Node type definitions registry
  _types/               Shared TypeScript types
  _utils/               Runtime wrappers, media URL & locale path utilities
  api/                  Local Next.js API routes (including Paseo probe & provider routes)
  editor/               Blueprint graph editor route
  nodes/                NodeTimeline v3 scene editor route
  play/[id]/            Interactive player route
  projects/             Local project workspace route
  assets/               Project asset library route
  asset-studio/         Infinite canvas asset studio route
electron/
  ai/                   Loopback MCP server, PaseoAgentBackend, Director skill, Jimeng CLI plugin
  main.js               Electron main process, IPC handlers & local server bootstrap
  preload.js            Electron preload API bridge
  exporter.js           v2/v3 standalone playable package exporter with baked WebM segment support
  media-protocol.js     Custom openfmv-media:// local asset streaming protocol
  auto-updates.js       Desktop auto-update handler
shared/
  runtimeCore.mjs       Shared v3 runtime used by live player and exported packages
  graphRuntimeCore.mjs  Shared graph runtime core helpers
  ipc-contract.ts       IPC contract source (compiled via npm run ipc:build)
  assetPaths.js         Shared local asset path normalization
  ai-definitions.js     Media & AI provider definitions
messages/
  *.json                next-intl locale files (en, zh-CN, ja, ko)
public/
  readme/               README screenshots and feature artwork
__tests__/
  unit/                 Vitest unit & integration test suites
```

## Export, Desktop Packaging & Auto-Updates

- **Standalone Playable Export**: Exporting a project computes deterministic segment boundaries at `pauseOnShow` buttons and QTE windows, bakes multi-track and color-graded `.webm` segments when supported, validates `schemaVersion === 2`, copies local v3 clip media and baked segments into `assets/`, and bundles the shared standalone runtime.
- **Desktop Packaging**: Packaged via Electron Builder into `dist/` (gitignored). Desktop icons are generated automatically from `public/logo.svg` into `build/icons/icon.ico` and `build/icons/icon.png` before packaging.
- **Windows Auto-Updates**: Windows releases produce NSIS installer artifacts (`*.exe`, `latest.yml`, and `*.blockmap`). Increment `version` in `package.json`, then run `npm run package:desktop` for a local release build or `npm run release:desktop` to publish. See [DESKTOP_AUTO_UPDATE.md](./DESKTOP_AUTO_UPDATE.md) for update hosting and signing notes.

## Contributing

OpenFMV is evolving rapidly. Keep contributions focused, local-first, strictly typed (`npx tsc --noEmit`), and aligned with the `dispatch(command)` and `NodeTimeline v3` architecture. Run `npm run lint`, `npm run locale:guard`, and `npm run test:run` before opening a pull request.

## Acknowledgements

OpenFMV is built on Next.js, Electron, React Flow, Zustand, Tailwind CSS, Paseo, tldraw, and the broader open-source JavaScript ecosystem.

Special thanks to these open-source projects for inspiration and architectural reference:

- [OpenCut-app/OpenCut](https://github.com/OpenCut-app/OpenCut)
- [nexu-io/open-design](https://github.com/nexu-io/open-design)

## License

MIT
