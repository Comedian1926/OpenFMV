const { contextBridge, ipcRenderer } = require('electron');
const {
  AI_EVENT_CHANNEL,
  AI_TOOL_REQUEST_CHANNEL,
  AI_TOOL_RESPONSE_CHANNEL,
  createOpenFMVBridge,
} = require('../shared/ipc-contract.js');

const baseBridge = createOpenFMVBridge((channel, ...args) => ipcRenderer.invoke(channel, ...args));

const onAiEvent = (listener) => {
  if (typeof listener !== 'function') {
    return () => {};
  }
  const wrapped = (_event, payload) => {
    listener(payload);
  };
  ipcRenderer.on(AI_EVENT_CHANNEL, wrapped);
  return () => {
    ipcRenderer.removeListener(AI_EVENT_CHANNEL, wrapped);
  };
};

const onAiToolRequest = (handler) => {
  if (typeof handler !== 'function') {
    return () => {};
  }
  const wrapped = (_event, request) => {
    const requestId = request && typeof request.requestId === 'string' ? request.requestId : null;
    if (!requestId) return;
    void Promise.resolve()
      .then(() => handler(request))
      .then((result) => {
        ipcRenderer.send(AI_TOOL_RESPONSE_CHANNEL, {
          requestId,
          result: result && typeof result === 'object' ? result : { ok: false, error: 'Invalid tool result' },
        });
      })
      .catch((error) => {
        ipcRenderer.send(AI_TOOL_RESPONSE_CHANNEL, {
          requestId,
          result: {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          },
        });
      });
  };
  ipcRenderer.on(AI_TOOL_REQUEST_CHANNEL, wrapped);
  return () => {
    ipcRenderer.removeListener(AI_TOOL_REQUEST_CHANNEL, wrapped);
  };
};

contextBridge.exposeInMainWorld('openfmv', {
  ...baseBridge,
  supportsMediaProtocol: true,
  onAiEvent,
  onAiToolRequest,
});
