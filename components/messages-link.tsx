"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageCircle } from "lucide-react";

const UNREAD_CHANGED_EVENT = "pesan:unread-changed";
const POLL_MS = 60_000;

/**
 * Link to /pesan with the unread count. The Supabase client is loaded only
 * after the page is up, so pages that keep the navbar light stay light; the
 * count refreshes on navigation, on focus, every minute, and when the chat
 * page reports a change.
 */
export function MessagesLink({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let active = true;
    async function refresh() {
      const { fetchUnreadCount } = await import("@/lib/chat");
      const count = await fetchUnreadCount();
      if (active) setUnread(count);
    }
    function onVisible() {
      if (document.visibilityState === "visible") refresh();
    }
    refresh();
    const timer = setInterval(onVisible, POLL_MS);
    window.addEventListener(UNREAD_CHANGED_EVENT, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener(UNREAD_CHANGED_EVENT, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [pathname]);

  const label = unread > 0 ? `Pesan, ${unread} belum dibaca` : "Pesan";
  return (
    <Link
      href="/pesan"
      className={`messages-link${pathname?.startsWith("/pesan") ? " active" : ""}`}
      aria-label={label}
      title={label}
      onClick={onNavigate}
    >
      <MessageCircle size={22} aria-hidden="true" />
      <span className="messages-link-text">Pesan</span>
      {unread > 0 && (
        <span className="messages-link-badge" aria-hidden="true">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}
