import React, { useEffect, useRef, useState } from "react";
import type { ProviderConfig } from "@/lib/types";
import type { Conversation } from "@/lib/conversations";
import { saveConversations } from "@/lib/conversations";
import { updateConfig, saveConfigs } from "@/lib/storage";
import ProviderSettings from "@/components/ProviderSettings";
import { clearAttachments, getAttachmentStorageStats, pruneUnusedAttachments } from "@/lib/attachment-storage";
import { parseConversationImport } from "@/lib/conversation-transfer";
import { findPreset } from "@/lib/providers";

type Theme = "dark" | "light" | "system";
type SettingsProps = {
  configs: ProviderConfig[];
  activeId: string | null;
  onConfigsChange: (configs: ProviderConfig[]) => void;
  onActiveChange: (id: string | null) => void;
  onClose: () => void;
  onFetchModels: (baseUrl: string, apiKey: string, providerId: string) => Promise<string[]>;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  conversations: Conversation[];
  onConversationsChange: (conversations: Conversation[]) => void;
};

const sections = ["General", "Appearance", "Providers", "Models", "Generation", "Data & Privacy"] as const;
type Section = typeof sections[number];

export default function Settings(props: SettingsProps) {
  const [section, setSection] = useState<Section>("General");
  const [model, setModel] = useState("");
  const [temperature, setTemperature] = useState("");
  const [maxTokens, setMaxTokens] = useState("");
  const [topP, setTopP] = useState("");
  const [notice, setNotice] = useState("");
  const [attachmentUsage, setAttachmentUsage] = useState<{ count: number; bytes: number } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const active = props.configs.find((config) => config.id === props.activeId) ?? null;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const focusable = () => dialog?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [];
    focusable()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); props.onClose(); return; }
      if (event.key !== "Tab") return;
      const items = Array.from(focusable());
      if (!items.length) { event.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("keydown", onKeyDown); previous?.focus(); };
  }, []);

  useEffect(() => {
    if (section !== "Data & Privacy") return;
    let activeRequest = true;
    void getAttachmentStorageStats().then((usage) => { if (activeRequest) setAttachmentUsage(usage); }).catch(() => { if (activeRequest) setAttachmentUsage(null); });
    return () => { activeRequest = false; };
  }, [section, props.conversations]);

  useEffect(() => {
    setModel(active?.model ?? "");
    setTemperature(active?.generationParams.temperature === undefined ? "" : String(active.generationParams.temperature));
    setMaxTokens(active?.generationParams.maxTokens === undefined ? "" : String(active.generationParams.maxTokens));
    setTopP(active?.generationParams.topP === undefined ? "" : String(active.generationParams.topP));
  }, [active?.id, active?.model, active?.updatedAt]);

  const saveActiveConfig = (patch: Partial<ProviderConfig>) => {
    if (!active) return;
    props.onConfigsChange(updateConfig(active.id, patch));
    setNotice("Settings saved.");
  };

  const exportConversations = () => {
    const portable = props.conversations.map((conversation) => ({
      ...conversation,
      messages: conversation.messages.map((message) => ({
        ...message,
        attachments: message.attachments?.filter((attachment) => attachment.kind === "text"),
      })),
    }));
    const blob = new Blob([JSON.stringify({ version: 1, conversations: portable }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "selene-conversations.json";
    link.click();
    URL.revokeObjectURL(url);
    setNotice("Conversation export downloaded. Provider keys are not included.");
  };

  const importConversations = async (file?: File) => {
    if (!file) return;
    if (file.size > 5_000_000) { setNotice("Import file must be 5 MB or smaller."); return; }
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const imported = parseConversationImport(parsed);
      const next = [...imported, ...props.conversations];
      saveConversations(next);
      props.onConversationsChange(next);
      setNotice(`Imported ${imported.length} conversation${imported.length === 1 ? "" : "s"}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Unable to import conversations.");
    }
  };

  const clearAll = async () => {
    if (!window.confirm("Delete all conversations, provider configurations, and saved API keys from this browser?")) return;
    props.onConfigsChange([]);
    saveConfigs([]);
    props.onConversationsChange([]);
    saveConversations([]);
    props.onActiveChange(null);
    try { await clearAttachments(); setAttachmentUsage({ count: 0, bytes: 0 }); }
    catch { setNotice("Browser data cleared. Some image files could not be removed."); return; }
    setNotice("Browser data cleared.");
  };

  const cleanUnusedAttachments = async () => {
    const referenced = new Set(props.conversations.flatMap((conversation) => conversation.messages.flatMap((message) =>
      (message.attachments ?? []).filter((attachment) => attachment.kind === "image").map((attachment) => attachment.id))));
    try {
      const removed = await pruneUnusedAttachments(referenced);
      setAttachmentUsage(await getAttachmentStorageStats());
      setNotice(removed ? `Removed ${removed} unused image file${removed === 1 ? "" : "s"}.` : "No unused image files found.");
    } catch { setNotice("Unable to inspect attachment storage in this browser."); }
  };

  return (
    <div ref={dialogRef} className="fixed inset-0 z-50 flex bg-black/70 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="selene-settings-title">
      <div className="m-auto flex h-[min(90vh,760px)] w-[min(1000px,96vw)] flex-col overflow-hidden rounded-xl border border-gray-700 bg-gray-900 shadow-2xl md:flex-row">
        <nav className="w-full shrink-0 border-b border-gray-700 bg-gray-800/70 p-2 md:w-52 md:border-b-0 md:border-r md:p-3" aria-label="Settings sections">
          <div className="flex items-center justify-between px-2 py-1 md:py-3"><span className="font-semibold">Settings</span><button type="button" onClick={props.onClose} aria-label="Close settings">×</button></div>
          <div className="flex gap-1 overflow-x-auto md:block md:overflow-visible">{sections.map((item) => <button key={item} type="button" aria-current={section === item ? "page" : undefined} onClick={() => { setSection(item); setNotice(""); }} className={`mb-1 min-w-max rounded px-3 py-2 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-300 md:w-full ${section === item ? "bg-purple-700 text-white" : "text-gray-300 hover:bg-gray-700"}`}>{item}</button>)}</div>
        </nav>
        <section className="flex min-w-0 flex-1 flex-col">
          <header className="border-b border-gray-700 px-6 py-4"><h2 id="selene-settings-title" className="text-lg font-semibold">{section}</h2></header>
          <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
            {section === "General" && <div className="max-w-2xl space-y-4">
              <p className="text-sm text-gray-400">Choose which saved provider Selene uses by default for new conversations.</p>
              <label className="block text-sm">Default provider<select value={props.activeId ?? ""} onChange={(event) => props.onActiveChange(event.target.value || null)} className="mt-1 block w-full rounded border border-gray-600 bg-gray-800 p-2"><option value="">No provider</option>{props.configs.map((config) => <option key={config.id} value={config.id}>{config.name} · {config.model}</option>)}</select></label>
              <p className="text-xs text-gray-500">Conversations remember their selected provider. API keys are scoped to this browser tab.</p>
            </div>}
            {section === "Appearance" && <label className="block max-w-md text-sm">Theme<select value={props.theme} onChange={(event) => props.onThemeChange(event.target.value as Theme)} className="mt-1 block w-full rounded border border-gray-600 bg-gray-800 p-2"><option value="system">System</option><option value="dark">Dark</option><option value="light">Light</option></select></label>}
            {section === "Providers" && <ProviderSettings embedded configs={props.configs} activeId={props.activeId} onConfigsChange={props.onConfigsChange} onActiveChange={props.onActiveChange} onFetchModels={props.onFetchModels} onClose={() => undefined} />}
            {section === "Models" && <div className="max-w-xl space-y-4"><p className="text-sm text-gray-400">Edit the model for the active provider configuration.</p>{active ? <><p className="text-xs text-gray-500">{active.name} · {active.providerId}</p><label className="block text-sm">Model ID<input value={model} onChange={(event) => setModel(event.target.value)} className="mt-1 block w-full rounded border border-gray-600 bg-gray-800 p-2" /></label><button type="button" onClick={() => saveActiveConfig({ model: model.trim() })} disabled={!model.trim()} className="rounded bg-purple-700 px-4 py-2 disabled:opacity-50">Save model</button></> : <p className="text-sm">Add a provider configuration first.</p>}</div>}
            {section === "Generation" && <div className="max-w-xl space-y-4"><p className="text-sm text-gray-400">Common generation defaults for the active provider. Selene maps these fields to the provider protocol; individual models may support narrower ranges or ignore a field.</p>{active ? <><p className="text-xs text-gray-500">Provider: {active.name} · {findPreset(active.providerId)?.protocol ?? "OpenAI-compatible"}. Temperature: 0–2, max tokens: 1–1,000,000, Top P: 0–1.</p><div className="grid grid-cols-3 gap-3">{[["Temperature", temperature, setTemperature, "0", "2", "0.1"], ["Max tokens", maxTokens, setMaxTokens, "1", "1000000", "1"], ["Top P", topP, setTopP, "0", "1", "0.05"]].map(([label, value, setter, min, max, step]) => <label key={label as string} className="text-sm">{label as string}<input type="number" min={min as string} max={max as string} step={step as string} value={value as string} onChange={(event) => (setter as (value: string) => void)(event.target.value)} className="mt-1 block w-full rounded border border-gray-600 bg-gray-800 p-2" /></label>)}</div><button type="button" onClick={() => {
              const t = temperature === "" ? undefined : Number(temperature), m = maxTokens === "" ? undefined : Number(maxTokens), p = topP === "" ? undefined : Number(topP);
              if ((t !== undefined && (t < 0 || t > 2)) || (m !== undefined && (!Number.isInteger(m) || m < 1 || m > 1_000_000)) || (p !== undefined && (p < 0 || p > 1))) { setNotice("Use temperature 0–2, max tokens 1–1,000,000, and top P 0–1."); return; }
              saveActiveConfig({ generationParams: { temperature: t, maxTokens: m, topP: p } });
            }} className="rounded bg-purple-700 px-4 py-2">Save generation defaults</button></> : <p className="text-sm">Add a provider configuration first.</p>}</div>}
            {section === "Data & Privacy" && <div className="max-w-xl space-y-4"><p className="text-sm text-gray-400">Conversations and image attachments are stored in this browser. Exports include text attachments, but exclude image data and provider API keys. Delete individual conversations from the conversation list.</p><p className="text-xs text-gray-500">Conversation metadata: {new Blob([JSON.stringify(props.conversations)]).size.toLocaleString()} bytes. Saved image files: {attachmentUsage ? `${attachmentUsage.count} (${attachmentUsage.bytes.toLocaleString()} bytes)` : "checking…"}</p><div className="flex flex-wrap gap-3"><button type="button" onClick={exportConversations} className="rounded bg-gray-700 px-3 py-2">Export conversations</button><label className="cursor-pointer rounded bg-gray-700 px-3 py-2">Import conversations<input type="file" accept="application/json,.json" className="sr-only" onChange={(event) => { void importConversations(event.target.files?.[0]); event.currentTarget.value = ""; }} /></label><button type="button" onClick={() => void cleanUnusedAttachments()} className="rounded bg-gray-700 px-3 py-2">Clean unused images</button><button type="button" onClick={clearAll} className="rounded bg-red-900 px-3 py-2">Clear all browser data</button></div></div>}
            {notice && <p role="status" className="mt-5 text-sm text-purple-200">{notice}</p>}
          </div>
          <footer className="border-t border-gray-700 p-4 text-right"><button type="button" onClick={props.onClose} className="rounded bg-gray-700 px-4 py-2">Done</button></footer>
        </section>
      </div>
    </div>
  );
}
