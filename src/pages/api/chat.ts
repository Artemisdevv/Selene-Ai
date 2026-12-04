import type { NextApiRequest, NextApiResponse } from "next";
import { AIClient, AIClientError } from "@/lib/ai-client";
import { EndpointPolicyError, proxyRequestAllowed, validateProviderEndpoint } from "@/lib/provider-endpoint";
import { isNativeProvider, nativeChat, streamProviderChat } from "@/lib/provider-adapters";
import type { Attachment, GenerationParams, Message, ProviderConfig } from "@/lib/types";

type ChatBody = { messages?: unknown; config?: unknown; stream?: unknown };
const MAX_MESSAGES = 100;
const MAX_MESSAGE_CHARS = 100_000;

export const config = { api: { bodyParser: { sizeLimit: "1mb" } } };

function validateBody(body: ChatBody): { messages: Message[]; provider: ProviderConfig; stream: boolean } | null {
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > MAX_MESSAGES) return null;
  let totalChars = 0;
  const messages: Message[] = [];
  let totalAttachmentBytes = 0;
  for (const item of body.messages) {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    if (!["system", "user", "assistant"].includes(String(row.role)) || typeof row.content !== "string") return null;
    totalChars += row.content.length;
    if (row.content.length > MAX_MESSAGE_CHARS || totalChars > MAX_MESSAGE_CHARS) return null;
    const attachments: Attachment[] = [];
    if (row.attachments !== undefined) {
      if (!Array.isArray(row.attachments) || row.attachments.length > 4) return null;
      for (const rawAttachment of row.attachments) {
        if (!rawAttachment || typeof rawAttachment !== "object") return null;
        const attachment = rawAttachment as Record<string, unknown>;
        if (typeof attachment.id !== "string" || attachment.id.length > 100 || typeof attachment.name !== "string" || attachment.name.length > 256 ||
            typeof attachment.mimeType !== "string" || typeof attachment.size !== "number" || !Number.isFinite(attachment.size) || attachment.size < 0 ||
            (attachment.kind !== "image" && attachment.kind !== "text")) return null;
        totalAttachmentBytes += attachment.size;
        if (attachment.kind === "image") {
          if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(attachment.mimeType) || attachment.size > 512_000 ||
              typeof attachment.dataUrl !== "string" || !new RegExp(`^data:${attachment.mimeType.replace("/", "\\/")};base64,[A-Za-z0-9+/]+=*$`).test(attachment.dataUrl) || attachment.dataUrl.length > 700_000) return null;
          const encoded = attachment.dataUrl.slice(attachment.dataUrl.indexOf(",") + 1);
          const actualBytes = Math.floor(encoded.length * 3 / 4) - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
          if (actualBytes !== attachment.size) return null;
          attachments.push({ id: attachment.id, name: attachment.name, mimeType: attachment.mimeType, size: attachment.size, kind: "image", dataUrl: attachment.dataUrl });
        } else {
          if (attachment.mimeType !== "text/plain" && attachment.mimeType !== "text/markdown" && attachment.mimeType !== "text/csv") return null;
          if (typeof attachment.textContent !== "string" || attachment.textContent.length > 50_000 || attachment.size > 256_000) return null;
          totalChars += attachment.textContent.length;
          if (totalChars > MAX_MESSAGE_CHARS) return null;
          attachments.push({ id: attachment.id, name: attachment.name, mimeType: attachment.mimeType, size: attachment.size, kind: "text", textContent: attachment.textContent });
        }
      }
    }
    if (totalAttachmentBytes > 600_000) return null;
    messages.push({ role: row.role as Message["role"], content: row.content, ...(attachments.length ? { attachments } : {}) });
  }
  if (!body.config || typeof body.config !== "object") return null;
  const raw = body.config as Record<string, unknown>;
  if (typeof raw.providerId !== "string" || raw.providerId.length > 100 || typeof raw.baseUrl !== "string" ||
      typeof raw.model !== "string" || raw.model.length < 1 || raw.model.length > 256) return null;
  if (raw.apiKey !== undefined && typeof raw.apiKey !== "string") return null;
  if (typeof raw.apiKey === "string" && raw.apiKey.length > 4096) return null;
  const params = (raw.generationParams ?? {}) as Record<string, unknown>;
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const numericBounds: Record<string, [number, number]> = {
    temperature: [0, 2], maxTokens: [1, 1_000_000], topP: [0, 1],
  };
  const generationParams: GenerationParams = {};
  for (const [key, [min, max]] of Object.entries(numericBounds)) {
    const value = params[key];
    if (value === undefined || value === "") continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) return null;
    if (key === "temperature") generationParams.temperature = value;
    if (key === "maxTokens") generationParams.maxTokens = value;
    if (key === "topP") generationParams.topP = value;
  }
  if (body.stream !== undefined && typeof body.stream !== "boolean") return null;
  return {
    messages,
    provider: { providerId: raw.providerId, baseUrl: raw.baseUrl, model: raw.model, apiKey: typeof raw.apiKey === "string" ? raw.apiKey : "", generationParams } as ProviderConfig,
    stream: body.stream === true,
  };
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!proxyRequestAllowed(req.headers["x-selene-gateway-token"], req.socket?.remoteAddress)) {
    return res.status(503).json({ error: "Provider proxy is disabled or not protected by its trusted gateway", code: "proxy_unavailable" });
  }
  const input = validateBody((req.body ?? {}) as ChatBody);
  if (!input) return res.status(400).json({ error: "Invalid chat request" });

  let endpoint: URL;
  try {
    endpoint = await validateProviderEndpoint(input.provider.baseUrl, input.provider.providerId);
  } catch (error) {
    const message = error instanceof EndpointPolicyError ? error.message : "Provider endpoint is not allowed";
    return res.status(400).json({ error: message, code: "invalid_endpoint" });
  }

  const client = new AIClient({
    baseUrl: endpoint.toString().replace(/\/$/, ""),
    providerId: input.provider.providerId,
    apiKey: input.provider.apiKey,
    model: input.provider.model,
    generationParams: input.provider.generationParams,
  });
  const abortController = new AbortController();
  req.on("aborted", () => abortController.abort());
  res.on("close", () => { if (!res.writableEnded) abortController.abort(); });

  try {
    if (input.stream) {
      const upstream = isNativeProvider(input.provider.providerId)
        ? streamProviderChat(input.provider, input.messages, abortController.signal)
        : await client.streamCompletion({ messages: input.messages, signal: abortController.signal });
      const iterator = upstream[Symbol.asyncIterator]();
      let next = await iterator.next();
      if (abortController.signal.aborted || res.destroyed) { await iterator.return?.(undefined); return; }
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("X-Accel-Buffering", "no");
      while (!next.done) {
        if (abortController.signal.aborted || res.destroyed) { await iterator.return?.(undefined); break; }
        if (!res.write(next.value)) await new Promise<void>((resolve) => res.once("drain", resolve));
        next = await iterator.next();
      }
      if (!res.destroyed) res.end();
      return;
    }
    const reply = isNativeProvider(input.provider.providerId)
      ? await nativeChat(input.provider, input.messages, abortController.signal)
      : (await client.chatCompletion({ messages: input.messages, signal: abortController.signal })).text;
    return res.status(200).json({ reply });
  } catch (error) {
    if (abortController.signal.aborted || res.destroyed) return;
    if (error instanceof AIClientError) {
      const status = error.status === 0 ? 502 : error.status;
      return res.status(status).json({ error: "Provider request failed", code: error.code });
    }
    return res.status(502).json({ error: "Provider request failed", code: "unknown" });
  }
}
