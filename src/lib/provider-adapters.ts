import type { Message, ProviderConfig } from "@/lib/types";
import { findPreset } from "@/lib/providers";
import { readResponseText } from "@/lib/provider-endpoint";

const TIMEOUT_MS = 60_000;

function endpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

function textWithFiles(message: Message): string {
  const files = message.attachments?.filter((attachment) => attachment.kind === "text" && attachment.textContent)
    .map((attachment) => `\n\n[Attached file: ${attachment.name}]\n${attachment.textContent}`) ?? [];
  return [message.content, ...files].filter(Boolean).join("");
}

function headers(config: ProviderConfig): Record<string, string> {
  const protocol = findPreset(config.providerId)?.protocol;
  if (protocol === "anthropic") return {
    "Content-Type": "application/json",
    "x-api-key": config.apiKey,
    "anthropic-version": "2023-06-01",
  };
  if (protocol === "gemini") return {
    "Content-Type": "application/json",
    "x-goog-api-key": config.apiKey,
  };
  return { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` };
}

function providerPayload(config: ProviderConfig, messages: Message[], stream: boolean): { url: string; body: unknown } {
  const protocol = findPreset(config.providerId)?.protocol;
  const params = config.generationParams ?? {};
  if (protocol === "anthropic") {
    const system = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n");
    return {
      url: endpoint(config.baseUrl, "messages"),
      body: {
        model: config.model,
        max_tokens: params.maxTokens ?? 1024,
        ...(system ? { system } : {}),
        messages: messages.filter((message) => message.role !== "system").map((message) => {
          const images = message.attachments?.filter((attachment) => attachment.kind === "image" && attachment.dataUrl) ?? [];
          if (!images.length) return { role: message.role, content: textWithFiles(message) };
          return { role: message.role, content: [
            { type: "text", text: textWithFiles(message) },
            ...images.map((attachment) => ({ type: "image", source: { type: "base64", media_type: attachment.mimeType, data: attachment.dataUrl!.split(",", 2)[1] } })),
          ] };
        }),
        stream,
        ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
        ...(params.topP !== undefined ? { top_p: params.topP } : {}),
      },
    };
  }
  if (protocol === "gemini") {
    const system = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n");
    const action = stream ? "streamGenerateContent" : "generateContent";
    const safeModel = encodeURIComponent(config.model.replace(/^models\//, ""));
    return {
      url: endpoint(config.baseUrl, `models/${safeModel}:${action}${stream ? "?alt=sse" : ""}`),
      body: {
        contents: messages.filter((message) => message.role !== "system").map((message) => ({
          role: message.role === "assistant" ? "model" : "user",
          parts: [
            { text: textWithFiles(message) },
            ...(message.attachments?.filter((attachment) => attachment.kind === "image" && attachment.dataUrl).map((attachment) => ({
              inline_data: { mime_type: attachment.mimeType, data: attachment.dataUrl!.split(",", 2)[1] },
            })) ?? []),
          ],
        })),
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        generationConfig: {
          ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
          ...(params.topP !== undefined ? { topP: params.topP } : {}),
          ...(params.maxTokens !== undefined ? { maxOutputTokens: params.maxTokens } : {}),
        },
      },
    };
  }
  return {
    url: endpoint(config.baseUrl, "chat/completions"),
    body: {
      model: config.model,
      messages: messages.map((message) => {
        const images = message.attachments?.filter((attachment) => attachment.kind === "image" && attachment.dataUrl) ?? [];
        if (!images.length) return { ...message, content: textWithFiles(message), attachments: undefined };
        return { role: message.role, content: [
          { type: "text", text: textWithFiles(message) },
          ...images.map((attachment) => ({ type: "image_url", image_url: { url: attachment.dataUrl } })),
        ] };
      }),
      stream,
      ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
      ...(params.maxTokens !== undefined ? { max_tokens: params.maxTokens } : {}),
      ...(params.topP !== undefined ? { top_p: params.topP } : {}),
    },
  };
}

function textFromResponse(providerId: string, body: unknown): string {
  const data = body as Record<string, unknown>;
  if (providerId === "anthropic") {
    const content = data?.content;
    if (Array.isArray(content)) return content.map((block) => block && typeof block === "object" && (block as { type?: string; text?: string }).type === "text" ? (block as { text: string }).text : "").join("");
  } else if (providerId === "gemini") {
    const candidates = data?.candidates;
    if (Array.isArray(candidates)) {
      const parts = (candidates[0] as { content?: { parts?: Array<{ text?: string }> } })?.content?.parts;
      if (Array.isArray(parts)) return parts.map((part) => typeof part.text === "string" ? part.text : "").join("");
    }
  } else {
    const content = (data?.choices as Array<{ message?: { content?: unknown } }> | undefined)?.[0]?.message?.content;
    if (typeof content === "string") return content;
  }
  throw new Error("Provider returned no text content");
}

async function responseOrThrow(response: Response) {
  if (response.status >= 300 && response.status < 400) throw new Error("Provider redirects are not allowed");
  if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}`);
}

export async function nativeChat(config: ProviderConfig, messages: Message[], signal: AbortSignal): Promise<string> {
  const request = providerPayload(config, messages, false);
  const controller = new AbortController();
  const relayAbort = () => controller.abort();
  signal.addEventListener("abort", relayAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(request.url, {
      method: "POST", headers: headers(config), body: JSON.stringify(request.body), signal: controller.signal, redirect: "manual",
    });
    await responseOrThrow(response);
    const data = JSON.parse(await readResponseText(response, 5_000_000));
    return textFromResponse(config.providerId, data);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", relayAbort);
  }
}

function normalizedFrame(value: unknown): string {
  return `data: ${JSON.stringify(value)}\n\n`;
}

function normalizedUsage(inputTokens?: unknown, outputTokens?: unknown, reasoningTokens?: unknown): string | null {
  const prompt = typeof inputTokens === "number" && Number.isFinite(inputTokens) ? inputTokens : undefined;
  const completion = typeof outputTokens === "number" && Number.isFinite(outputTokens) ? outputTokens : undefined;
  const reasoning = typeof reasoningTokens === "number" && Number.isFinite(reasoningTokens) ? reasoningTokens : undefined;
  if (prompt === undefined && completion === undefined && reasoning === undefined) return null;
  return normalizedFrame({ choices: [], usage: {
    ...(prompt !== undefined ? { prompt_tokens: prompt } : {}),
    ...(completion !== undefined ? { completion_tokens: completion } : {}),
    ...(prompt !== undefined && completion !== undefined ? { total_tokens: prompt + completion } : {}),
    ...(reasoning !== undefined ? { completion_tokens_details: { reasoning_tokens: reasoning } } : {}),
  } });
}

function eventFrames(providerId: string, event: unknown): string[] {
  const data = event as Record<string, unknown>;
  if (providerId === "anthropic") {
    if (data.type === "message_start") {
      const usage = (data.message as { usage?: Record<string, unknown> } | undefined)?.usage;
      const frame = normalizedUsage(usage?.input_tokens, usage?.output_tokens);
      return frame ? [frame] : [];
    }
    if (data.type === "message_delta") {
      const usage = data.usage as Record<string, unknown> | undefined;
      const frame = normalizedUsage(undefined, usage?.output_tokens);
      return frame ? [frame] : [];
    }
    if (data.type !== "content_block_delta") return [];
    const delta = data.delta as { type?: string; text?: string; thinking?: string } | undefined;
    if (delta?.type === "text_delta" && typeof delta.text === "string") return [normalizedFrame({ choices: [{ delta: { content: delta.text } }] })];
    if (delta?.type === "thinking_delta" && typeof delta.thinking === "string") return [normalizedFrame({ choices: [{ delta: { reasoning_content: delta.thinking } }] })];
    return [];
  }
  if (providerId === "gemini") {
    const candidates = data.candidates;
    const frames: string[] = [];
    if (Array.isArray(candidates)) {
      const parts = (candidates[0] as { content?: { parts?: Array<{ text?: string; thought?: boolean }> } })?.content?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          if (typeof part.text !== "string") continue;
          frames.push(normalizedFrame({ choices: [{ delta: part.thought ? { reasoning_content: part.text } : { content: part.text } }] }));
        }
      }
    }
    const usage = data.usageMetadata as Record<string, unknown> | undefined;
    if (usage) {
      const frame = normalizedUsage(usage.promptTokenCount, usage.candidatesTokenCount, usage.thoughtsTokenCount);
      if (frame) frames.push(frame);
    }
    return frames;
  }
  const frames: string[] = [];
  const choice = (data.choices as Array<{ delta?: { content?: unknown; reasoning?: unknown; reasoning_content?: unknown; reasoning_summary?: unknown } }> | undefined)?.[0];
  const delta = choice?.delta;
  if (typeof delta?.content === "string") frames.push(normalizedFrame({ choices: [{ delta: { content: delta.content } }] }));
  const reasoning = delta?.reasoning_content ?? delta?.reasoning_summary ?? delta?.reasoning;
  if (typeof reasoning === "string") frames.push(normalizedFrame({ choices: [{ delta: { reasoning_content: reasoning } }] }));
  const usage = data.usage as Record<string, unknown> | undefined;
  if (usage) {
    const details = usage.completion_tokens_details as Record<string, unknown> | undefined;
    const frame = normalizedUsage(usage.prompt_tokens, usage.completion_tokens, details?.reasoning_tokens);
    if (frame) frames.push(frame);
  }
  return frames;
}

export async function* streamProviderChat(config: ProviderConfig, messages: Message[], signal: AbortSignal): AsyncGenerator<string> {
  const request = providerPayload(config, messages, true);
  const controller = new AbortController();
  const relayAbort = () => controller.abort();
  signal.addEventListener("abort", relayAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(request.url, {
      method: "POST", headers: headers(config), body: JSON.stringify(request.body), signal: controller.signal, redirect: "manual",
    });
    await responseOrThrow(response);
    if (!response.body) throw new Error("Provider returned an empty stream");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            for (const frame of eventFrames(config.providerId, JSON.parse(payload))) yield frame;
          } catch { /* Ignore malformed provider event frames. */ }
        }
      }
      yield "data: [DONE]\n\n";
    } finally { reader.releaseLock(); }
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", relayAbort);
  }
}

export function isNativeProvider(providerId: string): boolean {
  const protocol = findPreset(providerId)?.protocol;
  return protocol === "anthropic" || protocol === "gemini";
}
