import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import EditorAiPanel, { EditorAiBridge } from '@/app/_components/ai/EditorAiPanel';
import TopBar from '@/app/_components/editor/TopBar';
import {
  AiSessionEvent,
  AiToolCallRequest,
  AiToolCallResult,
} from '@/app/_core/ai';
import {
  getButtonClickOutputId,
  getButtonTimeoutOutputId,
} from '@/app/_core/rules';
import {
  createEmptyProject,
  getInteractionTimelineClips,
  OpenFMVProject,
} from '@/app/_core/schema';
import { useProjectStore } from '@/app/_core/store';
import zhMessages from '@/messages/zh-CN.json';

const { createAiControlPlane, ScriptedAgentBackend } = require('../../electron/ai');
const { defaultScriptHandler } = require('../../electron/ai/scripted-backend');

vi.mock('next/navigation', () => ({
  usePathname: () => '/zh-CN/editor',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams('id=proj-ai-e2e'),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setTextareaValue = (textarea: HTMLTextAreaElement, value: string) => {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  nativeSetter?.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('Step 6 End-to-End: EditorAiPanel + Loopback MCP Server + ScriptedAgentBackend', () => {
  let container: HTMLDivElement;
  let root: Root;
  let controlPlane: ReturnType<typeof createAiControlPlane>;
  let eventListeners: Set<(event: AiSessionEvent) => void>;
  let toolHandler: ((request: AiToolCallRequest) => AiToolCallResult | Promise<AiToolCallResult>) | null;
  let releaseMidTurnGate: (() => void) | null;
  let midTurnReached: Promise<void>;
  let resolveMidTurnReached: (() => void) | null;
  let bridge: EditorAiBridge;

  const createWiredControlPlane = () => {
    eventListeners = new Set();
    toolHandler = null;
    releaseMidTurnGate = null;
    midTurnReached = new Promise<void>((resolve) => {
      resolveMidTurnReached = resolve;
    });

    controlPlane = createAiControlPlane({
      defaultBackend: 'scripted',
      sendEventToRenderer: (event: AiSessionEvent) => {
        for (const listener of Array.from(eventListeners)) {
          listener(event);
        }
      },
      invokeRendererTool: async (request: AiToolCallRequest) => {
        if (!toolHandler) {
          return { ok: false, error: 'No renderer tool handler registered' };
        }
        return toolHandler(request);
      },
      backendFactory: () => new ScriptedAgentBackend({
        scriptHandler: async (ctx: Parameters<typeof defaultScriptHandler>[0]) => {
          resolveMidTurnReached?.();
          await new Promise<void>((resolve) => {
            releaseMidTurnGate = resolve;
          });
          return defaultScriptHandler(ctx);
        },
      }),
    });

    bridge = {
      aiStartSession: (options) => controlPlane.startSession(options),
      aiSendMessage: (text) => controlPlane.sendMessage(text),
      aiStopSession: () => controlPlane.stopSession('user_stopped'),
      aiGetStatus: async () => controlPlane.getStatus(),
      onAiEvent: (listener) => {
        eventListeners.add(listener);
        return () => {
          eventListeners.delete(listener);
        };
      },
      onAiToolRequest: (handler) => {
        toolHandler = handler;
        return () => {
          if (toolHandler === handler) toolHandler = null;
        };
      },
    };
  };

  beforeEach(() => {
    useProjectStore.getState().resetSession();
    useProjectStore.getState().setAutoSaveEnabled(false);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    createWiredControlPlane();
  });

  afterEach(async () => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    await controlPlane?.dispose();
    useProjectStore.getState().resetSession();
    vi.restoreAllMocks();
  });

  it('omits TopBar AI toggle when onToggleAiPanel is not passed, and gates it by open project when provided', async () => {
    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
          <TopBar />
        </NextIntlClientProvider>
      );
    });

    expect(container.querySelector('[data-testid="topbar-ai-toggle"]')).toBeNull();

    await act(async () => {
      root.render(
        <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
          <TopBar isAiPanelOpen={false} onToggleAiPanel={() => {}} />
        </NextIntlClientProvider>
      );
    });

    const toggleButton = container.querySelector('[data-testid="topbar-ai-toggle"]') as HTMLButtonElement;
    expect(toggleButton).not.toBeNull();
    expect(toggleButton.disabled).toBe(true);

    const project = createEmptyProject('AI Gate Story', { id: 'proj-ai-e2e' });
    await act(async () => {
      useProjectStore.getState().loadProjectSnapshot(project);
    });

    expect(toggleButton.disabled).toBe(false);
  });

  it('executes the §8 Step 6 prompt live via MCP, enforces readOnlyByAi during execution, reverts cleanly with "撤销这轮", and stops session on unmount', async () => {
    const initialProject = createEmptyProject('互动分支测试', { id: 'proj-ai-e2e' });
    useProjectStore.getState().loadProjectSnapshot(initialProject);
    const snapshotBeforeTurn = JSON.parse(JSON.stringify(useProjectStore.getState().project)) as OpenFMVProject;

    const TestHarness = () => {
      const [isOpen, setIsOpen] = React.useState(false);
      return (
        <NextIntlClientProvider locale="zh-CN" messages={zhMessages}>
          <TopBar isAiPanelOpen={isOpen} onToggleAiPanel={() => setIsOpen((v) => !v)} />
          <EditorAiPanel isOpen={isOpen} onClose={() => setIsOpen(false)} bridge={bridge} backend="scripted" />
        </NextIntlClientProvider>
      );
    };

    await act(async () => {
      root.render(<TestHarness />);
    });

    // Open the editor-scoped AI drawer from TopBar
    const toggleButton = container.querySelector('[data-testid="topbar-ai-toggle"]') as HTMLButtonElement;
    expect(toggleButton.disabled).toBe(false);
    await act(async () => {
      toggleButton.click();
    });

    const panel = container.querySelector('[data-testid="editor-ai-panel"]');
    expect(panel).not.toBeNull();

    const promptInput = container.querySelector('[data-testid="ai-prompt-input"]') as HTMLTextAreaElement;
    const sendButton = container.querySelector('[data-testid="ai-send-button"]') as HTMLButtonElement;

    const targetPrompt = '加 3 个分支场景，给场景 1 加一个 5 秒 QTE 按钮';
    await act(async () => {
      setTextareaValue(promptInput, targetPrompt);
    });

    // Trigger AI turn without awaiting completion yet so we can verify mid-turn read-only protection
    await act(async () => {
      sendButton.click();
      await midTurnReached;
    });

    // Mid-turn assertions: readOnlyByAi lock active, banner shown, user edits rejected!
    expect(useProjectStore.getState().readOnlyByAi).toBe(true);
    expect(container.querySelector('[data-testid="ai-panel-readonly-banner"]')).not.toBeNull();
    const userEditDuringAi = useProjectStore.getState().dispatch(
      {
        type: 'graph.addNode',
        payload: { id: 'user-blocked-node', nodeType: 'scene', title: 'Blocked' },
      },
      { source: 'ui' }
    );
    expect(userEditDuringAi.ok).toBe(false);
    if (!userEditDuringAi.ok) {
      expect(userEditDuringAi.error).toMatch(/read-only/i);
    }

    // Verify sandbox cwd is isolated inside os.tmpdir()/openfmv-ai-sandbox
    const runningStatus = controlPlane.getStatus();
    expect(runningStatus.active).toBe(true);
    expect(runningStatus.sandboxCwd).toBeTruthy();
    expect(path.resolve(runningStatus.sandboxCwd!)).toContain(path.join(os.tmpdir(), 'openfmv-ai-sandbox'));

    // Release gate so ScriptedAgentBackend finishes calling MCP tools over loopback HTTP
    await act(async () => {
      releaseMidTurnGate?.();
      await new Promise((resolve) => setTimeout(resolve, 120));
    });

    // Post-turn assertions: unlocked, 3 branch scenes added, Scene 1 has 5s QTE button wired to click/timeout branches
    expect(useProjectStore.getState().readOnlyByAi).toBe(false);
    const updatedProject = useProjectStore.getState().project!;
    const sceneNodes = updatedProject.graphData.nodes.filter((node) => node.type === 'scene');
    expect(sceneNodes).toHaveLength(3);

    const scene1 = sceneNodes[0];
    const buttons = getInteractionTimelineClips(scene1.data.timeline);
    expect(buttons).toHaveLength(1);
    const qteButton = buttons[0];
    expect(qteButton.mode).toBe('qte');
    expect(qteButton.duration).toBe(5);

    const clickHandle = getButtonClickOutputId(qteButton.id);
    const timeoutHandle = getButtonTimeoutOutputId(qteButton.id);
    const edges = updatedProject.graphData.edges;
    expect(edges.some((edge) => edge.source === scene1.id && edge.sourceHandle === clickHandle)).toBe(true);
    expect(edges.some((edge) => edge.source === scene1.id && edge.sourceHandle === timeoutHandle)).toBe(true);

    // Verify "撤销这轮" button is visible and restores exact pre-turn state
    const revertButton = container.querySelector('[data-testid="ai-revert-turn"]') as HTMLButtonElement;
    expect(revertButton).not.toBeNull();
    expect(revertButton.textContent).toContain('撤销这轮');
    expect(revertButton.disabled).toBe(false);

    await act(async () => {
      revertButton.click();
    });

    expect(useProjectStore.getState().aiTurnCheckpoint).toBeNull();
    expect(useProjectStore.getState().project).toEqual(snapshotBeforeTurn);

    // Verify unmounting EditorAiPanel (leaving project) automatically stops the active AI session
    expect(controlPlane.getStatus().active).toBe(true);
    await act(async () => {
      root.unmount();
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(controlPlane.getStatus().active).toBe(false);
    expect(useProjectStore.getState().readOnlyByAi).toBe(false);
  });
});
