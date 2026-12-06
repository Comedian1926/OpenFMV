# OpenFMV

<p align="center">
  <img src="./public/logo.png" alt="OpenFMV Logo" width="120" />
</p>

<p align="center">
  <strong>本地优先、AI Native 的可视化非线性叙事与互动影游（FMV）编辑器。</strong>
</p>

<p align="center">
  <mark><strong>该项目正在快速演进，敬请期待。</strong></mark>
</p>

<p align="center">
  <a href="./readme.md">English</a> · 简体中文 · <a href="./README.ja.md">日本語</a> · <a href="./README.ko.md">한국어</a>
</p>

OpenFMV 是一款基于 **Next.js 16 + Electron** 构建的桌面优先编辑器，用于制作互动视频（FMV）、分支叙事、包含 QTE 玩法的互动短剧以及可独立运行的本地可玩故事包。

OpenFMV 通过两个分工明确的工作界面，将高层剧情结构与单场景视听/交互编排清晰解耦：**故事蓝图（`/editor`）**负责分支拓扑与场景流转，**NodeTimeline v3（`/nodes`）**负责多轨音视频合成、6 通道实时调色以及选项按钮与 QTE 交互编排。内置的 **OpenReel 客户端媒体引擎**提供流畅的 60fps 实时预览与确定性 WebM 分段烘焙能力；而 **AI Native 控制面（Paseo + 回环 MCP）**让本地 AI Agent 能够与人工操作共用同一套 `dispatch` 状态管线，安全地读取、搭建并连接互动剧情。所有项目文件（`schemaVersion: 2`）、本地素材副本与导出成品包均 100% 留在你的设备上——无账号体系、无云端数据库、无托管存储依赖。

![OpenFMV 故事蓝图与 AI 导演工作台](./public/readme/openfmv-editor-overview.png)

## 产品亮点

<table>
  <tr>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-blueprint.png" alt="故事蓝图编辑器" width="100%" />
      <br />
      <strong>可视化故事蓝图</strong><br />
      用 <code>start</code>、<code>scene</code>、<code>end</code> 节点与确定性选项/QTE 出口编排分支剧情，支持画布吸附与节点内实时预览。
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-preview.png" alt="NodeTimeline v3 与 QTE 交互" width="100%" />
      <br />
      <strong>NodeTimeline v3 与 QTE</strong><br />
      多轨编辑视频、图片与音频，支持关键帧动画、6 通道实时调色、多 Take 切换、定格选项按钮与限时 QTE。
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-assets.png" alt="本地素材库与画布工作室" width="100%" />
      <br />
      <strong>本地素材库与画布工作室</strong><br />
      通过 <code>openfmv-media://</code> 本地协议安全流式读取音视频素材，并在 <code>tldraw</code> 无限画布中直观整理视觉资产。
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-export.png" alt="WebM 烘焙独立导出" width="100%" />
      <br />
      <strong>WebM 烘焙独立导出</strong><br />
      按暂停点与 QTE 边界自动切片并预渲染 WebM 分段，导出零实时合成开销的轻量独立可玩包。
    </td>
  </tr>
</table>

## 核心能力

### 1. 故事蓝图（`/editor`）与节点内实时预览
- **非线性剧情拓扑**：基于 React Flow 编排 `start`、`scene`、`end` 节点，提供确定性出口句柄（`node:default`、`button:<id>:click`、`button:<id>:timeout`）、悬空连线自动清理与智能画布吸附。
- **节点内实时预览（In-Node Live Preview）**：通过 `InNodeLiveStage` 与 `NodeFloatingToolbar`，无需切换页面即可直接在蓝图节点卡片内部播放和检查当前场景效果。
- **清晰的职责边界**：`/editor` 专注故事流向、节点连线规则以及文本/提示词元数据；所有场景媒体与交互时机统一归口到 `node.data.timeline`。

### 2. 场景多轨时间线（`/nodes` · `NodeTimeline v3`）
- **独立场景时间线**：每个节点拥有独立的 `NodeTimeline v3`，包含 `media` 轨（`main` 主轨、`overlay` 叠加轨、`audio` 音频轨）和 `interaction` 交互轨。
- **丰富的媒体编辑**：支持 `video`、`image`、`audio` 片段，具备关键帧动画（`opacity`、`rotation`、`x`、`y`、`width`、`height`、`volume`，支持 `linear` / `hold` 插值）、变速与变调保持、定格帧、音画分离、时间标记以及单节点**多 Take 版本切换（`takes`）**。
- **选项按钮与 QTE 交互片段**（`/nodes` 交互面板内置 4 种快捷预设：**按钮**、**暂停等待**、**QTE · 点击**、**QTE · 按键**）：
  - **`normal` 选项按钮**：支持 `pauseOnShow` 决策定格暂停、归一化 `rect` 舞台定位、可定制按钮外观（`solid` / `outline` / `glass` / `ghost` 预设，`rounded` / `pill` / `square` / `oval` / `diamond` / `hexagon` 形状，自定义配色、边框、阴影与背景图），输出 `button:<id>:click` 分支出口。
  - **`qte` 限时动作按钮**：支持限时倒计时挑战（连续 `click` 点击次数或 `space` 空格键触发，支持提示文案、倒计时与按键提示层），同时暴露 `button:<id>:click`（成功）与 `button:<id>:timeout`（超时失败）双分支出口。

### 3. OpenReel 客户端媒体引擎与实时调色
- **多轨 Canvas 实时合成（`OpenReelCompositor`）**：按确定性层级将 `main` 与 `overlay` 视觉轨道实时合成到 Canvas2D / OffscreenCanvas，同时服务 `/nodes` 剪辑预览与 `/play` 运行时播放。
- **60fps 顺滑拖拽（`MediaElementPool`）**：智能 Seek 合并机制消除高频拖拽播放头时的 `<video>` 解码卡顿，同时将 `TrackArea` 与 `ClipInspector` 与 60fps `playheadTime` 订阅完全隔离。
- **Web Audio 多轨混音（`OpenReelAudioMixer`）**：混合视频原声与独立音轨，支持轨道/片段静音、关键帧音量增益（`[0..2]`）、倍速与音调保持。
- **6 通道实时调色**：在 `ClipInspector` 中为任意视觉片段实时调节 `brightness`（亮度）、`contrast`（对比度）、`saturation`（饱和度）、`temperature`（色温）、`tint`（色调）与 `blur`（模糊）。

### 4. AI Native 控制面（Paseo + 回环 MCP + 导演技能）
- **Paseo Agent 运行时（`@getpaseo/client`）**：在隔离的临时沙箱 `cwd` 中接入本地编码/智能体服务（Claude Code、Codex、GitHub Copilot、OpenCode、Pi、OMP、ACP 及自定义 Provider），绝不直接篡改项目目录文件。
- **编辑器 AI 抽屉（`EditorAiPanel`）**：在 `/editor` 与 `/nodes` 内嵌基于 `@assistant-ui/react` 的多会话对话面板，支持思维链展示、结构化工具调用卡片以及 `@` 插件提及。
- **11 工具回环 Streamable HTTP MCP 服务**：Electron 主进程托管仅监听本地回环（`127.0.0.1:0`）的 MCP 服务，采用单会话轮换 256-bit Bearer Token 鉴权，暴露 3 个层级的 11 个结构化工具：
  - *检视与校验*：`graph.get`、`timeline.get`、`project.list_assets`
  - *蓝图结构*：`graph.add_node`、`graph.update_node`、`graph.connect`、`graph.remove_node`
  - *时间线与素材*：`timeline.add_media_clip`、`timeline.split_clip`、`timeline.add_button`、`project.import_asset`
- **统一 Dispatch 与安全护栏**：AI 的每一次修改都经由 `useProjectStore.getState().dispatch(command, { source: 'ai' })` 执行，内置**乐观并发锁（`writeEpoch` / `expectedWriteEpoch`）**、AI 回合执行期间的 `readOnlyByAi` 界面防冲突锁，以及一键 **`revertLastAiTurn()`** 回滚整轮修改。
- **互动影游导演技能与媒体生成插件**：内置 `openfmv-interactive-fmv-director` 导演技能，可将故事大纲拆解为可运行的分支节点图、定格决策点与 QTE 动作桥段；并可联动外部 **Media MCP 服务**与 **即梦短剧 CLI（`jimeng-novel`）**插件，生成音视频/图片素材后自动导入 `project.assets` 并挂载到画布节点与时间线上。

### 5. 本地项目工作台、素材库与无限画布工作室
- **本地项目工作台（`/projects`）**：集中管理 `schemaVersion: 2` 本地项目，支持搜索、排序、复制、导入/导出备份以及防损坏写入保护。
- **项目素材库（`/assets`）**：统一管理项目内的 `video`、`image`、`audio` 与 `text` 文件，导入时自动拷贝至本地项目素材目录，并在 Electron 中通过 `openfmv-media://` 自定义协议高效流式播放。
- **素材工作室（`/asset-studio`）**：基于 `tldraw` 构建的无限画布视图，便于直观排布、预览和整理项目中的图片、视频与脚本文本。

### 6. 确定性 WebM 烘焙独立导出
- **分段烘焙导出（`segmentBaker.ts` + `electron/exporter.js`）**：导出时自动依据 `pauseOnShow` 按钮和 QTE 时间窗口计算切片边界，将多轨合成与 6 通道调色结果预渲染为轻量 `.webm` 视频分段（记录在 `metadata.bakedNodes`），连同本地素材和共享运行时打包为可独立打开试玩的本地互动包，播放端无需再承担实时多轨合成开销。

## 创作流程

1. **创建或打开本地项目**：在 `/projects` 新建本地项目（以 `schemaVersion: 2` JSON 与本地拷贝素材保存）。
2. **导入或生成素材**：在 `/assets` 从本地磁盘导入音视频/图片/文本，或在 AI 抽屉中调用 Media MCP / 即梦 CLI 插件生成并自动入库。
3. **在 `/editor` 规划故事蓝图**：手动或通过 AI 导演技能创建并连接 `start`、`scene`、`end` 节点，搭好剧情主干与分支。
4. **在 `/nodes` 精编每个场景**：利用 `NodeTimeline v3` 编排多轨音视频、设置关键帧与多 Take 切换、进行 6 通道调色，并放置 `normal` 定格选项或 `qte` 限时交互按钮。
5. **连接分支出口并即时试玩**：在 `/editor` 中把每个 `button:<id>:click` 与 `button:<id>:timeout` 连接到目标场景；可通过节点内实时预览快速抽查，或进入 `/play/[id]` 完整试玩。
6. **导出本地可玩包**：一键执行 WebM 分段烘焙与素材打包，生成自包含的本地可播放目录用于测试、演示或进一步桌面分发。

## 产品预览

### AI 导演实时创作与故事蓝图（`/editor`）

在画布上实时见证 AI 导演完成一部多分支科幻互动影游（《月背最后一盏灯》）：创作期间由 `AgentWorkspaceAura` 呈现暖陶土光晕并开启 `readOnlyByAi` 防冲突锁，`@jimeng-cli` 预估积分并生成 4 段场景视频，11 个回环 MCP 工具自动搭建全部选择与 QTE 分支；完成后即可通过 `NodeFloatingToolbar` 一键「原位试玩」或添加交互按钮。

![OpenFMV AI 导演实时创作分支互动影游](./public/readme/openfmv-ai-director.png)

### 场景时间线与交互预设（`/nodes` · `NodeTimeline v3`）

在每个场景独立的 `NodeTimeline v3` 中自由切换**交互面板**（`按钮`、`暂停等待`、`QTE · 点击`、`QTE · 按键`）与**素材面板**，完成多轨音视频剪辑、关键帧动画与 6 通道实时调色。

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./public/readme/openfmv-timeline-interactions.jpg" alt="NodeTimeline v3 交互预设面板" width="100%" />
      <br />
      <strong>交互面板</strong> — 一键添加普通选项按钮、暂停等待节点、点击 QTE 与按键 QTE 到交互轨。
    </td>
    <td width="50%" valign="top">
      <img src="./public/readme/openfmv-timeline-assets.jpg" alt="NodeTimeline v3 素材箱与检查器" width="100%" />
      <br />
      <strong>素材箱与多轨舞台</strong> — 拖入本地视频、图片与音频素材，实时联动 OpenReel 合成预览与右侧属性检查器。
    </td>
  </tr>
</table>

### 本地 Agent 核心引擎与多模态 MCP 插件（`设置`）

集中管理 Paseo 本地 Agent 核心引擎与多模态媒体生成插件，内置支持 **Fal Media Hub**、**MiniMax Multimodal**、**ElevenLabs Audio**、**Kling Video**、**Volcengine / Doubao Media**、**ComfyUI Local Workflow** 以及 **即梦短剧 CLI（`@jimeng-cli`）**。

![OpenFMV 本地 Agent 引擎与多模态 MCP 插件设置](./public/readme/openfmv-ai-plugins.jpg)

### 本地项目工作台（`/projects`）

可直接输入想法或剧本与 Agent 共同起稿，快速新建或导入本地 `schemaVersion: 2` 项目，一键直达 `FLOW` / `TRACKS` / `PLAY` / `CANVAS` / `PLUGINS` / `BUNDLE` 各个模块，并在本地管理最近项目与最近 AI 会话。

![OpenFMV 本地项目工作台](./public/readme/openfmv-projects.jpg)

## 系统架构与设计边界

```mermaid
flowchart LR
    UI["界面层<br/>/projects · /editor · /nodes · /assets · /asset-studio"] --> Store["useProjectStore.dispatch(command)<br/>app/_core/ (Schema v2 · Timeline v3 · Rules · Undo/Redo)"]
    AI["AI 控制面<br/>Paseo 沙箱 + 11 工具回环 MCP"] --> Store
    Store --> Persist["本地持久化<br/>项目 JSON + openfmv-media:// 素材"]
    Store --> Media["OpenReel 媒体引擎<br/>Compositor · MediaPool · AudioMixer · ColorGrading"]
    Store --> Runtime["共享运行时<br/>shared/runtimeCore.mjs"]
    Media --> Preview["实时预览与 /play 播放器"]
    Runtime --> Preview
    Media --> Export["WebM 分段烘焙与导出器<br/>electron/exporter.js"]
    Runtime --> Export
```

### 核心架构约定
- **唯一状态修改入口**：无论是用户界面操作还是 AI MCP 工具调用，所有项目数据变更都必须通过 `useProjectStore.getState().dispatch(command)`，统一经过 Zod 校验（`schemaVersion: 2`、`NodeTimeline v3`）、快照撤销/重做和 `writeEpoch` 乐观并发检查。
- **严格的本地优先边界**：OpenFMV 有意**不包含用户账号、云同步、云端数据库或托管媒体库**，所有项目数据、素材与导出包默认完全掌握在用户本地。
- **时间线为媒体与交互唯一真源**：场景内的视听内容与时间型交互统一存储在 `node.data.timeline`（`version: 3`），应用内试玩与导出独立包均由 `shared/runtimeCore.mjs` 编译执行。
- **旧版项目显式拒绝**：打开 `schemaVersion !== 2` 的旧版项目文件会直接提示不支持，避免隐式兼容带来的数据错乱。

## 技术栈

- **前端框架**：Next.js 16（App Router）、React 19、TypeScript（严格模式）
- **桌面外壳**：Electron 42、Electron Builder、`electron-updater`
- **图编辑与画布**：`@xyflow/react` 12（蓝图编辑器）、`dagre`、`tldraw` 5（素材工作室）
- **状态与校验**：Zustand 5、Zod 4
- **媒体引擎**：OpenReel Canvas2D / OffscreenCanvas 合成器、Web Audio API 混音器、MediaRecorder WebM 烘焙器
- **AI 控制面**：`@getpaseo/client`、`@assistant-ui/react`、回环 Streamable HTTP MCP
- **样式与多语言**：Tailwind CSS（`openfmv-*` 暖石色暗黑设计 Token）、Radix UI、Lucide 图标、`next-intl`（`en`、`zh-CN`、`ja`、`ko`）
- **测试框架**：Vitest、Happy DOM

## 快速开始

### 环境要求
- Node.js 20 或更高版本
- npm
- Windows 为当前优先支持的桌面端打包目标

### 安装依赖

```bash
npm install
```

### 启动 Web 开发服务

```bash
npm run dev
```

启动后访问 `http://localhost:3000`。

### 启动 Electron 桌面开发模式

```bash
npm run desktop:dev
```

### 构建生产版本 Next.js 应用

```bash
npm run build
```

### 打包桌面安装包

```bash
npm run package:desktop
```

打包后的桌面应用会在后台拉起内置的本地 Next.js standalone 服务，并在就绪后打开主窗口；若本地服务不可达，应用会展示包含运行日志路径的诊断页。

## 常用命令

```bash
npm run dev                 # 编译 IPC 契约并启动 Next.js 开发服务
npm run desktop             # 编译 IPC 契约并启动 Electron
npm run desktop:dev         # 桌面端开发模式
npm run desktop:standalone  # 使用 Next.js standalone 产物启动 Electron
npm run ipc:build           # 编译 shared/ipc-contract.ts
npm run locale:guard        # 校验 4 套语言包的 next-intl 词条完整性
npm run build               # 编译 IPC 契约并构建生产版 Next.js
npm run package:desktop     # 构建并通过 Electron Builder 打包桌面端
npm run lint                # 对 app/electron/shared/scripts/__tests__ 执行 ESLint
npm run test:run            # 编译 IPC 契约并执行全量 Vitest 单元测试
```

运行单个测试文件：

```bash
npx vitest run path/to/test.test.ts
```

运行单个测试用例：

```bash
npx vitest run path/to/test.test.ts -t "test name"
```

## 项目结构

```text
app/
  _core/                领域 Schema (v2/v3)、纯命令执行器、规则、AI 桥接、媒体引擎与状态库
    schema.ts           OpenFMVProject v2 与 NodeTimeline v3 类型、默认值及 Zod 校验
    store.ts            useProjectStore（dispatch、快照撤销/重做、自动保存、readOnlyByAi、writeEpoch）
    persistence.ts      Electron 与浏览器本地持久化及素材收集
    commands/           纯命令处理器（graph、timeline、assets、project）
    rules/              图连线规则、输出句柄、吸附、布局、标尺与按钮样式规则
    ai/                 AgentBackend 契约、会话记录与 11 工具 MCP -> dispatch 桥接
    media-engine/       OpenReel 合成器、6 通道调色、媒体池、混音器与 WebM 分段烘焙器
  _components/          模块化 React 组件
    ai/                 编辑器内嵌 Paseo AI 抽屉、AssistantThread 及工具/推理展示
    assets/             tldraw 无限画布素材工作室 UI
    editor/             故事蓝图画布及节点内预览状态
    local/              桌面窗口框架、导航、Paseo/媒体插件设置、项目列表
    modals/             通用确认与重命名弹窗
    nodes/              React Flow 节点卡片、InNodeLiveStage 与 NodeFloatingToolbar
    player/             拆分式运行时播放器（PlayerOverlay、MediaStageLayer、usePlayerSession）
    timeline/           模块化 NodeTimeline v3 编辑器、CompositorCanvasStage 与 InteractionLayer
    ui/                 共享基础组件与统一图标系统
  _hooks/               通用 React Hooks
  _registry/            节点类型注册表
  _types/               共享 TypeScript 类型定义
  _utils/               运行时封装、媒体路径与多语言路径工具
  api/                  本地 Next.js API 路由（含 Paseo 探测与 Provider 配置路由）
  editor/               故事蓝图编辑器路由
  nodes/                NodeTimeline v3 场景编辑器路由
  play/[id]/            互动播放器路由
  projects/             本地项目工作台路由
  assets/               项目素材库路由
  asset-studio/         无限画布素材工作室路由
electron/
  ai/                   回环 MCP 服务、PaseoAgentBackend、导演技能、即梦 CLI 插件
  main.js               Electron 主进程、IPC 处理器与本地服务启动引导
  preload.js            Electron preload 安全桥接
  exporter.js           支持 WebM 烘焙分段的 v2/v3 本地可玩包导出器
  media-protocol.js     openfmv-media:// 本地素材流式协议
  auto-updates.js       桌面端自动更新处理
shared/
  runtimeCore.mjs       实时播放器与导出器共用的 v3 运行时内核
  graphRuntimeCore.mjs  共享图运行时辅助函数
  ipc-contract.ts       IPC 契约源码（通过 npm run ipc:build 编译）
  assetPaths.js         共享本地素材路径规范化工具
  ai-definitions.js     媒体与 AI Provider 定义
messages/
  *.json                next-intl 多语言资源文件（en、zh-CN、ja、ko）
public/
  readme/               README 截图与特性配图
__tests__/
  unit/                 Vitest 单元与集成测试集
```

## 导出、桌面打包与自动更新

- **独立可玩包导出**：导出流程会在 `pauseOnShow` 按钮与 QTE 边界处计算确定性分段，在环境支持时烘焙多轨合成及调色后的 `.webm` 片段，校验 `schemaVersion === 2`，将 v3 片段素材与烘焙分段一并拷贝到 `assets/`，并打包独立的共享运行时。
- **桌面应用打包**：使用 Electron Builder 将安装包与免安装目录输出到 `dist/`（已加入 `.gitignore`）。打包前会自动从 `public/logo.svg` 生成多尺寸图标 `build/icons/icon.ico` 与 `build/icons/icon.png`。
- **Windows 自动更新**：Windows 发布产物包含 NSIS 安装包（`*.exe`）、`latest.yml` 与 `*.blockmap`。升级 `package.json` 中的 `version` 后，可执行 `npm run package:desktop` 本地构建或执行 `npm run release:desktop` 发布。更新托管与未签名内部构建说明见 [DESKTOP_AUTO_UPDATE.md](./DESKTOP_AUTO_UPDATE.md)。

## 参与贡献

OpenFMV 仍在快速迭代中。欢迎提交聚焦、本地优先、通过严格类型检查（`npx tsc --noEmit`）且遵循 `dispatch(command)` 与 `NodeTimeline v3` 架构约束的改动。提交 PR 前请先运行 `npm run lint`、`npm run locale:guard` 与 `npm run test:run`。

## 致谢

OpenFMV 基于 Next.js、Electron、React Flow、Zustand、Tailwind CSS、Paseo、tldraw 以及广泛的开源 JavaScript 生态构建。

特别感谢以下开源项目带来的灵感与架构参考：

- [OpenCut-app/OpenCut](https://github.com/OpenCut-app/OpenCut)
- [nexu-io/open-design](https://github.com/nexu-io/open-design)

## 许可证

MIT
