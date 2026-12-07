import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import {
  type EntryStatus,
  normalizeOwnerType,
  type FormData,
  type FormEntry,
  type FormKind,
  type TargetRequestSummary,
  isEditableStatus,
} from "@/lib/forms/form-flow";
import {
  PHOTO_BUCKET,
  extractContactFromRow,
  getStoragePhotoUrl,
  readProviders,
  str,
  type InterestDetails,
} from "./listings-shared";

export {
  DEFAULT_OFFER_IMAGE,
  DEFAULT_REQUEST_IMAGE,
  getStoragePhotoUrl,
  mapRowToDirectoryOffer,
  mapRowToDirectoryRequest,
  normalizeAssetUrl,
  thumbnailUrl,
  type DirectoryOfferFarmer,
  type DirectoryOfferItem,
  type DirectoryRequestItem,
  type InterestDetails,
} from "./listings-shared";

const CONTACT_KEYS: (keyof FormData)[] = [
  "contactName",
  "position",
  "phone",
  "email",
];

export function rowToFormEntry(row: Record<string, unknown>): FormEntry {
  const rawData = { ...((row.data as Record<string, unknown>) || {}) };
  const targetRequest = (rawData.targetRequest as TargetRequestSummary | null) || null;
  delete rawData.targetRequest;

  const contact = extractContactFromRow(row);
  const photoUrl = row.photo_path
    ? getStoragePhotoUrl(String(row.photo_path))
    : String(rawData.photoPreview || "");

  const mergedData: FormData = {
    ownerType: normalizeOwnerType(
      (row.kind as FormKind) || "request",
      String(rawData.ownerType || "")
    ),
    ownerName: String(rawData.ownerName || rawData.company || rawData.business || ""),
    contactName: String(contact.contactName || contact.pic || rawData.contactName || ""),
    position: String(contact.position || contact.role || rawData.position || ""),
    phone: String(contact.phone || rawData.phone || ""),
    email: String(contact.email || rawData.email || ""),
    location: String(rawData.location || ""),
    productType: String(rawData.productType || rawData.category || (row.kind === "offer" ? "" : "Beras & Gabah")),
    variety: String(rawData.variety || rawData.title || ""),
    grade: String(rawData.grade || "Sortir Standar Pasar"),
    quantity: String(rawData.quantity || rawData.volume || rawData.capacity || ""),
    unit: String(rawData.unit || "ton"),
    frequency: String(rawData.frequency || rawData.harvestPeriod || "Mingguan"),
    neededDate: String(rawData.neededDate || rawData.deadline || ""),
    priceNote: String(rawData.priceNote || ""),
    partnershipScheme: String(rawData.partnershipScheme || "Kontrak Pasok Berkala"),
    paymentMethod: String(rawData.paymentMethod || "Transfer setelah barang diterima"),
    deliveryType: String(rawData.deliveryType || "Diambil di titik kumpul desa"),
    duration: String(rawData.duration || "1 musim panen (3 bulan)"),
    description: String(rawData.description || rawData.summary || ""),
    additionalNeeds: String(rawData.additionalNeeds || ""),
    packaging: String(rawData.packaging || ""),
    providers: readProviders(rawData.providers),
    photoName: String(rawData.photoName || ""),
    photoPreview: photoUrl,
  };

  return {
    id: String(row.id),
    kind: (row.kind as FormKind) || "request",
    status: (row.status as EntryStatus) || "sent",
    reference: String(row.reference || ""),
    requestId: row.request_id ? String(row.request_id) : null,
    targetRequest,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
    data: mergedData,
  };
}

export async function readFormEntries(): Promise<FormEntry[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("listings")
    .select(
      "id, owner_id, kind, status, reference, request_id, format, data, photo_path, created_at, updated_at, listing_contacts(contact)"
    )
    .eq("format", "form")
    .order("updated_at", { ascending: false });

  if (error || !data) {
    return [];
  }

  return data.map((row) => rowToFormEntry(row as Record<string, unknown>));
}

export async function getTargetRequestById(
  requestId: string
): Promise<TargetRequestSummary | null> {
  if (!requestId) return null;
  const supabase = createClient();
  const { data: row, error } = await supabase
    .from("listings")
    .select("id, kind, status, reference, format, data")
    .eq("id", requestId)
    .single();

  // Only an open request can receive offers; the database enforces the same.
  if (error || !row || row.kind !== "request" || row.status !== "published") {
    return null;
  }

  if (row.format === "form") {
    const entry = rowToFormEntry(row as Record<string, unknown>);
    return {
      id: entry.id,
      reference: entry.reference || "PRM-JRK",
      ownerName: entry.data.ownerName || "",
      ownerType: entry.data.ownerType || "",
      productType: entry.data.productType || "",
      variety: entry.data.variety || "",
      quantity: entry.data.quantity || "",
      unit: entry.data.unit || "",
      frequency: entry.data.frequency || "",
      neededDate: entry.data.neededDate || "",
      partnershipScheme:
        entry.data.partnershipScheme || "",
      deliveryType:
        entry.data.deliveryType || "",
      priceNote: entry.data.priceNote || "",
      location: entry.data.location || "",
      description: entry.data.description || "",
    };
  }

  // Convert seed directory request row into TargetRequestSummary
  const raw = (row.data as Record<string, unknown>) || {};
  const partner = (raw.partner as Record<string, unknown>) || {};
  const req = (raw.request as Record<string, unknown>) || {};

  return {
    id: String(row.id),
    reference: String(row.reference || `PRM-${String(row.id).toUpperCase().slice(0, 8)}`),
    ownerName: str(partner.name),
    ownerType: str(partner.type),
    productType: str(req.product),
    variety: str(req.variety) || str(req.product),
    quantity: str(req.quantity),
    unit: str(req.unit),
    frequency: "",
    neededDate: str(req.requiredDate),
    partnershipScheme: "",
    deliveryType: "",
    priceNote: "",
    location: str(req.deliveryLocation),
    description: str(req.note),
  };
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; ext: string } | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(
    dataUrl || ""
  );
  if (!match) return null;
  const mime = match[1];
  const bytes = atob(match[2]);
  const buffer = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    buffer[i] = bytes.charCodeAt(i);
  }
  const ext = (mime.split("/")[1] || "jpg").replace("jpeg", "jpg");
  return { blob: new Blob([buffer], { type: mime }), ext };
}

async function uploadPhoto(
  userId: string,
  listingId: string,
  photoPreview: string
): Promise<string | null> {
  if (!photoPreview || !photoPreview.startsWith("data:image/")) {
    return null;
  }
  const parsed = dataUrlToBlob(photoPreview);
  if (!parsed) return null;

  const supabase = createClient();
  // Every upload gets a new name, so a cached copy of the old photo is never
  // shown for the new one. The old file is removed once the row points at
  // the new one.
  const path = `${userId}/${listingId}-${Date.now().toString(36)}.${parsed.ext}`;
  const { error } = await supabase.storage
    .from(PHOTO_BUCKET)
    .upload(path, parsed.blob, { upsert: false, contentType: parsed.blob.type });

  if (error) {
    console.error("Unggah foto gagal:", error);
    return null;
  }
  return path;
}

/** Best effort: a file left behind is wasted space, never shown. */
async function removePhotos(paths: (string | null | undefined)[]) {
  const toRemove = paths.filter(
    (p): p is string => Boolean(p) && !/^(https?:|data:|\/)/i.test(String(p))
  );
  if (toRemove.length === 0) return;
  const supabase = createClient();
  const { error } = await supabase.storage.from(PHOTO_BUCKET).remove(toRemove);
  if (error) console.error("Foto lama gagal dihapus:", error);
}

function friendlyDbError(message: string, fallback: string): string {
  if (/listings_one_offer_per_request|duplicate key/i.test(message)) {
    return "Anda sudah pernah mengirim penawaran untuk permintaan ini.";
  }
  if (/row-level security|permission denied/i.test(message)) {
    return "Anda tidak memiliki izin untuk mengubah data ini.";
  }
  if (/failed to fetch|network/i.test(message)) {
    return "Koneksi internet terputus. Periksa sinyal lalu coba lagi.";
  }
  // Messages raised by our own database rules are already in Indonesian.
  return message || fallback;
}

/**
 * The seller's own non-draft offer for a request, if any. Used to stop a
 * second offer before the seller starts typing (2.10).
 */
export async function findMyOfferForRequest(
  requestId: string
): Promise<{ id: string; status: string; reference: string } | null> {
  if (!requestId) return null;
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) return null;
  const { data } = await supabase
    .from("listings")
    .select("id, status, reference")
    .eq("owner_id", session.user.id)
    .eq("kind", "offer")
    .eq("request_id", requestId)
    .neq("status", "draft")
    .limit(1)
    .maybeSingle();
  return data
    ? { id: String(data.id), status: String(data.status), reference: String(data.reference || "") }
    : null;
}

export async function saveFormEntry(entry: FormEntry): Promise<FormEntry> {
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user) {
    throw new Error("Silakan masuk terlebih dahulu untuk menyimpan formulir.");
  }

  const label = entry.kind === "request" ? "Permintaan" : "Penawaran";

  const { data: existing } = await supabase
    .from("listings")
    .select("status, photo_path")
    .eq("id", entry.id)
    .maybeSingle();

  const existingStatus = existing?.status as string | undefined;
  const oldPhotoPath = (existing?.photo_path as string | null) ?? null;

  // A sent offer (or a closed or decided listing) keeps its content. Saving it
  // again with the same status is the retry after the contact or photo
  // failed: skip the listing row and finish those steps.
  const isRetryOfFinal =
    existingStatus !== undefined &&
    !isEditableStatus(existingStatus) &&
    existingStatus === entry.status;

  if (existingStatus && !isEditableStatus(existingStatus) && !isRetryOfFinal) {
    throw new Error(
      `${label} yang sudah dikirim bersifat final dan tidak dapat diubah.`
    );
  }

  const requestId = entry.requestId || entry.targetRequest?.id || null;

  if (!isRetryOfFinal && entry.kind === "offer" && entry.status !== "draft" && requestId) {
    const duplicate = await findMyOfferForRequest(requestId);
    if (duplicate && duplicate.id !== entry.id) {
      throw new Error("Anda sudah pernah mengirim penawaran untuk permintaan ini.");
    }
  }

  const publicData: Record<string, unknown> = { ...(entry.data || {}) };
  const contactData: Record<string, string> = {};

  CONTACT_KEYS.forEach((key) => {
    if (publicData[key] !== undefined) {
      contactData[key] = String(publicData[key] || "");
      delete publicData[key];
    }
  });

  // The photo lives in storage; only its path is stored on the row.
  delete publicData.photoPreview;
  delete publicData.status;

  if (entry.targetRequest) {
    publicData.targetRequest = entry.targetRequest;
  }

  if (!isRetryOfFinal) {
    const payload: Record<string, unknown> = {
      id: entry.id,
      owner_id: session.user.id,
      kind: entry.kind,
      status: entry.status,
      reference: entry.reference,
      request_id: requestId,
      format: "form",
      data: publicData,
      updated_at: new Date().toISOString(),
    };

    const { error: upsertError } = await supabase
      .from("listings")
      .upsert(payload, { onConflict: "id" });

    if (upsertError) {
      throw new Error(
        friendlyDbError(upsertError.message, `Gagal menyimpan ${label.toLowerCase()}.`)
      );
    }
  }

  // Upload only after the row exists, so a failed save leaves no orphan file.
  let photoPath = oldPhotoPath;
  let photoFailed = false;
  if (entry.data?.photoPreview?.startsWith("data:image/")) {
    const uploaded = await uploadPhoto(session.user.id, entry.id, entry.data.photoPreview);
    if (!uploaded) {
      photoFailed = true;
    } else {
      const { error: photoError } = await supabase
        .from("listings")
        .update({ photo_path: uploaded })
        .eq("id", entry.id);
      if (photoError) {
        photoFailed = true;
        await removePhotos([uploaded]);
      } else {
        photoPath = uploaded;
        if (oldPhotoPath && oldPhotoPath !== uploaded) {
          await removePhotos([oldPhotoPath]);
        }
      }
    }
  }

  let contactFailed = false;
  if (Object.keys(contactData).length > 0) {
    const { error: contactError } = await supabase
      .from("listing_contacts")
      .upsert(
        { listing_id: entry.id, contact: contactData },
        { onConflict: "listing_id" }
      );
    if (contactError) {
      console.error("Kontak gagal disimpan:", contactError);
      contactFailed = true;
    }
  }

  if (photoFailed || contactFailed) {
    const what = [photoFailed && "foto", contactFailed && "kontak"]
      .filter(Boolean)
      .join(" dan ");
    throw new Error(
      `${label} tersimpan, tetapi ${what} gagal disimpan. Tekan tombol kirim sekali lagi untuk mencoba ulang.`
    );
  }

  return {
    ...entry,
    requestId,
    data: {
      ...entry.data,
      photoPreview: photoPath ? getStoragePhotoUrl(photoPath) : "",
    },
  };
}

/** Deletes a draft and its photo (2.5). Sent and published listings stay. */
export async function deleteDraft(listingId: string): Promise<void> {
  const supabase = createClient();
  const { data: row } = await supabase
    .from("listings")
    .select("status, photo_path")
    .eq("id", listingId)
    .maybeSingle();
  if (!row) throw new Error("Draf tidak ditemukan.");
  if (row.status !== "draft") throw new Error("Hanya draf yang dapat dihapus.");

  const { error } = await supabase.from("listings").delete().eq("id", listingId);
  if (error) throw new Error(friendlyDbError(error.message, "Draf gagal dihapus."));
  await removePhotos([row.photo_path as string | null]);
}

async function callRpc<T>(fn: string, args: Record<string, unknown>, fallback: string): Promise<T> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(friendlyDbError(error.message, fallback));
  return data as T;
}

/** The buyer accepts or rejects an offer sent to one of their requests (2.7). */
export function respondToOffer(offerId: string, decision: "accepted" | "rejected") {
  return callRpc<string>(
    "respond_to_offer",
    { p_offer_id: offerId, p_decision: decision },
    "Tanggapan gagal disimpan."
  );
}

/** The owner closes a published request or directory offer (2.8). */
export function closeListing(listingId: string) {
  return callRpc<string>("close_listing", { p_listing_id: listingId }, "Gagal menutup listing.");
}

/**
 * Records "Nyatakan Minat" and returns the listing's contact JSON (2.9, D2).
 * The database limits this to 10 new listings per user per 24 hours.
 */
export function expressInterest(listingId: string, details?: InterestDetails) {
  return callRpc<Record<string, unknown>>(
    "express_interest",
    details ? { p_listing_id: listingId, p_details: details } : { p_listing_id: listingId },
    "Minat gagal dicatat."
  );
}

export interface ListingInterest {
  listingId: string;
  /** Null until the database returns it (older function version). */
  userId: string | null;
  name: string;
  phone: string;
  createdAt: string;
  details: InterestDetails;
}

/** Everyone who pressed "Nyatakan Minat" on the caller's listings. */
export async function getMyListingInterests(
  supabase: SupabaseClient = createClient()
): Promise<ListingInterest[]> {
  const { data, error } = await supabase.rpc("my_listing_interests");
  if (error || !Array.isArray(data)) return [];
  return data.map((row: Record<string, unknown>) => ({
    listingId: String(row.listing_id),
    userId: row.user_id ? String(row.user_id) : null,
    name: String(row.business_name || row.full_name || "Pengguna"),
    phone: String(row.phone || ""),
    createdAt: String(row.created_at || ""),
    details:
      row.details && typeof row.details === "object"
        ? (row.details as InterestDetails)
        : {},
  }));
}

/** Contacts the caller may read, keyed by listing id. */
export async function getContacts(
  listingIds: string[],
  supabase: SupabaseClient = createClient()
): Promise<Record<string, Record<string, string>>> {
  if (listingIds.length === 0) return {};
  const { data } = await supabase
    .from("listing_contacts")
    .select("listing_id, contact")
    .in("listing_id", listingIds);
  const out: Record<string, Record<string, string>> = {};
  (data || []).forEach((row) => {
    out[String(row.listing_id)] = (row.contact as Record<string, string>) || {};
  });
  return out;
}
