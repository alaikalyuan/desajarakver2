import { unstable_cache } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import { fetchDirectoryPage, type DirectoryPage } from "@/lib/directory-data";
import type {
  DirectoryOfferItem,
  DirectoryRequestItem,
} from "@/lib/listings-shared";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/supabase/config";

export async function fetchCachedPublicDirectoryPage(
  kind: "request",
  offset: number,
  limit: number
): Promise<DirectoryPage<DirectoryRequestItem>>;
export async function fetchCachedPublicDirectoryPage(
  kind: "offer",
  offset: number,
  limit: number
): Promise<DirectoryPage<DirectoryOfferItem>>;
export async function fetchCachedPublicDirectoryPage(
  kind: "request" | "offer",
  offset: number,
  limit: number
): Promise<DirectoryPage<DirectoryRequestItem | DirectoryOfferItem>>;
export async function fetchCachedPublicDirectoryPage(
  kind: "request" | "offer",
  offset: number,
  limit: number
): Promise<DirectoryPage<DirectoryRequestItem | DirectoryOfferItem>> {
  const getCached = unstable_cache(
    async () => {
      const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      if (kind === "request") {
        return fetchDirectoryPage(supabase, "request", offset, limit, false);
      }
      return fetchDirectoryPage(supabase, "offer", offset, limit, false);
    },
    ["directory-public-v1", kind, String(offset), String(limit)],
    { revalidate: 60, tags: ["directory"] }
  );

  return getCached();
}
