import crypto from 'node:crypto';
import stringify from 'fast-json-stable-stringify';
import { ChatMessage, ToolDefinition } from './llm-types.js';

export function computePromptHash(
  system: string,
  messages: ChatMessage[],
  tools?: ToolDefinition[],
  extra?: Record<string, unknown>
): string {
  const payload = {
    system: system.trim(),
    messages: messages.map((m) => ({ role: m.role, content: m.content.trim() })),
    tools: tools || [],
    ...(extra || {}),
  };
  const canonical = stringify(payload);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}
