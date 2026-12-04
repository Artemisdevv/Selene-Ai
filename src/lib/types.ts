export type Message = {
  role: "system" | "user" | "assistant";
  content: string;
  attachments?: Attachment[];
  usage?: MessageUsage;
  reasoning?: string;
};

export type MessageUsage = {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  source: "estimated" | "provider";
};

export type Attachment = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: "image" | "text";
  textContent?: string;
  dataUrl?: string;
};

export type GenerationParams = {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
};

export type ProviderPreset = {
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  apiKeyRequired: boolean;
  protocol?: "openai-compatible" | "anthropic" | "gemini";
  capabilities?: ProviderCapabilities;
};

export type ProviderCapabilities = {
  streaming: boolean;
  usage: boolean;
  reasoning: boolean;
  images: boolean;
  tools: boolean;
};

export type ProviderConfig = {
  id: string;
  name: string;
  providerId: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  generationParams: GenerationParams;
  createdAt: number;
  updatedAt: number;
};

export type ChatRequest = {
  messages: Message[];
  config: ProviderConfig;
  stream?: boolean;
};

export type AIErrorCode =
  | "auth"
  | "model"
  | "rateLimit"
  | "network"
  | "timeout"
  | "aborted"
  | "malformed"
  | "unknown";

export type AIClientError = {
  status: number;
  message: string;
  code: AIErrorCode;
};
