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
import ProviderSettings from "@/components/ProviderSettings";
import Chat from "@/components/Chat";
import Onboarding from "@/components/Onboarding";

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

  const activeConfig = configs.find((c) => c.id === activeId) ?? null;
  const activeConversation = conversations.find((c) => c.id === activeConvId) ?? null;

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
      return next;
    });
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
  }, []);

  return (
    <>
      <Head>
        <title>Selene AI</title>
        <meta name="description" content="Your celestial AI companion" />
      </Head>

      <div className="min-h-screen bg-gray-900 text-white flex flex-col">
        <main className="flex-1 flex overflow-hidden">
          <aside className="hidden md:flex flex-col w-64 border-r border-gray-700 bg-gray-800/50 backdrop-blur">
            <div className="p-4">
              <h1 className="text-xl font-bold tracking-tight">SELENE</h1>
              <p className="text-xs text-gray-400 mt-1">Your celestial AI companion</p>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              <button
                onClick={handleNewConversation}
                className="w-full flex items-center gap-2 px-3 py-2 rounded bg-gray-700 hover:bg-gray-600 text-sm text-white"
              >
                <span>New chat</span>
              </button>
              {conversations.map((conv) => {
                const isActive = conv.id === activeConvId;
                return (
                  <div
                    key={conv.id}
                    className="flex items-center justify-between group"
                  >
                    <button
                      onClick={() => handleSelectConversation(conv.id)}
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
                      className="text-gray-500 hover:text-red-400 opacity-0 group-hover:opacity-100 transition"
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
              {conversations.length === 0 && (
                <p className="px-3 py-2 text-xs text-gray-500 text-center">No conversations yet.</p>
              )}
            </div>
            <div className="p-3 border-t border-gray-700">
              <button
                onClick={() => setSettingsOpen(true)}
                className="w-full px-3 py-2 rounded bg-gray-700 border border-gray-600 text-sm text-white hover:bg-gray-600"
              >
                Settings
              </button>
            </div>
          </aside>

          <div className="flex-1 flex flex-col min-w-0">
            <div className="border-b border-gray-700 bg-gray-900/50 p-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">
                  {activeConversation ? activeConversation.title : "New conversation"}
                </h2>
                <p className="text-xs text-gray-400">
                  {activeConfig ? `Provider: ${activeConfig.name}` : "No provider configured"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`text-xs px-2 py-1 rounded border ${
                    activeConfig ? "bg-gray-700 border-gray-600 text-white" : "bg-gray-800 border-gray-700 text-gray-500"
                  }`}
                >
                  {activeConfig?.name ?? "No provider"}
                </span>
                <button
                  onClick={() => setSettingsOpen(true)}
                  className="px-3 py-2 rounded bg-gray-700 border border-gray-600 text-white hover:bg-gray-600"
                >
                  Settings
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-hidden flex flex-col">
              <Chat
                conversation={activeConversation}
                config={activeConfig}
                onConversationUpdate={handleConversationUpdate}
              />
            </div>
          </div>
        </main>

        {settingsOpen && (
          <ProviderSettings
            configs={configs}
            onConfigsChange={handleConfigsChange}
            onActiveChange={handleActiveChange}
            activeId={activeId}
            onClose={() => setSettingsOpen(false)}
            onFetchModels={async (baseUrl, apiKey) => {
              const res = await fetch(
                `/api/models?baseUrl=${encodeURIComponent(baseUrl)}&apiKey=${encodeURIComponent(apiKey)}`
              );
              if (!res.ok) throw new Error("Failed to fetch models");
              const data = await res.json();
              return Array.isArray(data.models) ? data.models : [];
            }}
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
