import { Message, GenerationParams, ProviderConfig, AIErrorCode } from "./types";

const REQUEST_TIMEOUT_MS = 60_000;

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

  constructor(config: Pick<ProviderConfig, "baseUrl" | "apiKey" | "model"> & { generationParams?: GenerationParams }) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.generationParams = config.generationParams ?? {};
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

    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          stream,
          temperature: this.generationParams.temperature,
          max_tokens: this.generationParams.maxTokens,
          top_p: this.generationParams.topP,
        }),
        signal: combinedSignal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          body = undefined;
        }
        throw new AIClientError(
          extractMessage(body, `Provider returned ${response.status}`),
          response.status,
          classifyError(response.status)
        );
      }

      if (stream) {
        return this.handleStream(response, onToken, combinedSignal, clearTimeout.bind(null, timeoutId));
      }

      const body = await response.json();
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
          throw new AIClientError("Request timed out", 504, "timeout");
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
    clearTimeoutRef: () => void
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
        throw new AIClientError("Request timed out", 504, "timeout");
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

    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          stream: true,
          temperature: this.generationParams.temperature,
          max_tokens: this.generationParams.maxTokens,
          top_p: this.generationParams.topP,
        }),
        signal: combinedSignal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          body = undefined;
        }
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
          throw new AIClientError("Request timed out", 504, "timeout");
        }
        throw new AIClientError(error.message, 0, "network");
      }
      throw new AIClientError("An unexpected error occurred", 0, "unknown");
    }

    if (!response.body) {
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
    } finally {
      reader.releaseLock();
    }
  }
}

export { AIClientError };
