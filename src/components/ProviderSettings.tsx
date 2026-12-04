import React, { useState, useEffect } from "react";
import { ProviderConfig } from "@/lib/types";
import { PROVIDER_PRESETS, findPreset } from "@/lib/providers";
import {
  addConfig,
  updateConfig,
  removeConfig,
  newConfigId,
} from "@/lib/storage";

type ProviderSettingsProps = {
  configs: ProviderConfig[];
  onConfigsChange: (configs: ProviderConfig[]) => void;
  onActiveChange: (id: string | null) => void;
  activeId: string | null;
  onFetchModels: (baseUrl: string, apiKey: string, providerId: string) => Promise<string[]>;
  onClose: () => void;
  embedded?: boolean;
};

export default function ProviderSettings({
  configs,
  onConfigsChange,
  onActiveChange,
  activeId,
  onFetchModels,
  onClose,
  embedded = false,
}: ProviderSettingsProps) {
  const [editing, setEditing] = useState<ProviderConfig | null>(null);
  const [name, setName] = useState("");
  const [providerId, setProviderId] = useState<string>("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [temperature, setTemperature] = useState("");
  const [maxTokens, setMaxTokens] = useState("");
  const [topP, setTopP] = useState("");
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);

useEffect(() => {
    if (editing) {
      setName(editing.name);
      setProviderId(editing.providerId);
      setBaseUrl(editing.baseUrl);
      setApiKey(editing.apiKey);
      setModel(editing.model);
      setTemperature(String(editing.generationParams.temperature ?? ""));
      setMaxTokens(String(editing.generationParams.maxTokens ?? ""));
      setTopP(String(editing.generationParams.topP ?? ""));
    } else {
      setName("");
      setProviderId("");
      setBaseUrl("");
      setApiKey("");
      setModel("");
      setTemperature("");
      setMaxTokens("");
      setTopP("");
      setFetchError(null);
      setFetchedModels([]);
    }
  }, [editing]);

  const preset = providerId ? findPreset(providerId) : undefined;

  const handlePresetChange = (id: string) => {
    setProviderId(id);
    const p = findPreset(id);
    if (p) {
      setBaseUrl(p.baseUrl);
      setModel(p.defaultModel);
    } else {
      setBaseUrl("");
      setModel("");
    }
    setFetchError(null);
    setFetchedModels([]);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !providerId || !baseUrl.trim() || !model.trim()) return;

    const genParams: Record<string, unknown> = {};
    const t = parseFloat(temperature);
    if (temperature !== "" && (!Number.isFinite(t) || t < 0 || t > 2)) { setFetchError("Temperature must be between 0 and 2."); return; }
    if (!Number.isNaN(t)) genParams.temperature = t;
    const mt = parseInt(maxTokens, 10);
    if (maxTokens !== "" && (!Number.isInteger(mt) || mt < 1 || mt > 1_000_000)) { setFetchError("Max tokens must be an integer from 1 to 1,000,000."); return; }
    if (!Number.isNaN(mt)) genParams.maxTokens = mt;
    const tp = parseFloat(topP);
    if (topP !== "" && (!Number.isFinite(tp) || tp < 0 || tp > 1)) { setFetchError("Top P must be between 0 and 1."); return; }
    if (!Number.isNaN(tp)) genParams.topP = tp;

    const config: ProviderConfig = {
      id: editing ? editing.id : newConfigId(),
      name: name.trim(),
      providerId,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      model: model.trim(),
      generationParams: genParams as any,
      createdAt: editing ? editing.createdAt : Date.now(),
      updatedAt: Date.now(),
    };

    let next: ProviderConfig[];
    if (editing) {
      next = updateConfig(config.id, config);
    } else {
      next = addConfig(config);
    }
    onConfigsChange(next);
    if (!activeId || configs.length === 1) {
      onActiveChange(config.id);
    }
    setEditing(null);
    if (!embedded) onClose();
  };

  const handleDelete = (id: string) => {
    if (!window.confirm("Delete this provider configuration?")) return;
    const next = removeConfig(id);
    onConfigsChange(next);
    onActiveChange(next.length > 0 ? next[0].id : null);
  };

  const handleSetActive = (id: string) => {
    onActiveChange(id);
    if (!embedded) onClose();
  };

  const handleFetchModels = async () => {
    if (!baseUrl.trim()) return;
    setFetching(true);
    setFetchError(null);
    try {
      const models = await onFetchModels(baseUrl.trim(), apiKey.trim(), providerId);
      setFetchedModels(models);
      if (models.length > 0 && !model) setModel(models[0]);
    } catch {
      setFetchError("Unable to fetch models from this endpoint.");
    } finally {
      setFetching(false);
    }
  };

  const list = configs.map((c) => ({
    ...c,
    preset: findPreset(c.providerId),
  }));

  return (
    <div className={embedded ? "h-full min-h-0 flex flex-col" : "fixed inset-0 z-50 flex"}>
      {!embedded && <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => onClose()} />}
      <div className={embedded ? "w-full h-full flex flex-col" : "relative w-full max-w-lg mx-auto h-full flex flex-col"}>
        <div className="bg-gray-800 border border-gray-600 rounded-t-lg p-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">AI Provider Settings</h2>
          <button
            onClick={() => onClose()}
            className={embedded ? "hidden" : "text-gray-400 hover:text-white"}
          >
            ✕
          </button>
        </div>
        <div className="flex-1 overflow-y-auto bg-gray-900 border-b border-gray-600 border-t border-gray-600 p-4 space-y-4">
          {!editing ? (
            <>
              <p className="text-sm text-gray-400">
                Save multiple provider configurations and switch between them. Keys are kept for this browser tab and pass through this Selene server to the provider you configure.
              </p>
              <div className="space-y-2">
                {list.map((c) => (
                  <div
                    key={c.id}
                    className={`p-3 rounded border flex items-center justify-between ${
                      c.id === activeId ? "bg-gray-700 border-purple-500" : "bg-gray-800 border-gray-600 hover:border-gray-500"
                    }`}
                  >
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className={`font-medium ${c.id === activeId ? "text-purple-400" : "text-white"}`}>{c.name}</span>
                        <span className="text-xs text-gray-500">{c.preset?.name ?? "Custom"}</span>
                      </div>
                      <div className="text-xs text-gray-400 mt-1">{c.baseUrl}</div>
                      <div className="text-xs text-gray-400 mt-1">Model: {c.model}</div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          setEditing(c);
                        }}
                        className="text-xs text-gray-300 hover:text-white underline"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => handleSetActive(c.id)}
                        className={`text-xs px-2 py-1 rounded border ${
                          c.id === activeId
                            ? "bg-purple-600 border-purple-500 text-white"
                            : "border-gray-600 text-gray-300 hover:bg-gray-700"
                        }`}
                      >
                        {c.id === activeId ? "Active" : "Use"}
                      </button>
                      <button
                        onClick={(ev) => { ev.stopPropagation(); handleDelete(c.id); }}
                        className="text-xs text-red-400 hover:text-red-300 underline"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
                {list.length === 0 && (
                  <p className="text-sm text-gray-500 italic">No provider configurations yet. Add one below.</p>
                )}
              </div>
            </>
          ) : null}

          <div className="bg-gray-800/50 border border-gray-700 rounded-lg p-4">
            <h3 className="text-sm font-semibold text-white mb-3">
              {editing ? "Edit configuration" : "Add new configuration"}
            </h3>
            <form onSubmit={handleSave} className="space-y-3">
              <div>
                <label className="block text-xs text-gray-400 mb-1">Name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. My OpenAI"
                  className="w-full p-2 rounded bg-gray-900 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">Provider</label>
                <select
                  value={providerId}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  className="w-full p-2 rounded bg-gray-900 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
                >
                  <option value="custom">Custom endpoint</option>
                  {PROVIDER_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {preset && preset.apiKeyRequired && apiKey === "" && (
                  <p className="text-xs text-gray-500 mt-1">API key required for {preset.name}.</p>
                )}
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">API Base URL</label>
                <input
                  value={baseUrl}
                  onChange={(e) => {
                    setBaseUrl(e.target.value);
                    setFetchError(null);
                    setFetchedModels([]);
                  }}
                  placeholder="https://api.openai.com/v1"
                  className="w-full p-2 rounded bg-gray-900 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">API Key{preset?.apiKeyRequired ? "" : " (optional)"}</label>
                <input
                  type="password"
                  value={apiKey}
                  required={preset?.apiKeyRequired ?? false}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={preset?.apiKeyRequired ? "sk-..." : "Leave empty if not required"}
                  className="w-full p-2 rounded bg-gray-900 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">Model ID</label>
                <div className="flex gap-2">
                  <input
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="e.g. gpt-3.5-turbo"
                    className="flex-1 p-2 rounded bg-gray-900 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleFetchModels}
                    disabled={fetching || !baseUrl.trim()}
                    className="px-3 py-2 rounded bg-gray-700 border border-gray-600 text-white disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-600"
                  >
                    {fetching ? "Fetching..." : "Fetch models"}
                  </button>
                </div>
                {fetchedModels.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs text-gray-400 mb-1">Suggested models:</p>
                    <div className="flex flex-wrap gap-2">
                      {fetchedModels.slice(0, 8).map((m) => (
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
                  </div>
                )}
                {fetchError && <p className="text-xs text-red-400 mt-1">{fetchError}</p>}
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-gray-400 mb-1">Temperature</label>
                  <input
                    value={temperature}
                    onChange={(e) => setTemperature(e.target.value)}
                    placeholder="0.7"
                    className="w-full p-2 rounded bg-gray-900 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-400 mb-1">Max tokens</label>
                  <input
                    value={maxTokens}
                    onChange={(e) => setMaxTokens(e.target.value)}
                    placeholder="1024"
                    className="w-full p-2 rounded bg-gray-900 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-400 mb-1">Top P</label>
                  <input
                    value={topP}
                    onChange={(e) => setTopP(e.target.value)}
                    placeholder="1"
                    className="w-full p-2 rounded bg-gray-900 border border-gray-600 text-white focus:border-purple-500 focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="px-4 py-2 rounded bg-gray-700 text-white hover:bg-gray-600 mr-2"
                >
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded bg-purple-600 text-white hover:bg-purple-700">
                  {editing ? "Save changes" : "Add configuration"}
                </button>
              </div>
            </form>
          </div>
        </div>
        <div className="bg-gray-800 border-t border-gray-600 p-3">
          <button
            onClick={() => setEditing(null)}
            className="w-full px-4 py-2 rounded bg-gray-700 border border-gray-600 text-white hover:bg-gray-600"
          >
            {editing ? "Cancel edit" : "Add provider configuration"}
          </button>
        </div>
      </div>
    </div>
  );
}
