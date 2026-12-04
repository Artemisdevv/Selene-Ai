import React, { useState, useCallback, useRef, useEffect } from "react";
import dynamic from "next/dynamic";
import { Attachment, GenerationParams, Message, MessageUsage, ProviderConfig } from "@/lib/types";
import { Conversation, generateTitleFromMessage } from "@/lib/conversations";
const MessageContent = dynamic(() => import("@/components/MessageContent"), { ssr: false, loading: () => <p className="text-sm text-gray-400">Formatting message…</p> });
import { blobToDataUrl, deleteAttachment, loadAttachment, saveAttachment } from "@/lib/attachment-storage";
import { findPreset } from "@/lib/providers";
import { DEFAULT_CONTEXT_MESSAGE_LIMIT, MAX_CONTEXT_MESSAGE_LIMIT, selectContextMessages } from "@/lib/context-management";

function AttachmentPreview({ attachment, onRemove }: { attachment: Attachment; onRemove?: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    if (attachment.kind === "image") {
      void loadAttachment(attachment.id).then((blob) => {
        if (!blob) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      }).catch(() => setSrc(null));
    }
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [attachment.id, attachment.kind]);
  return <div className="mt-2 rounded bg-black/20 p-2 text-xs">
    <div className="flex items-center justify-between gap-2"><span>{attachment.name} · {Math.ceil(attachment.size / 1024)} KB</span>{onRemove && <button type="button" onClick={onRemove} className="underline">Remove</button>}</div>
    {attachment.kind === "image" ? src
      ? <img src={src} alt={attachment.name} className="mt-2 max-h-48 max-w-full rounded border border-white/20 object-contain" />
      : <span className="opacity-70">Image unavailable</span>
      : <details className="mt-1"><summary className="cursor-pointer">Preview text</summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap">{attachment.textContent}</pre></details>}
  </div>;
}

type ChatProps = {
  conversation: Conversation | null;
  config: ProviderConfig | null;
  onConversationUpdate: (conversation: Conversation) => void;
  onConversationBranch: (conversation: Conversation, throughMessageIndex: number) => void;
};

const systemMessage: Message = {
  role: "system",
  content: "You are Selene, a celestial AI assistant.",
};

export default function Chat({ conversation, config, onConversationUpdate, onConversationBranch }: ChatProps) {
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renderedMessages, setRenderedMessages] = useState<Message[]>(conversation ? [...conversation.messages] : []);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [systemPrompt, setSystemPrompt] = useState(conversation?.systemPrompt ?? systemMessage.content);
  const [temperature, setTemperature] = useState(conversation?.generationParams?.temperature === undefined ? "" : String(conversation.generationParams.temperature));
  const [maxTokens, setMaxTokens] = useState(conversation?.generationParams?.maxTokens === undefined ? "" : String(conversation.generationParams.maxTokens));
  const [topP, setTopP] = useState(conversation?.generationParams?.topP === undefined ? "" : String(conversation.generationParams.topP));
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [contextMessageLimit, setContextMessageLimit] = useState(conversation?.contextMessageLimit ?? DEFAULT_CONTEXT_MESSAGE_LIMIT);
  const abortRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<Message[]>(conversation ? [...conversation.messages] : []);

  useEffect(() => {
    messagesRef.current = conversation ? [...conversation.messages] : [];
    setRenderedMessages(conversation ? [...conversation.messages] : []);
    setSystemPrompt(conversation?.systemPrompt ?? systemMessage.content);
    setTemperature(conversation?.generationParams?.temperature === undefined ? "" : String(conversation.generationParams.temperature));
    setMaxTokens(conversation?.generationParams?.maxTokens === undefined ? "" : String(conversation.generationParams.maxTokens));
    setTopP(conversation?.generationParams?.topP === undefined ? "" : String(conversation.generationParams.topP));
    setContextMessageLimit(conversation?.contextMessageLimit ?? DEFAULT_CONTEXT_MESSAGE_LIMIT);
  }, [conversation]);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const stopStreaming = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    setError(null);
  }, []);

  const appendUserMessage = useCallback((text: string, attachments: Attachment[]) => {
    const userMessage: Message = { role: "user", content: text, ...(attachments.length ? { attachments } : {}) };
    messagesRef.current = [...messagesRef.current, userMessage];
    setRenderedMessages([...messagesRef.current]);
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
    setRenderedMessages([...messagesRef.current]);
  }, []);

  const setAssistantReasoning = useCallback((reasoning: string) => {
    const last = messagesRef.current[messagesRef.current.length - 1];
    if (last?.role === "assistant") {
      messagesRef.current[messagesRef.current.length - 1] = { ...last, reasoning: (last.reasoning ?? "") + reasoning };
    } else {
      messagesRef.current = [...messagesRef.current, { role: "assistant", content: "", reasoning }];
    }
    setRenderedMessages([...messagesRef.current]);
  }, []);

  const handleSend = useCallback(async (textOverride?: string, baseMessages?: Message[], attachmentOverride?: Attachment[]) => {
    const attachments = [...(attachmentOverride ?? pendingAttachments)];
    const text = (textOverride ?? input).trim() || (attachments.length ? "Please analyze the attached file." : "");
    if (!text) return;
    if (!config || !conversation) {
      setError("No AI provider configured. Open settings and add a provider.");
      return;
    }

    if (baseMessages) messagesRef.current = [...baseMessages];
    else if (editingIndex !== null) {
      const oldAttachments = messagesRef.current[editingIndex]?.attachments ?? [];
      messagesRef.current = messagesRef.current.slice(0, editingIndex);
      if (!attachmentOverride && !attachments.length) attachments.push(...oldAttachments);
    }
    setPendingAttachments([]);
    setEditingIndex(null);
    setInput("");
    setError(null);
    setStreaming(true);

    appendUserMessage(text, attachments);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let totalImageBytes = 0;
      const apiMessages: Message[] = await Promise.all([
        { role: "system" as const, content: systemPrompt.trim() || systemMessage.content },
        ...selectContextMessages(messagesRef.current, contextMessageLimit),
      ].map(async (message) => ({
        ...message,
        attachments: await Promise.all((message.attachments ?? []).map(async (attachment) => {
          if (attachment.kind !== "image") return attachment;
          totalImageBytes += attachment.size;
          if (totalImageBytes > 600_000) throw new Error("Attached images exceed the 600 KB conversation limit. Remove older images before sending.");
          const blob = await loadAttachment(attachment.id);
          if (!blob) throw new Error(`Attachment is unavailable: ${attachment.name}`);
          return { ...attachment, dataUrl: await blobToDataUrl(blob) };
        })),
      })));
      const effectiveConfig = { ...config, generationParams: { ...config.generationParams, ...conversation.generationParams } };
      const estimatedInputTokens = Math.ceil(apiMessages.reduce((sum, message) => sum + message.content.length + (message.attachments ?? []).filter((item) => item.kind === "text").reduce((count, item) => count + (item.textContent?.length ?? 0), 0), 0) / 4);
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: apiMessages, config: effectiveConfig, stream: true }),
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
      let providerUsage: MessageUsage | undefined;
      setAssistantStreaming("");
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done || controller.signal.aborted) break;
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
              const delta = parsed?.choices?.[0]?.delta;
              if (typeof delta?.content === "string" && delta.content.length) { assistantText += delta.content; setAssistantStreaming(delta.content); }
              const reasoning = delta?.reasoning_content ?? delta?.reasoning_summary ?? delta?.reasoning;
              if (typeof reasoning === "string" && reasoning) setAssistantReasoning(reasoning);
              const usage = parsed?.usage;
              if (usage && typeof usage === "object") {
                const inputTokens = usage.prompt_tokens ?? usage.promptTokenCount ?? providerUsage?.inputTokens;
                const outputTokens = usage.completion_tokens ?? usage.candidatesTokenCount ?? providerUsage?.outputTokens;
                const details = usage.completion_tokens_details;
                const reasoningTokens = details?.reasoning_tokens ?? usage.thoughtsTokenCount ?? providerUsage?.reasoningTokens;
                if (typeof inputTokens === "number" && typeof outputTokens === "number" && Number.isFinite(inputTokens) && Number.isFinite(outputTokens)) {
                  providerUsage = { inputTokens, outputTokens, ...(typeof reasoningTokens === "number" ? { reasoningTokens } : {}), source: "provider" };
                }
              }
            } catch { /* Ignore malformed SSE lines. */ }
          }
        }
        const remaining = buffer.trim();
        if (remaining.startsWith("data:")) {
          const payload = remaining.slice(5).trim();
          if (payload && payload !== "[DONE]") {
            try {
              const parsed = JSON.parse(payload);
              const delta = parsed?.choices?.[0]?.delta;
              if (typeof delta?.content === "string") { assistantText += delta.content; setAssistantStreaming(delta.content); }
              const reasoning = delta?.reasoning_content ?? delta?.reasoning_summary ?? delta?.reasoning;
              if (typeof reasoning === "string" && reasoning) setAssistantReasoning(reasoning);
              const usage = parsed?.usage;
              if (usage && typeof usage === "object") {
                const inputTokens = usage.prompt_tokens ?? usage.promptTokenCount ?? providerUsage?.inputTokens;
                const outputTokens = usage.completion_tokens ?? usage.candidatesTokenCount ?? providerUsage?.outputTokens;
                const details = usage.completion_tokens_details;
                const reasoningTokens = details?.reasoning_tokens ?? usage.thoughtsTokenCount ?? providerUsage?.reasoningTokens;
                if (typeof inputTokens === "number" && typeof outputTokens === "number" && Number.isFinite(inputTokens) && Number.isFinite(outputTokens)) {
                  providerUsage = { inputTokens, outputTokens, ...(typeof reasoningTokens === "number" ? { reasoningTokens } : {}), source: "provider" };
                }
              }
            } catch { /* Ignore malformed final SSE data. */ }
          }
        }
        if (!assistantText) {
          const last = messagesRef.current[messagesRef.current.length - 1];
          if (last?.role === "assistant" && !last.content) messagesRef.current = messagesRef.current.slice(0, -1);
          setError("No response received from the provider.");
        } else {
          const lastIndex = messagesRef.current.length - 1;
          const last = messagesRef.current[lastIndex];
          if (last?.role === "assistant") {
            messagesRef.current[lastIndex] = { ...last, usage: providerUsage ?? { inputTokens: estimatedInputTokens, outputTokens: Math.ceil(assistantText.length / 4), source: "estimated" } };
            setRenderedMessages([...messagesRef.current]);
          }
        }
      } finally {
        reader.releaseLock();
      }

        onConversationUpdate({
          ...conversation,
          title: conversation.messages.length === 0 ? generateTitleFromMessage(text) : conversation.title,
          messages: [...messagesRef.current],
          updatedAt: Date.now(),
        });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : "An unexpected error occurred.");
      }
      const last = messagesRef.current[messagesRef.current.length - 1];
      if (last && last.role === "assistant" && last.content.length === 0) {
        messagesRef.current = messagesRef.current.slice(0, -1);
      }
      onConversationUpdate({
        ...conversation,
        title: conversation.messages.length === 0 ? generateTitleFromMessage(text) : conversation.title,
        messages: [...messagesRef.current],
        updatedAt: Date.now(),
      });
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  }, [input, editingIndex, pendingAttachments, systemPrompt, contextMessageLimit, config, conversation, appendUserMessage, setAssistantStreaming, setAssistantReasoning, onConversationUpdate]);

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const additions: Attachment[] = [];
    try {
      for (const file of Array.from(files)) {
        if (pendingAttachments.length + additions.length >= 4) throw new Error("Attach up to four files per message.");
        const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `file_${Date.now()}_${Math.random().toString(36).slice(2)}`;
        if (file.type.startsWith("image/")) {
          if (!findPreset(config?.providerId ?? "")?.capabilities?.images) throw new Error("Image attachments are unavailable for this provider.");
          if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type) || file.size > 512_000) throw new Error("Use a PNG, JPEG, WebP, or GIF image up to 512 KB.");
          await saveAttachment(id, file);
          additions.push({ id, name: file.name, mimeType: file.type, size: file.size, kind: "image" });
        } else {
          const extension = file.name.toLowerCase().split(".").pop();
          const mimeType = file.type || (extension === "md" ? "text/markdown" : extension === "csv" ? "text/csv" : extension === "txt" ? "text/plain" : "");
          if (!["text/plain", "text/markdown", "text/csv"].includes(mimeType) || file.size > 256_000) throw new Error("Supported text files are TXT, Markdown, and CSV up to 256 KB.");
          const textContent = await file.text();
          if (textContent.length > 50_000 || textContent.includes("\u0000")) throw new Error("The text file is too large or contains unsupported binary data.");
          additions.push({ id, name: file.name, mimeType, size: file.size, kind: "text", textContent });
        }
      }
      setPendingAttachments((current) => [...current, ...additions]);
      setError(null);
    } catch (cause) {
      await Promise.all(additions.filter((item) => item.kind === "image").map((item) => deleteAttachment(item.id).catch(() => undefined)));
      setError(cause instanceof Error ? cause.message : "Unable to add attachment.");
    }
  };

  const removePendingAttachment = (attachment: Attachment) => {
    setPendingAttachments((current) => current.filter((item) => item.id !== attachment.id));
    if (attachment.kind === "image") void deleteAttachment(attachment.id);
  };

  const removeMessageAttachment = (messageIndex: number, attachment: Attachment) => {
    const next = messagesRef.current.map((message, index) => index === messageIndex
      ? { ...message, attachments: (message.attachments ?? []).filter((item) => item.id !== attachment.id) }
      : message);
    messagesRef.current = next;
    setRenderedMessages(next);
    if (conversation) onConversationUpdate({ ...conversation, messages: next, updatedAt: Date.now() });
  };

  const saveSystemPrompt = () => {
    if (!conversation) return;
    onConversationUpdate({ ...conversation, systemPrompt, updatedAt: Date.now() });
  };

  const saveContextMessageLimit = (value: number) => {
    setContextMessageLimit(value);
    if (conversation) onConversationUpdate({ ...conversation, contextMessageLimit: value, updatedAt: Date.now() });
  };

  const saveGenerationOverrides = () => {
    if (!conversation) return;
    const params: GenerationParams = {};
    const t = temperature === "" ? undefined : Number(temperature);
    const m = maxTokens === "" ? undefined : Number(maxTokens);
    const p = topP === "" ? undefined : Number(topP);
    if ((t !== undefined && (!Number.isFinite(t) || t < 0 || t > 2)) ||
        (m !== undefined && (!Number.isInteger(m) || m < 1 || m > 1_000_000)) ||
        (p !== undefined && (!Number.isFinite(p) || p < 0 || p > 1))) {
      setError("Use temperature 0–2, max tokens 1–1,000,000, and top P 0–1.");
      return;
    }
    if (t !== undefined) params.temperature = t;
    if (m !== undefined) params.maxTokens = m;
    if (p !== undefined) params.topP = p;
    setError(null);
    onConversationUpdate({ ...conversation, generationParams: params, updatedAt: Date.now() });
  };

  const regenerate = (assistantIndex: number) => {
    const userIndex = messagesRef.current.slice(0, assistantIndex).map((message) => message.role).lastIndexOf("user");
    if (userIndex < 0) return;
    const prompt = messagesRef.current[userIndex].content;
    handleSend(prompt, messagesRef.current.slice(0, userIndex), messagesRef.current[userIndex].attachments ?? []);
  };

  const handleKeyPress = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto p-4 space-y-3 pr-2 custom-scrollbar">
        {renderedMessages.length === 0 && config && (
          <div className="text-sm text-gray-400 text-center mt-10">
            Start a conversation with Selene.
          </div>
        )}
        {renderedMessages.map((msg, i) => (
          <div
            key={`${i}-${msg.role}`}
            className={`max-w-[90%] sm:max-w-[80%] p-3 rounded-lg ${
              msg.role === "user"
                ? "bg-purple-600 text-white ml-auto rounded-tr-none"
                : "bg-gray-700 text-white rounded-tl-none"
            }`}
          >
            {React.createElement(MessageContent, { content: msg.content })}
            {msg.reasoning && <details className="mb-2 text-xs"><summary className="cursor-pointer text-purple-200">Provider reasoning</summary><div className="mt-2 border-l border-purple-400/50 pl-3 text-gray-300"><React.Suspense fallback={<span>Loading…</span>}>{React.createElement(MessageContent, { content: msg.reasoning })}</React.Suspense></div></details>}
            {msg.usage && <p className="mt-2 text-[10px] text-gray-300/70">{msg.usage.source === "provider" ? "Provider token usage" : "Estimated text tokens"} · {msg.usage.inputTokens} in / {msg.usage.outputTokens} out{msg.usage.reasoningTokens !== undefined ? ` / ${msg.usage.reasoningTokens} reasoning` : ""}</p>}
            {!streaming && (
              <div className="mt-2 flex gap-3 text-xs opacity-80">
                <button type="button" onClick={() => void navigator.clipboard?.writeText(msg.content)} className="underline">Copy</button>
                {msg.role === "user" && <button type="button" onClick={() => { setEditingIndex(i); setInput(msg.content); setPendingAttachments(msg.attachments ?? []); }} className="underline">Edit</button>}
                {msg.role === "assistant" && <button type="button" onClick={() => regenerate(i)} className="underline">Regenerate</button>}
                <button type="button" onClick={() => onConversationBranch(conversation!, i)} disabled={!conversation} className="underline disabled:opacity-50">Branch here</button>
              </div>
            )}
            {msg.attachments?.map((attachment) => <AttachmentPreview key={attachment.id} attachment={attachment} onRemove={() => removeMessageAttachment(i, attachment)} />)}
          </div>
        ))}
        {streaming && renderedMessages[renderedMessages.length - 1]?.role === "assistant" && (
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
        <details className="mb-3 text-xs text-gray-400">
          <summary className="cursor-pointer">System prompt</summary>
          <textarea
            value={systemPrompt}
            onChange={(event) => setSystemPrompt(event.target.value)}
            onBlur={saveSystemPrompt}
            rows={3}
            aria-label="Conversation system prompt"
            className="mt-2 w-full p-2 rounded bg-gray-800 border border-gray-600 text-white"
          />
        </details>
        <details className="mb-3 text-xs text-gray-400">
          <summary className="cursor-pointer">Generation overrides (blank uses provider default)</summary>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label>Temperature<input type="number" min="0" max="2" step="0.1" value={temperature} onChange={(event) => setTemperature(event.target.value)} onBlur={saveGenerationOverrides} className="mt-1 w-full rounded border border-gray-600 bg-gray-800 p-2 text-white" /></label>
            <label>Max tokens<input type="number" min="1" max="1000000" value={maxTokens} onChange={(event) => setMaxTokens(event.target.value)} onBlur={saveGenerationOverrides} className="mt-1 w-full rounded border border-gray-600 bg-gray-800 p-2 text-white" /></label>
            <label>Top P<input type="number" min="0" max="1" step="0.05" value={topP} onChange={(event) => setTopP(event.target.value)} onBlur={saveGenerationOverrides} className="mt-1 w-full rounded border border-gray-600 bg-gray-800 p-2 text-white" /></label>
          </div>
        </details>
        <details className="mb-3 text-xs text-gray-400">
          <summary className="cursor-pointer">Context management</summary>
          <label className="mt-2 block">Send recent messages
            <select value={contextMessageLimit} onChange={(event) => saveContextMessageLimit(Number(event.target.value))} className="ml-2 rounded border border-gray-600 bg-gray-800 p-1 text-white" aria-label="Number of recent messages sent as context">
              {[10, 20, 40, 60, 80, MAX_CONTEXT_MESSAGE_LIMIT].map((limit) => <option key={limit} value={limit}>{limit === MAX_CONTEXT_MESSAGE_LIMIT ? "All up to 99" : `Last ${limit}`}</option>)}
            </select>
          </label>
          <p className="mt-1 text-gray-500">Older messages stay saved in this conversation but are omitted from the next provider request. Includes user and assistant messages.</p>
        </details>
        <div className="flex min-w-0 gap-2">
          <label className="self-end px-3 py-3 rounded bg-gray-800 border border-gray-600 text-sm text-gray-300 cursor-pointer hover:text-white">
            Attach
            <input type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,.txt,.md,.csv" className="sr-only" disabled={streaming || !config} onChange={(event) => { void addFiles(event.target.files); event.currentTarget.value = ""; }} />
          </label>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyPress}
            placeholder="Ask Selene something…"
            rows={2}
            className="min-w-0 flex-1 p-3 rounded-lg bg-gray-800 border border-gray-600 text-white focus:border-purple-500 focus:outline-none resize-none"
            disabled={streaming || !config || !conversation}
          />
          <button
            onClick={() => streaming ? stopStreaming() : handleSend()}
            disabled={(!streaming && !input.trim() && pendingAttachments.length === 0) || !config || !conversation}
            className={`px-3 sm:px-6 py-3 rounded-lg text-white font-medium transition ${
              (!streaming && !input.trim() && pendingAttachments.length === 0) || !config || !conversation
                ? "bg-gray-600 cursor-not-allowed"
                : streaming
                  ? "bg-gray-600"
                  : "bg-purple-600 hover:bg-purple-700"
            }`}
          >
            {streaming ? "Stop" : "Send"}
          </button>
        </div>
        {pendingAttachments.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{pendingAttachments.map((attachment) => <div key={attachment.id} className="flex items-center gap-2 rounded border border-gray-600 px-2 py-1 text-xs"><span>{attachment.name}</span><button type="button" aria-label={`Remove ${attachment.name}`} onClick={() => removePendingAttachment(attachment)} className="text-red-300">Remove</button></div>)}</div>}
        {pendingAttachments.length > 0 && <p className="mt-1 text-xs text-gray-500">Attached content is sent to {config?.name ?? "your provider"} with your next message.</p>}
        {!config && (
          <p className="text-xs text-gray-500 mt-2 text-center">
            Configure an AI provider to start chatting.
          </p>
        )}
      </div>
    </div>
  );
}
