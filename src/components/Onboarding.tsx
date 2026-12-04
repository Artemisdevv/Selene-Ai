import React, { useState } from "react";
import { ProviderConfig } from "@/lib/types";
import { PROVIDER_PRESETS, findPreset } from "@/lib/providers";
import { addConfig, setActiveConfigId, newConfigId } from "@/lib/storage";
import { ProviderVerificationError, verifyProviderConnection } from "@/lib/onboarding-verification";

type OnboardingProps = {
  onComplete: () => void;
};

type Step = "welcome" | "provider" | "credentials" | "model" | "complete";

export default function Onboarding({ onComplete }: OnboardingProps) {
  const [step, setStep] = useState<Step>("welcome");
  const [providerId, setProviderId] = useState<string>("");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [fetching, setFetching] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verified, setVerified] = useState(false);
  const [verificationStage, setVerificationStage] = useState("");

  const preset = providerId ? findPreset(providerId) : undefined;

  const handleProviderSelect = (id: string) => {
    setProviderId(id);
    setError(null);
    setVerified(false);
    setVerificationStage("");
    const p = findPreset(id);
    if (p) {
      setBaseUrl(p.baseUrl);
      setModel(p.defaultModel);
    } else {
      setBaseUrl("");
      setModel("");
    }
  };

  const verifyConnection = async () => {
    if (!baseUrl.trim() || !model.trim()) { setError("Enter a base URL and model before verifying."); return false; }
    setVerifying(true);
    setError(null);
    try {
      await verifyProviderConnection({ providerId, baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), model: model.trim() }, (stage) => {
        setVerificationStage(stage === "streaming" ? "Testing streamed replies…" : "Checking endpoint, credentials, and model…");
      });
      setVerified(true);
      setVerificationStage("Endpoint, credentials, model, and streaming verified.");
      return true;
    } catch (cause) {
      setVerified(false);
      setVerificationStage("");
      setError(cause instanceof ProviderVerificationError ? cause.message : "Unable to verify this provider.");
      return false;
    } finally { setVerifying(false); }
  };

  const handleFetchModels = async () => {
    if (!baseUrl.trim()) return;
    setFetching(true);
    setError(null);
    try {
      const res = await fetch("/api/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), providerId }),
      });
      if (!res.ok) throw new Error("Unable to reach endpoint");
      const data = await res.json();
      const discovered = Array.isArray(data.models) ? data.models : [];
      setModels(discovered);
      if (discovered.length > 0 && !model) { setModel(discovered[0]); setVerified(false); }
    } catch {
      setError("Unable to fetch models from this endpoint.");
    } finally {
      setFetching(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || verifying) return;
    if (!name.trim() || !providerId || !baseUrl.trim() || !model.trim()) {
      setError("Please fill in name, provider, base URL, and model.");
      return;
    }
    if (!verified && !(await verifyConnection())) return;
    const config: ProviderConfig = {
      id: newConfigId(),
      name: name.trim(),
      providerId,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      model: model.trim(),
      generationParams: {},
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setSaving(true);
    try {
      addConfig(config);
      setActiveConfigId(config.id);
      setStep("complete");
    } finally {
      setSaving(false);
    }
  };

  const handleFinish = () => {
    onComplete();
  };

  const renderWelcome = () => (
    <>
      <h2 className="text-xl font-bold text-white mb-2">Welcome to Selene</h2>
      <p className="text-gray-400 text-sm mb-6">
        Selene is a provider-agnostic AI chat companion. Bring your own API key and connect to
        OpenAI-compatible providers, native Anthropic Claude or Google Gemini, Cloudflare Workers AI,
        Ollama, LM Studio, or a custom compatible endpoint.
      </p>
      <p className="text-xs text-gray-500 mb-6">
        No Selene account is required. Provider keys stay in this browser tab, then pass through your Selene server to the selected provider.
      </p>
      <button
        type="button"
        onClick={() => setStep("provider")}
        className="px-4 py-2 rounded bg-purple-600 text-white hover:bg-purple-700"
      >
        Get started
      </button>
    </>
  );

  const renderProvider = () => (
    <>
      <h2 className="text-xl font-bold text-white mb-2">Choose a provider</h2>
      <p className="text-gray-400 text-sm mb-4">Select the AI provider or endpoint you want to use.</p>
      <div className="space-y-2 mb-6">
        <button
          type="button"
          onClick={() => handleProviderSelect("custom")}
          className={`w-full flex items-center justify-between px-3 py-2 rounded border text-left ${
            providerId === "custom"
              ? "bg-purple-600/20 border-purple-500 text-white"
              : "bg-gray-800 border-gray-600 text-gray-300 hover:bg-gray-700"
          }`}
        >
          <span>Custom OpenAI-compatible endpoint</span>
          <span className="text-xs text-gray-500">Any base URL</span>
        </button>
        {PROVIDER_PRESETS.map((p) => (
          <button
            type="button"
            key={p.id}
            onClick={() => handleProviderSelect(p.id)}
            className={`w-full flex items-center justify-between px-3 py-2 rounded border text-left ${
              providerId === p.id
                ? "bg-purple-600/20 border-purple-500 text-white"
                : "bg-gray-800 border-gray-600 text-gray-300 hover:bg-gray-700"
            }`}
          >
            <span>{p.name}</span>
            <span className="text-xs text-gray-500">{p.apiKeyRequired ? "API key required" : "No key required"}</span>
          </button>
        ))}
      </div>
      <div className="flex justify-between">
        <button
          type="button"
          onClick={() => setStep("welcome")}
          className="px-4 py-2 rounded bg-gray-700 text-white hover:bg-gray-600"
        >
          Back
        </button>
        <button
          type="button"
          onClick={() => setStep("credentials")}
          disabled={!providerId}
          className={`px-4 py-2 rounded ${
            !providerId
              ? "bg-gray-600 text-gray-500 cursor-not-allowed"
              : "bg-purple-600 text-white hover:bg-purple-700"
          }`}
        >
          Continue
        </button>
      </div>
    </>
  );

  const renderCredentials = () => (
    <>
      <h2 className="text-xl font-bold text-white mb-2">Enter credentials</h2>
      <p className="text-gray-400 text-sm mb-4">
        {preset ? `Connect to ${preset.name}` : "Connect to your custom endpoint"}
      </p>
      <div className="space-y-3 mb-6">
        <div>
          <label className="block text-xs text-gray-400 mb-1">Configuration name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. My OpenAI"
            className="w-full p-2 rounded bg-gray-800 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-xs text-gray-400 mb-1">API base URL</label>
          <input
            value={baseUrl}
            onChange={(e) => { setBaseUrl(e.target.value); setVerified(false); }}
            placeholder={preset?.baseUrl ?? "https://api.example.com/v1"}
            className="w-full p-2 rounded bg-gray-800 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
          />
        </div>
        {(preset?.apiKeyRequired ?? true) && (
          <div>
            <label className="block text-xs text-gray-400 mb-1">API key</label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => { setApiKey(e.target.value); setVerified(false); }}
              placeholder="sk-..."
              className="w-full p-2 rounded bg-gray-800 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
            />
          </div>
        )}
        <div>
          <label className="block text-xs text-gray-400 mb-1">Model ID</label>
          <div className="flex gap-2">
            <input
              value={model}
              onChange={(e) => { setModel(e.target.value); setVerified(false); }}
              placeholder="e.g. gpt-3.5-turbo"
              className="flex-1 p-2 rounded bg-gray-800 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleFetchModels}
              disabled={fetching || !baseUrl.trim()}
              className="px-3 py-2 rounded bg-gray-700 border border-gray-600 text-white disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-600"
            >
              {fetching ? "Fetching…" : "Fetch models"}
            </button>
          </div>
          {models.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              <p className="text-xs text-gray-400 mb-1">Discovered models:</p>
              {models.slice(0, 8).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModel(m)}
                  className="text-xs px-2 py-1 rounded border border-gray-600 bg-gray-800 text-gray-300 hover:text-white hover:border-purple-500"
                >
                  {m}
                </button>
              ))}
            </div>
          )}
        </div>
        {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
        <button type="button" onClick={() => void verifyConnection()} disabled={verifying || !baseUrl.trim() || !model.trim()} className="rounded border border-gray-600 px-3 py-2 text-xs text-gray-200 disabled:opacity-50">{verifying ? "Verifying…" : verified ? "Connection verified" : "Verify connection"}</button>
        {verificationStage && <p role="status" className="text-xs text-gray-400">{verificationStage}</p>}
      </div>
      <div className="flex justify-between">
        <button
          type="button"
          onClick={() => setStep("provider")}
          className="px-4 py-2 rounded bg-gray-700 text-white hover:bg-gray-600"
        >
          Back
        </button>
        <button
          type="submit"
          form="onboarding-form"
          disabled={saving}
          className="px-4 py-2 rounded bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Connect & finish"}
        </button>
      </div>
    </>
  );

  const renderComplete = () => (
    <>
      <h2 className="text-xl font-bold text-white mb-2">You're all set</h2>
      <p className="text-gray-400 text-sm mb-6">
        Your provider is configured. Start chatting with Selene. You can add or switch providers
        anytime from Settings.
      </p>
      <button type="button" onClick={handleFinish} className="px-4 py-2 rounded bg-purple-600 text-white hover:bg-purple-700">
        Open chat
      </button>
    </>
  );

  const renderStep = () => {
    switch (step) {
      case "welcome":
        return renderWelcome();
      case "provider":
        return renderProvider();
      case "credentials":
        return renderCredentials();
      case "complete":
        return renderComplete();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
      <div className="bg-gray-900 border border-gray-700 rounded-xl p-6 w-full max-w-md shadow-2xl">
        <div className="flex items-center justify-between mb-6">
          <h2 id="onboarding-title" className="text-lg font-bold text-white">Onboarding</h2>
          <button
            type="button"
            onClick={onComplete}
            className="text-gray-400 hover:text-white"
          >
            Skip
          </button>
        </div>
        <form id="onboarding-form" onSubmit={handleSave}>
          {renderStep()}
        </form>
      </div>
    </div>
  );
}
