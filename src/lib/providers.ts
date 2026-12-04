import { ProviderPreset } from "./types";

export const DEFAULT_MODEL = "auto";

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-3.5-turbo",
    apiKeyRequired: true,
    capabilities: { streaming: true, usage: true, reasoning: true, images: true, tools: false },
  },
  {
    id: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.1-8b-instant",
    apiKeyRequired: true,
    capabilities: { streaming: true, usage: false, reasoning: false, images: false, tools: false },
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openrouter/auto",
    apiKeyRequired: true,
    capabilities: { streaming: true, usage: false, reasoning: false, images: true, tools: false },
  },
  {
    id: "nvidia",
    name: "NVIDIA NIM",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    defaultModel: "meta/llama-3.1-8b-instruct",
    apiKeyRequired: true,
    capabilities: { streaming: true, usage: false, reasoning: false, images: false, tools: false },
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-chat",
    apiKeyRequired: true,
    capabilities: { streaming: true, usage: false, reasoning: false, images: false, tools: false },
  },
  {
    id: "together",
    name: "Together AI",
    baseUrl: "https://api.together.xyz/v1",
    defaultModel: "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo",
    apiKeyRequired: true,
    capabilities: { streaming: true, usage: false, reasoning: false, images: false, tools: false },
  },
  {
    id: "ollama",
    name: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    defaultModel: "llama3.1",
    apiKeyRequired: false,
    capabilities: { streaming: true, usage: false, reasoning: false, images: true, tools: false },
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    baseUrl: "http://localhost:1234/v1",
    defaultModel: "local-model",
    apiKeyRequired: false,
    capabilities: { streaming: true, usage: false, reasoning: false, images: true, tools: false },
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-5-20250929",
    apiKeyRequired: true,
    protocol: "anthropic",
    capabilities: { streaming: true, usage: true, reasoning: true, images: true, tools: false },
  },
  {
    id: "gemini",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-3.8-flash",
    apiKeyRequired: true,
    protocol: "gemini",
    capabilities: { streaming: true, usage: true, reasoning: true, images: true, tools: false },
  },
  {
    id: "cloudflare",
    name: "Cloudflare Workers AI",
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1",
    defaultModel: "@cf/meta/llama-3.1-8b-instruct",
    apiKeyRequired: true,
    capabilities: { streaming: true, usage: false, reasoning: false, images: false, tools: false },
  },
];

export const findPreset = (providerId: string): ProviderPreset | undefined =>
  PROVIDER_PRESETS.find((p) => p.id === providerId);

export const isCustomProvider = (providerId: string) => providerId === "custom";
