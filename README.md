# Selene AI

Selene AI is a provider-agnostic AI chat companion built with Next.js, React, and Tailwind CSS. It uses a Bring Your Own Key (BYOK) architecture: you connect it to any OpenAI-compatible endpoint using your own API key, with no account or subscription required.

## Supported features

- Provider-agnostic AI chat via any OpenAI-compatible endpoint
- Built-in presets for OpenAI, Groq, OpenRouter, NVIDIA NIM, DeepSeek, Together AI, Ollama, and LM Studio
- Custom base URLs for self-hosted or third-party endpoints
- Multiple provider configurations, saved locally and switchable at runtime
- Dynamic model discovery from the configured endpoint, with manual model entry as fallback
- Streaming responses with cancel support
- Persisted conversation history (multiple conversations, stored in your browser)
- Dark / light / system appearance themes
- First-launch onboarding flow for provider setup
- Graceful error handling for auth failures, invalid models, rate limits, network errors, and timeouts

## Technology stack

- Next.js 15 (Pages Router)
- React 19
- Tailwind CSS
- TypeScript
- Vitest (unit tests)

## Installation and setup

### 1. Clone the repository

```bash
git clone https://github.com/Aswin-A-Arun/Selene-Ai.git
cd Selene-Ai
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure an AI provider

Selene does not ship with any API key. You must bring your own key for the provider you want to use.

Start the development server:

```bash
npm run dev
```

Open http://localhost:3000. On first launch, an onboarding flow guides you through:

1. Choosing a provider (or entering a custom OpenAI-compatible endpoint)
2. Entering your API key (optional for endpoints that do not require authentication)
3. Entering the model ID, or discovering available models from the endpoint
4. Completing setup and entering the chat

API keys and provider configurations are stored only in your browser's localStorage. They are sent only to the provider you configure and are never committed to the repository.

## Configuration requirements

Each provider configuration requires:

- **Provider name** — a label for the configuration
- **Provider** — one of the built-in presets or a custom OpenAI-compatible endpoint
- **API base URL** — e.g. `https://api.openai.com/v1`, `http://localhost:11434/v1` (Ollama)
- **API key** — required by most cloud providers; optional for local servers that do not authenticate
- **Model ID** — the model to use; discoverable from the endpoint or entered manually

Optional generation parameters: temperature, max tokens, top P.

## Build and usage

### Development

```bash
npm run dev
```

### Production build

```bash
npm run build
```

### Start production server

```bash
npm start
```

### Run tests

```bash
npm test
```

## Project structure

```
src/
  pages/
    index.tsx        — chat workspace with conversation list and settings
    _app.tsx         — app root
    api/
      chat.ts        — POST: forwards chat to the configured provider
      models.ts      — GET: discovers models from a provider endpoint
  lib/
    ai-client.ts     — reusable OpenAI-compatible HTTP client
    providers.ts     — built-in provider presets
    storage.ts       — provider config persistence (localStorage)
    conversations.ts — conversation persistence (localStorage)
    types.ts         — shared TypeScript types
  components/
    Chat.tsx         — streaming chat interface
    ProviderSettings.tsx — add/edit/switch provider configurations
    Onboarding.tsx   — first-launch provider setup
  styles/
    globals.css      — Tailwind base styles
```

## Known limitations

- Selene is a frontend + API route application. API calls are proxied through Next.js API routes, so a deployed instance cannot directly reach `localhost` endpoints running on your machine. For local inference (Ollama, LM Studio, llama.cpp), run Selene locally on the same machine.
- Conversations and provider configs are stored in browser localStorage only. Clearing browser data removes them; there is no sync or export/import.
- Only OpenAI-compatible chat/completions and `/models` endpoints are supported. Providers requiring non-OpenAI-native APIs (e.g. Anthropic Messages, Google Gemini) are not supported.
- Markdown rendering, file/image attachments, tool calling, and multi-modal inputs are not implemented.
- Token usage statistics and response statistics are not displayed.
