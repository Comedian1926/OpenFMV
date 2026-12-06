# OpenFMV

<p align="center">
  <img src="./public/logo.png" alt="OpenFMV Logo" width="120" />
</p>

<p align="center">
  <strong>로컬 우선, AI Native 비주얼 비선형 스토리텔링 &amp; 인터랙티브 FMV 에디터.</strong>
</p>

<p align="center">
  <mark><strong>이 프로젝트는 빠르게 발전하고 있습니다. 앞으로의 업데이트를 기대해 주세요.</strong></mark>
</p>

<p align="center">
  <a href="./readme.md">English</a> · <a href="./README.zh-CN.md">简体中文</a> · <a href="./README.ja.md">日本語</a> · 한국어
</p>

OpenFMV는 인터랙티브 영상(FMV), 분기형 내러티브, QTE 기반 인터랙티브 숏드라마, 로컬에서 독립 실행 가능한 스토리 패키지를 제작하기 위한 **Next.js 16 + Electron** 데스크톱 에디터입니다.

상위 스토리 구조와 장면별 미디어·인터랙션 타이밍을 두 개의 전용 워크스페이스로 명확히 분리합니다. **블루프린트 그래프(`/editor`)**는 분기 흐름을 담당하고, **NodeTimeline v3(`/nodes`)**는 멀티트랙 합성, 6채널 실시간 색보정, 선택지 버튼 및 QTE 제작을 담당합니다. 내장 **OpenReel 클라이언트 미디어 엔진**이 60fps 실시간 미리보기와 결정론적 WebM 세그먼트 베이킹을 제공하며, **AI Native 컨트롤 플레인(Paseo + 루프백 MCP)**을 통해 로컬 AI 에이전트가 수동 편집과 동일한 `dispatch` 파이프라인으로 장면을 검사·제작·연결할 수 있습니다. 모든 프로젝트(`schemaVersion: 2`), 복사된 로컬 에셋, 내보내기 패키지는 사용자 기기에 100% 로컬로 보관되며 계정 시스템, 클라우드 데이터베이스, 호스팅 스토리지 의존성이 없습니다.

![OpenFMV 블루프린트 및 AI 디렉터 워크스페이스](./public/readme/openfmv-editor-overview.png)

## 제품 하이라이트

<table>
  <tr>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-blueprint.png" alt="블루프린트 스토리 그래프" width="100%" />
      <br />
      <strong>블루프린트 스토리 그래프</strong><br />
      <code>start</code>, <code>scene</code>, <code>end</code> 노드를 결정론적 선택지·QTE 핸들로 연결하고 캔버스 스냅과 노드 내 실시간 미리보기를 지원합니다.
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-preview.png" alt="NodeTimeline v3 & QTE" width="100%" />
      <br />
      <strong>NodeTimeline v3 &amp; QTE</strong><br />
      비디오·이미지·오디오 멀티트랙 편집과 키프레임, 6채널 색보정, 멀티 Take 전환, 정지 선택 버튼, 제한 시간 QTE를 지원합니다.
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-assets.png" alt="로컬 에셋 & 스튜디오" width="100%" />
      <br />
      <strong>로컬 에셋 &amp; 스튜디오</strong><br />
      <code>openfmv-media://</code> 프로토콜로 로컬 미디어를 안전하게 스트리밍하고 <code>tldraw</code> 무한 캔버스에서 시각 자료를 정리합니다.
    </td>
    <td width="25%" valign="top">
      <img src="./public/readme/feature-readme-export.png" alt="WebM 베이킹 내보내기" width="100%" />
      <br />
      <strong>WebM 베이킹 내보내기</strong><br />
      일시정지 및 QTE 경계에서 타임라인을 분할해 WebM 세그먼트를 사전 렌더링하여 실시간 합성 부하가 없는 독립 실행 패키지를 생성합니다.
    </td>
  </tr>
</table>

## 핵심 기능

### 1. 블루프린트 스토리 그래프(`/editor`) & 노드 내 실시간 미리보기
- **비선형 스토리 토폴로지**: React Flow 캔버스에서 `start`, `scene`, `end` 노드를 배치하고 결정론적 핸들 연결(`node:default`, `button:<id>:click`, `button:<id>:timeout`), 끊어진 엣지 자동 정리, 캔버스 스냅을 제공합니다.
- **노드 내 실시간 미리보기(In-Node Live Preview)**: `InNodeLiveStage`와 `NodeFloatingToolbar`로 화면 전환 없이 블루프린트 노드 카드 안에서 직접 장면을 재생하고 검토할 수 있습니다.
- **명확한 역할 분리**: `/editor`는 스토리 흐름, 연결 규칙, 텍스트/프롬프트 메타데이터만 담당하며 모든 장면 미디어와 인터랙션은 `node.data.timeline`에 저장됩니다.

### 2. 장면 멀티트랙 타임라인(`/nodes` · `NodeTimeline v3`)
- **노드별 독립 타임라인**: 각 노드는 `media` 트랙(`main`, `overlay`, `audio`)과 `interaction` 트랙으로 구성된 독립 `NodeTimeline v3`를 가집니다.
- **풍부한 미디어 편집**: `video`, `image`, `audio` 클립에 키프레임 애니메이션(`opacity`, `rotation`, `x`, `y`, `width`, `height`, `volume`, `linear` / `hold` 보간), 배속 및 피치 유지, 프리즈 프레임, 오디오 분리, 북마크, 장면별 **멀티 Take 전환(`takes`)**을 지원합니다.
- **선택지 버튼 & QTE 인터랙션 클립**(`/nodes` 인터랙션 팔레트 4종 빠른 프리셋: **버튼**, **일시정지 대기**, **QTE · 클릭**, **QTE · 키 입력**):
  - **`normal` 선택지 버튼**: `pauseOnShow` 결정 정지 프레임, 정규화 `rect` 배치, 커스텀 스타일 프리셋(`solid`, `outline`, `glass`, `ghost`), 모양(`rounded`, `pill`, `square`, `oval`, `diamond`, `hexagon`), 색상·테두리·그림자·배경 이미지를 지원하며 `button:<id>:click` 핸들을 노출합니다.
  - **`qte` 액션 버튼**: 제한 시간 챌린지(`click` 클릭 횟수 또는 `space` 키 입력, 프롬프트, 카운트다운 및 큐 오버레이)를 지원하며 `button:<id>:click`(성공)과 `button:<id>:timeout`(시간 초과) 두 분기 출력을 모두 제공합니다.

### 3. OpenReel 클라이언트 미디어 엔진 & 실시간 색보정
- **멀티트랙 Canvas 합성(`OpenReelCompositor`)**: `main` 및 `overlay` 비주얼 트랙을 결정론적 Z-순서로 Canvas2D / OffscreenCanvas에 실시간 합성하여 `/nodes` 편집 미리보기와 `/play` 라이브 재생을 모두 구동합니다.
- **60fps 부드러운 스크러빙(`MediaElementPool`)**: 스마트 시크 병합(Seek Coalescing)으로 빠른 스크러빙 시 `<video>` 시크 지연을 제거하고, `TrackArea`와 `ClipInspector`를 60fps `playheadTime` 구독에서 완전히 격리합니다.
- **Web Audio 멀티트랙 믹싱(`OpenReelAudioMixer`)**: 비디오 음성과 오디오 클립을 믹싱하며 트랙/클립 음소거, 키프레임 게인(`[0..2]`), 재생 속도, 피치 유지를 지원합니다.
- **6채널 실시간 색보정**: `ClipInspector`에서 클립별로 `brightness`, `contrast`, `saturation`, `temperature`, `tint`, `blur`를 실시간 조절할 수 있습니다.

### 4. AI Native 컨트롤 플레인(Paseo + 루프백 MCP + 디렉터 스킬)
- **Paseo 에이전트 런타임(`@getpaseo/client`)**: 로컬 코딩/에이전트 프로바이더(Claude Code, Codex, GitHub Copilot, OpenCode, Pi, OMP, ACP 및 커스텀 프로바이더)를 격리된 임시 샌드박스 `cwd`에서 실행해 프로젝트 폴더를 직접 변경하지 않습니다.
- **에디터 AI 드로어(`EditorAiPanel`)**: `/editor`와 `/nodes`에 통합된 `@assistant-ui/react` 기반 멀티 세션 채팅 UI로 추론 과정 표시, 구조화된 툴 호출 카드, `@` 플러그인 멘션을 지원합니다.
- **11개 도구 루프백 Streamable HTTP MCP 서버**: Electron 메인 프로세스가 로컬 루프백 전용(`127.0.0.1:0`) 및 세션별 회전 256-bit Bearer 토큰으로 보호되는 MCP 서버를 호스팅하며 3계층 11개 도구를 제공합니다:
  - *검사 및 검증*: `graph.get`, `timeline.get`, `project.list_assets`
  - *그래프 구조*: `graph.add_node`, `graph.update_node`, `graph.connect`, `graph.remove_node`
  - *타임라인 및 에셋*: `timeline.add_media_clip`, `timeline.split_clip`, `timeline.add_button`, `project.import_asset`
- **통합 Dispatch 및 안전 가드**: 모든 AI 변경은 `useProjectStore.getState().dispatch(command, { source: 'ai' })`를 거치며 **낙관적 동시성 제어(`writeEpoch` / `expectedWriteEpoch`)**, AI 턴 실행 중 `readOnlyByAi` 편집 잠금, 원클릭 **`revertLastAiTurn()`** 롤백을 제공합니다.
- **인터랙티브 FMV 디렉터 스킬 & 미디어 플러그인**: 내장 `openfmv-interactive-fmv-director` 스킬이 스토리 개요를 분기 그래프, 결정 정지 장면, QTE 시퀀스로 분해하며 외부 **Media MCP 서버** 및 **Jimeng Short Drama CLI(`jimeng-novel`)** 플러그인과 연동해 미디어를 생성하고 캔버스와 타임라인에 바로 가져올 수 있습니다.

### 5. 로컬 워크스페이스, 에셋 라이브러리 & 무한 캔버스 스튜디오
- **프로젝트 워크스페이스(`/projects`)**: `schemaVersion: 2` 로컬 프로젝트의 검색, 정렬, 복제, 가져오기/내보내기 백업과 쓰기 보호 저장을 지원합니다.
- **로컬 에셋 라이브러리(`/assets`)**: `video`, `image`, `audio`, `text` 파일을 로컬 프로젝트 폴더에 복사 관리하고 Electron의 커스텀 `openfmv-media://` 프로토콜로 안전하게 스트리밍합니다.
- **에셋 스튜디오(`/asset-studio`)**: `tldraw` 기반 무한 캔버스에서 이미지, 영상, 스크립트 노트를 시각적으로 배치하고 정리할 수 있습니다.

### 6. 결정론적 WebM 베이킹 독립 내보내기
- **세그먼트 베이킹(`segmentBaker.ts` + `electron/exporter.js`)**: 내보내기 시 `pauseOnShow` 버튼 및 QTE 경계에 따라 세그먼트를 분할하고 멀티트랙 합성 및 색보정이 반영된 `.webm` 세그먼트(`metadata.bakedNodes`)를 사전 렌더링합니다. 로컬 에셋과 공유 런타임을 함께 패키징해 실시간 합성 부하 없이 가볍게 재생할 수 있습니다.

## 제작 워크플로

1. **로컬 프로젝트 생성 또는 열기**: `/projects`에서 로컬 프로젝트(`schemaVersion: 2` JSON + 로컬 에셋 사본)를 시작합니다.
2. **에셋 가져오기 또는 생성**: `/assets`로 로컬 파일을 가져오거나 AI 드로어에서 Media MCP / Jimeng CLI 플러그인으로 생성해 자동 등록합니다.
3. **`/editor`에서 스토리 블루프린트 구성**: 수동 또는 AI 디렉터 스킬로 `start`, `scene`, `end` 노드를 만들고 연결합니다.
4. **`/nodes`에서 장면 타임라인 편집**: `NodeTimeline v3`에서 멀티트랙 미디어, 키프레임, 멀티 Take 전환, 6채널 색보정, `normal` 선택지 및 `qte` 액션 버튼을 배치합니다.
5. **분기 출력 연결 및 미리보기**: `/editor`에서 모든 `button:<id>:click`과 `button:<id>:timeout` 핸들을 연결하고 노드 내 실시간 미리보기나 `/play/[id]`에서 테스트합니다.
6. **독립 실행 패키지 내보내기**: WebM 세그먼트 베이킹과 로컬 에셋 번들링을 수행해 공유·테스트 가능한 로컬 패키지를 생성합니다.

## 제품 둘러보기

### AI 디렉터 실시간 제작 & 스토리 블루프린트(`/editor`)

AI 디렉터가 캔버스 위에서 분기형 SF 인터랙티브 작품(《月背最后一盏灯》)을 실시간으로 완성하는 흐름입니다. 작업 중 `AgentWorkspaceAura`와 `readOnlyByAi` 잠금이 그래프를 보호하고, `@jimeng-cli`가 크레딧을 견적한 뒤 4개의 장면 영상을 생성하며 11개 루프백 MCP 도구가 모든 선택지와 QTE 분기를 연결합니다. 완료 후에는 `NodeFloatingToolbar`로 즉시 노드 내 실시간 미리보기를 실행할 수 있습니다.

![OpenFMV AI 디렉터 실시간 분기 제작](./public/readme/openfmv-ai-director.png)

### 장면 타임라인 & QTE 프리셋(`/nodes` · `NodeTimeline v3`)

각 장면의 독립 `NodeTimeline v3`에서 **인터랙션 팔레트**(`버튼`, `일시정지 대기`, `QTE · 클릭`, `QTE · 키 입력`)와 **장면 에셋 빈**을 전환하며 멀티트랙 편집, 키프레임, 6채널 실시간 색보정을 수행합니다.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./public/readme/openfmv-timeline-interactions.jpg" alt="NodeTimeline v3 인터랙션 프리셋" width="100%" />
      <br />
      <strong>인터랙션 팔레트</strong> — 일반 선택지 버튼, 일시정지 대기, 클릭 QTE, 키 입력 QTE를 인터랙션 트랙에 바로 추가합니다.
    </td>
    <td width="50%" valign="top">
      <img src="./public/readme/openfmv-timeline-assets.jpg" alt="NodeTimeline v3 에셋 빈 및 인스펙터" width="100%" />
      <br />
      <strong>에셋 빈 &amp; 멀티트랙 스테이지</strong> — 로컬 비디오·이미지·오디오를 드래그해 배치하고 OpenReel 미리보기와 인스펙터로 정밀 편집합니다.
    </td>
  </tr>
</table>

### 로컬 Agent 엔진 & 멀티모달 MCP 플러그인(`설정`)

Paseo 로컬 Agent 코어 엔진과 멀티모달 미디어 플러그인(**Fal Media Hub**, **MiniMax Multimodal**, **ElevenLabs Audio**, **Kling Video**, **Volcengine / Doubao Media**, **ComfyUI Local Workflow**, **Jimeng Short Drama CLI(`@jimeng-cli`)**)을 한곳에서 구성할 수 있습니다.

![OpenFMV 로컬 Agent 엔진 및 멀티모달 MCP 플러그인 설정](./public/readme/openfmv-ai-plugins.jpg)

### 로컬 프로젝트 워크스페이스(`/projects`)

프롬프트 입력으로 Agent와 바로 제작을 시작하고, `schemaVersion: 2` 로컬 프로젝트 생성·가져오기, 각 모듈(`FLOW`, `TRACKS`, `PLAY`, `CANVAS`, `PLUGINS`, `BUNDLE`) 빠른 이동, 최근 프로젝트와 AI 세션 관리를 모두 로컬에서 수행합니다.

![OpenFMV 로컬 프로젝트 워크스페이스](./public/readme/openfmv-projects.jpg)

## 시스템 아키텍처 및 설계 경계

```mermaid
flowchart LR
    UI["UI 서피스<br/>/projects · /editor · /nodes · /assets · /asset-studio"] --> Store["useProjectStore.dispatch(command)<br/>app/_core/ (Schema v2 · Timeline v3 · Rules · Undo/Redo)"]
    AI["AI 컨트롤 플레인<br/>Paseo 샌드박스 + 11 도구 루프백 MCP"] --> Store
    Store --> Persist["로컬 영속화<br/>프로젝트 JSON + openfmv-media:// 에셋"]
    Store --> Media["OpenReel 미디어 엔진<br/>Compositor · MediaPool · AudioMixer · ColorGrading"]
    Store --> Runtime["공유 런타임<br/>shared/runtimeCore.mjs"]
    Media --> Preview["라이브 미리보기 & /play"]
    Runtime --> Preview
    Media --> Export["WebM 세그먼트 베이커 & 익스포터<br/>electron/exporter.js"]
    Runtime --> Export
```

### 핵심 아키텍처 불변 조건
- **단일 변경 파이프라인**: 사용자 조작과 AI MCP 도구 호출 모두 `useProjectStore.getState().dispatch(command)`를 통해서만 실행되며 Zod 검증(`schemaVersion: 2`, `NodeTimeline v3`), 스냅샷 Undo/Redo, `writeEpoch` 낙관적 동시성 검사를 거칩니다.
- **엄격한 로컬 우선 경계**: OpenFMV는 의도적으로 **사용자 계정, 클라우드 동기화, 호스팅 데이터베이스, 클라우드 미디어 호스팅을 포함하지 않습니다**.
- **타임라인 단일 진실 공급원**: 장면 미디어와 시간 기반 인터랙션은 모두 `node.data.timeline`(`version: 3`)에 저장되며 라이브 재생과 내보내기 모두 `shared/runtimeCore.mjs`에서 컴파일됩니다.
- **구버전 프로젝트 명시적 거부**: `schemaVersion !== 2`인 구버전 프로젝트 파일은 암묵적 마이그레이션 없이 미지원 오류로 명시적으로 거부합니다.

## 기술 스택

- **프레임워크**: Next.js 16(App Router), React 19, TypeScript(strict 모드)
- **데스크톱 셸**: Electron 42, Electron Builder, `electron-updater`
- **그래프 & 캔버스**: `@xyflow/react` 12(블루프린트 에디터), `dagre`, `tldraw` 5(에셋 스튜디오)
- **상태 & 검증**: Zustand 5, Zod 4
- **미디어 엔진**: OpenReel Canvas2D / OffscreenCanvas 컴포지터, Web Audio API 믹서, MediaRecorder WebM 베이커
- **AI 컨트롤 플레인**: `@getpaseo/client`, `@assistant-ui/react`, 루프백 Streamable HTTP MCP
- **스타일 & 다국어**: Tailwind CSS(`openfmv-*` 웜 스톤 다크 토큰), Radix UI, Lucide 아이콘, `next-intl`(`en`, `zh-CN`, `ja`, `ko`)
- **테스트**: Vitest, Happy DOM

## 빠른 시작

### 요구 사항
- Node.js 20 이상
- npm
- 현재 주요 데스크톱 패키징 대상은 Windows입니다

### 의존성 설치

```bash
npm install
```

### 웹 앱 실행

```bash
npm run dev
```

브라우저에서 `http://localhost:3000`을 엽니다.

### 개발 모드로 데스크톱 앱 실행

```bash
npm run desktop:dev
```

### Next.js 앱 빌드

```bash
npm run build
```

### 데스크톱 앱 패키징

```bash
npm run package:desktop
```

패키징된 데스크톱 앱은 백그라운드에서 내장 로컬 Next.js standalone 서버를 시작한 뒤 준비되면 메인 창을 엽니다. 로컬 서비스에 연결할 수 없는 경우 런타임 로그 경로가 포함된 진단 화면이 표시됩니다.

## 주요 명령어

```bash
npm run dev                 # IPC 계약 빌드 후 Next.js 개발 서버 실행
npm run desktop             # IPC 계약 빌드 후 Electron 실행
npm run desktop:dev         # 데스크톱 개발 모드
npm run desktop:standalone  # Next.js standalone 빌드로 Electron 실행
npm run ipc:build           # shared/ipc-contract.ts 컴파일
npm run locale:guard        # 4개 언어 next-intl 메시지 일치 여부 검증
npm run build               # IPC 계약 및 프로덕션 Next.js 번들 빌드
npm run package:desktop     # 빌드 후 Electron Builder로 데스크톱 패키징
npm run lint                # app/electron/shared/scripts/__tests__ ESLint 실행
npm run test:run            # IPC 계약 빌드 후 전체 Vitest 테스트 1회 실행
```

단일 테스트 파일 실행:

```bash
npx vitest run path/to/test.test.ts
```

특정 이름의 테스트 실행:

```bash
npx vitest run path/to/test.test.ts -t "test name"
```

## 프로젝트 구조

```text
app/
  _core/                도메인 스키마(v2/v3), 순수 커맨드, 규칙, AI 브리지, 미디어 엔진 & 스토어
    schema.ts           OpenFMVProject v2 & NodeTimeline v3 타입, 기본값, Zod 스키마
    store.ts            useProjectStore(dispatch, 스냅샷 Undo/Redo, 자동 저장, readOnlyByAi, writeEpoch)
    persistence.ts      Electron 및 브라우저 영속화, 로컬 에셋 수집
    commands/           순수 커맨드 핸들러(graph, timeline, assets, project)
    rules/              그래프 규칙, 출력 핸들, 스냅, 배치, 눈금자, 버튼 스타일
    ai/                 AgentBackend 타입, 세션 저장소 & 11 도구 MCP -> dispatch 브리지
    media-engine/       OpenReel 컴포지터, 6채널 색보정, 미디어 풀, 오디오 믹서, WebM 베이커
  _components/          모듈형 React UI 컴포넌트
    ai/                 에디터 전용 Paseo AI 드로어, AssistantThread, 도구/추론 표시
    assets/             tldraw 무한 캔버스 에셋 스튜디오 UI
    editor/             블루프린트 그래프 에디터 및 노드 내 미리보기 스토어
    local/              데스크톱 창 프레임, 내비게이션, Paseo/미디어 플러그인 설정, 프로젝트 목록
    modals/             공통 확인 및 이름 변경 모달
    nodes/              React Flow 노드 카드, InNodeLiveStage, NodeFloatingToolbar
    player/             분리형 런타임 플레이어(PlayerOverlay, MediaStageLayer, usePlayerSession)
    timeline/           모듈형 NodeTimeline v3 에디터, CompositorCanvasStage, InteractionLayer
    ui/                 공통 UI 프리미티브 및 통합 아이콘 시스템
  _hooks/               공통 React 훅
  _registry/            노드 타입 정의 레지스트리
  _types/               공통 TypeScript 타입
  _utils/               런타임 래퍼, 미디어 URL 및 로케일 경로 유틸리티
  api/                  로컬 Next.js API 라우트(Paseo 프로브 및 프로바이더 설정 포함)
  editor/               블루프린트 그래프 에디터 라우트
  nodes/                NodeTimeline v3 장면 에디터 라우트
  play/[id]/            인터랙티브 플레이어 라우트
  projects/             로컬 프로젝트 워크스페이스 라우트
  assets/               프로젝트 에셋 라이브러리 라우트
  asset-studio/         무한 캔버스 에셋 스튜디오 라우트
electron/
  ai/                   루프백 MCP 서버, PaseoAgentBackend, 디렉터 스킬, Jimeng CLI 플러그인
  main.js               Electron 메인 프로세스, IPC 핸들러 및 로컬 서버 부트스트랩
  preload.js            Electron preload API 브리지
  exporter.js           베이크 WebM 세그먼트 지원 v2/v3 독립 패키지 익스포터
  media-protocol.js     커스텀 openfmv-media:// 로컬 에셋 스트리밍 프로토콜
  auto-updates.js       데스크톱 자동 업데이트 핸들러
shared/
  runtimeCore.mjs       라이브 플레이어와 익스포터 공용 v3 런타임
  graphRuntimeCore.mjs  공유 그래프 런타임 헬퍼
  ipc-contract.ts       IPC 계약 소스(npm run ipc:build로 컴파일)
  assetPaths.js         공유 로컬 에셋 경로 정규화
  ai-definitions.js     미디어 및 AI 프로바이더 정의
messages/
  *.json                next-intl 다국어 파일(en, zh-CN, ja, ko)
public/
  readme/               README 스크린샷 및 기능 아트워크
__tests__/
  unit/                 Vitest 단위 및 통합 테스트 스위트
```

## 내보내기, 데스크톱 패키징 및 자동 업데이트

- **독립 실행 패키지 내보내기**: `pauseOnShow` 버튼과 QTE 경계에서 결정론적 세그먼트 분할을 계산하고, 지원 환경에서 멀티트랙 합성 및 색보정된 `.webm` 세그먼트를 베이킹하며 `schemaVersion === 2`를 검증한 뒤 로컬 에셋과 공유 런타임을 `assets/`와 함께 패키징합니다.
- **데스크톱 패키징**: Electron Builder가 `dist/`(git 제외)에 실행 파일과 설치 프로그램을 출력합니다. 패키징 전에 `public/logo.svg`로부터 `build/icons/icon.ico`와 `build/icons/icon.png`가 자동 생성됩니다.
- **Windows 자동 업데이트**: NSIS 설치 파일(`*.exe`, `latest.yml`, `*.blockmap`)을 생성합니다. `package.json`의 `version`을 올린 뒤 로컬 빌드는 `npm run package:desktop`, 배포는 `npm run release:desktop`을 실행하세요. 업데이트 호스팅 및 서명 관련 내용은 [DESKTOP_AUTO_UPDATE.md](./DESKTOP_AUTO_UPDATE.md)를 참고하세요.

## 기여하기

OpenFMV는 빠르게 진화하고 있습니다. 변경 사항은 로컬 우선 원칙, 엄격한 타입 검사(`npx tsc --noEmit`), `dispatch(command)` 및 `NodeTimeline v3` 아키텍처에 맞춰 작성해 주세요. PR을 열기 전에 `npm run lint`, `npm run locale:guard`, `npm run test:run`을 실행해 주세요.

## 감사의 말

OpenFMV는 Next.js, Electron, React Flow, Zustand, Tailwind CSS, Paseo, tldraw 및 폭넓은 오픈소스 JavaScript 생태계를 기반으로 구축되었습니다.

영감과 아키텍처 참고가 되어 준 다음 오픈소스 프로젝트에 감사를 전합니다:

- [OpenCut-app/OpenCut](https://github.com/OpenCut-app/OpenCut)
- [nexu-io/open-design](https://github.com/nexu-io/open-design)

## 라이선스

MIT
