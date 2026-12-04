import React, { useState, useCallback, useRef, useEffect } from "react";
import { Message, ProviderConfig } from "@/lib/types";
import { Conversation } from "@/lib/conversations";

type ChatProps = {
  conversation: Conversation | null;
  config: ProviderConfig | null;
  onConversationUpdate: (conversation: Conversation) => void;
};

const systemMessage: Message = {
  role: "system",
  content: "You are Selene, a celestial AI assistant.",
};

export default function Chat({ conversation, config, onConversationUpdate }: ChatProps) {
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<Message[]>(conversation ? [...conversation.messages] : []);

  useEffect(() => {
    messagesRef.current = conversation ? [...conversation.messages] : [];
  }, [conversation]);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const stopStreaming = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setStreaming(false);
    setError(null);
  }, []);

  const appendUserMessage = useCallback((text: string) => {
    const userMessage: Message = { role: "user", content: text };
    messagesRef.current = [...messagesRef.current, userMessage];
  }, []);

  const setAssistantStreaming = useCallback((text: string) => {
    const last = messagesRef.current[messagesRef.current.length - 1];
    if (last && last.role === "assistant") {
      messagesRef.current = messagesRef.current.map((m, i) =>
        i === messagesRef.current.length - 1 ? { ...m, content: m.content + text } : m
      );
    } else {
      messagesRef.current = [...messagesRef.current, { role: "assistant", content: text }];
    }
  }, []);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text) return;
    if (!config || !conversation) {
      setError("No AI provider configured. Open settings and add a provider.");
      return;
    }

    setInput("");
    setError(null);
    setStreaming(true);

    appendUserMessage(text);

    const controller = new AbortController();
    abortRef.current = controller;

    const apiMessages: Message[] = [systemMessage, ...messagesRef.current];

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: apiMessages,
          config,
          stream: true,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body?.error || `Provider returned ${response.status}`);
      }

      if (!response.body) throw new Error("No response body from provider");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let assistantText = "";

      setAssistantStreaming("");

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (controller.signal.aborted) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === "[DONE]") continue;
            try {
              const parsed = JSON.parse(payload);
              const delta = parsed?.choices?.[0]?.delta?.content;
              if (typeof delta === "string" && delta.length > 0) {
                assistantText += delta;
                setAssistantStreaming(delta);
              }
            } catch {
              // Ignore malformed SSE lines.
            }
          }
        }

        const remaining = buffer.trim();
        if (remaining.startsWith("data:")) {
          const payload = remaining.slice(5).trim();
          if (payload !== "[DONE]") {
            try {
              const parsed = JSON.parse(payload);
              const delta = parsed?.choices?.[0]?.delta?.content;
              if (typeof delta === "string") {
                assistantText += delta;
                setAssistantStreaming(delta);
              }
            } catch {
              // ignore
            }
          }
        }

        if (assistantText.length === 0) {
          const last = messagesRef.current[messagesRef.current.length - 1];
          if (last && last.role === "assistant" && last.content.length === 0) {
            messagesRef.current = messagesRef.current.slice(0, -1);
          }
          setError("No response received from the provider.");
        }

        onConversationUpdate({
          ...conversation,
          messages: [...messagesRef.current],
          updatedAt: Date.now(),
        });
      } finally {
        reader.releaseLock();
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        setError("Request aborted.");
      } else {
        setError(err instanceof Error ? err.message : "An unexpected error occurred.");
      }
      const last = messagesRef.current[messagesRef.current.length - 1];
      if (last && last.role === "assistant" && last.content.length === 0) {
        messagesRef.current = messagesRef.current.slice(0, -1);
      }
      onConversationUpdate({
        ...conversation,
        messages: [...messagesRef.current],
        updatedAt: Date.now(),
      });
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  }, [input, config, conversation, appendUserMessage, setAssistantStreaming, onConversationUpdate]);

  const handleKeyPress = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto p-4 space-y-3 pr-2 custom-scrollbar">
        {messagesRef.current.length === 0 && config && (
          <div className="text-sm text-gray-400 text-center mt-10">
            Start a conversation with Selene.
          </div>
        )}
        {messagesRef.current.map((msg, i) => (
          <div
            key={i}
            className={`max-w-[80%] p-3 rounded-lg ${
              msg.role === "user"
                ? "bg-purple-600 text-white ml-auto rounded-tr-none"
                : "bg-gray-700 text-white rounded-tl-none"
            }`}
          >
            {msg.content}
          </div>
        ))}
        {streaming && messagesRef.current[messagesRef.current.length - 1]?.role === "assistant" && (
          <div className="bg-gray-700 text-white p-3 rounded-tl-none flex items-center gap-2">
            <span className="animate-pulse">●</span>
            <span className="text-xs text-gray-400">Selene is typing…</span>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 rounded bg-red-900/20 border border-red-500/30 text-red-400 text-sm mx-4 mb-2">
          {error}
          <button
            onClick={() => setError(null)}
            className="ml-2 underline hover:text-red-300"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="p-4 border-t border-gray-600 bg-gray-900">
        <div className="flex gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyPress}
            placeholder="Ask Selene something…"
            rows={2}
            className="flex-1 p-3 rounded-lg bg-gray-800 border border-gray-600 text-white focus:border-purple-500 focus:outline-none resize-none"
            disabled={streaming || !config || !conversation}
          />
          <button
            onClick={streaming ? stopStreaming : handleSend}
            disabled={!input.trim() || !config || !conversation}
            className={`px-6 py-3 rounded-lg text-white font-medium transition ${
              !input.trim() || !config || !conversation
                ? "bg-gray-600 cursor-not-allowed"
                : streaming
                  ? "bg-gray-600"
                  : "bg-purple-600 hover:bg-purple-700"
            }`}
          >
            {streaming ? "Stop" : "Send"}
          </button>
        </div>
        {!config && (
          <p className="text-xs text-gray-500 mt-2 text-center">
            Configure an AI provider to start chatting.
          </p>
        )}
      </div>
    </div>
  );
}
