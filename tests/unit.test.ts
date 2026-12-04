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
