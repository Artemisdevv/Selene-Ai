type ProviderCheck = { providerId: string; baseUrl: string; apiKey: string; model: string };
type CheckStage = "endpoint" | "credentials" | "model" | "streaming";

export class ProviderVerificationError extends Error {
  constructor(readonly stage: CheckStage, message: string) { super(message); this.name = "ProviderVerificationError"; }
}

function failure(stage: CheckStage, code: unknown): ProviderVerificationError {
  if (code === "auth") return new ProviderVerificationError("credentials", "The endpoint responded, but rejected these credentials.");
  if (code === "model") return new ProviderVerificationError("model", "Credentials were accepted, but this model was not found or is unavailable.");
  if (code === "timeout") return new ProviderVerificationError(stage, "The provider check timed out. Check the endpoint and try again.");
  if (code === "invalid_endpoint") return new ProviderVerificationError("endpoint", "The endpoint is blocked by this Selene server's endpoint policy.");
  if (code === "proxy_unavailable") return new ProviderVerificationError("endpoint", "This Selene server has its provider proxy disabled or requires a trusted gateway.");
  if (code === "network") return new ProviderVerificationError("endpoint", "Selene could not reach the provider endpoint.");
  return new ProviderVerificationError(stage, stage === "streaming" ? "The provider did not return a valid text stream." : "The provider rejected the test request.");
}

async function checkResponse(response: Response, stage: CheckStage): Promise<void> {
  if (response.ok) return;
  const body = await response.json().catch(() => ({})) as { code?: unknown };
  throw failure(stage, body.code);
}

export async function verifyProviderConnection(
  config: ProviderCheck,
  onStage: (stage: CheckStage) => void = () => undefined,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  const body = (stream: boolean) => JSON.stringify({
    messages: [{ role: "user", content: "Reply with OK." }],
    config: { ...config, generationParams: {} },
    stream,
  });
  try {
    onStage("endpoint");
    const response = await fetcher("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: body(false), signal: controller.signal });
    await checkResponse(response, "endpoint");
    const result = await response.json().catch(() => ({})) as { reply?: unknown };
    if (typeof result.reply !== "string" || !result.reply.trim()) throw failure("model", "malformed");
    onStage("streaming");
    const streamResponse = await fetcher("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: body(true), signal: controller.signal });
    await checkResponse(streamResponse, "streaming");
    if (!streamResponse.body) throw failure("streaming", "malformed");
    const reader = streamResponse.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let bytes = 0;
    let gotText = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 1_000_000) throw failure("streaming", "malformed");
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          try {
            const delta = JSON.parse(data)?.choices?.[0]?.delta?.content;
            if (typeof delta === "string" && delta.trim()) gotText = true;
          } catch { /* Ignore non-content provider frames. */ }
        }
      }
      if (buffer.startsWith("data:")) {
        try {
          const delta = JSON.parse(buffer.slice(5).trim())?.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta.trim()) gotText = true;
        } catch { /* Final incomplete data is treated as no text. */ }
      }
    } finally { reader.releaseLock(); }
    if (!gotText) throw failure("streaming", "malformed");
  } catch (error) {
    if (error instanceof ProviderVerificationError) throw error;
    if (controller.signal.aborted) throw new ProviderVerificationError("endpoint", "The provider check timed out.");
    throw new ProviderVerificationError("endpoint", "Selene could not reach the provider endpoint.");
  } finally { clearTimeout(timeout); }
}
