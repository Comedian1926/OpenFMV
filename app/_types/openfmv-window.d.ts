import type {
  AiSessionEvent,
  AiToolCallRequest,
  AiToolCallResult,
} from '../_core/ai/types';
import type { OpenFMVBridge } from '../../shared/ipc-contract';

export interface OpenFMVAiBridgeSubscriptions {
  onAiEvent?: (listener: (event: AiSessionEvent) => void) => () => void;
  onAiToolRequest?: (
    handler: (request: AiToolCallRequest) => AiToolCallResult | Promise<AiToolCallResult>
  ) => () => void;
}

export type OpenFMVWindowApi = OpenFMVBridge & OpenFMVAiBridgeSubscriptions;

declare global {
  interface Window {
    openfmv?: OpenFMVWindowApi;
  }
}

export {};
