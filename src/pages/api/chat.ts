import type { NextApiRequest, NextApiResponse } from "next";
import { AIClient, AIClientError } from "@/lib/ai-client";
import { ProviderConfig } from "@/lib/types";

type ChatBody = {
  messages: { role: string; content: string }[];
  config?: ProviderConfig;
  stream?: boolean;
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { messages, config, stream = false } = req.body as ChatBody;

  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: "Missing messages in request body" });
  }

  if (!config || !config.baseUrl || !config.model) {
    return res.status(400).json({ error: "Provider configuration is required" });
  }

  const client = new AIClient({
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    model: config.model,
    generationParams: config.generationParams,
  });

  const abortController = new AbortController();
  req.on("close", () => abortController.abort());
  req.on("aborted", () => abortController.abort());

  try {
    if (stream) {
      const response = await client.streamCompletion({
        messages: messages as { role: "system" | "user" | "assistant"; content: string }[],
        signal: abortController.signal,
      });

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");

      for await (const chunk of response) {
        if (abortController.signal.aborted) break;
        res.write(chunk);
      }

      res.end();
      return;
    }

    const result = await client.chatCompletion({
      messages: messages as { role: "system" | "user" | "assistant"; content: string }[],
      stream: false,
      signal: abortController.signal,
    });

    return res.status(200).json({ reply: result.text });
  } catch (error) {
    if (abortController.signal.aborted) {
      res.end();
      return;
    }
    if (error instanceof AIClientError) {
      return res.status(error.status === 0 ? 502 : error.status).json({
        error: error.message,
        code: error.code,
      });
    }
    return res.status(502).json({ error: "Upstream provider request failed", code: "unknown" });
  }
}
