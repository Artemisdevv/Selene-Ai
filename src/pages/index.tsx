import React, { useState, useEffect, useCallback } from "react";
import Head from "next/head";
import { ProviderConfig } from "@/lib/types";
import {
  loadConfigs,
  saveConfigs,
  setActiveConfigId,
  getActiveConfigId,
} from "@/lib/storage";
import {
  loadConversations,
  saveConversations,
  getActiveConversationId,
  setActiveConversationId,
  removeConversation,
  newConversation,
  Conversation,
} from "@/lib/conversations";
import Settings from "@/components/Settings";
import Chat from "@/components/Chat";
import Onboarding from "@/components/Onboarding";
import { pruneUnusedAttachments } from "@/lib/attachment-storage";

type AppearanceTheme = "dark" | "light" | "system";

const THEME_STORAGE_KEY = "selene_ai_theme";
const ONBOARDING_STORAGE_KEY = "selene_ai_onboarding_completed";

function getStoredTheme(): AppearanceTheme {
  if (typeof localStorage === "undefined") return "dark";
  return (localStorage.getItem(THEME_STORAGE_KEY) as AppearanceTheme) || "dark";
}

function setStoredTheme(theme: AppearanceTheme) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(THEME_STORAGE_KEY, theme);
}

function applyTheme(theme: AppearanceTheme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.remove("light", "dark");
  if (theme === "system") {
    const system = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    root.classList.add(system);
    window
      .matchMedia("(prefers-color-scheme: dark)")
      .addEventListener("change", () => {
        const current = getStoredTheme();
        if (current === "system") {
          root.classList.add(window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
        }
      });
  } else {
    root.classList.add(theme);
  }
}

export default function Home() {
  const [configs, setConfigs] = useState<ProviderConfig[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [theme, setTheme] = useState<AppearanceTheme>("dark");
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [conversationSearch, setConversationSearch] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const activeConfig = configs.find((c) => c.id === activeId) ?? null;
  const activeConversation = conversations.find((c) => c.id === activeConvId) ?? null;
  const conversationConfig = configs.find((config) => config.id === activeConversation?.configId) ?? activeConfig;

  useEffect(() => {
    const saved = loadConfigs();
    setConfigs(saved);
    const active = getActiveConfigId();
    if (active && saved.some((c) => c.id === active)) {
      setActiveId(active);
    } else if (saved.length > 0) {
      setActiveId(saved[0].id);
      setActiveConfigId(saved[0].id);
    }

    const savedConvs = loadConversations();
    setConversations(savedConvs);
    const activeConv = getActiveConversationId();
    if (activeConv && savedConvs.some((c) => c.id === activeConv)) {
      setActiveConvId(activeConv);
    } else if (savedConvs.length > 0) {
      setActiveConvId(savedConvs[0].id);
      setActiveConversationId(savedConvs[0].id);
    }

    const storedTheme = getStoredTheme();
    setTheme(storedTheme);
    applyTheme(storedTheme);

    if (saved.length === 0 && !localStorage.getItem(ONBOARDING_STORAGE_KEY)) {
      setOnboardingOpen(true);
    }
  }, []);

  useEffect(() => {
    if (configs.length > 0 && activeId && configs.some((c) => c.id === activeId)) {
      setActiveConfigId(activeId);
    }
  }, [configs, activeId]);

  useEffect(() => {
    if (conversations.length > 0 && activeConvId && conversations.some((c) => c.id === activeConvId)) {
      setActiveConversationId(activeConvId);
    }
  }, [conversations, activeConvId]);

  useEffect(() => {
    applyTheme(theme);
    setStoredTheme(theme);
  }, [theme]);

  const handleConfigsChange = useCallback((next: ProviderConfig[]) => {
    setConfigs(next);
    saveConfigs(next);
  }, []);

  const handleActiveChange = useCallback((id: string | null) => {
    setActiveId(id);
    setActiveConfigId(id);
  }, []);

  const handleConversationUpdate = useCallback((conversation: Conversation) => {
    setConversations((prev) => {
      const next = prev.map((c) => (c.id === conversation.id ? conversation : c));
      saveConversations(next);
      const referenced = new Set(next.flatMap((item) => item.messages.flatMap((message) =>
        (message.attachments ?? []).filter((attachment) => attachment.kind === "image").map((attachment) => attachment.id))));
      void pruneUnusedAttachments(referenced).catch(() => undefined);
      return next;
    });
  }, []);

  const handleConversationsChange = useCallback((next: Conversation[]) => {
    setConversations(next);
    saveConversations(next);
  }, []);

  const fetchModels = useCallback(async (baseUrl: string, apiKey: string, providerId: string) => {
    const response = await fetch("/api/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseUrl, apiKey, providerId }),
    });
    if (!response.ok) throw new Error("Unable to fetch models");
    const data = await response.json();
    return Array.isArray(data.models) ? data.models : [];
  }, []);

  const handleOnboardingComplete = useCallback(() => {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, "true");
    }
    setOnboardingOpen(false);
  }, []);

  const handleNewConversation = useCallback(() => {
    const conv = newConversation("New conversation", activeId ? activeId : null);
    const next = [conv, ...conversations];
    setConversations(next);
    saveConversations(next);
    setActiveConvId(conv.id);
    setActiveConversationId(conv.id);
  }, [conversations, activeId]);

  const handleSelectConversation = useCallback((id: string) => {
    setActiveConvId(id);
    setActiveConversationId(id);
  }, []);

  const handleDeleteConversation = useCallback((id: string) => {
    if (!window.confirm("Delete this conversation?")) return;
    const next = removeConversation(id);
    setConversations(next);
    setActiveConvId(next.length > 0 ? next[0].id : null);
    setActiveConversationId(next.length > 0 ? next[0].id : null);
    const referenced = new Set(next.flatMap((item) => item.messages.flatMap((message) =>
      (message.attachments ?? []).filter((attachment) => attachment.kind === "image").map((attachment) => attachment.id))));
    void pruneUnusedAttachments(referenced).catch(() => undefined);
  }, []);

  const handleRenameConversation = useCallback((id: string) => {
    const target = conversations.find((item) => item.id === id);
    if (!target) return;
    const title = window.prompt("Rename conversation", target.title)?.trim();
    if (!title) return;
    const next = conversations.map((item) => item.id === id ? { ...item, title, updatedAt: Date.now() } : item);
    setConversations(next);
    saveConversations(next);
  }, [conversations]);

  const handleConversationBranch = useCallback((source: Conversation, throughMessageIndex: number) => {
    const branch = {
      ...newConversation(`Branch: ${source.title}`, source.configId),
      messages: source.messages.slice(0, throughMessageIndex + 1),
      systemPrompt: source.systemPrompt,
      generationParams: source.generationParams,
      contextMessageLimit: source.contextMessageLimit,
      parentId: source.id,
      branchAt: throughMessageIndex,
    };
    const next = [branch, ...conversations];
    setConversations(next);
    saveConversations(next);
    setActiveConvId(branch.id);
    setActiveConversationId(branch.id);
  }, [conversations]);

  const visibleConversations = conversations.filter((item) => {
    const query = conversationSearch.trim().toLowerCase();
    if (!query) return true;
    return item.title.toLowerCase().includes(query) || item.messages.some((message) => message.content.toLowerCase().includes(query));
  });

  return (
    <>
      <Head>
        <title>Selene AI</title>
        <meta name="description" content="Your celestial AI companion" />
      </Head>

      <div className="min-h-screen bg-gray-900 text-white flex flex-col">
        <main className="flex-1 flex overflow-hidden">
          {mobileNavOpen && <button type="button" aria-label="Close conversation navigation" onClick={() => setMobileNavOpen(false)} className="fixed inset-0 z-40 bg-black/60 md:hidden" />}
          <aside className={`flex-col w-64 border-r border-gray-700 bg-gray-800/50 backdrop-blur ${mobileNavOpen ? "fixed inset-y-0 left-0 z-50 flex" : "hidden"} md:relative md:inset-auto md:z-auto md:flex`}>
            <div className="p-4">
              <h1 className="text-xl font-bold tracking-tight">SELENE</h1>
              <p className="text-xs text-gray-400 mt-1">Your celestial AI companion</p>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              <button
                onClick={() => { handleNewConversation(); setMobileNavOpen(false); }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded bg-gray-700 hover:bg-gray-600 text-sm text-white"
              >
                <span>New chat</span>
              </button>
              <input
                value={conversationSearch}
                onChange={(event) => setConversationSearch(event.target.value)}
                placeholder="Search conversations"
                aria-label="Search conversations"
                className="w-full px-3 py-2 rounded bg-gray-900 border border-gray-700 text-sm text-white"
              />
              <button
                type="button"
                onClick={() => activeConvId && handleRenameConversation(activeConvId)}
                disabled={!activeConvId}
                className="w-full px-3 py-1 rounded text-xs text-gray-400 hover:text-white disabled:opacity-40"
              >Rename selected conversation</button>
              {visibleConversations.map((conv) => {
                const isActive = conv.id === activeConvId;
                return (
                  <div
                    key={conv.id}
                    className="flex items-center justify-between group"
                  >
                    <button
                      onClick={() => { handleSelectConversation(conv.id); setMobileNavOpen(false); }}
                      className={`w-full flex items-center gap-2 px-3 py-2 rounded text-sm transition ${
                        isActive
                          ? "bg-purple-600 text-white"
                          : "bg-gray-800 text-gray-300 hover:bg-gray-700 hover:text-white"
                      }`}
                    >
                      {conv.title}
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); handleDeleteConversation(conv.id); }}
                      aria-label={`Delete ${conv.title}`}
                      className="text-gray-500 hover:text-red-400 opacity-0 group-hover:opacity-100 transition"
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
              {visibleConversations.length === 0 && (
                <p className="px-3 py-2 text-xs text-gray-500 text-center">{conversations.length ? "No matching conversations." : "No conversations yet."}</p>
              )}
            </div>
            <div className="p-3 border-t border-gray-700">
              <button
                onClick={() => { setSettingsOpen(true); setMobileNavOpen(false); }}
                className="w-full px-3 py-2 rounded bg-gray-700 border border-gray-600 text-sm text-white hover:bg-gray-600"
              >
                Settings
              </button>
            </div>
          </aside>

          <div className="flex-1 flex flex-col min-w-0">
            <div className="border-b border-gray-700 bg-gray-900/50 p-4 flex items-center justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <button type="button" aria-label="Open conversation navigation" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(true)} className="rounded bg-gray-800 px-3 py-2 md:hidden">☰</button>
                <div className="min-w-0">
                <h2 className="text-lg font-semibold">
                  {activeConversation ? activeConversation.title : "New conversation"}
                </h2>
                <p className="text-xs text-gray-400">
                  {conversationConfig ? `Provider: ${conversationConfig.name}` : "No provider configured"}
                </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`text-xs px-2 py-1 rounded border ${
                    conversationConfig ? "bg-gray-700 border-gray-600 text-white" : "bg-gray-800 border-gray-700 text-gray-500"
                  }`}
                >
                  {conversationConfig?.name ?? "No provider"}
                </span>
                {activeConversation && <select
                  aria-label="Provider for this conversation"
                  value={activeConversation.configId ?? ""}
                  onChange={(event) => handleConversationUpdate({ ...activeConversation, configId: event.target.value || null, updatedAt: Date.now() })}
                  className="max-w-48 rounded border border-gray-600 bg-gray-800 px-2 py-2 text-xs text-white"
                ><option value="">Use default provider</option>{configs.map((config) => <option key={config.id} value={config.id}>{config.name}</option>)}</select>}
                <button
                  onClick={() => { setSettingsOpen(true); setMobileNavOpen(false); }}
                  className="px-3 py-2 rounded bg-gray-700 border border-gray-600 text-white hover:bg-gray-600"
                >
                  Settings
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-hidden flex flex-col">
              <Chat
                conversation={activeConversation}
                config={conversationConfig}
                onConversationUpdate={handleConversationUpdate}
                onConversationBranch={handleConversationBranch}
              />
            </div>
          </div>
        </main>

        {settingsOpen && (
          <Settings
            configs={configs}
            onConfigsChange={handleConfigsChange}
            onActiveChange={handleActiveChange}
            activeId={activeId}
            onClose={() => setSettingsOpen(false)}
            onFetchModels={fetchModels}
            theme={theme}
            onThemeChange={setTheme}
            conversations={conversations}
            onConversationsChange={handleConversationsChange}
          />
        )}
        {onboardingOpen && (
          <Onboarding onComplete={handleOnboardingComplete} />
        )}
      </div>

      <style jsx>{`
        .custom-scrollbar {
          scrollbar-width: thin;
          scrollbar-color: #4f46e5 #111827;
        }
      `}</style>
    </>
  );
}
