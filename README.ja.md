# OpenFMV

<p align="center">
  <img src="./public/logo.png" alt="OpenFMV Logo" width="120" />
</p>

<p align="center">
  <strong>ローカルファースト・AI Native なビジュアル非線形ストーリーテリング＆インタラクティブ FMV エディター。</strong>
</p>

<p align="center">
  <mark><strong>このプロジェクトは急速に進化しています。今後の更新にご期待ください。</strong></mark>
</p>

<p align="center">
  <a href="./readme.md">English</a> · <a href="./README.zh-CN.md">简体中文</a> · 日本語 · <a href="./README.ko.md">한국어</a>
</p>

OpenFMV は、インタラクティブ動画（FMV）、分岐型ストーリー、QTE を備えたインタラクティブ短編ドラマ、ローカルで独立再生できるストーリーパッケージを制作するための **Next.js 16 + Electron** 製デスクトップエディターです。

高レベルの物語構造とシーンごとの映像・インタラクション編集を 2 つの専用ワークスペースに分離しています。**ブループリントグラフ（`/editor`）** が分岐フローを管理し、**NodeTimeline v3（`/nodes`）** がマルチトラック合成、6 チャンネルのリアルタイムカラーグレーディング、選択肢ボタン・QTE 編集を担います。組み込みの **OpenReel クライアントメディアエンジン** が 60fps のリアルタイムプレビューと決定論的な WebM セグメントベイクを提供し、**AI Native コントロールプレーン（Paseo + ループバック MCP）** によりローカル AI エージェントが手動操作と同じ `dispatch` パイプライン経由でシーンを読み取り・構築・接続できます。プロジェクト（`schemaVersion: 2`）、ローカル素材コピー、書き出しパッケージはすべて手元のマシンに保存され、アカウント・クラウドデータベース・ホスト型ストレージは一切不要です。

![OpenFMV ブループリント＆AI ディレクターワークスペース](./public/readme/openfmv-editor-overview.png)

## プロダクトの特長

<table>
  <tr>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-blueprint.png" alt="ブループリントストーリーグラフ" width="100%" />
      <br />
      <strong>ブループリントグラフ</strong><br />
      <code>start</code>・<code>scene</code>・<code>end</code> ノードを決定論的な選択肢 / QTE ハンドルで接続し、スナップとノード内ライブプレビューに対応します。
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-preview.png" alt="NodeTimeline v3 と QTE" width="100%" />
      <br />
      <strong>NodeTimeline v3 &amp; QTE</strong><br />
      動画・画像・音声をマルチトラック編集。キーフレーム、6 チャンネル調色、マルチ Take 切替、ポーズボタン、制限時間付き QTE に対応します。
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-assets.png" alt="ローカル素材庫とスタジオ" width="100%" />
      <br />
      <strong>ローカル素材とスタジオ</strong><br />
      <code>openfmv-media://</code> 経由でローカルメディアを安全にストリーミングし、<code>tldraw</code> の無限キャンバスで素材を整理できます。
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-export.png" alt="WebM ベイク書き出し" width="100%" />
      <br />
      <strong>WebM ベイク書き出し</strong><br />
      ポーズ点と QTE 境界でタイムラインを分割して WebM を事前レンダリングし、リアルタイム合成負荷ゼロの再生パッケージを生成します。
    </td>
  </tr>
</table>

## コア機能

### 1. ブループリントグラフ（`/editor`）とノード内ライブプレビュー
- **非線形ストーリートポロジー**：React Flow 上で `start` / `scene` / `end` ノードを配置し、決定論的ハンドル（`node:default`、`button:<id>:click`、`button:<id>:timeout`）、孤立エッジの自動クリーンアップ、スマートスナップで分岐を管理します。
- **ノード内ライブプレビュー（In-Node Live Preview）**：`InNodeLiveStage` と `NodeFloatingToolbar` により、画面を切り替えずにブループリント上のノードカード内でシーンを直接再生・確認できます。
- **明確な責務分離**：`/editor` は物語フロー、接続ルール、テキスト / プロンプトメタデータのみを扱い、シーンのメディアとインタラクションはすべて `node.data.timeline` に集約します。

### 2. シーンマルチトラックタイムライン（`/nodes` · `NodeTimeline v3`）
- **ノードごとの独立タイムライン**：各ノードが独自の `NodeTimeline v3` を保持し、`media` トラック（`main` / `overlay` / `audio`）と `interaction` トラックを構成できます。
- **高度なメディア編集**：`video`・`image`・`audio` クリップに対してキーフレームアニメーション（`opacity`、`rotation`、`x`、`y`、`width`、`height`、`volume`、`linear` / `hold` 補間）、再生速度とピッチ維持、フリーズフレーム、音声分離、ブックマーク、ノード単位の **マルチ Take 切替（`takes`）** をサポートします。
- **選択肢ボタン＆QTE インタラクションクリップ**（`/nodes` インタラクションパレットの 4 プリセット：**ボタン**・**ポーズ待機**・**QTE · クリック**・**QTE · キー**）：
  - **`normal` 選択肢ボタン**：`pauseOnShow` による選択時フリーズ停止、正規化 `rect` 配置、カスタマイズ可能なスタイル（`solid` / `outline` / `glass` / `ghost`、`rounded` / `pill` / `square` / `oval` / `diamond` / `hexagon`、色・枠線・影・背景画像）を備え、`button:<id>:click` ハンドルを提供します。
  - **`qte` アクションボタン**：制限時間付き入力チャレンジ（`click` 連打回数または `space` キー入力、プロンプト、カウントダウン＆ガイド表示）を備え、`button:<id>:click`（成功）と `button:<id>:timeout`（タイムアウト）の 2 つの分岐出力を提供します。

### 3. OpenReel クライアントメディアエンジン＆リアルタイム調色
- **マルチトラック Canvas 合成（`OpenReelCompositor`）**：`main` と `overlay` の映像トラックを決定論的 Z 順で Canvas2D / OffscreenCanvas にリアルタイム合成し、`/nodes` 編集プレビューと `/play` 再生の両方を駆動します。
- **60fps スムーズスクラブ（`MediaElementPool`）**：スマートなシーク統合（Seek Coalescing）により高速スクラブ時の `<video>` シーク詰まりを防ぎ、`TrackArea` と `ClipInspector` を 60fps の `playheadTime` 購読から完全に分離しています。
- **Web Audio マルチトラックミキシング（`OpenReelAudioMixer`）**：動画音声とオーディオトラックを統合ミキシングし、トラック / クリップ別ミュート、キーフレーム音量ゲイン（`[0..2]`）、再生速度、ピッチ維持に対応します。
- **6 チャンネルカラーグレーディング**：`ClipInspector` からクリップごとに `brightness`、`contrast`、`saturation`、`temperature`、`tint`、`blur` をリアルタイム調整できます。

### 4. AI Native コントロールプレーン（Paseo + ループバック MCP + ディレクタースキル）
- **Paseo エージェントランタイム（`@getpaseo/client`）**：ローカルのコーディング / エージェントプロバイダー（Claude Code、Codex、GitHub Copilot、OpenCode、Pi、OMP、ACP、カスタムプロバイダー）を隔離された一時サンドボックス `cwd` で実行し、プロジェクトディレクトリを直接書き換えることはありません。
- **エディター AI ドロワー（`EditorAiPanel`）**：`/editor` と `/nodes` 内で利用可能な `@assistant-ui/react` ベースのマルチセッションチャット UI。推論表示、構造化ツール呼び出しカード、`@` プラグインメンションに対応します。
- **11 ツール・ループバック Streamable HTTP MCP サーバー**：Electron メインプロセスがローカルループバック専用（`127.0.0.1:0`）かつセッション単位ローテーションの 256-bit Bearer トークン認証付き MCP サーバーを起動し、3 階層・計 11 個のツールを公開します：
  - *検査・検証*：`graph.get`、`timeline.get`、`project.list_assets`
  - *グラフ構造*：`graph.add_node`、`graph.update_node`、`graph.connect`、`graph.remove_node`
  - *タイムライン＆素材*：`timeline.add_media_clip`、`timeline.split_clip`、`timeline.add_button`、`project.import_asset`
- **統一 Dispatch と安全ガード**：AI の全変更は `useProjectStore.getState().dispatch(command, { source: 'ai' })` を経由し、**楽観的排他制御（`writeEpoch` / `expectedWriteEpoch`）**、実行中の `readOnlyByAi` 編集ロック、ワンクリックの **`revertLastAiTurn()`** ロールバックで保護されます。
- **インタラクティブ FMV ディレクタースキル＆メディアプラグイン**：組み込みの `openfmv-interactive-fmv-director` スキルがプロットから分岐グラフ・フリーズ選択肢・QTE シーンを組み立て、外部 **Media MCP サーバー** や **Jimeng Short Drama CLI（`jimeng-novel`）** プラグインで生成した素材をそのままプロジェクトへ取り込み・配置できます。

### 5. ローカルワークスペース、素材ライブラリ＆無限キャンバススタジオ
- **プロジェクトワークスペース（`/projects`）**：`schemaVersion: 2` ローカルプロジェクトの検索・並び替え・複製・インポート / バックアップと安全な書き込み保護を提供します。
- **ローカル素材ライブラリ（`/assets`）**：`video`・`image`・`audio`・`text` をプロジェクト内フォルダーへコピー管理し、Electron のカスタム `openfmv-media://` プロトコルで高速ストリーミング再生します。
- **アセットスタジオ（`/asset-studio`）**：`tldraw` ベースの無限キャンバス上で画像・動画・テキストメモを視覚的に並べて整理できます。

### 6. 決定論的 WebM ベイク・スタンドアロン書き出し
- **セグメントベイク（`segmentBaker.ts` + `electron/exporter.js`）**：書き出し時に `pauseOnShow` ボタンと QTE ウィンドウ境界でタイムラインを分割し、マルチトラック合成および調色済みの `.webm` セグメント（`metadata.bakedNodes`）を事前生成。ローカル素材と共有ランタイムを同梱し、再生時の合成負荷がない自己完結型パッケージを出力します。

## 制作ワークフロー

1. **ローカルプロジェクトを作成または開く**：`/projects` でプロジェクト（`schemaVersion: 2` JSON + ローカル素材コピー）を用意します。
2. **素材を取り込む・生成する**：`/assets` にローカルファイルを取り込むか、AI ドロワーから Media MCP / Jimeng CLI プラグインで素材を生成して自動インポートします。
3. **`/editor` でストーリー構造を設計する**：手動または AI ディレクタースキルで `start`・`scene`・`end` ノードを作成・接続します。
4. **`/nodes` で各シーンを仕上げる**：`NodeTimeline v3` でマルチトラック映像・音声、キーフレーム、Take 切替、6 チャンネル調色、`normal` 選択肢・`qte` アクションボタンを配置します。
5. **分岐出力を接続してプレビューする**：`/editor` ですべての `button:<id>:click` と `button:<id>:timeout` を配線し、ノード内ライブプレビューや `/play/[id]` で動作確認します。
6. **スタンドアロンパッケージを書き出す**：WebM セグメントベイクとローカル素材バンドルを実行し、ローカル共有やテスト再生にすぐ使えるパッケージを出力します。

## プロダクトツアー

### AI ディレクターによるリアルタイム制作とブループリント（`/editor`）

AI ディレクターが分岐型 SF インタラクティブ作品（『月背最后一盏灯』）をキャンバス上でリアルタイムに組み上げる様子です。実行中は `AgentWorkspaceAura` と `readOnlyByAi` ロックで保護され、`@jimeng-cli` がクレジットを見積もったうえで 4 本のシーン動画を生成し、11 個のループバック MCP ツールが全分岐と QTE を接続。完了後は `NodeFloatingToolbar` からワンクリックでノード内ライブプレビューを実行できます。

![OpenFMV AI ディレクターによるリアルタイム分岐制作](./public/readme/openfmv-ai-director.png)

### シーンタイムライン＆QTE プリセット（`/nodes` · `NodeTimeline v3`）

ノードごとの独立した `NodeTimeline v3` で **インタラクションパレット**（`ボタン`・`ポーズ待機`・`QTE · クリック`・`QTE · キー`）と **シーン素材ビン** を切り替え、マルチトラック編集・キーフレーム・6 チャンネル調色を行います。

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./public/readme/openfmv-timeline-interactions.jpg" alt="NodeTimeline v3 インタラクションプリセット" width="100%" />
      <br />
      <strong>インタラクションパレット</strong> — 通常選択肢、ポーズ待機、クリック QTE、キー入力 QTE をワンクリックで配置できます。
    </td>
    <td width="50%" valign="top">
      <img src="./public/readme/openfmv-timeline-assets.jpg" alt="NodeTimeline v3 素材ビンとインスペクター" width="100%" />
      <br />
      <strong>素材ビン＆マルチトラックステージ</strong> — ローカル動画・画像・音声をタイムラインへドラッグし、OpenReel プレビューとインスペクターで調整します。
    </td>
  </tr>
</table>

### ローカル Agent エンジン＆マルチモーダル MCP プラグイン（`設定`）

Paseo ローカル Agent エンジンとマルチモーダルメディアプラグイン（**Fal Media Hub**、**MiniMax Multimodal**、**ElevenLabs Audio**、**Kling Video**、**Volcengine / Doubao Media**、**ComfyUI Local Workflow**、**Jimeng Short Drama CLI（`@jimeng-cli`）**）を一元管理できます。

![OpenFMV ローカル Agent エンジンとマルチモーダル MCP プラグイン設定](./public/readme/openfmv-ai-plugins.jpg)

### ローカルプロジェクトワークスペース（`/projects`）

プロンプト入力から Agent と共同制作を始めたり、`schemaVersion: 2` ローカルプロジェクトの新規作成・インポート、各ワークフロー（`FLOW` / `TRACKS` / `PLAY` / `CANVAS` / `PLUGINS` / `BUNDLE`）への移動、最近のプロジェクトと AI セッション管理を完全ローカルで行えます。

![OpenFMV ローカルプロジェクトワークスペース](./public/readme/openfmv-projects.jpg)

## システムアーキテクチャと設計境界

```mermaid
flowchart LR
    UI["UI サーフェス<br/>/projects · /editor · /nodes · /assets · /asset-studio"] --> Store["useProjectStore.dispatch(command)<br/>app/_core/ (Schema v2 · Timeline v3 · Rules · Undo/Redo)"]
    AI["AI コントロールプレーン<br/>Paseo サンドボックス + 11 ツール ループバック MCP"] --> Store
    Store --> Persist["ローカル永続化<br/>プロジェクト JSON + openfmv-media:// 素材"]
    Store --> Media["OpenReel メディアエンジン<br/>Compositor · MediaPool · AudioMixer · ColorGrading"]
    Store --> Runtime["共有ランタイム<br/>shared/runtimeCore.mjs"]
    Media --> Preview["ライブプレビュー & /play"]
    Runtime --> Preview
    Media --> Export["WebM セグメントベイカー & エクスポーター<br/>electron/exporter.js"]
    Runtime --> Export
```

### 主要なアーキテクチャ規約
- **単一ミューテーションパイプライン**：UI 操作と AI MCP ツール呼び出しのすべてが `useProjectStore.getState().dispatch(command)` を経由し、Zod バリデーション（`schemaVersion: 2`、`NodeTimeline v3`）、スナップショット型 Undo/Redo、`writeEpoch` 楽観的排他制御が適用されます。
- **厳格なローカルファースト境界**：OpenFMV は意図的に **ユーザーアカウント、クラウド同期、ホスト型データベース、クラウド素材ホスティングを含みません**。
- **タイムラインを唯一の真実源に**：シーンのメディアと時間ベースのインタラクションはすべて `node.data.timeline`（`version: 3`）に格納され、ライブ再生と書き出しパッケージの双方が `shared/runtimeCore.mjs` からコンパイルされます。
- **旧形式プロジェクトの明示的拒否**：`schemaVersion !== 2` の旧プロジェクトファイルは暗黙的な移行を行わず、サポート対象外として明示的に拒否します。

## 技術スタック

- **フレームワーク**：Next.js 16（App Router）、React 19、TypeScript（strict モード）
- **デスクトップシェル**：Electron 42、Electron Builder、`electron-updater`
- **グラフ＆キャンバス**：`@xyflow/react` 12（ブループリントエディター）、`dagre`、`tldraw` 5（アセットスタジオ）
- **状態管理＆検証**：Zustand 5、Zod 4
- **メディアエンジン**：OpenReel Canvas2D / OffscreenCanvas コンポジター、Web Audio API ミキサー、MediaRecorder WebM ベイカー
- **AI コントロールプレーン**：`@getpaseo/client`、`@assistant-ui/react`、ループバック Streamable HTTP MCP
- **スタイリング＆多言語**：Tailwind CSS（`openfmv-*` ウォームストーンダークトークン）、Radix UI、Lucide アイコン、`next-intl`（`en`、`zh-CN`、`ja`、`ko`）
- **テスト**：Vitest、Happy DOM

## クイックスタート

### 動作要件
- Node.js 20 以上
- npm
- 現時点の主要デスクトップパッケージ対象は Windows です

### 依存関係のインストール

```bash
npm install
```

### Web アプリを起動

```bash
npm run dev
```

起動後、`http://localhost:3000` を開きます。

### デスクトップアプリを開発モードで起動

```bash
npm run desktop:dev
```

### Next.js アプリをビルド

```bash
npm run build
```

### デスクトップインストーラーをパッケージ化

```bash
npm run package:desktop
```

パッケージ化されたデスクトップアプリは、バックグラウンドで組み込みのローカル Next.js standalone サーバーを起動し、準備完了後にメインウィンドウを表示します。ローカルサービスに接続できない場合は、実行ログのパス付き診断ページが表示されます。

## よく使うコマンド

```bash
npm run dev                 # IPC 契約をビルドして Next.js 開発サーバーを起動
npm run desktop             # IPC 契約をビルドして Electron を起動
npm run desktop:dev         # デスクトップ開発モード
npm run desktop:standalone  # Next.js standalone ビルドで Electron を起動
npm run ipc:build           # shared/ipc-contract.ts をコンパイル
npm run locale:guard        # 4 言語の next-intl メッセージ整合性を検証
npm run build               # IPC 契約と本番用 Next.js バンドルをビルド
npm run package:desktop     # ビルド後 Electron Builder でデスクトップをパッケージ化
npm run lint                # app/electron/shared/scripts/__tests__ に ESLint を実行
npm run test:run            # IPC 契約をビルドして Vitest 全テストを 1 回実行
```

単一のテストファイルを実行：

```bash
npx vitest run path/to/test.test.ts
```

単一のテストケースを実行：

```bash
npx vitest run path/to/test.test.ts -t "test name"
```

## プロジェクト構成

```text
app/
  _core/                ドメインスキーマ (v2/v3)、純粋コマンド、ルール、AI ブリッジ、メディアエンジン、ストア
    schema.ts           OpenFMVProject v2 & NodeTimeline v3 型・デフォルト値・Zod スキーマ
    store.ts            useProjectStore（dispatch、スナップショット Undo/Redo、自動保存、readOnlyByAi、writeEpoch）
    persistence.ts      Electron・ブラウザー永続化とローカル素材収集
    commands/           純粋コマンドハンドラー（graph、timeline、assets、project）
    rules/              グラフ接続ルール、出力ハンドル、スナップ、配置、ルーラー、スタイル
    ai/                 AgentBackend 型、セッション管理、11 ツール MCP -> dispatch ブリッジ
    media-engine/       OpenReel コンポジター、6 チャンネル調色、メディアプール、ミキサー、WebM ベイカー
  _components/          モジュラー React UI コンポーネント
    ai/                 エディター専用 Paseo AI ドロワー、AssistantThread、ツール / 推論表示
    assets/             tldraw 無限キャンバス アセットスタジオ UI
    editor/             ブループリントグラフ＆ノード内プレビューストア
    local/              デスクトップウィンドウ枠、ナビゲーション、Paseo / メディアプラグイン設定、プロジェクト一覧
    modals/             共通確認・リネームモーダル
    nodes/              React Flow ノードカード、InNodeLiveStage、NodeFloatingToolbar
    player/             分割型ランタイムプレイヤー（PlayerOverlay、MediaStageLayer、usePlayerSession）
    timeline/           モジュラー NodeTimeline v3 エディター、CompositorCanvasStage、InteractionLayer
    ui/                 共通 UI プリミティブと統一アイコンシステム
  _hooks/               共通 React フック
  _registry/            ノード型定義レジストリ
  _types/               共通 TypeScript 型
  _utils/               ランタイムラッパー、メディア URL・ロケールパスユーティリティ
  api/                  ローカル Next.js API ルート（Paseo プローブ / プロバイダー設定含む）
  editor/               ブループリントエディタールート
  nodes/                NodeTimeline v3 シーンエディタールート
  play/[id]/            インタラクティブプレイヤールート
  projects/             ローカルプロジェクトワークスペースルート
  assets/               プロジェクト素材ライブラリルート
  asset-studio/         無限キャンバス アセットスタジオルート
electron/
  ai/                   ループバック MCP サーバー、PaseoAgentBackend、ディレクタースキル、Jimeng CLI プラグイン
  main.js               Electron メインプロセス、IPC ハンドラー、ローカルサーバー起動
  preload.js            Electron preload API ブリッジ
  exporter.js           ベイク済み WebM セグメント対応 v2/v3 スタンドアロン書き出し器
  media-protocol.js     カスタム openfmv-media:// ローカル素材ストリーミングプロトコル
  auto-updates.js       デスクトップ自動アップデート処理
shared/
  runtimeCore.mjs       ライブプレイヤーとエクスポーター共通の v3 ランタイム
  graphRuntimeCore.mjs  共有グラフランタイムヘルパー
  ipc-contract.ts       IPC 契約ソース（npm run ipc:build でコンパイル）
  assetPaths.js         共有ローカル素材パス正規化
  ai-definitions.js     メディア・AI プロバイダー定義
messages/
  *.json                next-intl ロケールファイル（en、zh-CN、ja、ko）
public/
  readme/               README スクリーンショットおよび特長イラスト
__tests__/
  unit/                 Vitest ユニット＆統合テストスイート
```

## 書き出し・デスクトップパッケージング・自動更新

- **スタンドアロン書き出し**：`pauseOnShow` ボタンと QTE 境界でセグメント分割点を決定論的に計算し、対応環境ではマルチトラック合成・調色済みの `.webm` セグメントをベイクした上で `schemaVersion === 2` を検証し、ローカル素材と共有ランタイムを `assets/` 付きでバンドルします。
- **デスクトップパッケージング**：Electron Builder により `dist/`（git 管理外）へ出力します。パッケージ化前に `public/logo.svg` から `build/icons/icon.ico` と `build/icons/icon.png` が自動生成されます。
- **Windows 自動更新**：NSIS インストーラー成果物（`*.exe`、`latest.yml`、`*.blockmap`）を生成します。`package.json` の `version` を更新し、ローカルビルドには `npm run package:desktop`、公開には `npm run release:desktop` を実行します。詳細は [DESKTOP_AUTO_UPDATE.md](./DESKTOP_AUTO_UPDATE.md) を参照してください。

## コントリビューション

OpenFMV は活発に開発が進んでいます。変更は焦点を絞り、ローカルファースト、厳格な型チェック（`npx tsc --noEmit`）、`dispatch(command)` および `NodeTimeline v3` アーキテクチャに沿った形で提出してください。PR 作成前に `npm run lint`、`npm run locale:guard`、`npm run test:run` の実行をお願いします。

## 謝辞

OpenFMV は Next.js、Electron、React Flow、Zustand、Tailwind CSS、Paseo、tldraw をはじめとするオープンソース JavaScript エコシステムの上に構築されています。

インスピレーションとアーキテクチャの参考として、以下のオープンソースプロジェクトに感謝します：

- [OpenCut-app/OpenCut](https://github.com/OpenCut-app/OpenCut)
- [nexu-io/open-design](https://github.com/nexu-io/open-design)

## ライセンス

MIT
