import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Navbar } from "@/components/navbar";
import { DirektoriClient } from "@/components/direktori/direktori-client";
import { fetchCachedPublicDirectoryPage } from "@/lib/directory-cache";
import { DIRECTORY_PAGE_SIZE, fetchDirectoryPage } from "@/lib/directory-data";
import type {
  DirectoryOfferItem,
  DirectoryRequestItem,
} from "@/lib/listings-shared";
import {
  createServerSupabaseClient,
  getCurrentUserProfile,
} from "@/lib/supabase/server";
import "./direktori-usaha.css";

export const metadata: Metadata = {
  title: "Direktori Usaha",
  description: "Hasil Desa Jarak yang dijual, dan permintaan dari pembeli.",
};

export default async function DirektoriPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const [cookieStore, params] = await Promise.all([cookies(), searchParams]);
  const hasAuthCookie = cookieStore
    .getAll()
    .some((cookie) => cookie.name.startsWith("sb-"));

  const initialTab = params.tab === "penawaran" ? "penawaran" : "permintaan";
  const activeKind = initialTab === "penawaran" ? "offer" : "request";

  let user = null;
  let initialRequests: DirectoryRequestItem[] = [];
  let requestTotal = 0;
  let initialOffers: DirectoryOfferItem[] = [];
  let offerTotal = 0;
  let initialError: string | null = null;

  try {
    if (!hasAuthCookie) {
      if (activeKind === "request") {
        const page = await fetchCachedPublicDirectoryPage(
          "request",
          0,
          DIRECTORY_PAGE_SIZE
        );
        initialRequests = page.items;
        requestTotal = page.total;
      } else {
        const page = await fetchCachedPublicDirectoryPage(
          "offer",
          0,
          DIRECTORY_PAGE_SIZE
        );
        initialOffers = page.items;
        offerTotal = page.total;
      }
    } else {
      const [resolvedUser, supabase] = await Promise.all([
        getCurrentUserProfile(),
        createServerSupabaseClient(),
      ]);
      user = resolvedUser;
      const signedIn = Boolean(user);

      if (activeKind === "request") {
        const page = await fetchDirectoryPage(
          supabase,
          "request",
          0,
          DIRECTORY_PAGE_SIZE,
          signedIn
        );
        initialRequests = page.items;
        requestTotal = page.total;
      } else {
        const page = await fetchDirectoryPage(
          supabase,
          "offer",
          0,
          DIRECTORY_PAGE_SIZE,
          signedIn
        );
        initialOffers = page.items;
        offerTotal = page.total;
      }
    }
  } catch (err) {
    initialError =
      err instanceof Error
        ? err.message
        : "Daftar gagal dimuat. Periksa koneksi lalu coba lagi.";
  }

  return (
    <>
      <Navbar initialUser={user} />
      <DirektoriClient
        initialRequests={initialRequests}
        requestTotal={requestTotal}
        initialOffers={initialOffers}
        offerTotal={offerTotal}
        initialUser={user}
        initialTab={initialTab}
        initialError={initialError}
        initialLoadedTabs={{
          permintaan: activeKind === "request",
          penawaran: activeKind === "offer",
        }}
      />
    </>
  );
}
