export type Message = {
  role: "system" | "user" | "assistant";
  content: string;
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
  | "malformed"
  | "unknown";

export type AIClientError = {
  status: number;
  message: string;
  code: AIErrorCode;
};
