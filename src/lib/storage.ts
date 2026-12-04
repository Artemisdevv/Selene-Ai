import { ProviderConfig } from "./types";

const STORAGE_KEY = "selene_ai_provider_configs";
const ACTIVE_KEY = "selene_ai_active_provider_id";

export function loadConfigs(): ProviderConfig[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export function saveConfigs(configs: ProviderConfig[]): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(configs));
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
