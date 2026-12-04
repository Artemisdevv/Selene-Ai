import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { timingSafeEqual } from "node:crypto";
import { findPreset } from "@/lib/providers";

export class EndpointPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EndpointPolicyError";
  }
}

function isLoopbackAddress(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

export function proxyRequestAllowed(candidate: string | string[] | undefined, remoteAddress?: string): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  if (process.env.SELENE_PROXY_ENABLED !== "true") return false;
  if (process.env.SELENE_LOCAL_ONLY === "true" && isLoopbackAddress(remoteAddress)) return true;
  if (!process.env.SELENE_GATEWAY_TOKEN) return false;
  const expected = Buffer.from(process.env.SELENE_GATEWAY_TOKEN);
  const actual = Buffer.from(Array.isArray(candidate) ? candidate[0] ?? "" : candidate ?? "");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function privateIPv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  const [a, b, c] = parts;
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function forbiddenAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return privateIPv4(address);
  if (version !== 6) return true;
  const normalized = address.toLowerCase().split("%")[0];
  if (normalized.startsWith("::ffff:")) {
    const mapped = normalized.slice(7);
    if (isIP(mapped) === 4) return privateIPv4(mapped);
    return true;
  }
  return normalized === "::" || normalized === "::1" ||
    normalized.startsWith("fc") || normalized.startsWith("fd") ||
    /^fe[89ab]/.test(normalized) || normalized.startsWith("ff");
}

const allowPrivate = () =>
  process.env.SELENE_ALLOW_PRIVATE_ENDPOINTS === "true" ||
  (process.env.NODE_ENV !== "production" && process.env.SELENE_ALLOW_PRIVATE_ENDPOINTS !== "false");

/** Validates a provider URL before any server-side request. Private destinations are
 * available only to explicit self-hosted/development deployments. */
export async function validateProviderEndpoint(rawUrl: string, providerId = "custom"): Promise<URL> {
  if (typeof rawUrl !== "string" || rawUrl.length > 2048) {
    throw new EndpointPolicyError("Provider URL is invalid");
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new EndpointPolicyError("Provider URL must be an absolute URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new EndpointPolicyError("Provider URL must use HTTPS");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new EndpointPolicyError("Provider URL cannot contain credentials, query parameters, or a fragment");
  }
  if (process.env.NODE_ENV === "production") {
    if (providerId === "custom" && process.env.SELENE_ALLOW_CUSTOM_ENDPOINTS !== "true") {
      throw new EndpointPolicyError("Custom provider endpoints are disabled in this deployment");
    }
    const preset = findPreset(providerId);
    if (providerId !== "custom" && (!preset || new URL(preset.baseUrl).hostname !== url.hostname ||
      new URL(preset.baseUrl).port !== url.port || new URL(preset.baseUrl).protocol !== url.protocol)) {
      throw new EndpointPolicyError("Provider URL does not match its configured preset");
    }
  }

  const localName = url.hostname === "localhost" || url.hostname.endsWith(".localhost") ||
    url.hostname.endsWith(".local");
  const privateAllowed = allowPrivate();
  if (url.protocol === "http:" && !privateAllowed) {
    throw new EndpointPolicyError("HTTP provider URLs are allowed only for explicitly enabled local endpoints");
  }
  if (isIP(url.hostname)) {
    const privateAddress = forbiddenAddress(url.hostname);
    if (privateAddress && !privateAllowed) {
      throw new EndpointPolicyError("Private or reserved provider addresses are blocked");
    }
    if (url.protocol === "http:" && !privateAddress) throw new EndpointPolicyError("HTTP is allowed only for local provider addresses");
    return url;
  }
  if (localName) {
    if (!privateAllowed) throw new EndpointPolicyError("Local provider addresses are disabled in this deployment");
    return url;
  }

  try {
    const addresses = await lookup(url.hostname, { all: true, verbatim: true });
    if (!addresses.length) throw new EndpointPolicyError("Provider host did not resolve");
    const hasPrivateAddress = addresses.some(({ address }) => forbiddenAddress(address));
    if (!privateAllowed && hasPrivateAddress) {
      throw new EndpointPolicyError("Provider host resolves to a private or reserved address");
    }
    if (url.protocol === "http:" && !hasPrivateAddress) throw new EndpointPolicyError("HTTP is allowed only for local provider addresses");
  } catch (error) {
    if (error instanceof EndpointPolicyError) throw error;
    throw new EndpointPolicyError("Provider host could not be resolved");
  }
  return url;
}

export async function readResponseText(response: Response, maxBytes: number): Promise<string> {
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxBytes) throw new Error("Provider response is too large");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("Provider response is too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(merged);
}
