import { ProviderConfig } from "./types";

const STORAGE_KEY = "selene_ai_provider_configs";
const ACTIVE_KEY = "selene_ai_active_provider_id";
const SECRETS_KEY = "selene_ai_provider_secrets";

function loadSecrets(): Record<string, string> {
  if (typeof sessionStorage === "undefined") return {};
  try {
    const value = JSON.parse(sessionStorage.getItem(SECRETS_KEY) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

function saveSecrets(secrets: Record<string, string>) {
  if (typeof sessionStorage === "undefined") return;
  try { sessionStorage.setItem(SECRETS_KEY, JSON.stringify(secrets)); } catch { /* storage may be disabled */ }
}

export function loadConfigs(): ProviderConfig[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const secrets = loadSecrets();
    let migrated = false;
    const configs = parsed.filter((item) => item && typeof item === "object").map((item) => {
      const config = item as ProviderConfig;
      if (typeof config.apiKey === "string" && config.apiKey) {
        secrets[config.id] = config.apiKey;
        migrated = true;
      }
      return { ...config, apiKey: secrets[config.id] ?? "" };
    });
    if (migrated) {
      saveSecrets(secrets);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(configs.map(({ apiKey: _key, ...config }) => config)));
    }
    return configs;
  } catch {
    return [];
  }
}

export function saveConfigs(configs: ProviderConfig[]): void {
  if (typeof localStorage === "undefined") return;
  const secrets = loadSecrets();
  const ids = new Set(configs.map((config) => config.id));
  for (const id of Object.keys(secrets)) if (!ids.has(id)) delete secrets[id];
  for (const config of configs) {
    if (config.apiKey) secrets[config.id] = config.apiKey;
    else delete secrets[config.id];
  }
  saveSecrets(secrets);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(configs.map(({ apiKey: _key, ...config }) => config)));
}

export function getActiveConfigId(): string | null {
  if (typeof localStorage === "undefined") return null;
  return localStorage.getItem(ACTIVE_KEY);
}

export function setActiveConfigId(id: string | null): void {
  if (typeof localStorage === "undefined") return;
  if (id === null) {
    localStorage.removeItem(ACTIVE_KEY);
  } else {
    localStorage.setItem(ACTIVE_KEY, id);
  }
}

export function addConfig(config: ProviderConfig): ProviderConfig[] {
  const configs = loadConfigs();
  const next = [...configs.filter((c) => c.id !== config.id), config];
  saveConfigs(next);
  return next;
}

export function updateConfig(id: string, patch: Partial<ProviderConfig>): ProviderConfig[] {
  const configs = loadConfigs();
  const next = configs.map((c) => (c.id === id ? { ...c, ...patch, updatedAt: Date.now() } : c));
  saveConfigs(next);
  return next;
}

export function removeConfig(id: string): ProviderConfig[] {
  const configs = loadConfigs();
  let next = configs.filter((c) => c.id !== id);
  saveConfigs(next);
  const active = getActiveConfigId();
  if (active === id) {
    setActiveConfigId(next.length > 0 ? next[0].id : null);
  }
  return next;
}

export function findConfig(id: string): ProviderConfig | undefined {
  return loadConfigs().find((c) => c.id === id);
}

export function newConfigId(): string {
  return `selene_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}
