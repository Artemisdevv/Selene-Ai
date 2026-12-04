import type { Message } from "@/lib/types";

export const DEFAULT_CONTEXT_MESSAGE_LIMIT = 40;
export const MIN_CONTEXT_MESSAGE_LIMIT = 10;
export const MAX_CONTEXT_MESSAGE_LIMIT = 99;

export function selectContextMessages(messages: Message[], limit: number): Message[] {
  const normalized = Number.isInteger(limit) ? Math.min(MAX_CONTEXT_MESSAGE_LIMIT, Math.max(MIN_CONTEXT_MESSAGE_LIMIT, limit)) : DEFAULT_CONTEXT_MESSAGE_LIMIT;
  return messages.slice(-normalized);
}
