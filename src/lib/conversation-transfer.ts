import type { Conversation } from "@/lib/conversations";
import type { GenerationParams, Message } from "@/lib/types";
import { DEFAULT_CONTEXT_MESSAGE_LIMIT, MAX_CONTEXT_MESSAGE_LIMIT, MIN_CONTEXT_MESSAGE_LIMIT } from "@/lib/context-management";

const MAX_CONVERSATIONS = 500;
const MAX_MESSAGES = 1000;
const MAX_CONVERSATION_CHARS = 100_000;
const TEXT_MIME_TYPES = new Set(["text/plain", "text/markdown", "text/csv"]);

function generationParams(value: unknown): GenerationParams | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid generation settings in import.");
  const input = value as Record<string, unknown>;
  const result: GenerationParams = {};
  if (input.temperature !== undefined) {
    if (typeof input.temperature !== "number" || !Number.isFinite(input.temperature) || input.temperature < 0 || input.temperature > 2) throw new Error("Imported temperature must be between 0 and 2.");
    result.temperature = input.temperature;
  }
  if (input.maxTokens !== undefined) {
    if (typeof input.maxTokens !== "number" || !Number.isInteger(input.maxTokens) || input.maxTokens < 1 || input.maxTokens > 1_000_000) throw new Error("Imported max tokens must be between 1 and 1,000,000.");
    result.maxTokens = input.maxTokens;
  }
  if (input.topP !== undefined) {
    if (typeof input.topP !== "number" || !Number.isFinite(input.topP) || input.topP < 0 || input.topP > 1) throw new Error("Imported top P must be between 0 and 1.");
    result.topP = input.topP;
  }
  return result;
}

function makeId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export function parseConversationImport(value: unknown): Conversation[] {
  if (!value || typeof value !== "object") throw new Error("Unsupported conversation export.");
  const root = value as Record<string, unknown>;
  if (root.version !== 1 || !Array.isArray(root.conversations) || root.conversations.length > MAX_CONVERSATIONS) throw new Error("Unsupported or malformed conversation export.");
  return root.conversations.map((rawConversation) => {
    if (!rawConversation || typeof rawConversation !== "object") throw new Error("Invalid conversation entry.");
    const raw = rawConversation as Record<string, unknown>;
    if (typeof raw.title !== "string" || !raw.title.trim() || raw.title.length > 200 || !Array.isArray(raw.messages) || raw.messages.length > MAX_MESSAGES) throw new Error("Invalid conversation entry.");
    let charCount = 0;
    let attachmentBytes = 0;
    const messages: Message[] = raw.messages.map((rawMessage) => {
      if (!rawMessage || typeof rawMessage !== "object") throw new Error("Invalid message entry.");
      const message = rawMessage as Record<string, unknown>;
      if (!["system", "user", "assistant"].includes(String(message.role)) || typeof message.content !== "string") throw new Error("Invalid message entry.");
      charCount += message.content.length;
      if (message.content.length > MAX_CONVERSATION_CHARS || charCount > MAX_CONVERSATION_CHARS) throw new Error("Imported conversation content exceeds the 100,000 character limit.");
      const attachments = message.attachments === undefined ? [] : message.attachments;
      if (!Array.isArray(attachments) || attachments.length > 4) throw new Error("Invalid attachment list in import.");
      const textAttachments = attachments.map((rawAttachment, index) => {
        if (!rawAttachment || typeof rawAttachment !== "object") throw new Error("Invalid attachment entry.");
        const attachment = rawAttachment as Record<string, unknown>;
        if (attachment.kind === "image") return null;
        if (attachment.kind !== "text" || typeof attachment.name !== "string" || attachment.name.length > 256 ||
            typeof attachment.mimeType !== "string" || !TEXT_MIME_TYPES.has(attachment.mimeType) ||
            typeof attachment.size !== "number" || !Number.isFinite(attachment.size) || attachment.size < 0 || attachment.size > 256_000 ||
            typeof attachment.textContent !== "string" || attachment.textContent.length > 50_000 || attachment.textContent.includes("\u0000")) {
          throw new Error("Invalid or unsupported attachment in import.");
        }
        attachmentBytes += attachment.size;
        if (attachmentBytes > 600_000) throw new Error("Imported attachments exceed the 600 KB conversation limit.");
        charCount += attachment.textContent.length;
        if (charCount > MAX_CONVERSATION_CHARS) throw new Error("Imported conversation content exceeds the 100,000 character limit.");
        return { id: `import_${makeId()}_${index}`, name: attachment.name, mimeType: attachment.mimeType, size: attachment.size, kind: "text" as const, textContent: attachment.textContent };
      }).filter((attachment) => attachment !== null);
      return { role: message.role as Message["role"], content: message.content, ...(textAttachments.length ? { attachments: textAttachments } : {}) };
    });
    if (raw.systemPrompt !== undefined && (typeof raw.systemPrompt !== "string" || raw.systemPrompt.length > 20_000)) throw new Error("Invalid system prompt in import.");
    const params = generationParams(raw.generationParams);
    if (raw.contextMessageLimit !== undefined && (typeof raw.contextMessageLimit !== "number" || !Number.isInteger(raw.contextMessageLimit) || raw.contextMessageLimit < MIN_CONTEXT_MESSAGE_LIMIT || raw.contextMessageLimit > MAX_CONTEXT_MESSAGE_LIMIT)) throw new Error("Invalid conversation context limit in import.");
    const now = Date.now();
    return {
      id: `import_${makeId()}`,
      title: raw.title.trim(),
      messages,
      configId: null,
      ...(typeof raw.systemPrompt === "string" ? { systemPrompt: raw.systemPrompt } : {}),
      ...(params ? { generationParams: params } : {}),
      contextMessageLimit: typeof raw.contextMessageLimit === "number" ? raw.contextMessageLimit : DEFAULT_CONTEXT_MESSAGE_LIMIT,
      createdAt: now,
      updatedAt: now,
    };
  });
}
