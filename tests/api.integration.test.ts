import { EventEmitter } from "node:events";
import { createServer, type Server } from "node:http";
import type { NextApiRequest, NextApiResponse } from "next";
import { afterEach, describe, expect, it } from "vitest";
import chatHandler from "@/pages/api/chat";
import modelsHandler from "@/pages/api/models";
import { nativeChat, streamProviderChat } from "@/lib/provider-adapters";

class MockResponse extends EventEmitter {
  statusCode = 200;
  headers: Record<string, string> = {};
  body: unknown;
  writableEnded = false;
  destroyed = false;
  chunks: string[] = [];
  setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; return this; }
  status(code: number) { this.statusCode = code; return this; }
  json(value: unknown) { this.body = value; this.writableEnded = true; return this; }
  write(chunk: string) { this.chunks.push(String(chunk)); return true; }
  end(chunk?: string) { if (chunk) this.chunks.push(chunk); this.writableEnded = true; return this; }
}

function apiRequest(method: string, body: unknown, headers: Record<string, string> = {}): NextApiRequest {
  const req = new EventEmitter() as EventEmitter & Record<string, unknown>;
  req.method = method;
  req.body = body;
  req.query = {};
  req.headers = headers;
  req.socket = { remoteAddress: "203.0.113.5" };
  return req as unknown as NextApiRequest;
}

async function withMockServer(handler: (path: string, request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse) => void) {
  const server: Server = createServer((request, response) => handler(request.url ?? "", request, response));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock server did not bind");
  const baseUrl = `http://localhost:${address.port}/v1`;
  return { baseUrl, close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) };
}

const originalNodeEnv = process.env.NODE_ENV;
afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  delete process.env.SELENE_ALLOW_PRIVATE_ENDPOINTS;
  delete process.env.SELENE_PROXY_ENABLED;
  delete process.env.SELENE_GATEWAY_TOKEN;
  delete process.env.SELENE_LOCAL_ONLY;
});

describe("API routes with mock inference servers", () => {
  it("forwards validated chat payloads and returns the provider reply", async () => {
    let received: { headers: import("node:http").IncomingHttpHeaders; body: string } | undefined;
    const mock = await withMockServer((path, request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        received = { headers: request.headers, body };
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify({ choices: [{ message: { content: "Hello from mock" } }] }));
      });
    });
    try {
      process.env.SELENE_ALLOW_PRIVATE_ENDPOINTS = "true";
      const res = new MockResponse();
      await chatHandler(apiRequest("POST", {
        messages: [{ role: "user", content: "Hello" }],
        config: { providerId: "custom", baseUrl: mock.baseUrl, apiKey: "secret-test-key", model: "mock-model", generationParams: { temperature: 0.4 } },
      }) as NextApiRequest, res as unknown as NextApiResponse);
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ reply: "Hello from mock" });
      expect(received?.headers.authorization).toBe("Bearer secret-test-key");
      expect(JSON.parse(received!.body)).toMatchObject({ model: "mock-model", messages: [{ role: "user", content: "Hello" }] });
    } finally { await mock.close(); }
  });

  it("discovers models using POST data and returns only model IDs", async () => {
    let auth: string | undefined;
    const mock = await withMockServer((_path, request, response) => {
      auth = request.headers.authorization;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ data: [{ id: "alpha" }, { id: 17 }, { id: "beta" }] }));
    });
    try {
      process.env.SELENE_ALLOW_PRIVATE_ENDPOINTS = "true";
      const res = new MockResponse();
      await modelsHandler(apiRequest("POST", { providerId: "custom", baseUrl: mock.baseUrl, apiKey: "secret-model-key" }) as NextApiRequest, res as unknown as NextApiResponse);
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ models: ["alpha", "beta"] });
      expect(auth).toBe("Bearer secret-model-key");
    } finally { await mock.close(); }
  });

  it("rejects malformed chat input before making an upstream request", async () => {
    const res = new MockResponse();
    await chatHandler(apiRequest("POST", {
      messages: [{ role: "root", content: "invalid role" }],
      config: { providerId: "custom", baseUrl: "https://example.com/v1", model: "x" },
    }) as NextApiRequest, res as unknown as NextApiResponse);
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Invalid chat request" });
  });

  it("rejects attachment payloads whose declared size does not match their content", async () => {
    const res = new MockResponse();
    await chatHandler(apiRequest("POST", {
      messages: [{ role: "user", content: "Inspect this", attachments: [
        { id: "image", name: "pixel.png", mimeType: "image/png", size: 1, kind: "image", dataUrl: "data:image/png;base64,AAAA" },
      ] }],
      config: { providerId: "custom", baseUrl: "https://example.com/v1", model: "x" },
    }) as NextApiRequest, res as unknown as NextApiResponse);
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Invalid chat request" });
  });

  it("blocks private destinations when running in production mode", async () => {
    process.env.NODE_ENV = "production";
    const res = new MockResponse();
    await chatHandler(apiRequest("POST", {
      messages: [{ role: "user", content: "Hello" }],
      config: { providerId: "custom", baseUrl: "http://127.0.0.1:11434/v1", model: "x" },
    }) as NextApiRequest, res as unknown as NextApiResponse);
    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({ code: "proxy_unavailable" });
  });

  it("blocks private destinations even behind the production gateway unless explicitly enabled", async () => {
    process.env.NODE_ENV = "production";
    process.env.SELENE_PROXY_ENABLED = "true";
    process.env.SELENE_GATEWAY_TOKEN = "trusted-gateway-secret";
    process.env.SELENE_ALLOW_CUSTOM_ENDPOINTS = "true";
    const res = new MockResponse();
    await chatHandler(apiRequest("POST", {
      messages: [{ role: "user", content: "Hello" }],
      config: { providerId: "custom", baseUrl: "http://127.0.0.1:11434/v1", model: "x" },
    }, { "x-selene-gateway-token": "trusted-gateway-secret" }) as NextApiRequest, res as unknown as NextApiResponse);
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ code: "invalid_endpoint" });
  });

  it("does not follow provider redirects during model discovery", async () => {
    const mock = await withMockServer((_path, _request, response) => {
      response.statusCode = 302;
      response.setHeader("Location", "http://127.0.0.1:1/metadata");
      response.end();
    });
    try {
      process.env.SELENE_ALLOW_PRIVATE_ENDPOINTS = "true";
      const res = new MockResponse();
      await modelsHandler(apiRequest("POST", { providerId: "custom", baseUrl: mock.baseUrl }) as NextApiRequest, res as unknown as NextApiResponse);
      expect(res.statusCode).toBe(502);
      expect(res.body).toMatchObject({ code: "redirect_blocked" });
    } finally { await mock.close(); }
  });

  it("returns provider authentication errors before committing streaming response headers", async () => {
    const mock = await withMockServer((_path, _request, response) => {
      response.statusCode = 401;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ error: { message: "secret provider detail" } }));
    });
    try {
      process.env.SELENE_ALLOW_PRIVATE_ENDPOINTS = "true";
      const res = new MockResponse();
      await chatHandler(apiRequest("POST", {
        messages: [{ role: "user", content: "Hello" }],
        config: { providerId: "custom", baseUrl: mock.baseUrl, apiKey: "secret", model: "mock-model" },
        stream: true,
      }) as NextApiRequest, res as unknown as NextApiResponse);
      expect(res.statusCode).toBe(401);
      expect(res.body).toEqual({ error: "Provider request failed", code: "auth" });
      expect(res.headers["content-type"]).toBeUndefined();
    } finally { await mock.close(); }
  });

  it("requests provider usage for OpenAI streams and forwards the final usage chunk", async () => {
    let sentBody = "";
    const mock = await withMockServer((_path, request, response) => {
      request.setEncoding("utf8");
      request.on("data", (chunk) => { sentBody += chunk; });
      request.on("end", () => {
        response.setHeader("Content-Type", "text/event-stream");
        response.end([
          `data: ${JSON.stringify({ choices: [{ delta: { content: "Hello" } }] })}`,
          `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 11, completion_tokens: 4, total_tokens: 15 } })}`,
          "data: [DONE]", "", "",
        ].join("\n"));
      });
    });
    try {
      process.env.SELENE_ALLOW_PRIVATE_ENDPOINTS = "true";
      const res = new MockResponse();
      await chatHandler(apiRequest("POST", {
        messages: [{ role: "user", content: "Hello" }],
        config: { providerId: "openai", baseUrl: mock.baseUrl, apiKey: "test-key", model: "mock-model" },
        stream: true,
      }) as NextApiRequest, res as unknown as NextApiResponse);
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(sentBody).stream_options).toEqual({ include_usage: true });
      expect(res.chunks.join("")).toContain('"prompt_tokens":11');
      expect(res.chunks.join("")).toContain('"completion_tokens":4');
    } finally { await mock.close(); }
  });

  it("maps Anthropic Messages requests and parses native response content", async () => {
    let observed: { headers: import("node:http").IncomingHttpHeaders; body: Record<string, unknown> } | undefined;
    const mock = await withMockServer((_path, request, response) => {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        observed = { headers: request.headers, body: JSON.parse(body) };
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify({ content: [{ type: "text", text: "Claude mock" }] }));
      });
    });
    try {
      const reply = await nativeChat({
        id: "a", name: "Anthropic", providerId: "anthropic", baseUrl: mock.baseUrl, apiKey: "anthropic-test",
        model: "mock-claude", generationParams: { maxTokens: 20 }, createdAt: 1, updatedAt: 1,
      }, [{ role: "system", content: "Be concise" }, { role: "user", content: "Hi" }], new AbortController().signal);
      expect(reply).toBe("Claude mock");
      expect(observed?.headers["x-api-key"]).toBe("anthropic-test");
      expect(observed?.headers["anthropic-version"]).toBeTruthy();
      expect(observed?.body).toMatchObject({ model: "mock-claude", max_tokens: 20, system: "Be concise", messages: [{ role: "user", content: "Hi" }] });
    } finally { await mock.close(); }
  });

  it("normalizes Gemini SSE text deltas into the chat stream contract", async () => {
    const mock = await withMockServer((_path, _request, response) => {
      response.setHeader("Content-Type", "text/event-stream");
      response.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Gemini " }] } }] })}\n\n`);
      response.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "thought", thought: true }, { text: "mock" }] } }], usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3, thoughtsTokenCount: 2 } })}\n\n`);
      response.end();
    });
    try {
      const chunks: string[] = [];
      for await (const chunk of streamProviderChat({
        id: "g", name: "Gemini", providerId: "gemini", baseUrl: mock.baseUrl, apiKey: "gemini-test",
        model: "mock-model", generationParams: {}, createdAt: 1, updatedAt: 1,
      }, [{ role: "user", content: "Hi" }], new AbortController().signal)) chunks.push(chunk);
      expect(chunks.join("")).toContain('"content":"Gemini "');
      expect(chunks.join("")).toContain('"content":"mock"');
      expect(chunks.join("")).toContain('"reasoning_content":"thought"');
      expect(chunks.join("")).toContain('"prompt_tokens":7');
      expect(chunks.join("")).toContain('"reasoning_tokens":2');
      expect(chunks.at(-1)).toBe("data: [DONE]\n\n");
    } finally { await mock.close(); }
  });

  it("normalizes Anthropic usage and thinking deltas into the shared stream contract", async () => {
    const mock = await withMockServer((_path, _request, response) => {
      response.setHeader("Content-Type", "text/event-stream");
      response.write(`event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 9, output_tokens: 1 } } })}\n\n`);
      response.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "Reasoning step" } })}\n\n`);
      response.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Answer" } })}\n\n`);
      response.write(`event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 12 } })}\n\n`);
      response.end();
    });
    try {
      const chunks: string[] = [];
      for await (const chunk of streamProviderChat({
        id: "a", name: "Anthropic", providerId: "anthropic", baseUrl: mock.baseUrl, apiKey: "anthropic-test",
        model: "mock-model", generationParams: {}, createdAt: 1, updatedAt: 1,
      }, [{ role: "user", content: "Hi" }], new AbortController().signal)) chunks.push(chunk);
      expect(chunks.join("")).toContain('"content":"Answer"');
      expect(chunks.join("")).toContain('"reasoning_content":"Reasoning step"');
      expect(chunks.join("")).toContain('"prompt_tokens":9');
      expect(chunks.join("")).toContain('"completion_tokens":12');
      expect(chunks.at(-1)).toBe("data: [DONE]\n\n");
    } finally { await mock.close(); }
  });

  it("serializes bounded image attachments using the OpenAI-compatible image format", async () => {
    let body: Record<string, unknown> | undefined;
    const mock = await withMockServer((_path, request, response) => {
      let raw = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => { raw += chunk; });
      request.on("end", () => {
        body = JSON.parse(raw);
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify({ choices: [{ message: { content: "Image received" } }] }));
      });
    });
    try {
      process.env.SELENE_ALLOW_PRIVATE_ENDPOINTS = "true";
      const res = new MockResponse();
      await chatHandler(apiRequest("POST", {
        messages: [{ role: "user", content: "Describe this", attachments: [{
          id: "image-1", name: "sample.png", mimeType: "image/png", size: 5, kind: "image", dataUrl: "data:image/png;base64,aGVsbG8=",
        }] }],
        config: { providerId: "custom", baseUrl: mock.baseUrl, model: "vision-model" },
      }) as NextApiRequest, res as unknown as NextApiResponse);
      expect(res.statusCode).toBe(200);
      const messages = body?.messages as Array<{ content: Array<{ type: string; image_url?: { url?: string } }> }>;
      expect(messages[0].content[1]).toMatchObject({ type: "image_url", image_url: { url: "data:image/png;base64,aGVsbG8=" } });
    } finally { await mock.close(); }
  });
});
