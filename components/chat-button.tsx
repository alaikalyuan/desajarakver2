"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle } from "lucide-react";

/**
 * Opens (or reuses) the chat about a listing from a dashboard and goes to it.
 * With userId: chat with someone who pressed "Nyatakan Minat" on the caller's
 * listing. Without: chat with the seller of an offer sent to the caller's
 * request.
 */
export function ChatButton({
  listingId,
  userId,
  label = "Chat",
  className,
}: {
  listingId: string;
  userId?: string;
  label?: string;
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function open() {
    setBusy(true);
    setError("");
    try {
      const { startDealConversation } = await import("@/lib/chat");
      const conversationId = await startDealConversation(listingId, userId);
      router.push(`/pesan/${conversationId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Chat gagal dibuka.");
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={() => void open()}
      >
        <MessageCircle size={16} aria-hidden="true" /> {busy ? "Membuka…" : label}
      </button>
      {error && (
        <span className="chat-button-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
