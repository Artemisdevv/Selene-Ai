import { Message, GenerationParams, ProviderConfig, AIErrorCode } from "./types";
import { readResponseText } from "./provider-endpoint";

const REQUEST_TIMEOUT_MS = 60_000;

function compatibleMessages(messages: Message[]) {
  return messages.map((message) => {
    const attachments = message.attachments ?? [];
    const fileText = attachments.filter((item) => item.kind === "text" && item.textContent)
      .map((item) => `\n\n[Attached file: ${item.name}]\n${item.textContent}`).join("");
    const text = `${message.content}${fileText}`;
    const images = attachments.filter((item) => item.kind === "image" && item.dataUrl);
    if (!images.length) return {
      role: message.role,
      content: text,
    };
    return {
      role: message.role,
      content: [
        { type: "text", text },
        ...images.map((item) => ({ type: "image_url", image_url: { url: item.dataUrl } })),
      ],
    };
  });
}

class AIClientError extends Error {
  declare status: number;
  declare code: AIErrorCode;

  constructor(message: string, status: number, code: AIErrorCode) {
    super(message);
    this.name = "AIClientError";
    this.status = status;
    this.code = code;
  }
}

function classifyError(status: number | undefined): AIErrorCode {
  switch (status) {
    case 401:
    case 403:
      return "auth";
    case 404:
      return "model";
    case 429:
      return "rateLimit";
    case 408:
    case 504:
      return "timeout";
    default:
      return "unknown";
  }
}

function extractMessage(body?: unknown, fallback: string = "Upstream provider error"): string {
  if (!body || typeof body !== "object") return fallback;
  const obj = body as Record<string, unknown>;
  if (typeof obj.error === "object" && obj.error !== null) {
    const inner = obj.error as Record<string, unknown>;
    if (typeof inner.message === "string") return inner.message;
  }
  if (typeof obj.message === "string") return obj.message;
  return fallback;
}

export class AIClient {
  private baseUrl: string;
  private apiKey: string;
  private model: string;
  private generationParams: GenerationParams;
  private providerId: string;

  constructor(config: Pick<ProviderConfig, "baseUrl" | "apiKey" | "model"> & { providerId?: string; generationParams?: GenerationParams }) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.generationParams = config.generationParams ?? {};
    this.providerId = config.providerId ?? "custom";
  }

  async chatCompletion({
    messages,
    stream = false,
    onToken,
    signal,
  }: {
    messages: Message[];
    stream?: boolean;
    onToken?: (token: string) => void;
    signal?: AbortSignal;
  }): Promise<{ text: string }> {
    const controller = new AbortController();
    const combinedSignal = this.combineSignals(signal, controller);

    let timedOut = false;
    const timeoutId = setTimeout(() => { timedOut = true; controller.abort(); }, REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        redirect: "manual",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: compatibleMessages(messages),
          stream,
          ...(stream && this.providerId === "openai" ? { stream_options: { include_usage: true } } : {}),
          temperature: this.generationParams.temperature,
          max_tokens: this.generationParams.maxTokens,
          top_p: this.generationParams.topP,
        }),
        signal: combinedSignal,
      });

      if (response.status >= 300 && response.status < 400) {
        throw new AIClientError("Provider redirects are not allowed", 502, "unknown");
      }
      if (!response.ok) {
        const body = await readResponseText(response, 64_000).then((text) => JSON.parse(text)).catch(() => undefined);
        clearTimeout(timeoutId);
        throw new AIClientError(
          extractMessage(body, `Provider returned ${response.status}`),
          response.status,
          classifyError(response.status)
        );
      }

      if (stream) {
        return this.handleStream(response, onToken, combinedSignal, clearTimeout.bind(null, timeoutId), () => timedOut);
      }

      const body = JSON.parse(await readResponseText(response, 5_000_000));
      clearTimeout(timeoutId);
      const content = body?.choices?.[0]?.message?.content;
      if (typeof content !== "string") {
        throw new AIClientError("No reply content in provider response", 500, "malformed");
      }
      return { text: content };
    } catch (error) {
      clearTimeout(timeoutId);
      if (error instanceof AIClientError) throw error;
      if (error instanceof Error) {
        if (error.name === "AbortError") {
          throw timedOut
            ? new AIClientError("Request timed out", 504, "timeout")
            : new AIClientError("Request was cancelled", 499, "aborted");
        }
        throw new AIClientError(error.message, 0, "network");
      }
      throw new AIClientError("An unexpected error occurred", 0, "unknown");
    }
  }

  private async handleStream(
    response: Response,
    onToken: ((token: string) => void) | undefined,
    signal: AbortSignal | null,
    clearTimeoutRef: () => void,
    wasTimedOut: () => boolean
  ): Promise<{ text: string }> {
    if (!response.body) {
      throw new AIClientError("Stream response has no body", 500, "malformed");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";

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
          if (payload === "[DONE]") continue;
          try {
            const parsed = JSON.parse(payload);
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (typeof delta === "string" && delta.length > 0) {
              fullText += delta;
              onToken?.(delta);
            }
          } catch {
            // Ignore malformed SSE lines; continue streaming.
          }
        }

        if (signal?.aborted) {
          throw new AIClientError("Request aborted", 0, "network");
        }
      }

      // Flush any remaining buffered data.
      const remaining = buffer.trim();
      if (remaining.startsWith("data:")) {
        const payload = remaining.slice(5).trim();
        if (payload !== "[DONE]") {
          try {
            const parsed = JSON.parse(payload);
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (typeof delta === "string") {
              fullText += delta;
              onToken?.(delta);
            }
          } catch {
            // ignore
          }
        }
      }

      clearTimeoutRef();
      return { text: fullText };
    } catch (error) {
      clearTimeoutRef();
      if (error instanceof AIClientError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw wasTimedOut()
          ? new AIClientError("Request timed out", 504, "timeout")
          : new AIClientError("Request was cancelled", 499, "aborted");
      }
      throw new AIClientError(error instanceof Error ? error.message : "Stream error", 0, "network");
    }
  }

  private combineSignals(signal: AbortSignal | null | undefined, controller: AbortController): AbortSignal | null {
    if (!signal) return controller.signal;
    if (signal.aborted) {
      controller.abort();
      return signal;
    }
    const handler = () => controller.abort();
    signal.addEventListener("abort", handler, { once: true });
    return controller.signal;
  }

  async *streamCompletion({
    messages,
    signal,
  }: {
    messages: Message[];
    signal?: AbortSignal;
  }): AsyncGenerator<string> {
    const controller = new AbortController();
    const combinedSignal = this.combineSignals(signal, controller);

    let timedOut = false;
    const timeoutId = setTimeout(() => { timedOut = true; controller.abort(); }, REQUEST_TIMEOUT_MS);

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        redirect: "manual",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: compatibleMessages(messages),
          stream: true,
          ...(this.providerId === "openai" ? { stream_options: { include_usage: true } } : {}),
          temperature: this.generationParams.temperature,
          max_tokens: this.generationParams.maxTokens,
          top_p: this.generationParams.topP,
        }),
        signal: combinedSignal,
      });

      if (response.status >= 300 && response.status < 400) {
        clearTimeout(timeoutId);
        throw new AIClientError("Provider redirects are not allowed", 502, "unknown");
      }
      if (!response.ok) {
        const body = await readResponseText(response, 64_000).then((text) => JSON.parse(text)).catch(() => undefined);
        clearTimeout(timeoutId);
        throw new AIClientError(
          extractMessage(body, `Provider returned ${response.status}`),
          response.status,
          classifyError(response.status)
        );
      }
    } catch (error) {
      clearTimeout(timeoutId);
      if (error instanceof AIClientError) throw error;
      if (error instanceof Error) {
        if (error.name === "AbortError") {
          throw timedOut
            ? new AIClientError("Request timed out", 504, "timeout")
            : new AIClientError("Request was cancelled", 499, "aborted");
        }
        throw new AIClientError(error.message, 0, "network");
      }
      throw new AIClientError("An unexpected error occurred", 0, "unknown");
    }

    if (!response.body) {
      clearTimeout(timeoutId);
      throw new AIClientError("Stream response has no body", 500, "malformed");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        yield decoder.decode(value, { stream: true });
      }
      yield decoder.decode();
    } catch (error) {
      if (error instanceof AIClientError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw timedOut
          ? new AIClientError("Request timed out", 504, "timeout")
          : new AIClientError("Request was cancelled", 499, "aborted");
      }
      throw new AIClientError(error instanceof Error ? error.message : "Stream error", 0, "network");
    } finally {
      clearTimeout(timeoutId);
      reader.releaseLock();
    }
  }
}

export { AIClientError };
