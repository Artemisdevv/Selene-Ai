import type { NextApiRequest, NextApiResponse } from "next";
import { EndpointPolicyError, proxyRequestAllowed, readResponseText, validateProviderEndpoint } from "@/lib/provider-endpoint";
import { findPreset } from "@/lib/providers";

type ModelsBody = { baseUrl?: unknown; apiKey?: unknown; providerId?: unknown };
const RESPONSE_LIMIT = 1_000_000;

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!proxyRequestAllowed(req.headers["x-selene-gateway-token"], req.socket?.remoteAddress)) {
    return res.status(503).json({ error: "Provider proxy is disabled or not protected by its trusted gateway", code: "proxy_unavailable" });
  }
  const { baseUrl, apiKey, providerId = "custom" } = (req.body ?? {}) as ModelsBody;
  if (typeof baseUrl !== "string" || baseUrl.length > 2048 ||
      typeof providerId !== "string" || providerId.length > 100 ||
      (apiKey !== undefined && typeof apiKey !== "string") ||
      (typeof apiKey === "string" && apiKey.length > 4096)) {
    return res.status(400).json({ error: "Invalid model discovery request" });
  }
  let endpoint: URL;
  try {
    endpoint = await validateProviderEndpoint(baseUrl, providerId);
  } catch (error) {
    const message = error instanceof EndpointPolicyError ? error.message : "Provider endpoint is not allowed";
    return res.status(400).json({ error: message, code: "invalid_endpoint" });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  req.on("aborted", () => controller.abort());
  res.on("close", () => { if (!res.writableEnded) controller.abort(); });
  try {
    const preset = findPreset(providerId);
    const native = preset?.protocol;
    const authHeaders: Record<string, string> = native === "anthropic"
      ? { "x-api-key": typeof apiKey === "string" ? apiKey : "", "anthropic-version": "2023-06-01" }
      : native === "gemini"
        ? { "x-goog-api-key": typeof apiKey === "string" ? apiKey : "" }
        : { ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) };
    const response = await fetch(`${endpoint.toString().replace(/\/$/, "")}/models`, {
      method: "GET",
      redirect: "manual",
      headers: authHeaders,
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      return res.status(502).json({ error: "Provider redirects are not allowed", code: "redirect_blocked" });
    }
    if (!response.ok) return res.status(response.status >= 500 ? 502 : response.status).json({ error: "Provider model discovery failed", code: "provider_error" });
    const raw = await readResponseText(response, RESPONSE_LIMIT);
    let data: unknown;
    try { data = JSON.parse(raw); } catch { return res.status(502).json({ error: "Provider returned an invalid model list", code: "malformed" }); }
    const payload = data as { data?: unknown; models?: unknown };
    const rows = native === "gemini" ? payload.models : payload.data;
    if (!Array.isArray(rows)) return res.status(200).json({ models: [] });
    const models = rows.slice(0, 500)
      .map((item) => {
        if (!item || typeof item !== "object") return undefined;
        const row = item as { id?: unknown; name?: unknown; baseModelId?: unknown; supportedGenerationMethods?: unknown };
        if (native === "gemini" && Array.isArray(row.supportedGenerationMethods) && !row.supportedGenerationMethods.includes("generateContent")) return undefined;
        const value = native === "gemini" ? row.baseModelId ?? row.name : row.id;
        return typeof value === "string" && native === "gemini" ? value.replace(/^models\//, "") : value;
      })
      .filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 256);
    return res.status(200).json({ models });
  } catch (error) {
    if (controller.signal.aborted) return res.status(504).json({ error: "Provider model discovery timed out", code: "timeout" });
    const message = error instanceof Error && error.message === "Provider response is too large"
      ? error.message : "Provider model discovery failed";
    return res.status(502).json({ error: message, code: "provider_error" });
  } finally {
    clearTimeout(timeout);
  }
}
