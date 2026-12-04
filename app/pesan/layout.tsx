import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Navbar } from "@/components/navbar";
import { getCurrentUserProfile } from "@/lib/supabase/server";
import { ChatShell } from "./chat-shell";
import "./pesan.css";

export const metadata: Metadata = {
  title: "Pesan",
  robots: { index: false },
};

// The conversation list and the open chat live in this layout, so switching
// between /pesan and /pesan/[id] keeps the list and its live connection.
export default async function PesanLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUserProfile();
  if (!user) redirect("/masuk?next=/pesan");

  return (
    <>
      <Navbar initialUser={user} />
      <ChatShell userId={user.id} />
      {children}
    </>
  );
}
