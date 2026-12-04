"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, MessageCircle, Send } from "lucide-react";
import {
  fetchConversations,
  fetchMessages,
  mapMessageRow,
  markConversationRead,
  MESSAGE_MAX_LENGTH,
  sendMessage,
  UNREAD_CHANGED_EVENT,
  type ChatMessage,
  type ConversationSummary,
} from "@/lib/chat";
import { createClient } from "@/lib/supabase/client";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME_ZONE = "Asia/Jakarta";

function dayKey(iso: string) {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: TIME_ZONE });
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  });
}

function formatDay(iso: string) {
  const key = dayKey(iso);
  const today = dayKey(new Date().toISOString());
  const yesterday = dayKey(new Date(Date.now() - 86_400_000).toISOString());
  if (key === today) return "Hari ini";
  if (key === yesterday) return "Kemarin";
  return new Date(iso).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: TIME_ZONE,
  });
}

/** Time for today, else a short date, as in the conversation list. */
function formatListTime(iso: string) {
  if (dayKey(iso) === dayKey(new Date().toISOString())) return formatTime(iso);
  return new Date(iso).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    timeZone: TIME_ZONE,
  });
}

function listingHref(conversation: ConversationSummary) {
  return conversation.listingKind === "offer" ? "/direktori?tab=penawaran" : "/direktori";
}

export function ChatShell({ userId }: { userId: string }) {
  const params = useParams<{ id?: string }>();
  const activeId = params?.id && UUID_RE.test(params.id) ? params.id : null;
  const invalidId = Boolean(params?.id) && !activeId;

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messagesFor, setMessagesFor] = useState<string | null>(null);
  const [roomError, setRoomError] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");

  const activeIdRef = useRef(activeId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const loadConversations = useCallback(async () => {
    try {
      setConversations(await fetchConversations());
      setListError("");
    } catch (err) {
      setListError(err instanceof Error ? err.message : "Daftar pesan gagal dimuat.");
    } finally {
      setListLoading(false);
    }
  }, []);

  // Several messages in a burst refresh the list once.
  const scheduleReload = useCallback(() => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(loadConversations, 300);
  }, [loadConversations]);

  useEffect(() => {
    // Fetching on mount; the state updates happen after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadConversations();
    return () => {
      if (reloadTimer.current) clearTimeout(reloadTimer.current);
    };
  }, [loadConversations]);

  // Open conversation: load its messages and mark it read.
  useEffect(() => {
    if (!activeId) return;
    let active = true;
    fetchMessages(activeId)
      .then((rows) => {
        if (!active) return;
        setMessages(rows);
        setMessagesFor(activeId);
        setRoomError("");
      })
      .catch((err) => {
        if (!active) return;
        setMessages([]);
        setMessagesFor(activeId);
        setRoomError(err instanceof Error ? err.message : "Pesan gagal dimuat.");
      });
    markConversationRead(activeId).then(() => {
      if (active) scheduleReload();
    });
    return () => {
      active = false;
    };
  }, [activeId, scheduleReload]);

  // Live updates. The select policy on messages limits what Realtime sends to
  // this user's own conversations.
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`pesan-${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          const message = mapMessageRow(payload.new as Record<string, unknown>);
          if (message.conversationId === activeIdRef.current) {
            setMessages((prev) =>
              prev.some((m) => m.id === message.id) ? prev : [...prev, message]
            );
            if (message.senderId !== userId) {
              markConversationRead(message.conversationId);
            }
          } else if (message.senderId !== userId) {
            window.dispatchEvent(new Event(UNREAD_CHANGED_EVENT));
          }
          scheduleReload();
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, scheduleReload]);

  const shownMessages = messagesFor === activeId ? messages : [];

  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [shownMessages.length, activeId]);

  async function handleSend(event?: React.FormEvent) {
    event?.preventDefault();
    const body = draft.trim();
    if (!activeId || !body || sending) return;
    setSending(true);
    setSendError("");
    try {
      const message = await sendMessage(activeId, body);
      setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
      setDraft("");
      scheduleReload();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Pesan gagal dikirim.");
    } finally {
      setSending(false);
    }
  }

  const activeConversation = conversations.find((c) => c.id === activeId) ?? null;
  // RLS returns nothing for someone else's conversation, so an id that is in
  // neither the list nor the messages is not this user's.
  const roomNotFound =
    invalidId ||
    (Boolean(activeId) &&
      !listLoading &&
      !listError &&
      !roomError &&
      !activeConversation &&
      messagesFor === activeId &&
      shownMessages.length === 0);

  return (
    <main className={`pesan-page${activeId || invalidId ? " has-active" : ""}`}>
      <div className="pesan-shell">
        <aside className="pesan-list" aria-label="Daftar percakapan">
          <div className="pesan-list-header">
            <h1>Pesan</h1>
          </div>

          {listLoading ? (
            <p className="pesan-empty">Memuat percakapan...</p>
          ) : listError ? (
            <p className="pesan-empty pesan-error" role="alert">
              {listError}
            </p>
          ) : conversations.length === 0 ? (
            <div className="pesan-empty">
              <p>Belum ada percakapan.</p>
              <p>
                Buka <Link href="/direktori">Direktori Usaha</Link>, lalu tekan ikon chat pada
                penawaran atau permintaan untuk mulai bertanya.
              </p>
            </div>
          ) : (
            <ul className="pesan-items">
              {conversations.map((c) => (
                <li key={c.id}>
                  <Link
                    href={`/pesan/${c.id}`}
                    className={`pesan-item${c.id === activeId ? " active" : ""}`}
                    aria-current={c.id === activeId ? "page" : undefined}
                  >
                    <span className="pesan-avatar" aria-hidden="true">
                      {c.otherName.charAt(0).toUpperCase()}
                    </span>
                    <span className="pesan-item-body">
                      <span className="pesan-item-top">
                        <strong>{c.otherName}</strong>
                        <small>{formatListTime(c.lastMessageAt ?? c.createdAt)}</small>
                      </span>
                      <span className="pesan-item-listing">
                        {c.listingKind === "offer" ? "Penawaran" : "Permintaan"}: {c.listingTitle}
                      </span>
                      <span className="pesan-item-bottom">
                        <span className="pesan-item-preview">
                          {c.lastMessagePreview
                            ? `${c.lastFromMe ? "Anda: " : ""}${c.lastMessagePreview}`
                            : "Belum ada pesan"}
                        </span>
                        {c.unread > 0 && (
                          <span className="pesan-unread" aria-label={`${c.unread} pesan belum dibaca`}>
                            {c.unread > 99 ? "99+" : c.unread}
                          </span>
                        )}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section className="pesan-room" aria-label="Percakapan">
          {!activeId && !invalidId ? (
            <div className="pesan-placeholder">
              <MessageCircle size={40} aria-hidden="true" />
              <p>Pilih percakapan di sebelah kiri untuk membaca dan membalas pesan.</p>
            </div>
          ) : roomNotFound ? (
            <div className="pesan-placeholder">
              <p>Percakapan tidak ditemukan.</p>
              <Link href="/pesan">Kembali ke daftar pesan</Link>
            </div>
          ) : (
            <>
              <header className="pesan-room-header">
                <Link href="/pesan" className="pesan-back" aria-label="Kembali ke daftar pesan">
                  <ArrowLeft size={20} aria-hidden="true" />
                </Link>
                <span className="pesan-avatar" aria-hidden="true">
                  {(activeConversation?.otherName ?? "?").charAt(0).toUpperCase()}
                </span>
                <div className="pesan-room-title">
                  <strong>{activeConversation?.otherName ?? "Memuat..."}</strong>
                  {activeConversation && (
                    <small>
                      {activeConversation.iAmOwner ? "Tentang listing Anda: " : "Tentang: "}
                      {activeConversation.listingOpen ? (
                        <Link href={listingHref(activeConversation)}>
                          {activeConversation.listingTitle}
                        </Link>
                      ) : (
                        <>
                          {activeConversation.listingTitle}{" "}
                          <span className="pesan-closed">sudah ditutup</span>
                        </>
                      )}
                    </small>
                  )}
                </div>
              </header>

              <div className="pesan-messages" ref={scrollRef} aria-live="polite">
                {roomError ? (
                  <p className="pesan-empty pesan-error" role="alert">
                    {roomError}
                  </p>
                ) : messagesFor !== activeId ? (
                  <p className="pesan-empty">Memuat pesan...</p>
                ) : shownMessages.length === 0 ? (
                  <p className="pesan-empty">
                    Belum ada pesan. Tulis pertanyaan pertama Anda, misalnya soal harga, jumlah,
                    atau waktu pengiriman.
                  </p>
                ) : (
                  shownMessages.map((m, i) => {
                    const mine = m.senderId === userId;
                    const newDay = i === 0 || dayKey(shownMessages[i - 1].createdAt) !== dayKey(m.createdAt);
                    return (
                      <div key={m.id} className="pesan-message-row">
                        {newDay && <div className="pesan-day">{formatDay(m.createdAt)}</div>}
                        <div className={`pesan-bubble${mine ? " mine" : ""}`}>
                          <p>{m.body}</p>
                          <time dateTime={m.createdAt}>{formatTime(m.createdAt)}</time>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <form className="pesan-composer" onSubmit={handleSend}>
                {sendError && (
                  <p className="pesan-send-error" role="alert">
                    {sendError}
                  </p>
                )}
                <div className="pesan-composer-row">
                  <label htmlFor="pesan-input" className="sr-only">
                    Tulis pesan
                  </label>
                  <textarea
                    id="pesan-input"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleSend();
                      }
                    }}
                    placeholder="Tulis pesan..."
                    rows={1}
                    maxLength={MESSAGE_MAX_LENGTH}
                    disabled={Boolean(roomError)}
                  />
                  <button
                    type="submit"
                    className="pesan-send"
                    disabled={sending || !draft.trim() || Boolean(roomError)}
                    aria-label="Kirim pesan"
                  >
                    <Send size={18} aria-hidden="true" />
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
