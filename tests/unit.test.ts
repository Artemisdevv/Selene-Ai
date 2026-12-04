import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { PROVIDER_PRESETS, findPreset } from "@/lib/providers";
import {
  loadConfigs,
  saveConfigs,
  setActiveConfigId,
  getActiveConfigId,
  removeConfig,
  newConfigId,
} from "@/lib/storage";
import { generateTitleFromMessage } from "@/lib/conversations";
import { parseConversationImport } from "@/lib/conversation-transfer";
import { ProviderVerificationError, verifyProviderConnection } from "@/lib/onboarding-verification";
import { selectContextMessages } from "@/lib/context-management";

describe("PROVIDER_PRESETS", () => {
  it("includes OpenAI and local presets", () => {
    const openai = findPreset("openai");
    expect(openai).toBeDefined();
    expect(openai!.apiKeyRequired).toBe(true);
    const ollama = findPreset("ollama");
    expect(ollama).toBeDefined();
    expect(ollama!.apiKeyRequired).toBe(false);
  });

  it("findPreset returns undefined for unknown id", () => {
    expect(findPreset("not-a-provider")).toBeUndefined();
  });
});

describe("storage", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
    } as unknown as Storage);
    const sessionStore = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => sessionStore.get(key) ?? null,
      setItem: (key: string, value: string) => sessionStore.set(key, value),
      removeItem: (key: string) => sessionStore.delete(key),
      clear: () => sessionStore.clear(),
    } as unknown as Storage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("round-trips configs", () => {
    const id = newConfigId();
    const config = {
      id,
      name: "Test",
      providerId: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      model: "gpt-3.5-turbo",
      generationParams: {},
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    saveConfigs([config]);
    expect(loadConfigs()).toEqual([config]);
    expect([...store.values()].join(" ")).not.toContain("sk-test");
  });

  it("migrates legacy localStorage API keys into session storage", () => {
    const config = {
      id: "legacy", name: "Old", providerId: "openai", baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-legacy", model: "model", generationParams: {}, createdAt: 1, updatedAt: 1,
    };
    store.set("selene_ai_provider_configs", JSON.stringify([config]));
    expect(loadConfigs()[0].apiKey).toBe("sk-legacy");
    expect(store.get("selene_ai_provider_configs")).not.toContain("sk-legacy");
  });

  it("removeConfig clears active when removed", () => {
    saveConfigs([
      { id: "a", name: "A", providerId: "openai", baseUrl: "u", apiKey: "k", model: "m", generationParams: {}, createdAt: 1, updatedAt: 1 },
      { id: "b", name: "B", providerId: "ollama", baseUrl: "u", apiKey: "", model: "m", generationParams: {}, createdAt: 1, updatedAt: 1 },
    ]);
    setActiveConfigId("a");
    removeConfig("a");
    expect(getActiveConfigId()).toBe("b");
  });
});

describe("conversations", () => {
  it("generateTitleFromMessage truncates long messages", () => {
    expect(generateTitleFromMessage("hi")).toBe("hi");
    expect(generateTitleFromMessage("x".repeat(100))).toBe("x".repeat(40) + "…");
    expect(generateTitleFromMessage("")).toBe("New conversation");
  });
});

describe("conversation import", () => {
  it("validates exports and preserves safe conversation overrides without restoring images or provider keys", () => {
    const imported = parseConversationImport({ version: 1, conversations: [{
      id: "source-id", title: "Imported chat", configId: "provider-id", systemPrompt: "Use concise answers.",
      generationParams: { temperature: 0.3, topP: 0.8 },
      messages: [{ role: "user", content: "Summarize this", attachments: [
        { id: "image-id", kind: "image", name: "private.png", mimeType: "image/png", size: 120, dataUrl: "data:image/png;base64,secret" },
        { id: "text-id", kind: "text", name: "notes.txt", mimeType: "text/plain", size: 5, textContent: "notes" },
      ] }],
    }] });
    expect(imported).toHaveLength(1);
    expect(imported[0].id).not.toBe("source-id");
    expect(imported[0].configId).toBeNull();
    expect(imported[0].systemPrompt).toBe("Use concise answers.");
    expect(imported[0].generationParams).toEqual({ temperature: 0.3, topP: 0.8 });
    expect(imported[0].messages[0].attachments).toMatchObject([{ kind: "text", textContent: "notes" }]);
  });

  it("rejects invalid roles, unsupported attachments, and out-of-range generation settings", () => {
    expect(() => parseConversationImport({ version: 1, conversations: [{ title: "x", messages: [{ role: "tool", content: "x" }] }] })).toThrow("Invalid message entry");
    expect(() => parseConversationImport({ version: 1, conversations: [{ title: "x", messages: [{ role: "user", content: "x", attachments: [{ kind: "text", name: "x.pdf", mimeType: "application/pdf", size: 1, textContent: "x" }] }] }] })).toThrow("Invalid or unsupported attachment");
    expect(() => parseConversationImport({ version: 1, conversations: [{ title: "x", generationParams: { temperature: 5 }, messages: [] }] })).toThrow("temperature must be between 0 and 2");
  });
});

describe("context management", () => {
  it("selects the requested recent messages without mutating conversation history", () => {
    const messages = Array.from({ length: 50 }, (_, index) => ({ role: index % 2 ? "assistant" as const : "user" as const, content: String(index) }));
    expect(selectContextMessages(messages, 10).map((message) => message.content)).toEqual(Array.from({ length: 10 }, (_, index) => String(index + 40)));
    expect(selectContextMessages(messages, 100)).toHaveLength(50);
    expect(messages).toHaveLength(50);
  });
});

describe("provider connection verification", () => {
  const config = { providerId: "custom", baseUrl: "http://localhost:11434/v1", apiKey: "", model: "local-model" };

  it("requires both a normal reply and streamed text before passing", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ reply: "OK" }), { status: 200 }))
      .mockResolvedValueOnce(new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n', { status: 200 }));
    const stages: string[] = [];
    await expect(verifyProviderConnection(config, (stage) => stages.push(stage), fetcher as unknown as typeof fetch)).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(stages).toEqual(["endpoint", "streaming"]);
  });

  it("distinguishes rejected credentials and missing models", async () => {
    const authFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: "auth" }), { status: 401 }));
    await expect(verifyProviderConnection(config, undefined, authFetch as unknown as typeof fetch)).rejects.toMatchObject<Partial<ProviderVerificationError>>({ stage: "credentials" });
    const modelFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: "model" }), { status: 404 }));
    await expect(verifyProviderConnection(config, undefined, modelFetch as unknown as typeof fetch)).rejects.toMatchObject<Partial<ProviderVerificationError>>({ stage: "model" });
  });

  it("does not treat a successful HTTP response without streamed content as verified", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ reply: "OK" }), { status: 200 }))
      .mockResolvedValueOnce(new Response("data: [DONE]\n\n", { status: 200 }));
    await expect(verifyProviderConnection(config, undefined, fetcher as unknown as typeof fetch)).rejects.toMatchObject<Partial<ProviderVerificationError>>({ stage: "streaming" });
  });

  it("aborts a provider check that exceeds its timeout", async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      }));
      const pending = verifyProviderConnection(config, undefined, fetcher as unknown as typeof fetch);
      const timeoutError = expect(pending).rejects.toMatchObject<Partial<ProviderVerificationError>>({ stage: "endpoint", message: "The provider check timed out." });
      await vi.advanceTimersByTimeAsync(45_000);
      await timeoutError;
    } finally {
      vi.useRealTimers();
    }
  });
});
