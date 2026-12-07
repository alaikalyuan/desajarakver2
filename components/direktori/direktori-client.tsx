"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ChevronDown, MessageCircle } from "lucide-react";
import type { UserProfile } from "@/lib/auth";
import {
  getOfferCoverageKey,
  getOfferEstimatedAvailabilityLabel,
  getRequestLocationGroup,
  getRequestStatusClass,
  isPastDeadline,
  normalizeOfferAvailabilityKey,
  normalizeOfferAvailabilityLabel,
  normalizeOfferStatus,
  normalizeRequestStatus,
  requestStatusBucket,
  type DirectoryOfferItem,
  type DirectoryRequestItem,
} from "@/lib/listings-shared";
import type { SelectedDirectoryModal } from "./direktori-modal";

const DirektoriModal = dynamic(
  () => import("./direktori-modal").then((m) => m.DirektoriModal),
  { ssr: false }
);

// Opening one filter section closes the others, so the panel stays short.
const REQ_SECTIONS_CLOSED = { jenis: false, status: false, location: false };
const OFFER_SECTIONS_CLOSED = {
  jenis: false,
  availability: false,
  status: false,
  coverage: false,
};

/** Append a page, skipping anything already shown (a listing added meanwhile shifts the pages). */
function mergeById<T extends { id: string }>(current: T[], next: T[]): T[] {
  const seen = new Set(current.map((item) => item.id));
  return [...current, ...next.filter((item) => !seen.has(item.id))];
}

interface DirektoriClientProps {
  initialRequests: DirectoryRequestItem[];
  requestTotal: number;
  initialOffers: DirectoryOfferItem[];
  offerTotal: number;
  initialUser: UserProfile | null;
  initialTab: "permintaan" | "penawaran";
  initialError?: string | null;
  initialLoadedTabs?: { permintaan: boolean; penawaran: boolean };
}

function CardImage({
  src,
  alt,
  eager = false,
}: {
  src: string;
  alt: string;
  eager?: boolean;
}) {
  return (
    <Image
      src={src}
      alt={alt}
      width={480}
      height={300}
      className="card-image"
      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
      quality={70}
      unoptimized={src.startsWith("data:")}
      loading={eager ? "eager" : "lazy"}
      fetchPriority={eager ? "high" : undefined}
    />
  );
}

function DirectoryLoadingSkeleton() {
  return (
    <div
      className="skeleton-grid"
      role="status"
      aria-live="polite"
      style={{ gridColumn: "1 / -1" }}
    >
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="skeleton-bar skeleton-tile" />
      ))}
      <span className="sr-only">Memuat daftar…</span>
    </div>
  );
}

function MoreButton({
  shown,
  total,
  loading,
  error,
  onClick,
  noun,
}: {
  shown: number;
  total: number;
  loading: boolean;
  error: string;
  onClick: () => void;
  noun: string;
}) {
  if (shown >= total && !error) return null;
  return (
    <div className="load-more">
      {error && (
        <p role="alert" className="load-more-error">
          {error}
        </p>
      )}
      {shown < total && (
        <button
          type="button"
          className="secondary-button"
          onClick={onClick}
          disabled={loading}
        >
          {loading ? "Memuat…" : `Muat lagi (${total - shown} ${noun} lagi)`}
        </button>
      )}
    </div>
  );
}

const JENIS_FILTER_OPTIONS = [
  { key: "semua", label: "Semua jenis" },
  { key: "pertanian_perkebunan", label: "Pertanian & Perkebunan" },
  { key: "peternakan_perikanan", label: "Peternakan & Perikanan" },
  { key: "olahan_kuliner", label: "Produk Olahan & Kuliner" },
  { key: "kerajinan", label: "Kerajinan" },
  { key: "jasa", label: "Jasa" },
] as const;

type JenisFilterKey = (typeof JENIS_FILTER_OPTIONS)[number]["key"];

type JenisGroup = Exclude<JenisFilterKey, "semua">;

// Whole words only: "olahan" must not match "pengolahan", "nila" not "nilai",
// "ikan" not "diberikan".
const JENIS_KEYWORDS: [JenisGroup, string[]][] = [
  ["jasa", ["jasa", "layanan", "sewa alat", "sewa traktor"]],
  ["kerajinan", ["kerajinan", "anyaman", "kriya", "souvenir"]],
  ["olahan_kuliner", ["olahan", "olahan pangan", "kuliner", "keripik", "sambal"]],
  [
    "peternakan_perikanan",
    [
      "peternakan",
      "perikanan",
      "ternak",
      "telur",
      "unggas",
      "ayam",
      "susu",
      "kambing",
      "sapi",
      "ikan",
      "lele",
      "nila",
    ],
  ],
  // Checked last, so "Susu Segar" stays livestock and "Jasa ... pertanian" stays a service.
  [
    "pertanian_perkebunan",
    ["pertanian", "perkebunan", "hortikultura", "komoditas", "segar", "panen"],
  ],
];

// Keywords are plain lowercase words, so they need no regex escaping.
function hasWord(text: string, word: string): boolean {
  return new RegExp(`(^|[^a-z])${word}([^a-z]|$)`).test(text);
}

function matchJenis(text: string): JenisGroup | null {
  const lower = text.toLowerCase();
  for (const [group, words] of JENIS_KEYWORDS) {
    if (words.some((w) => hasWord(lower, w))) return group;
  }
  return null;
}

function getListingJenisGroup(
  category = "",
  title = "",
  summary = ""
): JenisGroup {
  // The category and product name decide first; the free-text summary is only
  // a fallback, so "beras siap kirim untuk pengolahan" stays a fresh crop.
  return (
    matchJenis(category) ??
    matchJenis(title) ??
    matchJenis(summary) ??
    "pertanian_perkebunan"
  );
}

export function DirektoriClient({
  initialRequests,
  requestTotal,
  initialOffers,
  offerTotal,
  initialUser,
  initialTab,
  initialError = null,
  initialLoadedTabs,
}: DirektoriClientProps) {
  const router = useRouter();
  const user = initialUser;
  const [requests, setRequests] =
    useState<DirectoryRequestItem[]>(initialRequests);
  const [offers, setOffers] = useState<DirectoryOfferItem[]>(initialOffers);
  const [totals, setTotals] = useState({ request: requestTotal, offer: offerTotal });
  const [loadedTabs, setLoadedTabs] = useState<{
    permintaan: boolean;
    penawaran: boolean;
  }>(
    initialLoadedTabs ?? {
      permintaan: initialTab === "permintaan",
      penawaran: initialTab === "penawaran",
    }
  );
  const [loadingKind, setLoadingKind] = useState<"request" | "offer" | null>(
    null
  );
  const [loadError, setLoadError] = useState<{
    kind: "request" | "offer";
    message: string;
  } | null>(null);
  const [tabErrors, setTabErrors] = useState<{
    request?: string | null;
    offer?: string | null;
  }>(() =>
    initialError
      ? { [initialTab === "penawaran" ? "offer" : "request"]: initialError }
      : {}
  );
  const [activeTab, setActiveTab] = useState<"permintaan" | "penawaran">(
    initialTab
  );
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Request search & filters
  const [requestSearch, setRequestSearch] = useState("");
  const [requestFilterOpen, setRequestFilterOpen] = useState(false);
  const [draftReqJenis, setDraftReqJenis] = useState<JenisFilterKey>("semua");
  const [draftReqStatus, setDraftReqStatus] = useState("semua");
  const [draftReqLocation, setDraftReqLocation] = useState("semua");
  const [appliedReqJenis, setAppliedReqJenis] =
    useState<JenisFilterKey>("semua");
  const [appliedReqStatus, setAppliedReqStatus] = useState("semua");
  const [appliedReqLocation, setAppliedReqLocation] = useState("semua");
  const [reqOpenSections, setReqOpenSections] = useState(REQ_SECTIONS_CLOSED);

  // Offer search & filters
  const [offerSearch, setOfferSearch] = useState("");
  const [offerFilterOpen, setOfferFilterOpen] = useState(false);
  const [draftOfferJenis, setDraftOfferJenis] =
    useState<JenisFilterKey>("semua");
  const [draftOfferAvail, setDraftOfferAvail] = useState("semua");
  const [draftOfferStatus, setDraftOfferStatus] = useState("semua");
  const [draftOfferCoverage, setDraftOfferCoverage] = useState("semua");
  const [appliedOfferJenis, setAppliedOfferJenis] =
    useState<JenisFilterKey>("semua");
  const [appliedOfferAvail, setAppliedOfferAvail] = useState("semua");
  const [appliedOfferStatus, setAppliedOfferStatus] = useState("semua");
  const [appliedOfferCoverage, setAppliedOfferCoverage] = useState("semua");
  const [offerOpenSections, setOfferOpenSections] =
    useState(OFFER_SECTIONS_CLOSED);

  // Modal state & revealed contact IDs across modal close/reopen
  const [selectedModal, setSelectedModal] =
    useState<SelectedDirectoryModal | null>(null);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());

  /**
   * Fetch the initial page (when switching to an unloaded tab or retrying an
   * error), the next page, or everything that is left (`all`).
   */
  const loadMore = useCallback(
    async (kind: "request" | "offer", all = false, retryInitial = false) => {
      const tabKey = kind === "request" ? "permintaan" : "penawaran";
      const isInitialLoad = retryInitial || !loadedTabs[tabKey];
      const shown = kind === "request" ? requests.length : offers.length;
      const total = totals[kind];

      if (!isInitialLoad && shown >= total) return;
      if (loadingKind === kind) return;

      setLoadingKind(kind);
      setLoadError(null);
      setTabErrors((prev) => ({ ...prev, [kind]: null }));

      try {
        const [{ createClient }, { DIRECTORY_PAGE_SIZE, fetchDirectoryPage }] =
          await Promise.all([
            import("@/lib/supabase/client"),
            import("@/lib/directory-data"),
          ]);
        const supabase = createClient();

        if (isInitialLoad) {
          if (kind === "request") {
            const firstPage = await fetchDirectoryPage(
              supabase,
              "request",
              0,
              DIRECTORY_PAGE_SIZE,
              Boolean(user)
            );
            let nextItems = firstPage.items;
            if (all && firstPage.total > firstPage.items.length) {
              const rest = await fetchDirectoryPage(
                supabase,
                "request",
                firstPage.items.length,
                firstPage.total - firstPage.items.length,
                Boolean(user)
              );
              nextItems = mergeById(nextItems, rest.items);
            }
            setRequests(nextItems);
            setTotals((t) => ({ ...t, request: firstPage.total }));
          } else {
            const firstPage = await fetchDirectoryPage(
              supabase,
              "offer",
              0,
              DIRECTORY_PAGE_SIZE,
              Boolean(user)
            );
            let nextItems = firstPage.items;
            if (all && firstPage.total > firstPage.items.length) {
              const rest = await fetchDirectoryPage(
                supabase,
                "offer",
                firstPage.items.length,
                firstPage.total - firstPage.items.length,
                Boolean(user)
              );
              nextItems = mergeById(nextItems, rest.items);
            }
            setOffers(nextItems);
            setTotals((t) => ({ ...t, offer: firstPage.total }));
          }
          setLoadedTabs((prev) => ({ ...prev, [tabKey]: true }));
        } else {
          const limit = all ? total - shown : DIRECTORY_PAGE_SIZE;
          if (kind === "request") {
            const page = await fetchDirectoryPage(
              supabase,
              "request",
              shown,
              limit,
              Boolean(user)
            );
            setRequests((prev) => mergeById(prev, page.items));
            setTotals((t) => ({ ...t, request: page.total }));
          } else {
            const page = await fetchDirectoryPage(
              supabase,
              "offer",
              shown,
              limit,
              Boolean(user)
            );
            setOffers((prev) => mergeById(prev, page.items));
            setTotals((t) => ({ ...t, offer: page.total }));
          }
        }
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Daftar gagal dimuat. Coba lagi.";
        if (shown === 0) {
          setTabErrors((prev) => ({ ...prev, [kind]: message }));
        } else {
          setLoadError({ kind, message });
        }
      } finally {
        setLoadingKind(null);
      }
    },
    [loadedTabs, requests.length, offers.length, totals, loadingKind, user]
  );

  function switchTab(nextTab: "permintaan" | "penawaran") {
    setActiveTab(nextTab);
    if (!loadedTabs[nextTab]) {
      void loadMore(nextTab === "penawaran" ? "offer" : "request", false, true);
    }
  }

  // Searching or opening the filters needs the whole list; the handlers
  // below load the rest as soon as either starts.
  const requestsNeedAll = requestSearch.trim() !== "" || requestFilterOpen;
  const offersNeedAll = offerSearch.trim() !== "" || offerFilterOpen;

  function handleTabKey(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = activeTab === "permintaan" ? "penawaran" : "permintaan";
    switchTab(next);
    tabRefs.current[next]?.focus();
  }

  // Counts for Request filters
  const reqCounts = useMemo(() => {
    const keyword = requestSearch.trim().toLowerCase();
    const base = requests.filter((item) => {
      if (!keyword) return true;
      const text = [
        item.title,
        item.company,
        item.category,
        item.collaborationType,
        item.summary,
        item.location,
      ]
        .join(" ")
        .toLowerCase();
      return text.includes(keyword);
    });

    return {
      jenis: {
        semua: base.length,
        pertanian_perkebunan: base.filter(
          (i) =>
            getListingJenisGroup(i.category, i.title, i.summary) ===
            "pertanian_perkebunan"
        ).length,
        peternakan_perikanan: base.filter(
          (i) =>
            getListingJenisGroup(i.category, i.title, i.summary) ===
            "peternakan_perikanan"
        ).length,
        olahan_kuliner: base.filter(
          (i) =>
            getListingJenisGroup(i.category, i.title, i.summary) ===
            "olahan_kuliner"
        ).length,
        kerajinan: base.filter(
          (i) =>
            getListingJenisGroup(i.category, i.title, i.summary) === "kerajinan"
        ).length,
        jasa: base.filter(
          (i) => getListingJenisGroup(i.category, i.title, i.summary) === "jasa"
        ).length,
      },
      status: {
        semua: base.length,
        Baru: base.filter((i) => requestStatusBucket(i) === "Baru").length,
        "Dalam Proses": base.filter(
          (i) => requestStatusBucket(i) === "Dalam Proses"
        ).length,
        Selesai: base.filter((i) => requestStatusBucket(i) === "Selesai")
          .length,
      },
      location: {
        semua: base.length,
        jatim: base.filter(
          (i) => getRequestLocationGroup(i.location) === "jatim"
        ).length,
        luar_jatim: base.filter(
          (i) => getRequestLocationGroup(i.location) === "luar_jatim"
        ).length,
      },
    };
  }, [requests, requestSearch]);

  const filteredRequests = useMemo(() => {
    const keyword = requestSearch.trim().toLowerCase();
    return requests.filter((item) => {
      const text = [
        item.title,
        item.company,
        item.category,
        item.collaborationType,
        item.summary,
        item.location,
        ...item.specs,
        ...item.terms,
      ]
        .join(" ")
        .toLowerCase();

      const matchKeyword = !keyword || text.includes(keyword);
      const matchJenis =
        appliedReqJenis === "semua" ||
        getListingJenisGroup(item.category, item.title, item.summary) ===
          appliedReqJenis;
      const matchStatus =
        appliedReqStatus === "semua" ||
        requestStatusBucket(item) === appliedReqStatus;
      const matchLoc =
        appliedReqLocation === "semua" ||
        getRequestLocationGroup(item.location) === appliedReqLocation;

      return matchKeyword && matchJenis && matchStatus && matchLoc;
    });
  }, [
    requests,
    requestSearch,
    appliedReqJenis,
    appliedReqStatus,
    appliedReqLocation,
  ]);

  // Counts for Offer filters
  const offerCounts = useMemo(() => {
    const keyword = offerSearch.trim().toLowerCase();
    const base = offers.filter((item) => {
      if (!keyword) return true;
      const text = [
        item.title,
        item.business,
        item.category,
        item.businessType,
        item.summary,
        item.location,
      ]
        .join(" ")
        .toLowerCase();
      return text.includes(keyword);
    });

    return {
      jenis: {
        semua: base.length,
        pertanian_perkebunan: base.filter(
          (i) =>
            getListingJenisGroup(i.category, i.title, i.summary) ===
            "pertanian_perkebunan"
        ).length,
        peternakan_perikanan: base.filter(
          (i) =>
            getListingJenisGroup(i.category, i.title, i.summary) ===
            "peternakan_perikanan"
        ).length,
        olahan_kuliner: base.filter(
          (i) =>
            getListingJenisGroup(i.category, i.title, i.summary) ===
            "olahan_kuliner"
        ).length,
        kerajinan: base.filter(
          (i) =>
            getListingJenisGroup(i.category, i.title, i.summary) === "kerajinan"
        ).length,
        jasa: base.filter(
          (i) => getListingJenisGroup(i.category, i.title, i.summary) === "jasa"
        ).length,
      },
      availability: {
        semua: base.length,
        stok: base.filter((i) => normalizeOfferAvailabilityKey(i) === "stok")
          .length,
        po: base.filter((i) => normalizeOfferAvailabilityKey(i) === "po")
          .length,
        musiman: base.filter(
          (i) => normalizeOfferAvailabilityKey(i) === "musiman"
        ).length,
      },
      status: {
        semua: base.length,
        Aktif: base.filter((i) => normalizeOfferStatus(i) === "Aktif").length,
        Selesai: base.filter((i) => normalizeOfferStatus(i) === "Selesai")
          .length,
      },
      coverage: {
        semua: base.length,
        jawa_timur: base.filter((i) => getOfferCoverageKey(i) === "jawa_timur")
          .length,
        pulau_jawa: base.filter((i) => getOfferCoverageKey(i) === "pulau_jawa")
          .length,
        nasional: base.filter((i) => getOfferCoverageKey(i) === "nasional")
          .length,
      },
    };
  }, [offers, offerSearch]);

  const filteredOffers = useMemo(() => {
    const keyword = offerSearch.trim().toLowerCase();
    return offers.filter((item) => {
      const text = [
        item.title,
        item.business,
        item.category,
        item.businessType,
        item.summary,
        item.location,
        ...item.specs,
        ...item.terms,
      ]
        .join(" ")
        .toLowerCase();

      const matchKeyword = !keyword || text.includes(keyword);
      const matchJenis =
        appliedOfferJenis === "semua" ||
        getListingJenisGroup(item.category, item.title, item.summary) ===
          appliedOfferJenis;
      const matchAvail =
        appliedOfferAvail === "semua" ||
        normalizeOfferAvailabilityKey(item) === appliedOfferAvail;
      const matchStatus =
        appliedOfferStatus === "semua" ||
        normalizeOfferStatus(item) === appliedOfferStatus;
      const matchCov =
        appliedOfferCoverage === "semua" ||
        getOfferCoverageKey(item) === appliedOfferCoverage;

      return (
        matchKeyword && matchJenis && matchAvail && matchStatus && matchCov
      );
    });
  }, [
    offers,
    offerSearch,
    appliedOfferJenis,
    appliedOfferAvail,
    appliedOfferStatus,
    appliedOfferCoverage,
  ]);

  function handleAddRequestClick() {
    if (!user) {
      router.push(
        `/masuk?next=${encodeURIComponent("/mitra/permintaan/baru")}`
      );
      return;
    }
    if (user.role === "mitra") {
      router.push("/mitra/permintaan/baru");
      return;
    }
    router.push(`/masuk?next=${encodeURIComponent("/mitra/permintaan/baru")}`);
  }

  // Chat with a listing's owner. Seeded rows have no owner account, and
  // nobody chats with themselves, so the button is hidden for those.
  const [chatBusyId, setChatBusyId] = useState<string | null>(null);
  const [chatError, setChatError] = useState<{
    id: string;
    message: string;
  } | null>(null);

  function canChat(item: { ownerId?: string | null }) {
    return Boolean(item.ownerId) && item.ownerId !== user?.id;
  }

  async function handleStartChat(listingId: string) {
    if (!user) {
      router.push(`/masuk?next=${encodeURIComponent("/direktori")}`);
      return;
    }
    setChatBusyId(listingId);
    setChatError(null);
    try {
      const { startConversation } = await import("@/lib/chat");
      const conversationId = await startConversation(listingId);
      router.push(`/pesan/${conversationId}`);
    } catch (err) {
      setChatError({
        id: listingId,
        message: err instanceof Error ? err.message : "Chat gagal dibuka.",
      });
      setChatBusyId(null);
    }
  }

  function chatIconButton(
    item: { id: string; ownerId?: string | null },
    ownerLabel: string
  ) {
    if (!canChat(item)) return null;
    return (
      <button
        type="button"
        className="card-button button-chat"
        aria-label={`Chat dengan ${ownerLabel}`}
        title={user ? `Chat dengan ${ownerLabel}` : "Masuk untuk memulai chat"}
        disabled={chatBusyId === item.id}
        onClick={() => void handleStartChat(item.id)}
      >
        <MessageCircle size={18} aria-hidden="true" />
      </button>
    );
  }

  function chatErrorFor(itemId: string) {
    return chatError?.id === itemId ? (
      <p className="chat-start-error" role="alert">
        {chatError.message}
      </p>
    ) : null;
  }

  const handleAddOfferClick = useCallback(
    (requestId?: string) => {
      const targetPath = requestId
        ? `/usaha/penawaran/baru?requestId=${encodeURIComponent(requestId)}`
        : "/usaha/penawaran/baru";

      if (!user) {
        router.push(`/masuk?next=${encodeURIComponent(targetPath)}`);
        return;
      }
      if (user.role === "usaha" || user.role === "bumdes") {
        router.push(targetPath);
        return;
      }
      router.push(`/masuk?next=${encodeURIComponent(targetPath)}`);
    },
    [router, user]
  );

  const handleMarkRevealed = useCallback((listingId: string) => {
    setRevealedIds((prev) => new Set(prev).add(listingId));
  }, []);

  const handleUpdateRequest = useCallback((next: DirectoryRequestItem) => {
    setRequests((prev) => prev.map((x) => (x.id === next.id ? next : x)));
    setSelectedModal((m) =>
      m && m.item.id === next.id ? { type: "request", item: next } : m
    );
  }, []);

  const handleUpdateOffer = useCallback((next: DirectoryOfferItem) => {
    setOffers((prev) => prev.map((x) => (x.id === next.id ? next : x)));
    setSelectedModal((m) =>
      m && m.item.id === next.id ? { type: "offer", item: next } : m
    );
  }, []);

  const handleCloseModal = useCallback(() => setSelectedModal(null), []);

  return (
    <>
      <main className="directory-page">
        <section className="directory-header">
          <p className="section-label">JARAK CONNECT</p>
          <h1>Direktori Usaha</h1>
          <p className="section-description">
            Mempertemukan kebutuhan Anda dengan potensi Desa Jarak
          </p>
        </section>

        <div className="directory-tabs" role="tablist" aria-label="Jenis daftar">
          <button
            type="button"
            role="tab"
            id="tab-permintaan"
            ref={(el) => {
              tabRefs.current.permintaan = el;
            }}
            aria-selected={activeTab === "permintaan"}
            aria-controls="permintaan"
            tabIndex={activeTab === "permintaan" ? 0 : -1}
            className={`tab-button ${
              activeTab === "permintaan" ? "active" : ""
            }`}
            data-tab="permintaan"
            onClick={() => switchTab("permintaan")}
            onKeyDown={handleTabKey}
          >
            Permintaan Mitra
          </button>

          <button
            type="button"
            role="tab"
            id="tab-penawaran"
            ref={(el) => {
              tabRefs.current.penawaran = el;
            }}
            aria-selected={activeTab === "penawaran"}
            aria-controls="penawaran"
            tabIndex={activeTab === "penawaran" ? 0 : -1}
            className={`tab-button ${
              activeTab === "penawaran" ? "active" : ""
            }`}
            data-tab="penawaran"
            onClick={() => switchTab("penawaran")}
            onKeyDown={handleTabKey}
          >
            Penawaran Desa
          </button>
        </div>

        {/* TAB PERMINTAAN MITRA */}
        <section
          id="permintaan"
          role="tabpanel"
          aria-labelledby="tab-permintaan"
          className={`tab-content ${
            activeTab === "permintaan" ? "active" : ""
          }`}
        >
          <div className="filter-toolbar-wrap">
            <div className="toolbar">
              <div className="toolbar-heading">
                <h2>Permintaan Mitra</h2>
                <p>
                  Kebutuhan produk, komoditas, dan jasa yang dibutuhkan publik.
                </p>
              </div>

              <div className="toolbar-actions request-toolbar-actions">
                <button
                  type="button"
                  className="secondary-button"
                  id="addRequestButton"
                  onClick={handleAddRequestClick}
                >
                  + Buat Permintaan
                </button>

                <div className="search-box">
                  <input
                    type="search"
                    id="searchRequest"
                    placeholder="Cari barang atau mitra"
                    aria-label="Cari permintaan mitra"
                    value={requestSearch}
                    onChange={(e) => {
                      setRequestSearch(e.target.value);
                      if (e.target.value.trim()) void loadMore("request", true);
                    }}
                  />
                </div>

                <button
                  type="button"
                  className="secondary-button request-filter-toggle"
                  id="toggleRequestFilters"
                  aria-expanded={requestFilterOpen}
                  aria-controls="requestFiltersPanel"
                  onClick={() => {
                    setRequestFilterOpen((prev) => !prev);
                    void loadMore("request", true);
                  }}
                >
                  <span aria-hidden="true">☷</span> Saring
                </button>
              </div>
            </div>

            <div
              id="requestFiltersPanel"
              className="request-filters-panel filter-accordion-panel"
              hidden={!requestFilterOpen}
            >
              {/* Accordion 1: Jenis */}
              <div className="filter-accordion-section">
                <button
                  type="button"
                  className={`filter-accordion-header ${
                    reqOpenSections.jenis ? "open" : ""
                  }`}
                  aria-expanded={reqOpenSections.jenis}
                  onClick={() =>
                    setReqOpenSections((prev) => ({
                      ...REQ_SECTIONS_CLOSED,
                      jenis: !prev.jenis,
                    }))
                  }
                >
                  <span>Jenis</span>
                  <ChevronDown
                    className="filter-accordion-chevron"
                    size={16}
                    aria-hidden="true"
                  />
                </button>

                {reqOpenSections.jenis && (
                  <div className="filter-accordion-body">
                    {JENIS_FILTER_OPTIONS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        className={`request-filter-option ${
                          draftReqJenis === opt.key ? "active" : ""
                        }`}
                        onClick={() => setDraftReqJenis(opt.key)}
                      >
                        <span>{opt.label}</span>
                        <span className="request-filter-count">
                          {reqCounts.jenis[opt.key]}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Accordion 2: Status Permintaan */}
              <div className="filter-accordion-section">
                <button
                  type="button"
                  className={`filter-accordion-header ${
                    reqOpenSections.status ? "open" : ""
                  }`}
                  aria-expanded={reqOpenSections.status}
                  onClick={() =>
                    setReqOpenSections((prev) => ({
                      ...REQ_SECTIONS_CLOSED,
                      status: !prev.status,
                    }))
                  }
                >
                  <span>Status Permintaan</span>
                  <ChevronDown
                    className="filter-accordion-chevron"
                    size={16}
                    aria-hidden="true"
                  />
                </button>

                {reqOpenSections.status && (
                  <div className="filter-accordion-body">
                    {(
                      ["semua", "Baru", "Dalam Proses", "Selesai"] as const
                    ).map((statusKey) => (
                      <button
                        key={statusKey}
                        type="button"
                        className={`request-filter-option ${
                          draftReqStatus === statusKey ? "active" : ""
                        }`}
                        onClick={() => setDraftReqStatus(statusKey)}
                      >
                        <span>
                          {statusKey === "semua" ? "Semua status" : statusKey}
                        </span>
                        <span className="request-filter-count">
                          {reqCounts.status[statusKey]}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Accordion 3: Lokasi Permintaan */}
              <div className="filter-accordion-section">
                <button
                  type="button"
                  className={`filter-accordion-header ${
                    reqOpenSections.location ? "open" : ""
                  }`}
                  aria-expanded={reqOpenSections.location}
                  onClick={() =>
                    setReqOpenSections((prev) => ({
                      ...REQ_SECTIONS_CLOSED,
                      location: !prev.location,
                    }))
                  }
                >
                  <span>Lokasi Permintaan</span>
                  <ChevronDown
                    className="filter-accordion-chevron"
                    size={16}
                    aria-hidden="true"
                  />
                </button>

                {reqOpenSections.location && (
                  <div className="filter-accordion-body">
                    {(
                      [
                        { key: "semua", label: "Semua lokasi" },
                        { key: "jatim", label: "Jawa Timur" },
                        { key: "luar_jatim", label: "Luar Jawa Timur" },
                      ] as const
                    ).map((loc) => (
                      <button
                        key={loc.key}
                        type="button"
                        className={`request-filter-option ${
                          draftReqLocation === loc.key ? "active" : ""
                        }`}
                        onClick={() => setDraftReqLocation(loc.key)}
                      >
                        <span>{loc.label}</span>
                        <span className="request-filter-count">
                          {reqCounts.location[loc.key]}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="request-filter-footer">
                <button
                  type="button"
                  className="secondary-button"
                  id="applyRequestFilters"
                  onClick={() => {
                    setAppliedReqJenis(draftReqJenis);
                    setAppliedReqStatus(draftReqStatus);
                    setAppliedReqLocation(draftReqLocation);
                    setRequestFilterOpen(false);
                  }}
                >
                  Terapkan filter
                </button>

                <button
                  type="button"
                  className="secondary-button"
                  id="resetRequestFilters"
                  onClick={() => {
                    setDraftReqJenis("semua");
                    setDraftReqStatus("semua");
                    setDraftReqLocation("semua");
                    setAppliedReqJenis("semua");
                    setAppliedReqStatus("semua");
                    setAppliedReqLocation("semua");
                    setRequestFilterOpen(false);
                  }}
                >
                  Reset filter
                </button>
              </div>
            </div>
          </div>

          <div id="requestList" className="card-grid">
            {loadingKind === "request" && requests.length === 0 ? (
              <DirectoryLoadingSkeleton />
            ) : tabErrors.request && requests.length === 0 ? (
              <div className="request-empty-state" role="alert">
                <h3>Daftar gagal dimuat</h3>
                <p>{tabErrors.request}</p>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void loadMore("request", false, true)}
                >
                  Coba lagi
                </button>
              </div>
            ) : filteredRequests.length === 0 ? (
              <div className="request-empty-state">
                {requests.length === 0 ? (
                  <>
                    <h3>Belum ada permintaan</h3>
                    <p>Permintaan dari pembeli akan muncul di sini.</p>
                  </>
                ) : loadingKind === "request" ? (
                  <p role="status">Mencari di semua permintaan…</p>
                ) : (
                  <>
                    <h3>Permintaan tidak ditemukan</h3>
                    <p>Coba kata lain, atau hapus saringan.</p>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => {
                        setRequestSearch("");
                        setDraftReqJenis("semua");
                        setDraftReqStatus("semua");
                        setDraftReqLocation("semua");
                        setAppliedReqJenis("semua");
                        setAppliedReqStatus("semua");
                        setAppliedReqLocation("semua");
                      }}
                    >
                      Hapus saringan
                    </button>
                  </>
                )}
              </div>
            ) : (
              filteredRequests.map((item, idx) => {
                const pastDeadline = isPastDeadline(item);
                const statusText = pastDeadline
                  ? "Ditutup"
                  : normalizeRequestStatus(item.status);
                const statusClass = pastDeadline
                  ? "status-selesai"
                  : getRequestStatusClass(item.status);
                const isClosed = pastDeadline || statusText === "Selesai";

                return (
                  <article key={item.id} className="directory-card">
                    <div className="card-image-wrapper">
                      <CardImage
                        src={item.image}
                        alt={item.title}
                        eager={activeTab === "permintaan" && idx < 2}
                      />
                      <span className={`status ${statusClass}`}>
                        {statusText}
                      </span>
                    </div>

                    <h3>{item.title}</h3>
                    <p className="card-subtitle">{item.company}</p>

                    <div className="info-list">
                      <div className="info-item">
                        <small>Jumlah</small>
                        <strong>{item.volume}</strong>
                      </div>
                      <div className="info-item">
                        <small>Harga yang Diinginkan</small>
                        <strong>{item.priceLabel || "Belum dicantumkan"}</strong>
                      </div>
                      <div className="info-item">
                        <small>Tanggal Pengajuan</small>
                        <strong>{item.submissionDate}</strong>
                      </div>
                      <div className="info-item">
                        <small>Tanggal Dibutuhkan</small>
                        <strong>{item.deadline}</strong>
                      </div>
                      <div className="info-item">
                        <small>Lokasi</small>
                        <strong>{item.location}</strong>
                      </div>
                    </div>

                    <div className="card-note">
                      <small>Catatan</small>
                      <p>{item.summary}</p>
                    </div>

                    <div
                      className={`card-actions${
                        canChat(item) ? " has-chat" : ""
                      }`}
                    >
                      <button
                        type="button"
                        className="card-button button-detail"
                        onClick={() =>
                          setSelectedModal({ type: "request", item })
                        }
                      >
                        Lihat Detail
                      </button>

                      <button
                        type="button"
                        className={`card-button ${
                          isClosed ? "button-disabled" : "button-offer"
                        }`}
                        aria-disabled={isClosed ? "true" : undefined}
                        disabled={isClosed}
                        title={
                          isClosed
                            ? pastDeadline
                              ? "Batas waktu permintaan sudah lewat"
                              : "Permintaan mitra sudah terpenuhi"
                            : "Ajukan penawaran untuk kebutuhan ini"
                        }
                        onClick={() => {
                          if (!isClosed) handleAddOfferClick(item.id);
                        }}
                      >
                        Ajukan Penawaran
                      </button>
                      {chatIconButton(item, "pembeli")}
                    </div>
                    {chatErrorFor(item.id)}
                  </article>
                );
              })
            )}
          </div>
          {!requestsNeedAll && (
            <MoreButton
              shown={requests.length}
              total={totals.request}
              loading={loadingKind === "request"}
              error={loadError?.kind === "request" ? loadError.message : ""}
              onClick={() => void loadMore("request")}
              noun="permintaan"
            />
          )}
        </section>

        {/* TAB PENAWARAN DESA */}
        <section
          id="penawaran"
          role="tabpanel"
          aria-labelledby="tab-penawaran"
          className={`tab-content ${
            activeTab === "penawaran" ? "active" : ""
          }`}
        >
          <div className="filter-toolbar-wrap">
            <div className="toolbar">
              <div>
                <h2>Penawaran Desa</h2>
                <p>
                  Produk, komoditas, dan jasa yang ditawarkan oleh pelaku usaha.
                </p>
              </div>

              <div className="toolbar-actions">
                <button
                  type="button"
                  className="secondary-button"
                  id="addOfferButton"
                  onClick={() => handleAddOfferClick()}
                >
                  + Buat Penawaran
                </button>

                <div className="search-box">
                  <input
                    type="search"
                    id="searchOffer"
                    placeholder="Cari barang atau toko"
                    aria-label="Cari penawaran desa"
                    value={offerSearch}
                    onChange={(e) => {
                      setOfferSearch(e.target.value);
                      if (e.target.value.trim()) void loadMore("offer", true);
                    }}
                  />
                </div>

                <button
                  type="button"
                  className="secondary-button offer-filter-toggle"
                  id="toggleOfferFilters"
                  aria-expanded={offerFilterOpen}
                  aria-controls="offerFiltersPanel"
                  onClick={() => {
                    setOfferFilterOpen((prev) => !prev);
                    void loadMore("offer", true);
                  }}
                >
                  <span aria-hidden="true">☷</span> Saring
                </button>
              </div>
            </div>

            <div
              id="offerFiltersPanel"
              className="offer-filters-panel filter-accordion-panel"
              hidden={!offerFilterOpen}
            >
              {/* Accordion 1: Jenis */}
              <div className="filter-accordion-section">
                <button
                  type="button"
                  className={`filter-accordion-header ${
                    offerOpenSections.jenis ? "open" : ""
                  }`}
                  aria-expanded={offerOpenSections.jenis}
                  onClick={() =>
                    setOfferOpenSections((prev) => ({
                      ...OFFER_SECTIONS_CLOSED,
                      jenis: !prev.jenis,
                    }))
                  }
                >
                  <span>Jenis</span>
                  <ChevronDown
                    className="filter-accordion-chevron"
                    size={16}
                    aria-hidden="true"
                  />
                </button>

                {offerOpenSections.jenis && (
                  <div className="filter-accordion-body">
                    {JENIS_FILTER_OPTIONS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        className={`offer-filter-option ${
                          draftOfferJenis === opt.key ? "active" : ""
                        }`}
                        onClick={() => setDraftOfferJenis(opt.key)}
                      >
                        <span>{opt.label}</span>
                        <span className="offer-filter-count">
                          {offerCounts.jenis[opt.key]}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Accordion 2: Ketersediaan */}
              <div className="filter-accordion-section">
                <button
                  type="button"
                  className={`filter-accordion-header ${
                    offerOpenSections.availability ? "open" : ""
                  }`}
                  aria-expanded={offerOpenSections.availability}
                  onClick={() =>
                    setOfferOpenSections((prev) => ({
                      ...OFFER_SECTIONS_CLOSED,
                      availability: !prev.availability,
                    }))
                  }
                >
                  <span>Ketersediaan</span>
                  <ChevronDown
                    className="filter-accordion-chevron"
                    size={16}
                    aria-hidden="true"
                  />
                </button>

                {offerOpenSections.availability && (
                  <div className="filter-accordion-body">
                    {(
                      [
                        { key: "semua", label: "Semua ketersediaan" },
                        { key: "stok", label: "Stok tersedia" },
                        { key: "po", label: "Pesan dulu" },
                        { key: "musiman", label: "Musiman" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        className={`offer-filter-option ${
                          draftOfferAvail === opt.key ? "active" : ""
                        }`}
                        onClick={() => setDraftOfferAvail(opt.key)}
                      >
                        <span>{opt.label}</span>
                        <span className="offer-filter-count">
                          {offerCounts.availability[opt.key]}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Accordion 3: Status Penawaran */}
              <div className="filter-accordion-section">
                <button
                  type="button"
                  className={`filter-accordion-header ${
                    offerOpenSections.status ? "open" : ""
                  }`}
                  aria-expanded={offerOpenSections.status}
                  onClick={() =>
                    setOfferOpenSections((prev) => ({
                      ...OFFER_SECTIONS_CLOSED,
                      status: !prev.status,
                    }))
                  }
                >
                  <span>Status Penawaran</span>
                  <ChevronDown
                    className="filter-accordion-chevron"
                    size={16}
                    aria-hidden="true"
                  />
                </button>

                {offerOpenSections.status && (
                  <div className="filter-accordion-body">
                    {(["semua", "Aktif", "Selesai"] as const).map(
                      (statusKey) => (
                        <button
                          key={statusKey}
                          type="button"
                          className={`offer-filter-option ${
                            draftOfferStatus === statusKey ? "active" : ""
                          }`}
                          onClick={() => setDraftOfferStatus(statusKey)}
                        >
                          <span>
                            {statusKey === "semua" ? "Semua status" : statusKey}
                          </span>
                          <span className="offer-filter-count">
                            {offerCounts.status[statusKey]}
                          </span>
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>

              {/* Accordion 4: Jangkauan */}
              <div className="filter-accordion-section">
                <button
                  type="button"
                  className={`filter-accordion-header ${
                    offerOpenSections.coverage ? "open" : ""
                  }`}
                  aria-expanded={offerOpenSections.coverage}
                  onClick={() =>
                    setOfferOpenSections((prev) => ({
                      ...OFFER_SECTIONS_CLOSED,
                      coverage: !prev.coverage,
                    }))
                  }
                >
                  <span>Jangkauan</span>
                  <ChevronDown
                    className="filter-accordion-chevron"
                    size={16}
                    aria-hidden="true"
                  />
                </button>

                {offerOpenSections.coverage && (
                  <div className="filter-accordion-body">
                    {(
                      [
                        { key: "semua", label: "Semua jangkauan" },
                        { key: "jawa_timur", label: "Jawa Timur" },
                        { key: "pulau_jawa", label: "Pulau Jawa" },
                        { key: "nasional", label: "Nasional" },
                      ] as const
                    ).map((cov) => (
                      <button
                        key={cov.key}
                        type="button"
                        className={`offer-filter-option ${
                          draftOfferCoverage === cov.key ? "active" : ""
                        }`}
                        onClick={() => setDraftOfferCoverage(cov.key)}
                      >
                        <span>{cov.label}</span>
                        <span className="offer-filter-count">
                          {offerCounts.coverage[cov.key]}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="offer-filter-actions">
                <button
                  type="button"
                  className="secondary-button"
                  id="applyOfferFilters"
                  onClick={() => {
                    setAppliedOfferJenis(draftOfferJenis);
                    setAppliedOfferAvail(draftOfferAvail);
                    setAppliedOfferStatus(draftOfferStatus);
                    setAppliedOfferCoverage(draftOfferCoverage);
                    setOfferFilterOpen(false);
                  }}
                >
                  Terapkan filter
                </button>

                <button
                  type="button"
                  className="secondary-button"
                  id="resetOfferFilters"
                  onClick={() => {
                    setDraftOfferJenis("semua");
                    setDraftOfferAvail("semua");
                    setDraftOfferStatus("semua");
                    setDraftOfferCoverage("semua");
                    setAppliedOfferJenis("semua");
                    setAppliedOfferAvail("semua");
                    setAppliedOfferStatus("semua");
                    setAppliedOfferCoverage("semua");
                    setOfferFilterOpen(false);
                  }}
                >
                  Reset filter
                </button>
              </div>
            </div>
          </div>

          <div className="offer-results-header">
            <p id="offerCount">
              Menampilkan {filteredOffers.length} dari {totals.offer} penawaran
              desa
            </p>
          </div>

          {loadingKind === "offer" && offers.length === 0 ? (
            <DirectoryLoadingSkeleton />
          ) : tabErrors.offer && offers.length === 0 ? (
            <div
              id="offerEmptyState"
              className="offer-empty-state show"
              role="alert"
            >
              <h3>Daftar gagal dimuat</h3>
              <p>{tabErrors.offer}</p>
              <button
                type="button"
                className="secondary-button"
                onClick={() => void loadMore("offer", false, true)}
              >
                Coba lagi
              </button>
            </div>
          ) : filteredOffers.length === 0 ? (
            <div id="offerEmptyState" className="offer-empty-state show">
              {offers.length === 0 ? (
                <>
                  <h3>Belum ada penawaran</h3>
                  <p>Penawaran dari pelaku usaha Desa Jarak akan muncul di sini.</p>
                </>
              ) : loadingKind === "offer" ? (
                <p role="status">Mencari di semua penawaran…</p>
              ) : (
                <>
                  <h3>Belum ada penawaran yang sesuai</h3>
                  <p>Coba kata lain, atau hapus saringan.</p>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => {
                      setOfferSearch("");
                      setDraftOfferJenis("semua");
                      setDraftOfferAvail("semua");
                      setDraftOfferStatus("semua");
                      setDraftOfferCoverage("semua");
                      setAppliedOfferJenis("semua");
                      setAppliedOfferAvail("semua");
                      setAppliedOfferStatus("semua");
                      setAppliedOfferCoverage("semua");
                    }}
                  >
                    Hapus saringan
                  </button>
                </>
              )}
            </div>
          ) : (
            <div id="offerList" className="card-grid offer-product-grid">
              {filteredOffers.map((item, idx) => {
                const statusText = normalizeOfferStatus(item);
                const isActive = statusText === "Aktif";
                const statusClass = isActive
                  ? "offer-status-aktif"
                  : "offer-status-selesai";
                const availLabel = normalizeOfferAvailabilityLabel(item);
                const estAvailLabel = getOfferEstimatedAvailabilityLabel(item);

                return (
                  <article key={item.id} className="directory-card">
                    <div className="card-image-wrapper">
                      {item.image ? (
                        <CardImage
                          src={item.image}
                          alt={item.title}
                          eager={activeTab === "penawaran" && idx < 2}
                        />
                      ) : (
                        <div
                          className="offer-image-placeholder"
                          style={{
                            width: "100%",
                            height: "100%",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            background: "#eef5ef",
                            color: "#276749",
                            fontWeight: 600,
                            fontSize: 14,
                          }}
                        >
                          Belum ada foto
                        </div>
                      )}
                      <span className={`status ${statusClass}`}>
                        {statusText}
                      </span>
                    </div>

                    <h3>{item.title}</h3>
                    <p className="card-subtitle">{item.business}</p>

                    <div className="offer-card-meta">
                      <div>
                        <small>
                          {item.category === "Jasa"
                            ? "Kapasitas layanan"
                            : "Jumlah"}
                        </small>
                        <strong>{item.capacity || "-"}</strong>
                      </div>
                      <div>
                        <small>Estimasi ketersediaan</small>
                        <strong>{estAvailLabel}</strong>
                      </div>
                      <div>
                        <small>Harga</small>
                        <strong>{item.priceLabel}</strong>
                      </div>
                      <div>
                        <small>Status ketersediaan</small>
                        <strong>{availLabel}</strong>
                      </div>
                    </div>

                    <div className="card-note">
                      <small>Catatan</small>
                      <p>
                        {item.note ||
                          item.summary ||
                          "Belum ada catatan tambahan."}
                      </p>
                    </div>

                    <div
                      className={`card-actions${
                        canChat(item) ? " has-chat" : ""
                      }`}
                    >
                      <button
                        type="button"
                        className="card-button button-detail"
                        onClick={() =>
                          setSelectedModal({ type: "offer", item })
                        }
                      >
                        Lihat Detail
                      </button>

                      {/* "Nyatakan Minat" opens the detail, where the buyer
                          fills the buyer form; the contact shows after that. */}
                      <button
                        type="button"
                        className={`card-button ${
                          statusText === "Selesai"
                            ? "button-disabled"
                            : "button-offer"
                        }`}
                        aria-disabled={
                          statusText === "Selesai" ? "true" : "false"
                        }
                        disabled={statusText === "Selesai"}
                        onClick={() =>
                          setSelectedModal({ type: "offer", item })
                        }
                      >
                        Nyatakan Minat
                      </button>
                      {chatIconButton(item, "penjual")}
                    </div>
                    {chatErrorFor(item.id)}
                  </article>
                );
              })}
            </div>
          )}
          {!offersNeedAll && (
            <MoreButton
              shown={offers.length}
              total={totals.offer}
              loading={loadingKind === "offer"}
              error={loadError?.kind === "offer" ? loadError.message : ""}
              onClick={() => void loadMore("offer")}
              noun="penawaran"
            />
          )}
        </section>
      </main>

      {selectedModal && (
        <DirektoriModal
          selectedModal={selectedModal}
          user={user}
          revealedIds={revealedIds}
          onMarkRevealed={handleMarkRevealed}
          onUpdateRequest={handleUpdateRequest}
          onUpdateOffer={handleUpdateOffer}
          onAddOfferClick={handleAddOfferClick}
          onStartChat={handleStartChat}
          chatBusyId={chatBusyId}
          chatError={chatError}
          onClose={handleCloseModal}
        />
      )}
    </>
  );
}
