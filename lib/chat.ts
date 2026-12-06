import { createClient } from "@/lib/supabase/client";

/** Longest message the database accepts. */
export const MESSAGE_MAX_LENGTH = 2000;

/** Fired on window when the unread count may have changed. */
export const UNREAD_CHANGED_EVENT = "pesan:unread-changed";

export interface ConversationSummary {
  id: string;
  listingId: string | null;
  listingKind: "request" | "offer";
  listingTitle: string;
  listingOpen: boolean;
  otherName: string;
  iAmOwner: boolean;
  createdAt: string;
  lastMessageAt: string | null;
  lastMessagePreview: string;
  lastFromMe: boolean;
  unread: number;
}

export interface ChatMessage {
  id: number;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: string;
}

function friendlyChatError(message: string | undefined, fallback: string): string {
  if (!message) return fallback;
  if (/failed to fetch|network/i.test(message)) {
    return "Koneksi internet terputus. Periksa sinyal lalu coba lagi.";
  }
  if (/row-level security|permission denied/i.test(message)) {
    return "Anda tidak dapat mengirim pesan di percakapan ini.";
  }
  if (/messages_body_check|value too long/i.test(message)) {
    return `Pesan terlalu panjang. Maksimal ${MESSAGE_MAX_LENGTH} karakter.`;
  }
  if (/could not find the function|schema cache/i.test(message)) {
    return "Fitur chat ini belum aktif. Coba lagi nanti.";
  }
  // Messages raised by our own database rules are already in Indonesian.
  return message;
}

export function mapMessageRow(row: Record<string, unknown>): ChatMessage {
  return {
    id: Number(row.id),
    conversationId: String(row.conversation_id),
    senderId: String(row.sender_id),
    body: String(row.body ?? ""),
    createdAt: String(row.created_at),
  };
}

/** Opens the caller's conversation about a listing, creating it if needed. */
export async function startConversation(listingId: string): Promise<string> {
  const { data, error } = await createClient().rpc("start_conversation", {
    p_listing_id: listingId,
  });
  if (error || !data) throw new Error(friendlyChatError(error?.message, "Chat gagal dibuka."));
  return String(data);
}

/**
 * Opens a chat from a dashboard. With userId: the caller owns the listing and
 * userId pressed "Nyatakan Minat" on it. Without: the listing is an offer
 * sent to one of the caller's requests, and the chat is with its seller.
 */
export async function startDealConversation(listingId: string, userId?: string): Promise<string> {
  const { data, error } = await createClient().rpc("start_deal_conversation", {
    p_listing_id: listingId,
    ...(userId ? { p_user_id: userId } : {}),
  });
  if (error || !data) throw new Error(friendlyChatError(error?.message, "Chat gagal dibuka."));
  return String(data);
}

export async function fetchConversations(): Promise<ConversationSummary[]> {
  const { data, error } = await createClient().rpc("my_conversations");
  if (error) throw new Error(friendlyChatError(error.message, "Daftar pesan gagal dimuat."));
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: String(row.id),
    listingId: row.listing_id ? String(row.listing_id) : null,
    listingKind: row.listing_kind === "request" ? "request" : "offer",
    listingTitle: String(row.listing_title ?? "Komoditas"),
    listingOpen: Boolean(row.listing_open),
    otherName: String(row.other_name ?? "Pengguna Desa Jarak"),
    iAmOwner: Boolean(row.i_am_owner),
    createdAt: String(row.created_at),
    lastMessageAt: row.last_message_at ? String(row.last_message_at) : null,
    lastMessagePreview: String(row.last_message_preview ?? ""),
    lastFromMe: Boolean(row.last_from_me),
    unread: Number(row.unread ?? 0),
  }));
}

/** The latest messages of a conversation, oldest first. */
export async function fetchMessages(conversationId: string, limit = 200): Promise<ChatMessage[]> {
  const { data, error } = await createClient()
    .from("messages")
    .select("id, conversation_id, sender_id, body, created_at")
    .eq("conversation_id", conversationId)
    .order("id", { ascending: false })
    .limit(limit);
  if (error) throw new Error(friendlyChatError(error.message, "Pesan gagal dimuat."));
  return ((data ?? []) as Record<string, unknown>[]).map(mapMessageRow).reverse();
}

export async function sendMessage(conversationId: string, body: string): Promise<ChatMessage> {
  const { data, error } = await createClient()
    .from("messages")
    .insert({ conversation_id: conversationId, body })
    .select("id, conversation_id, sender_id, body, created_at")
    .single();
  if (error || !data) throw new Error(friendlyChatError(error?.message, "Pesan gagal dikirim."));
  return mapMessageRow(data as Record<string, unknown>);
}

export async function markConversationRead(conversationId: string): Promise<void> {
  await createClient().rpc("mark_conversation_read", { p_conversation_id: conversationId });
  if (typeof window !== "undefined") window.dispatchEvent(new Event(UNREAD_CHANGED_EVENT));
}

export async function fetchUnreadCount(): Promise<number> {
  const { data, error } = await createClient().rpc("unread_message_count");
  if (error) return 0;
  return Number(data ?? 0);
}
