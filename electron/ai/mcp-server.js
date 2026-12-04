const crypto = require('crypto');
const http = require('http');

const { OPENFMV_AI_TOOL_NAMES } = require('./agent-backend');

const MCP_PROTOCOL_VERSION = '2025-03-26';
const MAX_BODY_BYTES = 4 * 1024 * 1024;

const OPENFMV_MCP_TOOLS = Object.freeze([
  {
    name: 'graph.get',
    description: 'Read the active OpenFMV project blueprint graph (nodes, edges, entryNodeId, title).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'graph.add_node',
    description: 'Add a new start, scene, or end node to the project graph.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Optional deterministic node ID.' },
        nodeType: { type: 'string', enum: ['start', 'scene', 'end'], default: 'scene' },
        title: { type: 'string', description: 'Scene title.' },
        label: { type: 'string', description: 'Start/end node label.' },
        bodyText: { type: 'string', description: 'Optional script or prompt text.' },
        position: {
          type: 'object',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
          },
          required: ['x', 'y'],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'graph.update_node',
    description: 'Update an existing node title, label, bodyText, or position.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        title: { type: 'string' },
        label: { type: 'string' },
        bodyText: { type: 'string' },
        position: {
          type: 'object',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
          },
          required: ['x', 'y'],
        },
      },
      required: ['nodeId'],
      additionalProperties: true,
    },
  },
  {
    name: 'graph.connect',
    description: 'Connect a source node output handle (node:default, button:<id>:click, or button:<id>:timeout) to a target node.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string' },
        target: { type: 'string' },
        sourceHandle: { type: 'string', description: 'Defaults to node:default.' },
        targetHandle: { type: 'string' },
      },
      required: ['source', 'target'],
      additionalProperties: false,
    },
  },
  {
    name: 'graph.remove_node',
    description: 'Remove one or more nodes from the project graph.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        nodeIds: { type: 'array', items: { type: 'string' } },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'timeline.get',
    description: 'Read a node v3 NodeTimeline (tracks, clips, bookmarks, duration).',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
      },
      required: ['nodeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'timeline.add_media_clip',
    description: 'Add a video, image, or audio clip to a node timeline, optionally resolving from a project assetId.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        id: { type: 'string' },
        assetId: { type: 'string' },
        type: { type: 'string', enum: ['video', 'image', 'audio'] },
        src: { type: 'string' },
        name: { type: 'string' },
        startTime: { type: 'number', minimum: 0 },
        duration: { type: 'number', exclusiveMinimum: 0 },
        sourceStart: { type: 'number', minimum: 0 },
        sourceDuration: { type: 'number', exclusiveMinimum: 0 },
        trackId: { type: 'string' },
        fit: { type: 'string', enum: ['contain', 'cover'] },
        volume: { type: 'number', minimum: 0, maximum: 2 },
        muted: { type: 'boolean' },
      },
      required: ['nodeId'],
      additionalProperties: true,
    },
  },
  {
    name: 'timeline.split_clip',
    description: 'Split an existing timeline clip at the specified timestamp in seconds.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        clipId: { type: 'string' },
        time: { type: 'number', minimum: 0 },
        retainSide: { type: 'string', enum: ['both', 'left', 'right'] },
      },
      required: ['nodeId', 'clipId', 'time'],
      additionalProperties: false,
    },
  },
  {
    name: 'timeline.add_button',
    description: 'Add a normal or QTE button interaction clip to a node timeline and return its click/timeout output handle IDs.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        id: { type: 'string' },
        mode: { type: 'string', enum: ['normal', 'qte'], default: 'normal' },
        label: { type: 'string' },
        name: { type: 'string' },
        startTime: { type: 'number', minimum: 0 },
        duration: { type: 'number', exclusiveMinimum: 0 },
        pauseOnShow: { type: 'boolean' },
        trackId: { type: 'string' },
        rect: {
          type: 'object',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number' },
            height: { type: 'number' },
          },
          required: ['x', 'y', 'width', 'height'],
        },
        qte: {
          type: 'object',
          properties: {
            input: { type: 'string', enum: ['click', 'space'] },
            prompt: { type: 'string' },
            clickCount: { type: 'number', minimum: 1, maximum: 20 },
            keyLabel: { type: 'string' },
            showCountdown: { type: 'boolean' },
            showCueLabel: { type: 'boolean' },
          },
        },
      },
      required: ['nodeId'],
      additionalProperties: true,
    },
  },
  {
    name: 'project.list_assets',
    description: 'List all imported media and text assets in the active OpenFMV project.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
]);

const KNOWN_TOOL_NAMES = new Set(OPENFMV_AI_TOOL_NAMES);

const isLoopbackRemoteAddress = (remoteAddress) => {
  if (!remoteAddress) return false;
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
};

const timingSafeEqualString = (actual, expected) => {
  if (typeof actual !== 'string' || typeof expected !== 'string') return false;
  const actualBuf = Buffer.from(actual, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
};

const extractTokenFromRequest = (req) => {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const queryToken = url.searchParams.get('token');
    if (queryToken) return queryToken;
  } catch {
    return null;
  }
  return null;
};

const readJsonBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  let totalBytes = 0;
  let exceeded = false;

  req.on('data', (chunk) => {
    totalBytes += chunk.length;
    if (totalBytes > MAX_BODY_BYTES) {
      exceeded = true;
      req.destroy();
      reject(new Error('Request body too large'));
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (exceeded) return;
    const text = Buffer.concat(chunks).toString('utf8').trim();
    if (!text) {
      resolve(null);
      return;
    }
    try {
      resolve(JSON.parse(text));
    } catch {
      reject(new SyntaxError('Invalid JSON payload'));
    }
  });
  req.on('error', reject);
});

const sendJson = (res, statusCode, payload, extraHeaders = {}) => {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
};

const createLoopbackMcpServer = ({ onToolCall, isLoopbackAddress = isLoopbackRemoteAddress } = {}) => {
  let server = null;
  let port = null;
  let token = crypto.randomBytes(32).toString('hex');
  let mcpSessionId = crypto.randomUUID();
  let toolHandler = typeof onToolCall === 'function'
    ? onToolCall
    : async () => ({ ok: false, error: 'No tool call handler registered' });

  const rotateToken = () => {
    token = crypto.randomBytes(32).toString('hex');
    mcpSessionId = crypto.randomUUID();
    return token;
  };

  const setToolCallHandler = (handler) => {
    if (typeof handler === 'function') {
      toolHandler = handler;
    }
  };

  const handleJsonRpcMessage = async (message) => {
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return {
        jsonrpc: '2.0',
        id: message && 'id' in message ? message.id : null,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
      };
    }

    const hasId = Object.prototype.hasOwnProperty.call(message, 'id') && message.id !== undefined;
    const { id, method, params } = message;

    if (method === 'notifications/initialized' || (!hasId && method.startsWith('notifications/'))) {
      return null;
    }

    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'openfmv-mcp',
            version: '1.0.0',
          },
        },
      };
    }

    if (method === 'ping') {
      return {
        jsonrpc: '2.0',
        id,
        result: {},
      };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: OPENFMV_MCP_TOOLS,
        },
      };
    }

    if (method === 'tools/call') {
      const toolName = params && typeof params === 'object' ? params.name : null;
      const toolArgs = params && typeof params === 'object' && params.arguments && typeof params.arguments === 'object'
        ? params.arguments
        : {};

      if (typeof toolName !== 'string' || !KNOWN_TOOL_NAMES.has(toolName)) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ error: `Unknown tool "${String(toolName ?? '')}"` }) }],
            isError: true,
          },
        };
      }

      try {
        const result = await toolHandler(toolName, toolArgs);
        if (result && result.ok) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(result.data ?? null) }],
              structuredContent: result.data ?? null,
              isError: false,
            },
          };
        }
        const errorMessage = result && typeof result.error === 'string'
          ? result.error
          : 'Tool execution failed';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ error: errorMessage }) }],
            isError: true,
          },
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ error: errorMessage }) }],
            isError: true,
          },
        };
      }
    }

    if (!hasId) {
      return null;
    }

    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    };
  };

  const handleRequest = async (req, res) => {
    const remoteAddress = req.socket?.remoteAddress;
    if (!isLoopbackAddress(remoteAddress)) {
      sendJson(res, 403, { error: 'Forbidden: loopback access only' });
      return;
    }

    const suppliedToken = extractTokenFromRequest(req);
    if (!timingSafeEqualString(suppliedToken, token)) {
      sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname !== '/mcp' && url.pathname !== '/') {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }

    if (req.method === 'DELETE') {
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'POST, DELETE' });
      return;
    }

    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (error) {
      if (error instanceof SyntaxError) {
        sendJson(res, 400, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        });
        return;
      }
      sendJson(res, 413, { error: error instanceof Error ? error.message : 'Payload rejected' });
      return;
    }

    if (!payload) {
      sendJson(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Empty request body' },
      });
      return;
    }

    const responseHeaders = {
      'Mcp-Session-Id': mcpSessionId,
    };

    if (Array.isArray(payload)) {
      const responses = (await Promise.all(payload.map((entry) => handleJsonRpcMessage(entry))))
        .filter((entry) => entry !== null);
      if (responses.length === 0) {
        res.writeHead(202, responseHeaders);
        res.end();
        return;
      }
      sendJson(res, 200, responses, responseHeaders);
      return;
    }

    const response = await handleJsonRpcMessage(payload);
    if (response === null) {
      res.writeHead(202, responseHeaders);
      res.end();
      return;
    }
    sendJson(res, 200, response, responseHeaders);
  };

  const start = async () => {
    if (server && server.listening) {
      return {
        host: '127.0.0.1',
        port,
        url: `http://127.0.0.1:${port}/mcp`,
        token,
      };
    }

    token = crypto.randomBytes(32).toString('hex');
    mcpSessionId = crypto.randomUUID();

    server = http.createServer((req, res) => {
      void handleRequest(req, res).catch((error) => {
        if (!res.headersSent) {
          sendJson(res, 500, {
            error: error instanceof Error ? error.message : 'Internal MCP server error',
          });
        }
      });
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    const address = server.address();
    port = typeof address === 'object' && address ? address.port : null;

    return {
      host: '127.0.0.1',
      port,
      url: `http://127.0.0.1:${port}/mcp`,
      token,
    };
  };

  const stop = async () => {
    if (!server) return;
    const activeServer = server;
    server = null;
    port = null;
    rotateToken();
    await new Promise((resolve) => {
      activeServer.close(() => resolve());
    });
  };

  return {
    start,
    stop,
    rotateToken,
    setToolCallHandler,
    getToken: () => token,
    getPort: () => port,
    getUrl: () => (port ? `http://127.0.0.1:${port}/mcp` : null),
    getAddress: () => (server && server.listening ? server.address() : null),
    isRunning: () => Boolean(server && server.listening),
  };
};

module.exports = {
  MCP_PROTOCOL_VERSION,
  OPENFMV_MCP_TOOLS,
  createLoopbackMcpServer,
  isLoopbackRemoteAddress,
};
