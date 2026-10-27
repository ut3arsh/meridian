export interface ToolParameterSchema {
  type: string;
  properties?: Record<string, unknown>;
  required?: string[];
  description?: string;
  items?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters: ToolParameterSchema;
  };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmChatInput {
  system: string;
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };
  scenarioId?: string;
}

export interface ToolCall {
  id?: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LlmAttempt {
  provider: string;
  httpStatus?: number;
  errorKind?: string;
}

export interface LlmChatOutput {
  text?: string;
  toolCalls: ToolCall[];
  provider: string;
  model: string;
  replayed: boolean;
  attempts?: LlmAttempt[];
}

export interface LlmRecording {
  scenarioId: string;
  promptHash: string;
  provider: string;
  model: string;
  recordedAt: string;
  synthetic: boolean;
  outcomeKind?: 'PROPOSAL' | 'REFUSAL';
  attempts?: LlmAttempt[];
  response: {
    text?: string;
    toolCalls: ToolCall[];
  };
}

export type LlmClientMode = 'live' | 'replay' | 'record';
