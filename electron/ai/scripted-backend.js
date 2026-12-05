const http = require('http');

const { BaseAgentBackend, assertSandboxDirectory } = require('./agent-backend');

const postJsonRpc = (targetUrl, token, payload) => new Promise((resolve, reject) => {
  const parsedUrl = new URL(targetUrl);
  const body = JSON.stringify(payload);
  const request = http.request(
    {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        Authorization: `Bearer ${token}`,
      },
    },
    (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (response.statusCode === 202 || !text) {
          resolve({ statusCode: response.statusCode, json: null });
          return;
        }
        try {
          resolve({ statusCode: response.statusCode, json: JSON.parse(text) });
        } catch (error) {
          reject(new Error(`Invalid JSON response from MCP server (${response.statusCode}): ${error.message}`));
        }
      });
    }
  );
  request.on('error', reject);
  request.write(body);
  request.end();
});

const parseMcpToolResponse = (rpcResponse) => {
  if (!rpcResponse || !rpcResponse.json) {
    throw new Error('Empty MCP response');
  }
  if (rpcResponse.statusCode >= 400) {
    throw new Error(rpcResponse.json.error || `MCP HTTP error ${rpcResponse.statusCode}`);
  }
  if (rpcResponse.json.error) {
    throw new Error(rpcResponse.json.error.message || 'MCP JSON-RPC error');
  }
  const result = rpcResponse.json.result;
  if (result?.isError) {
    const firstText = result.content?.[0]?.text;
    let message = 'Tool call failed';
    if (typeof firstText === 'string') {
      try {
        const parsed = JSON.parse(firstText);
        message = parsed.error || firstText;
      } catch {
        message = firstText;
      }
    }
    throw new Error(message);
  }
  if (result && 'structuredContent' in result) {
    return result.structuredContent;
  }
  const text = result?.content?.[0]?.text;
  if (typeof text === 'string') {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return result;
};

const defaultScriptHandler = async ({ prompt, callTool, isCanceled }) => {
  const graph = await callTool('graph.get', {});
  if (isCanceled()) return '';

  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const startNode = nodes.find((node) => node.type === 'start') || nodes[0];
  const existingScenes = nodes.filter((node) => node.type === 'scene');

  const isDirectorStoryboardPrompt = /大纲|分镜|编导|storyboard|outline|互动影游/i.test(prompt);
  if (isDirectorStoryboardPrompt) {
    let writeEpoch = typeof graph?.writeEpoch === 'number' ? graph.writeEpoch : 0;
    const mutate = async (toolName, args) => {
      const response = await callTool(toolName, {
        ...args,
        expectedWriteEpoch: writeEpoch,
      });
      if (typeof response?.writeEpoch === 'number') {
        writeEpoch = response.writeEpoch;
      }
      return response;
    };

    const baseX = typeof startNode?.position?.x === 'number' ? startNode.position.x : 80;
    const baseY = typeof startNode?.position?.y === 'number' ? startNode.position.y : 240;

    let entryNodeId = startNode?.id;
    if (!entryNodeId) {
      const createdStart = await mutate('graph.add_node', {
        nodeType: 'start',
        label: '开始',
        position: { x: baseX, y: baseY },
      });
      if (isCanceled()) return '';
      entryNodeId = createdStart.nodeId;
    }

    const narrativeScene = await mutate('graph.add_node', {
      nodeType: 'scene',
      title: '序章：线索浮现',
      bodyText: prompt,
      position: { x: baseX + 380, y: baseY },
    });
    if (isCanceled()) return '';

    const decisionScene = await mutate('graph.add_node', {
      nodeType: 'scene',
      title: '抉择点：岔路对峙',
      bodyText: 'Decision freeze point with staggered choices',
      position: { x: baseX + 760, y: baseY },
    });
    if (isCanceled()) return '';

    const qteScene = await mutate('graph.add_node', {
      nodeType: 'scene',
      title: '危机：紧急突围',
      bodyText: 'Tension action QTE beat',
      position: { x: baseX + 1140, y: baseY - 130 },
    });
    if (isCanceled()) return '';

    const convergenceScene = await mutate('graph.add_node', {
      nodeType: 'scene',
      title: '汇合点：真相揭晓',
      bodyText: 'Convergence hub before endings',
      position: { x: baseX + 1520, y: baseY },
    });
    if (isCanceled()) return '';

    const endGood = await mutate('graph.add_node', {
      nodeType: 'end',
      label: '结局：破晓脱险',
      position: { x: baseX + 1900, y: baseY - 130 },
    });
    if (isCanceled()) return '';

    const endBad = await mutate('graph.add_node', {
      nodeType: 'end',
      label: '结局：失手被困',
      position: { x: baseX + 1900, y: baseY + 130 },
    });
    if (isCanceled()) return '';

    await mutate('graph.connect', {
      source: entryNodeId,
      target: narrativeScene.nodeId,
      sourceHandle: 'node:default',
    });
    if (isCanceled()) return '';

    await mutate('graph.connect', {
      source: narrativeScene.nodeId,
      target: decisionScene.nodeId,
      sourceHandle: 'node:default',
    });
    if (isCanceled()) return '';

    const choiceA = await mutate('timeline.add_button', {
      nodeId: decisionScene.nodeId,
      mode: 'normal',
      label: '强行突围',
      startTime: 2,
      duration: 3,
      pauseOnShow: true,
      rect: { x: 0.12, y: 0.72, width: 0.34, height: 0.12 },
    });
    if (isCanceled()) return '';

    const choiceB = await mutate('timeline.add_button', {
      nodeId: decisionScene.nodeId,
      mode: 'normal',
      label: '暗道迂回',
      startTime: 2.4,
      duration: 2.6,
      pauseOnShow: true,
      rect: { x: 0.54, y: 0.72, width: 0.34, height: 0.12 },
    });
    if (isCanceled()) return '';

    const qteButton = await mutate('timeline.add_button', {
      nodeId: qteScene.nodeId,
      mode: 'qte',
      label: '挣脱封锁',
      startTime: 1,
      duration: 3,
      pauseOnShow: false,
      rect: { x: 0.35, y: 0.68, width: 0.3, height: 0.14 },
      qte: {
        input: 'space',
        clickCount: 3,
        prompt: '连按空格挣脱封锁！',
        showCountdown: true,
        showCueLabel: true,
      },
    });
    if (isCanceled()) return '';

    await mutate('graph.connect', {
      source: decisionScene.nodeId,
      target: qteScene.nodeId,
      sourceHandle: choiceA.clickHandleId,
    });
    if (isCanceled()) return '';

    await mutate('graph.connect', {
      source: decisionScene.nodeId,
      target: convergenceScene.nodeId,
      sourceHandle: choiceB.clickHandleId,
    });
    if (isCanceled()) return '';

    await mutate('graph.connect', {
      source: qteScene.nodeId,
      target: convergenceScene.nodeId,
      sourceHandle: qteButton.clickHandleId,
    });
    if (isCanceled()) return '';

    await mutate('graph.connect', {
      source: qteScene.nodeId,
      target: endBad.nodeId,
      sourceHandle: qteButton.timeoutHandleId,
    });
    if (isCanceled()) return '';

    await mutate('graph.connect', {
      source: convergenceScene.nodeId,
      target: endGood.nodeId,
      sourceHandle: 'node:default',
    });
    if (isCanceled()) return '';

    await callTool('graph.get', {});
    return '已按互动影游编导结构生成完整分镜蓝图：序章、抉择冻结双选项、3 秒 QTE 动作节点（含成功/超时分支）、汇合点及双结局，并完成终态校验。';
  }

  const isBranchQtePrompt = /分支|branch/i.test(prompt) && /qte|按钮|button/i.test(prompt);
  if (!isBranchQtePrompt) {
    const added = await callTool('graph.add_node', {
      nodeType: 'scene',
      title: 'AI Scene',
      bodyText: prompt,
      position: { x: 420, y: 120 },
    });
    if (startNode && added?.nodeId) {
      await callTool('graph.connect', {
        source: startNode.id,
        target: added.nodeId,
        sourceHandle: 'node:default',
      });
    }
    return `Added scene "${added?.node?.data?.title || added?.nodeId}".`;
  }

  const branch1 = await callTool('graph.add_node', {
    nodeType: 'scene',
    title: existingScenes.length === 0 ? '场景 1' : '分支场景 1',
    bodyText: 'Branch scene 1',
    position: { x: 420, y: 120 },
  });
  if (isCanceled()) return '';

  const branch2 = await callTool('graph.add_node', {
    nodeType: 'scene',
    title: '分支场景 2',
    bodyText: 'Branch scene 2 (QTE success)',
    position: { x: 760, y: 40 },
  });
  if (isCanceled()) return '';

  const branch3 = await callTool('graph.add_node', {
    nodeType: 'scene',
    title: '分支场景 3',
    bodyText: 'Branch scene 3 (QTE timeout)',
    position: { x: 760, y: 240 },
  });
  if (isCanceled()) return '';

  const scene1Id = existingScenes[0]?.id || branch1.nodeId;
  if (existingScenes.length === 0 && startNode) {
    await callTool('graph.connect', {
      source: startNode.id,
      target: scene1Id,
      sourceHandle: 'node:default',
    });
  }
  if (isCanceled()) return '';

  const buttonResult = await callTool('timeline.add_button', {
    nodeId: scene1Id,
    mode: 'qte',
    label: 'QTE 反应',
    startTime: 0,
    duration: 5,
    pauseOnShow: true,
    qte: {
      input: 'click',
      prompt: '快速点击！',
      clickCount: 1,
      showCountdown: true,
      showCueLabel: true,
    },
  });
  if (isCanceled()) return '';

  const clickTargetId = existingScenes.length === 0 ? branch2.nodeId : branch1.nodeId;
  const timeoutTargetId = existingScenes.length === 0 ? branch3.nodeId : branch2.nodeId;

  await callTool('graph.connect', {
    source: scene1Id,
    target: clickTargetId,
    sourceHandle: buttonResult.clickHandleId,
  });
  if (isCanceled()) return '';

  await callTool('graph.connect', {
    source: scene1Id,
    target: timeoutTargetId,
    sourceHandle: buttonResult.timeoutHandleId,
  });

  if (existingScenes.length > 0) {
    await callTool('graph.connect', {
      source: scene1Id,
      target: branch3.nodeId,
      sourceHandle: 'node:default',
    });
  }

  return '已添加 3 个分支场景，并为场景 1 添加了 5 秒 QTE 按钮及成功/超时连线。';
};

class ScriptedAgentBackend extends BaseAgentBackend {
  constructor(options = {}) {
    super('scripted');
    this.scriptHandler = options.scriptHandler || defaultScriptHandler;
    this.sessionConfig = null;
    this.nextRpcId = 1;
    this.canceled = false;
  }

  async createSession(config) {
    assertSandboxDirectory(config?.sandboxCwd);

    if (this.sessionConfig) {
      await this.stopSession('replaced');
    }

    this.canceled = false;
    this.sessionConfig = { ...config };

    const initResponse = await postJsonRpc(config.mcpUrl, config.mcpToken, {
      jsonrpc: '2.0',
      id: this.nextRpcId++,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'openfmv-scripted-agent', version: '1.0.0' },
      },
    });
    if (initResponse.statusCode >= 400 || initResponse.json?.error) {
      throw new Error('Failed to initialize MCP session');
    }

    await postJsonRpc(config.mcpUrl, config.mcpToken, {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });

    const status = this.setStatus({
      active: true,
      sessionId: config.sessionId,
      state: 'ready',
      projectId: config.projectId,
      provider: config.provider || 'scripted/openfmv-test',
      mcpUrl: config.mcpUrl,
      sandboxCwd: config.sandboxCwd,
      error: null,
    });

    this.emitEvent({
      type: 'session_started',
      sessionId: config.sessionId,
      provider: status.provider,
    });

    return status;
  }

  async sendMessage(text) {
    if (!this.sessionConfig) {
      throw new Error('No active scripted AI session');
    }
    const prompt = String(text || '').trim();
    if (!prompt) {
      throw new Error('Prompt message cannot be empty');
    }

    const activeConfig = this.sessionConfig;
    const sessionId = activeConfig.sessionId;
    this.canceled = false;
    this.setStatus({ state: 'running', error: null });
    this.emitEvent({
      type: 'turn_started',
      sessionId,
    });

    const callTool = async (toolName, args = {}) => {
      if (this.canceled || !this.sessionConfig || this.sessionConfig.sessionId !== sessionId) {
        throw new Error('AI session stopped');
      }
      const callId = `call-${this.nextRpcId}`;
      this.emitEvent({
        type: 'tool_call',
        sessionId,
        callId,
        toolName,
        status: 'running',
        args,
      });

      try {
        const rpcRes = await postJsonRpc(activeConfig.mcpUrl, activeConfig.mcpToken, {
          jsonrpc: '2.0',
          id: this.nextRpcId++,
          method: 'tools/call',
          params: {
            name: toolName,
            arguments: args,
          },
        });
        const data = parseMcpToolResponse(rpcRes);
        this.emitEvent({
          type: 'tool_call',
          sessionId,
          callId,
          toolName,
          status: 'completed',
          args,
          result: data,
        });
        return data;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        this.emitEvent({
          type: 'tool_call',
          sessionId,
          callId,
          toolName,
          status: 'failed',
          args,
          error: errorMessage,
        });
        throw error;
      }
    };

    try {
      const finalText = await this.scriptHandler({
        prompt,
        callTool,
        emit: (event) => this.emitEvent({ sessionId, ...event }),
        sessionConfig: activeConfig,
        isCanceled: () => this.canceled || !this.sessionConfig || this.sessionConfig.sessionId !== sessionId,
      });

      if (this.canceled || !this.sessionConfig || this.sessionConfig.sessionId !== sessionId) {
        return;
      }

      if (typeof finalText === 'string' && finalText.trim()) {
        this.emitEvent({
          type: 'message',
          sessionId,
          role: 'assistant',
          text: finalText,
        });
      }

      this.setStatus({ state: 'ready', error: null });
      this.emitEvent({
        type: 'turn_completed',
        sessionId,
        finalText: typeof finalText === 'string' ? finalText : undefined,
      });
    } catch (error) {
      if (this.canceled || !this.sessionConfig || this.sessionConfig.sessionId !== sessionId) {
        return;
      }
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.setStatus({ state: 'error', error: errorMessage });
      this.emitEvent({
        type: 'turn_failed',
        sessionId,
        error: errorMessage,
      });
      throw error;
    }
  }

  async stopSession(reason = 'stopped') {
    const previousSessionId = this.sessionConfig?.sessionId || this.status.sessionId;
    this.canceled = true;
    this.sessionConfig = null;
    this.setStatus({
      active: false,
      sessionId: null,
      state: 'stopped',
      projectId: null,
      mcpUrl: null,
      sandboxCwd: null,
      error: null,
    });
    if (previousSessionId) {
      this.emitEvent({
        type: 'session_stopped',
        sessionId: previousSessionId,
        reason,
      });
    }
  }
}

module.exports = {
  ScriptedAgentBackend,
  defaultScriptHandler,
  postJsonRpc,
};
