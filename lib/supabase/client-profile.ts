"use client";

import type { UserProfile, UserRole } from "@/lib/auth";

let profilePromise: Promise<UserProfile | null> | null = null;

export function hasSupabaseAuthCookie(): boolean {
  return (
    typeof document !== "undefined" &&
    /(?:^|;\s*)sb-[^=]+=/.test(document.cookie)
  );
}

export function fetchBrowserUserProfile(): Promise<UserProfile | null> {
  if (!hasSupabaseAuthCookie()) {
    return Promise.resolve(null);
  }

  if (!profilePromise) {
    profilePromise = (async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const supabase = createClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session?.user) return null;

        const { data: profile, error } = await supabase
          .from("profiles")
          .select("full_name, business_name, phone, role")
          .eq("id", session.user.id)
          .single();

        if (error || !profile) return null;

        return {
          id: session.user.id,
          email: session.user.email,
          fullName: profile.full_name || "",
          businessName: profile.business_name || "",
          phone: profile.phone || "",
          role: profile.role as UserRole,
        };
      } catch {
        profilePromise = null;
        return null;
      }
    })();
  }

  return profilePromise;
}

export function clearBrowserUserProfileCache(): void {
  profilePromise = null;
}
