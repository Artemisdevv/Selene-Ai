# Selene AI

Selene is a self-hostable, provider-flexible chat app for everyday use. Connect a hosted AI provider or a compatible local model, keep your conversations in your browser, and switch providers without moving your chat history.

Selene uses a bring-your-own-key (BYOK) model. There is no Selene account or bundled inference service; you provide the credentials and pay the provider directly, if applicable.

## What it includes

- Streaming chat with cancellation and provider error handling.
- OpenAI-compatible providers, plus native Anthropic Messages and Google Gemini adapters.
- Provider presets for OpenAI, Groq, OpenRouter, NVIDIA NIM, DeepSeek, Together AI, Cloudflare Workers AI, Ollama, and LM Studio.
- Model discovery where the provider exposes a supported models endpoint, with manual model entry available.
- Markdown with GitHub-style tables, LaTeX, syntax-highlighted code, and safe external links.
- Conversation search and rename, message edit/regenerate/copy, and branching.
- Per-conversation provider, system prompt, generation parameter, and context-length controls.
- Image attachments and text extraction from TXT, Markdown, and CSV files.
- Settings for providers, models, generation defaults, appearance, and browser data.
- Conversation export and import. Exports exclude provider API keys and image blobs.
- Provider token usage and reasoning details when the provider returns them; text-based token estimates are labeled as estimates.

## Providers

| Integration | Connection type | Notes |
| --- | --- | --- |
| OpenAI, Groq, OpenRouter, NVIDIA NIM, DeepSeek, Together AI | OpenAI-compatible | Use the preset or configure a compatible endpoint. |
| Anthropic Claude | Native Messages API | Uses Anthropic authentication and request/stream formats. |
| Google Gemini | Native Gemini API | Uses Gemini authentication and request/stream formats. |
| Cloudflare Workers AI | OpenAI-compatible preset | Replace `ACCOUNT_ID` in the preset base URL with your Cloudflare account ID. |
| Ollama, LM Studio | OpenAI-compatible local endpoints | Run Selene on the same machine as the inference server for the default local URLs. |
| Custom endpoint | OpenAI-compatible | Custom URLs are subject to the server's endpoint policy. |

Feature support varies by provider and model. Image input, usage details, reasoning output, model discovery, and generation parameters depend on what the configured endpoint supports.

## Run Selene locally

Requirements: Node.js 20 or later and npm.

```bash
git clone https://github.com/Artemisdevv/Selene-Ai.git
cd Selene-Ai
npm install
npm run dev
```

Open <http://localhost:3000>. On first launch, choose a provider, enter its endpoint and model, then verify both a normal response and a streamed response. Add an API key when the provider requires one. You can also fetch available models or enter a model ID manually.

To run an optimized local build:

```bash
npm run build
npm start
```

The provided `npm start` command binds the production server to `127.0.0.1`. Production API proxying is disabled until explicitly enabled; see [Deployment and security](#deployment-and-security).

### Local inference

For Ollama, start Ollama on the same machine as Selene and use its preset, usually `http://localhost:11434/v1`. For LM Studio, start its local server and use `http://localhost:1234/v1`. Select a model that is already available in that server. Local model image support varies by model.

Selene's API routes make provider requests from the Selene server. If Selene is deployed remotely, `localhost` means the remote server, not your computer. Run Selene locally to use a model server on your own machine.

## Settings and conversation data

- Provider configurations and conversations are stored in browser `localStorage`.
- API keys are stored in tab-scoped `sessionStorage`. They are not written to conversation exports, but same-origin JavaScript can read them.
- Image blobs are stored in browser IndexedDB. The Data & Privacy settings show storage usage, remove unused image blobs, and clear browser data.
- Text attachments are stored with their conversation. Image blobs are not included in exports; re-imported conversations receive new IDs and no provider configuration.
- Selene does not synchronize data to a Selene account or server-side database.
- Requests send your conversation and provider key through the Selene server to the selected provider. Review that provider's data policies and only use a Selene server you trust.

## Deployment and security

Selene's API routes proxy requests to provider endpoints. A public deployment must have a trusted authentication gateway in front of the app. Configure the gateway to authenticate users, remove any caller-supplied `x-selene-gateway-token` header, and inject the secret configured as `SELENE_GATEWAY_TOKEN` only for authenticated requests. Do not expose the proxy routes directly to the public internet.

For a private, local production instance, create `.env.local` with:

```dotenv
SELENE_PROXY_ENABLED=true
SELENE_LOCAL_ONLY=true
SELENE_ALLOW_PRIVATE_ENDPOINTS=true
```

Then run `npm run build` and `npm start`. Keep the server bound to loopback or otherwise restrict access to your machine.

For a hosted instance behind a trusted gateway, configure:

```dotenv
SELENE_PROXY_ENABLED=true
SELENE_GATEWAY_TOKEN=replace-with-a-long-random-secret
```

Keep the token private and configure the gateway header behavior described above. Enable `SELENE_ALLOW_CUSTOM_ENDPOINTS=true` only when the deployment operator controls and intends to allow custom provider endpoints. `SELENE_ALLOW_PRIVATE_ENDPOINTS=true` also permits private-network targets and should be used only for a self-hosted instance with controlled network access.

The server validates endpoint URLs and DNS answers, blocks private or reserved destinations by default in production, rejects redirects, and bounds request and response sizes. DNS answers are checked before `fetch` but are not pinned to the resulting connection; use network egress restrictions as an additional boundary. Apply rate limiting at the trusted gateway. Do not run an unauthenticated public proxy.

Never commit `.env.local` or provider keys. The `.env.example` file documents the available server-side controls.

## Development

```bash
npm install
npm test
npx tsc --noEmit
npm run build
```

The test suite includes unit tests, Markdown rendering checks, and integration tests against local mock inference servers. It does not replace live provider checks, deployment verification, or a full browser end-to-end suite.

## Project layout

```text
src/
  components/       Chat, onboarding, settings, provider setup, message rendering
  lib/              Provider adapters, validation, storage, and conversation helpers
  pages/
    api/chat.ts     Validated chat proxy and streaming response
    api/models.ts   POST model discovery endpoint
    index.tsx       Main chat workspace
tests/              Unit, rendering, and mock-server integration tests
```

## Current limitations

- Supported document extraction is limited to TXT, Markdown, and CSV. PDF and Office extraction are not included.
- Audio and video attachments are not supported.
- Image support and provider-reported metadata depend on the selected provider and model.
- The server-side proxy requires a gateway for shared public deployments; the application does not provide user accounts or built-in gateway authentication.
- DNS checks do not pin the provider connection to the validated address. Public operators should add network egress controls.
- Automated browser end-to-end, fresh-clone, live local inference, and deployed-host verification are still required before a release can be considered fully validated.

Selene is focused on everyday general-purpose chat. Autonomous agents, tool execution, MCP, web search, and research workflows are outside the current product scope.
