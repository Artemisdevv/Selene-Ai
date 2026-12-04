import { GenerationParams, Message } from "./types";

const CONVERSATIONS_KEY = "selene_ai_conversations";
const ACTIVE_CONVERSATION_KEY = "selene_ai_active_conversation_id";

export function loadConversations(): Conversation[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export function saveConversations(conversations: Conversation[]): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(conversations));
}

export function getActiveConversationId(): string | null {
  if (typeof localStorage === "undefined") return null;
  return localStorage.getItem(ACTIVE_CONVERSATION_KEY);
}

export function setActiveConversationId(id: string | null): void {
  if (typeof localStorage === "undefined") return;
  if (id === null) {
    localStorage.removeItem(ACTIVE_CONVERSATION_KEY);
  } else {
    localStorage.setItem(ACTIVE_CONVERSATION_KEY, id);
  }
}

export function addConversation(conversation: Conversation): Conversation[] {
  const conversations = loadConversations();
  const next = [...conversations, conversation];
  saveConversations(next);
  return next;
}

export function updateConversation(id: string, patch: Partial<Conversation>): Conversation[] {
  const conversations = loadConversations();
  const next = conversations.map((c) => (c.id === id ? { ...c, ...patch, updatedAt: Date.now() } : c));
  saveConversations(next);
  return next;
}

export function removeConversation(id: string): Conversation[] {
  const conversations = loadConversations();
  let next = conversations.filter((c) => c.id !== id);
  saveConversations(next);
  const active = getActiveConversationId();
  if (active === id) {
    setActiveConversationId(next.length > 0 ? next[0].id : null);
  }
  return next;
}

export function findConversation(id: string): Conversation | undefined {
  return loadConversations().find((c) => c.id === id);
}

export function newConversationId(): string {
  return `conv_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export type Conversation = {
  id: string;
  title: string;
  messages: Message[];
  configId: string | null;
  systemPrompt?: string;
  generationParams?: GenerationParams;
  contextMessageLimit?: number;
  parentId?: string;
  branchAt?: number;
  createdAt: number;
  updatedAt: number;
};

export function newConversation(title: string, configId: string | null): Conversation {
  const now = Date.now();
  return {
    id: newConversationId(),
    title,
    messages: [],
    configId,
    createdAt: now,
    updatedAt: now,
  };
}

export function generateTitleFromMessage(message: string): string {
  const trimmed = message.trim();
  if (!trimmed) return "New conversation";
  return trimmed.length > 40 ? trimmed.slice(0, 40).trim() + "…" : trimmed;
}
