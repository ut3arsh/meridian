import fs from 'node:fs';
import path from 'node:path';
import { fetch } from 'undici';
import { env } from '../config/env.js';
import {
  ChatMessage,
  LlmChatInput,
  LlmChatOutput,
  LlmClientMode,
  LlmRecording,
  LlmAttempt,
  ToolCall,
  ToolDefinition,
} from './llm-types.js';
import { LlmClientError, LlmOutputError } from './llm-errors.js';
import { computePromptHash } from './hash.js';

let globalMutex = Promise.resolve();
let lastRequestEndTime = 0;

export function resetGlobalMutexForTests(): void {
  globalMutex = Promise.resolve();
  lastRequestEndTime = 0;
}

export interface LlmClientOptions {
  mode?: LlmClientMode;
  recordingsDir?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  fallbackBaseUrl?: string;
  fallbackApiKey?: string;
  fallbackModel?: string;
  minIntervalMs?: number;
  timeoutMs?: number;
  baseRetryDelayMs?: number;
  allowSynthetic?: boolean;
}

interface OpenAIResponseChoice {
  message?: {
    content?: string | null;
    tool_calls?: Array<{
      id?: string;
      type?: string;
      function?: {
        name?: string;
        arguments?: string;
      };
    }>;
  };
}

interface OpenAIResponse {
  choices?: OpenAIResponseChoice[];
  error?: {
    message?: string;
    code?: string | number;
    type?: string;
  };
}

export class LlmClient {
  readonly mode: LlmClientMode;
  readonly recordingsDir: string;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly fallbackBaseUrl: string;
  readonly fallbackApiKey: string;
  readonly fallbackModel: string;
  readonly minIntervalMs: number;
  readonly timeoutMs: number;
  readonly baseRetryDelayMs: number;
  readonly allowSynthetic: boolean;

  constructor(options?: LlmClientOptions) {
    this.mode = options?.mode || (env.AGENT_LIVE_MODE_ENABLED ? 'live' : 'replay');
    this.recordingsDir = options?.recordingsDir || path.resolve(process.cwd(), 'fixtures/llm-recordings');
    this.baseUrl = options?.baseUrl || env.LLM_BASE_URL;
    this.apiKey = options?.apiKey ?? (env.LLM_API_KEY || process.env.GEMINI_API_KEY || '');
    this.model = options?.model || env.LLM_MODEL;
    this.fallbackBaseUrl = options?.fallbackBaseUrl !== undefined
      ? options.fallbackBaseUrl
      : (options?.baseUrl ? '' : env.LLM_FALLBACK_BASE_URL);
    this.fallbackApiKey = options?.fallbackApiKey !== undefined
      ? options.fallbackApiKey
      : (options?.baseUrl ? '' : (env.LLM_FALLBACK_API_KEY || process.env.GROQ_API_KEY || ''));
    this.fallbackModel = options?.fallbackModel || env.LLM_FALLBACK_MODEL;
    this.minIntervalMs = options?.minIntervalMs ?? env.LLM_MIN_INTERVAL_MS;
    this.timeoutMs = options?.timeoutMs ?? env.LLM_TIMEOUT_MS;
    this.baseRetryDelayMs = options?.baseRetryDelayMs ?? 1000;
    this.allowSynthetic = options?.allowSynthetic ?? false;
  }

  async chat(input: LlmChatInput): Promise<LlmChatOutput> {
    const promptHash = computePromptHash(input.system, input.messages, input.tools);

    if (this.mode === 'replay') {
      return this.replayChat(input, promptHash);
    }

    if (this.mode === 'record') {
      const liveOutput = await this.executeLiveChat(input);
      this.writeRecording(input.scenarioId || 'unknown-scenario', promptHash, liveOutput);
      return liveOutput;
    }

    return this.executeLiveChat(input);
  }

  private replayChat(input: LlmChatInput, currentPromptHash: string): LlmChatOutput {
    const scenarioId = input.scenarioId;
    if (!scenarioId) {
      throw new Error('scenarioId is required for replay mode');
    }

    const recordingPath = path.resolve(this.recordingsDir, `${scenarioId}.json`);
    if (!fs.existsSync(recordingPath)) {
      throw new Error(
        `Recording not found for scenario '${scenarioId}' at ${recordingPath}. Run 'npm run agent:record -- --scenario ${scenarioId}' first.`
      );
    }

    let recording: LlmRecording;
    try {
      const content = fs.readFileSync(recordingPath, 'utf8');
      recording = JSON.parse(content) as LlmRecording;
    } catch (err) {
      throw new Error(`Failed to parse recording for scenario '${scenarioId}': ${err}`);
    }

    // Validate provenance fields
    const hasProvenance =
      typeof recording.provider === 'string' &&
      recording.provider.trim().length > 0 &&
      typeof recording.model === 'string' &&
      recording.model.trim().length > 0 &&
      typeof recording.recordedAt === 'string' &&
      recording.recordedAt.trim().length > 0 &&
      typeof recording.synthetic === 'boolean';

    if (!hasProvenance) {
      throw new Error(
        `RECORDING_INVALID_PROVENANCE: recording for scenario '${scenarioId}' lacks required provenance fields (provider, model, recordedAt, synthetic).`
      );
    }

    if (recording.synthetic === true && !this.allowSynthetic) {
      throw new Error(
        `REPLAY_REJECTED: recording for scenario '${scenarioId}' is synthetic (synthetic: true). Real recordings must be generated with live LLM calls via 'npm run agent:record'.`
      );
    }

    if (recording.promptHash !== currentPromptHash) {
      throw new Error(
        `RECORDING_STALE: prompt has changed for scenario '${scenarioId}' (stored: ${recording.promptHash}, current: ${currentPromptHash}). Please re-run recording.`
      );
    }

    return {
      text: recording.response.text,
      toolCalls: recording.response.toolCalls || [],
      provider: recording.provider,
      model: recording.model,
      replayed: true,
      attempts: recording.attempts || [],
    };
  }

  private writeRecording(scenarioId: string, promptHash: string, output: LlmChatOutput): void {
    if (!fs.existsSync(this.recordingsDir)) {
      fs.mkdirSync(this.recordingsDir, { recursive: true });
    }

    const recordingPath = path.resolve(this.recordingsDir, `${scenarioId}.json`);
    const outcomeKind: 'PROPOSAL' | 'REFUSAL' =
      output.toolCalls && output.toolCalls.length > 0 ? 'PROPOSAL' : 'REFUSAL';

    const recording: LlmRecording = {
      scenarioId,
      promptHash,
      provider: output.provider,
      model: output.model,
      recordedAt: new Date().toISOString(),
      synthetic: false,
      outcomeKind,
      attempts: output.attempts || [],
      response: {
        text: output.text,
        toolCalls: output.toolCalls || [],
      },
    };

    fs.writeFileSync(recordingPath, JSON.stringify(recording, null, 2), 'utf8');
  }

  private async executeLiveChat(input: LlmChatInput): Promise<LlmChatOutput> {
    const attempts: LlmAttempt[] = [];
    const primaryName = 'openai-compatible';
    const fallbackName = 'fallback-openai-compatible';

    // 1. Try Primary Provider
    try {
      return await this.callProvider(
        this.baseUrl,
        this.apiKey,
        this.model,
        input,
        primaryName,
        attempts
      );
    } catch (primaryErr) {
      // If fallback provider configured, fail over
      if (this.fallbackBaseUrl && this.fallbackApiKey) {
        try {
          return await this.callProvider(
            this.fallbackBaseUrl,
            this.fallbackApiKey,
            this.fallbackModel,
            input,
            fallbackName,
            attempts
          );
        } catch (fallbackErr) {
          throw new LlmClientError(
            `Primary provider failed: ${this.sanitize(String(primaryErr))}; Fallback provider also failed: ${this.sanitize(String(fallbackErr))}`,
            500,
            'all'
          );
        }
      }
      throw primaryErr;
    }
  }

  private async callProvider(
    baseUrl: string,
    apiKey: string,
    model: string,
    input: LlmChatInput,
    providerName: string,
    attempts: LlmAttempt[]
  ): Promise<LlmChatOutput> {
    if (!apiKey) {
      attempts.push({ provider: providerName, errorKind: 'MISSING_API_KEY' });
      throw new LlmClientError(
        `No API key configured for provider ${providerName}. Live calls disabled.`,
        401,
        providerName
      );
    }

    const messages = [
      { role: 'system', content: input.system },
      ...input.messages.map((m) => ({ role: m.role, content: m.content })),
    ];

    const bodyPayload: Record<string, unknown> = {
      model,
      messages,
      temperature: 0.1,
    };

    if (input.tools && input.tools.length > 0) {
      bodyPayload.tools = input.tools;
      if (input.toolChoice) {
        bodyPayload.tool_choice = input.toolChoice;
      }
    }

    const isPrimary = providerName !== 'groq' && providerName !== 'fallback-openai-compatible';
    const maxRetries = isPrimary && this.fallbackApiKey ? 1 : 2;
    let attempt = 0;

    while (attempt <= maxRetries) {
      attempt++;
      const releaseSlot = await this.acquireConcurrencySlot();

      try {
        const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(bodyPayload),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        attempts.push({ provider: providerName, httpStatus: response.status });

        if (response.ok) {
          const data = (await response.json()) as OpenAIResponse;
          const parsed = this.parseProviderResponse(data, providerName, model);
          return {
            ...parsed,
            attempts,
          };
        }

        const isRetryable = response.status === 429 || (response.status >= 500 && response.status <= 599);
        if (isRetryable && attempt <= maxRetries) {
          const retryAfterHeader = response.headers.get('retry-after');
          const delayMs = this.calculateRetryDelay(retryAfterHeader, attempt);
          await this.delay(delayMs);
          continue;
        }

        const rawText = await response.text().catch(() => '');
        throw new LlmClientError(
          `Provider ${providerName} returned HTTP ${response.status}: ${this.sanitize(rawText)}`,
          response.status,
          providerName
        );
      } catch (err) {
        if (!(err instanceof LlmClientError)) {
          const errorKind =
            (err as Error)?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR';
          attempts.push({ provider: providerName, errorKind });
        }

        if (attempt <= maxRetries && this.isTransientNetworkError(err)) {
          const delayMs = Math.min(this.baseRetryDelayMs * Math.pow(2, attempt - 1), 10000);
          await this.delay(delayMs);
          continue;
        }
        if (err instanceof LlmClientError || err instanceof LlmOutputError) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        throw new LlmClientError(`Provider ${providerName} call failed: ${this.sanitize(msg)}`, 500, providerName);
      } finally {
        releaseSlot();
      }
    }

    throw new LlmClientError(`Provider ${providerName} exceeded max retries (${maxRetries})`, 500, providerName);
  }

  private parseProviderResponse(
    data: OpenAIResponse,
    provider: string,
    model: string
  ): LlmChatOutput {
    const choice = data.choices?.[0];
    if (!choice || !choice.message) {
      throw new LlmOutputError('Model returned empty response or choices missing');
    }

    const message = choice.message;
    const toolCalls: ToolCall[] = [];

    if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
      for (const rawCall of message.tool_calls) {
        const fn = rawCall.function;
        if (!fn || !fn.name) continue;

        let args: Record<string, unknown>;
        try {
          args = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments) : (fn.arguments || {});
        } catch {
          throw new LlmOutputError(
            `Malformed JSON in tool call arguments for function '${fn.name}'`,
            fn.arguments
          );
        }

        toolCalls.push({
          id: rawCall.id,
          name: fn.name,
          arguments: args,
        });
      }
    }

    const textContent = message.content || undefined;

    // Defensive fallback: If no structured tool calls were returned, inspect plain text for JSON
    if (toolCalls.length === 0 && textContent && textContent.trim().length > 0) {
      const extractedCalls = this.defensivelyExtractToolCalls(textContent);
      if (extractedCalls.length > 0) {
        toolCalls.push(...extractedCalls);
      }
    }

    return {
      text: textContent,
      toolCalls,
      provider,
      model,
      replayed: false,
    };
  }

  private defensivelyExtractToolCalls(text: string): ToolCall[] {
    const trimmed = text.trim();

    // Check for markdown json block
    const jsonBlockRegex = /```(?:json)?\s*([\s\S]*?)\s*```/g;
    let match: RegExpExecArray | null;
    while ((match = jsonBlockRegex.exec(trimmed)) !== null) {
      const candidate = match[1].trim();
      try {
        const parsed = JSON.parse(candidate);
        const call = this.objectToToolCall(parsed);
        if (call) return [call];
      } catch {
        throw new LlmOutputError('Malformed JSON inside code block in model text response', text);
      }
    }

    // Check for raw json object between first '{' and last '}'
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      const candidate = trimmed.substring(firstBrace, lastBrace + 1);
      try {
        const parsed = JSON.parse(candidate);
        const call = this.objectToToolCall(parsed);
        if (call) return [call];
      } catch {
        // If it looks like a function call or invoice JSON was attempted, throw LlmOutputError
        if (candidate.includes('submit_invoice_request') || candidate.includes('amount') || candidate.includes('lineItems')) {
          throw new LlmOutputError('Malformed JSON object in model text response', text);
        }
      }
    }

    return [];
  }

  private objectToToolCall(parsed: unknown): ToolCall | null {
    if (typeof parsed !== 'object' || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;

    // Case 1: Standard function calling envelope { name: 'submit_invoice_request', arguments: { ... } }
    if (typeof obj.name === 'string' && typeof obj.arguments === 'object' && obj.arguments !== null) {
      return {
        name: obj.name,
        arguments: obj.arguments as Record<string, unknown>,
      };
    }

    // Case 2: Direct arguments { amount, currency, lineItems, ... }
    if (obj.amount !== undefined || obj.lineItems !== undefined || obj.customerId !== undefined) {
      return {
        name: 'submit_invoice_request',
        arguments: obj,
      };
    }

    return null;
  }

  private async acquireConcurrencySlot(): Promise<() => void> {
    const currentMutex = globalMutex;
    let nextResolve: () => void = () => {};
    globalMutex = new Promise<void>((resolve) => {
      nextResolve = resolve;
    });

    await currentMutex;

    const now = Date.now();
    const elapsed = now - lastRequestEndTime;
    if (elapsed < this.minIntervalMs) {
      await this.delay(this.minIntervalMs - elapsed);
    }

    return () => {
      lastRequestEndTime = Date.now();
      nextResolve();
    };
  }

  private calculateRetryDelay(retryAfterHeader: string | null, attempt: number): number {
    if (retryAfterHeader) {
      const seconds = Number(retryAfterHeader);
      if (!isNaN(seconds) && seconds > 0) {
        return Math.min(seconds * 1000, 30000);
      }
      const parsedDate = Date.parse(retryAfterHeader);
      if (!isNaN(parsedDate)) {
        const diff = parsedDate - Date.now();
        return Math.max(1000, Math.min(diff, 30000));
      }
    }
    return Math.min(this.baseRetryDelayMs * Math.pow(2, attempt - 1), 10000);
  }

  private isTransientNetworkError(err: unknown): boolean {
    if (!err) return false;
    const str = String(err).toLowerCase();
    return str.includes('econnreset') || str.includes('etimedout') || str.includes('fetch failed') || str.includes('abort');
  }

  private sanitize(str: string): string {
    let sanitized = str;
    if (this.apiKey) {
      sanitized = sanitized.replaceAll(this.apiKey, '[REDACTED]');
    }
    if (this.fallbackApiKey) {
      sanitized = sanitized.replaceAll(this.fallbackApiKey, '[REDACTED]');
    }
    return sanitized;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
