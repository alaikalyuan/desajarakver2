import {
  formatNumber,
  formatRupiah,
  parseDecimal,
  parseIndonesianDate,
  todayWIB,
} from "@/lib/format";
import { productImage } from "@/lib/product-images";
import { SUPABASE_URL } from "@/lib/supabase/config";
import type { OfferProvider } from "@/lib/forms/form-flow";

export const PHOTO_BUCKET = "listing-photos";

export interface DirectoryRequestItem {
  id: string;
  /** The listing owner's user id; null for seeded rows without an account. */
  ownerId?: string | null;
  title: string;
  company: string;
  category: string;
  collaborationType: string;
  summary: string;
  volume: string;
  /** The price the buyer wants to pay, as they wrote it; "" when not given. */
  priceLabel?: string;
  submissionDate: string;
  frequency: string;
  status: string;
  deadline: string;
  /** The deadline as YYYY-MM-DD when it is a full date, else null. */
  deadlineDate: string | null;
  image: string;
  location: string;
  requestedQuantity: number;
  fulfilledQuantity: number;
  unit: string;
  partnerAddress: string;
  specs: string[];
  terms: string[];
  contact: {
    pic: string;
    role: string;
    phone: string;
    whatsapp: string;
    email: string;
    availability: string;
  };
}

export interface DirectoryOfferFarmer {
  name: string;
  quantity: string;
  unit: string;
  price: string;
  phone?: string;
}

export interface DirectoryOfferItem {
  id: string;
  /** The listing owner's user id; null for seeded rows without an account. */
  ownerId?: string | null;
  title: string;
  business: string;
  category: string;
  businessType: string;
  providerType: string;
  summary: string;
  note: string;
  capacity: string;
  priceLabel: string;
  harvestPeriod: string;
  estimatedAvailability: string;
  alwaysAvailable: boolean;
  availabilityKey: string;
  availability: string;
  offerDate: string;
  coverageKey: string;
  status: string;
  image: string;
  location: string;
  farmers: DirectoryOfferFarmer[];
  specs: string[];
  terms: string[];
  contact: {
    pic: string;
    role: string;
    phone: string;
    email: string;
    responseTime: string;
  };
}

/** The short buyer form filled in when expressing interest in an offer. */
export interface InterestDetails {
  buyerName?: string;
  quantity?: string;
  neededDate?: string;
  deliveryLocation?: string;
  note?: string;
}

export const DEFAULT_REQUEST_IMAGE = "/assets/Images/Gambar Padi Beras Desa Jarak.jpg";
export const DEFAULT_OFFER_IMAGE = "/assets/Images/Gambar Jagung Desa Jarak.jpg";

/**
 * A buyer's free-text price. A bare number gets "Rp" in front; no unit is
 * added, since the buyer may mean per kg while the amount is in tons.
 */
export function requestPriceLabel(note: unknown): string {
  const text = str(note).trim();
  if (!text) return "";
  return /^[\d.,\s]+$/.test(text) ? `Rp ${text}` : text;
}

export function str(value: unknown): string {
  return value === undefined || value === null ? "" : String(value);
}

export function normalizeAssetUrl(rawUrl?: string | null, fallback = DEFAULT_REQUEST_IMAGE): string {
  if (!rawUrl) return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith("../assets/")) {
    return trimmed.replace(/^\.\.\/assets\//, "/assets/");
  }
  if (trimmed.startsWith("assets/")) {
    return `/${trimmed}`;
  }
  return trimmed;
}

/**
 * Supabase Free tier does not include image transformation (`/render/image`),
 * so return the URL as-is; `next/image` handles resizing and AVIF/WebP.
 */
export function thumbnailUrl(url: string): string {
  return url;
}

export function getStoragePhotoUrl(photoPath?: string | null): string {
  if (!photoPath) return "";
  if (/^(https?:|data:|\/)/i.test(photoPath)) return photoPath;
  const clean = photoPath.replace(/^\/+/, "");
  return `${SUPABASE_URL}/storage/v1/object/public/${PHOTO_BUCKET}/${clean}`;
}

export function extractContactFromRow(row: Record<string, unknown>): Record<string, string> {
  const rel = row?.listing_contacts;
  if (Array.isArray(rel)) {
    return (rel[0]?.contact as Record<string, string>) || {};
  }
  if (rel && typeof rel === "object" && "contact" in rel) {
    return ((rel as { contact?: Record<string, string> }).contact) || {};
  }
  return {};
}

/** Group members stored on an offer; anything malformed is dropped. */
export function readProviders(value: unknown): OfferProvider[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((p) => (p || {}) as Record<string, unknown>)
    .map((p) => ({ name: str(p.name), quantity: str(p.quantity), price: str(p.price) }))
    .filter((p) => p.name);
}

/** A photo the owner uploaded, else the stock photo for the product, else "". */
function formListingImage(photoUrl: string, rawData: Record<string, unknown>): string {
  const preview = str(rawData.photoPreview).trim();
  if (photoUrl) return photoUrl;
  if (preview && !preview.startsWith("data:")) return normalizeAssetUrl(preview, "");
  return productImage(str(rawData.productType));
}

function mapProductToCategory(productType = ""): string {
  const lower = productType.toLowerCase();
  if (lower.includes("telur") || lower.includes("unggas") || lower.includes("susu") || lower.includes("kambing") || lower.includes("sapi")) {
    return "Peternakan";
  }
  if (lower.includes("ikan") || lower.includes("lele") || lower.includes("nila")) {
    return "Perikanan";
  }
  if (lower.includes("olahan") || lower.includes("kerajinan") || lower.includes("keripik")) {
    return "Olahan Pangan";
  }
  if (lower.includes("pisang") || lower.includes("buah") || lower.includes("cengkeh") || lower.includes("kopi") || lower.includes("manggis") || lower.includes("durian") || lower.includes("alpukat")) {
    return "Perkebunan";
  }
  return "Pertanian";
}

function mapFrequencyFilter(freq = ""): string {
  const lower = freq.toLowerCase();
  if (lower.includes("sekali")) return "Sekali";
  if (lower.includes("musim")) return "Musiman";
  return "Rutin";
}

function mapCollaborationType(scheme = ""): string {
  const lower = scheme.toLowerCase();
  if (lower.includes("putus") || lower.includes("sekali") || lower.includes("konsinyasi")) {
    return "Non-Kontrak";
  }
  return "Kontrak";
}

function mapBusinessType(ownerType = ""): string {
  const lower = ownerType.toLowerCase();
  if (lower.includes("kelompok") || lower.includes("gapoktan")) return "Kelompok Tani";
  if (lower.includes("bumdes") || lower.includes("koperasi") || lower.includes("kopdes") || lower.includes("kdmp")) return "BUMDes/Koperasi";
  if (lower.includes("umkm")) return "UMKM";
  if (lower.includes("warga tani")) return "Warga Tani";
  return "Usaha Mandiri";
}

function quantityLabel(quantity: unknown, unit: unknown): string {
  const q = str(quantity);
  if (!q) return "-";
  const n = Number(q);
  const formatted = Number.isFinite(n) ? n.toLocaleString("id-ID") : q;
  return [formatted, str(unit)].filter(Boolean).join(" ");
}

const COVERAGE_LABELS: Record<string, string> = {
  jawa_timur: "Jawa Timur",
  pulau_jawa: "Pulau Jawa",
  nasional: "Nasional",
};

const AVAILABILITY_LABELS: Record<string, string> = {
  stok: "Stok tersedia",
  po: "Pre-Order (PO)",
  musiman: "Musiman",
};

function formatIndonesianDate(isoOrLabel?: unknown): string {
  const s = str(isoOrLabel).trim();
  if (!s) return "-";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
}

function mapDirectorySeedRequest(
  row: Record<string, unknown>,
  rawData: Record<string, unknown>,
  contactObj: Record<string, unknown>,
  photoUrl: string
): DirectoryRequestItem {
  const partner = (rawData.partner as Record<string, unknown>) || {};
  const req = (rawData.request as Record<string, unknown>) || {};
  const contact = ((contactObj.partner as Record<string, unknown>) || contactObj) as Record<string, unknown>;
  const product = str(req.product) || "Komoditas Desa";

  const requested = Number(req.quantity) || 0;
  const fulfilled = Math.min(requested, Math.max(0, Number(rawData.fulfilledQuantity) || 0));
  const percent = requested > 0 ? Math.round((fulfilled / requested) * 100) : 0;

  const specs = [
    req.variety ? `Varietas: ${str(req.variety)}` : "",
    req.quality ? `Kualitas: ${str(req.quality)}` : "",
    req.packaging ? `Kemasan: ${str(req.packaging)}` : "",
    requested > 0
      ? `Terpenuhi: ${quantityLabel(fulfilled, req.unit)} dari ${quantityLabel(requested, req.unit)} (${percent}%)`
      : "",
  ].filter(Boolean);

  const terms = [
    partner.type ? `Jenis mitra: ${str(partner.type)}` : "",
    partner.address ? `Alamat mitra: ${str(partner.address)}` : "",
    req.submissionDate ? `Diajukan: ${str(req.submissionDate)}` : "",
  ].filter(Boolean);

  return {
    id: String(row.id),
    title: product,
    company: str(partner.name) || "Mitra Pembeli",
    category: mapProductToCategory(product),
    collaborationType: "Kontrak",
    summary: str(req.note),
    volume: quantityLabel(req.quantity, req.unit),
    priceLabel: requestPriceLabel(req.price ?? req.priceNote),
    submissionDate: str(req.submissionDate) || formatIndonesianDate(row.created_at),
    frequency: "Sesuai jadwal mitra",
    status: str(rawData.status) || "Baru",
    deadline: str(req.requiredDate) || "-",
    deadlineDate: parseIndonesianDate(str(req.requiredDate)),
    image: photoUrl || normalizeAssetUrl(str(rawData.image), DEFAULT_REQUEST_IMAGE),
    location: str(req.deliveryLocation) || str(partner.address) || "Jawa Timur",
    requestedQuantity: requested,
    fulfilledQuantity: fulfilled,
    unit: str(req.unit) || "kg",
    partnerAddress: str(partner.address) || str(req.deliveryLocation) || "-",
    specs: specs.length > 0 ? specs : ["Mutu sesuai standar pasar"],
    terms: terms.length > 0 ? terms : ["Skema kerja sama sesuai kesepakatan"],
    contact: {
      pic: str(contact.pic),
      role: str(contact.position) || "Penanggung Jawab",
      phone: str(contact.phone) || str(contact.whatsapp),
      whatsapp: str(contact.whatsapp) || str(contact.phone),
      email: str(contact.email),
      availability: contact.phone ? `Telepon kantor: ${str(contact.phone)}` : "Senin - Jumat, 08.00 - 16.00 WIB",
    },
  };
}

function mapDirectorySeedOffer(
  row: Record<string, unknown>,
  rawData: Record<string, unknown>,
  contactObj: Record<string, unknown>,
  photoUrl: string
): DirectoryOfferItem {
  const availabilityKey = str(rawData.availability) || "stok";
  const statusStr = str(rawData.status) || "Aktif";
  const finished = /selesai/i.test(statusStr);
  const rawFarmers = Array.isArray(rawData.farmers)
    ? (rawData.farmers as Record<string, unknown>[])
    : [];
  const farmerPhones = Array.isArray(contactObj.farmerPhones)
    ? (contactObj.farmerPhones as unknown[]).map(str)
    : [];

  const farmers: DirectoryOfferFarmer[] = rawFarmers.map((f, idx) => ({
    name: str(f.name) || "Nama belum dicantumkan",
    quantity: str(f.quantity),
    unit: str(f.unit) || str(rawData.unit),
    price: str(f.price),
    phone: farmerPhones[idx] || str(f.phone) || "",
  }));

  const specs = [
    rawData.priceLabel ? `Kisaran harga: ${str(rawData.priceLabel)}` : "",
    rawData.note ? str(rawData.note) : "",
    ...rawFarmers.map(
      (f) =>
        `${str(f.name)}: ${quantityLabel(f.quantity, f.unit)}${f.price ? ` @ ${str(f.price)}` : ""}`
    ),
  ].filter(Boolean);

  const terms = [
    `Jangkauan: ${COVERAGE_LABELS[str(rawData.coverage)] || "Jawa Timur"}`,
    rawData.offerDate ? `Ditawarkan: ${str(rawData.offerDate)}` : "",
  ].filter(Boolean);

  const rawImage = str(rawData.image).trim();
  const resolvedImage =
    photoUrl || (rawImage ? normalizeAssetUrl(rawImage, DEFAULT_OFFER_IMAGE) : "");

  return {
    id: String(row.id),
    title: str(rawData.product) || "Penawaran Komoditas Desa",
    business: str(rawData.business) || "Pelaku Usaha Desa Jarak",
    category: str(rawData.category) || "Komoditas",
    businessType: mapBusinessType(str(rawData.providerType)),
    providerType: str(rawData.providerType) || "kelompok_tani",
    summary: str(rawData.description),
    note: str(rawData.note) || str(rawData.description) || "Belum ada catatan tambahan.",
    capacity: quantityLabel(rawData.quantity, rawData.unit),
    priceLabel: str(rawData.priceLabel) || "Harga belum dicantumkan",
    harvestPeriod: `${AVAILABILITY_LABELS[availabilityKey] || "Stok tersedia"} · ${
      str(rawData.estimatedAvailability) || "Sesuai kesepakatan"
    }`,
    estimatedAvailability: str(rawData.estimatedAvailability) || "Sesuai kesepakatan",
    alwaysAvailable: Boolean(rawData.alwaysAvailable),
    availabilityKey,
    availability: finished ? "Selesai" : AVAILABILITY_LABELS[availabilityKey] || "Stok tersedia",
    offerDate: str(rawData.offerDate) || formatIndonesianDate(row.created_at),
    coverageKey: str(rawData.coverage) || "jawa_timur",
    status: finished ? "Selesai" : "Aktif",
    image: resolvedImage,
    location: str(rawData.location) || "Desa Jarak",
    farmers,
    specs: specs.length > 0 ? specs : ["Mutu sesuai standar pasar"],
    terms,
    contact: {
      pic: str(contactObj.pic),
      role: "",
      phone: str(contactObj.phone),
      email: str(contactObj.email),
      responseTime: farmerPhones.filter(Boolean).length
        ? `Kontak petani: ${farmerPhones.filter(Boolean).join(", ")}`
        : "Aktif melalui WhatsApp / Telepon",
    },
  };
}

/** Owner of a listing row, or null for seeded rows (nobody to chat with). */
function rowOwnerId(row: Record<string, unknown>): string | null {
  return typeof row.owner_id === "string" && row.owner_id ? row.owner_id : null;
}

export function mapRowToDirectoryRequest(row: Record<string, unknown>): DirectoryRequestItem {
  return { ...mapRequestRow(row), ownerId: rowOwnerId(row) };
}

function mapRequestRow(row: Record<string, unknown>): DirectoryRequestItem {
  const rawData = (row.data as Record<string, unknown>) || {};
  const contactObj = extractContactFromRow(row);
  const photoUrl = row.photo_path ? getStoragePhotoUrl(String(row.photo_path)) : "";

  if (row.format === "directory") {
    return mapDirectorySeedRequest(row, rawData, contactObj, photoUrl);
  }

  const productType = String(rawData.productType || "Komoditas Desa");
  const variety = String(rawData.variety || "");
  const quantity = String(rawData.quantity || "");
  const unit = String(rawData.unit || "kg");
  const grade = String(rawData.grade || "Sortir Standar Pasar");
  const priceNote = String(rawData.priceNote || "");
  const partnershipScheme = String(rawData.partnershipScheme || "Kontrak Pasok Berkala");
  const paymentMethod = String(rawData.paymentMethod || "");
  const deliveryType = String(rawData.deliveryType || "");
  const duration = String(rawData.duration || "");
  const additionalNeeds = String(rawData.additionalNeeds || "");

  const specs = [
    variety ? `Varietas / spesifikasi: ${variety}` : "",
    grade ? `Standar mutu: ${grade}` : "",
    priceNote ? `Acuan harga: ${priceNote}` : "",
  ].filter(Boolean);

  const terms = [
    partnershipScheme ? `Skema: ${partnershipScheme}` : "",
    paymentMethod ? `Pembayaran: ${paymentMethod}` : "",
    deliveryType ? `Penyerahan: ${deliveryType}` : "",
    duration ? `Durasi: ${duration}` : "",
    additionalNeeds ? `Catatan: ${additionalNeeds}` : "",
  ].filter(Boolean);

  const reqNum = Number(quantity) || 0;

  return {
    id: String(row.id),
    title: variety || productType,
    company: String(rawData.ownerName || "Mitra Pembeli"),
    category: mapProductToCategory(productType),
    collaborationType: mapCollaborationType(partnershipScheme),
    summary: String(rawData.description || additionalNeeds || `Membutuhkan pasokan ${productType} (${variety || grade}).`),
    volume: quantity ? quantityLabel(quantity, unit) : "-",
    priceLabel: requestPriceLabel(priceNote),
    submissionDate: formatIndonesianDate(row.created_at),
    frequency: mapFrequencyFilter(String(rawData.frequency || "")),
    status: "Baru",
    deadline: String(rawData.neededDate || "Fleksibel"),
    deadlineDate: parseIndonesianDate(String(rawData.neededDate || "")),
    image: formListingImage(photoUrl, rawData) || DEFAULT_REQUEST_IMAGE,
    location: String(rawData.location || "Kediri"),
    requestedQuantity: reqNum,
    fulfilledQuantity: 0,
    unit,
    partnerAddress: String(rawData.location || "Kediri"),
    specs: specs.length > 0 ? specs : ["Mutu sesuai standar pasar"],
    terms: terms.length > 0 ? terms : ["Skema kerja sama sesuai kesepakatan"],
    contact: {
      pic: String(contactObj.contactName || contactObj.pic || ""),
      role: String(contactObj.position || contactObj.role || "Penanggung Jawab"),
      phone: String(contactObj.phone || ""),
      whatsapp: String(contactObj.phone || ""),
      email: String(contactObj.email || ""),
      availability: "Jam kerja operasional",
    },
  };
}

export function mapRowToDirectoryOffer(row: Record<string, unknown>): DirectoryOfferItem {
  return { ...mapOfferRow(row), ownerId: rowOwnerId(row) };
}

function mapOfferRow(row: Record<string, unknown>): DirectoryOfferItem {
  const rawData = (row.data as Record<string, unknown>) || {};
  const contactObj = extractContactFromRow(row);
  const photoUrl = row.photo_path ? getStoragePhotoUrl(String(row.photo_path)) : "";

  if (row.format === "directory") {
    return mapDirectorySeedOffer(row, rawData, contactObj, photoUrl);
  }

  const productType = String(rawData.productType || "Komoditas Desa");
  const variety = String(rawData.variety || "");
  const quantity = String(rawData.quantity || "");
  const unit = String(rawData.unit || "kg");
  const grade = String(rawData.grade || "Sortir Standar Pasar");
  const priceNote = String(rawData.priceNote || "");
  const partnershipScheme = String(rawData.partnershipScheme || "Kontrak Pasok Berkala");
  const paymentMethod = String(rawData.paymentMethod || "");
  const deliveryType = String(rawData.deliveryType || "");
  const duration = String(rawData.duration || "");
  const additionalNeeds = String(rawData.additionalNeeds || "");

  const specs = [
    variety ? `Varietas / bentuk produk: ${variety}` : "",
    grade ? `Kualitas sortir: ${grade}` : "",
    rawData.packaging ? `Kemasan: ${str(rawData.packaging)}` : "",
    priceNote ? `Acuan harga: ${priceNote}` : "",
  ].filter(Boolean);

  const terms = [
    partnershipScheme ? `Skema: ${partnershipScheme}` : "",
    paymentMethod ? `Pembayaran: ${paymentMethod}` : "",
    deliveryType ? `Penyerahan: ${deliveryType}` : "",
    duration ? `Komitmen pasok: ${duration}` : "",
    additionalNeeds ? `Catatan: ${additionalNeeds}` : "",
  ].filter(Boolean);

  return {
    id: String(row.id),
    title: variety || productType,
    business: String(rawData.ownerName || "Pelaku Usaha Desa Jarak"),
    category: mapProductToCategory(productType),
    businessType: mapBusinessType(String(rawData.ownerType || "")),
    providerType: String(rawData.ownerType || "usaha"),
    summary: String(rawData.description || `Pasokan ${productType} dari Desa Jarak.`),
    note: String(rawData.description || additionalNeeds || "Belum ada catatan tambahan."),
    capacity: quantity ? quantityLabel(quantity, unit) : "-",
    priceLabel: priceNote || "Sesuai kesepakatan",
    harvestPeriod: String(rawData.neededDate || rawData.frequency || "Tersedia berkala"),
    estimatedAvailability: String(rawData.neededDate || "Sesuai ketersediaan"),
    alwaysAvailable: false,
    availabilityKey: "stok",
    availability: "Tersedia",
    offerDate: formatIndonesianDate(row.created_at),
    coverageKey: "jawa_timur",
    status: "Aktif",
    image: formListingImage(photoUrl, rawData),
    location: String(rawData.location || "Desa Jarak, Plosoklaten"),
    farmers: readProviders(rawData.providers).map((p) => ({
      name: p.name,
      quantity: formatNumber(parseDecimal(p.quantity) ?? 0, 6),
      unit,
      price: `${formatRupiah(parseDecimal(p.price))}/${unit}`,
    })),
    specs: specs.length > 0 ? specs : ["Mutu sesuai standar pasar"],
    terms: terms.length > 0 ? terms : ["Siap bekerja sama dengan mitra"],
    contact: {
      pic: String(contactObj.contactName || contactObj.pic || ""),
      role: String(contactObj.position || contactObj.role || ""),
      phone: String(contactObj.phone || ""),
      email: String(contactObj.email || ""),
      responseTime: "Aktif melalui WhatsApp / Telepon",
    },
  };
}

/** True when the viewer has been given this listing's contact. */
export function hasContact(contact: { pic: string; phone: string; email: string }): boolean {
  return Boolean(contact.pic || contact.phone || contact.email);
}

export function normalizeRequestStatus(status = ""): string {
  const value = status.toLowerCase();
  if (value.includes("terbuka") || value.includes("baru")) return "Baru";
  if (value.includes("seleksi") || value.includes("proses")) {
    return "Dalam Proses";
  }
  if (value.includes("tutup") || value.includes("selesai")) return "Selesai";
  return status || "Baru";
}

/** A request whose "Tanggal Dibutuhkan" has passed no longer takes offers. */
export function isPastDeadline(item: DirectoryRequestItem): boolean {
  return Boolean(item.deadlineDate) && item.deadlineDate! < todayWIB();
}

/** Status used by the filters: past-deadline requests count as finished. */
export function requestStatusBucket(item: DirectoryRequestItem): string {
  return isPastDeadline(item) ? "Selesai" : normalizeRequestStatus(item.status);
}

export function getRequestStatusClass(status = ""): string {
  const norm = normalizeRequestStatus(status);
  if (norm === "Baru") return "status-baru";
  if (norm === "Dalam Proses") return "status-proses";
  return "status-selesai";
}

export function getRequestLocationGroup(location = ""): "jatim" | "luar_jatim" {
  const value = location.toLowerCase();
  const jatimAreas = [
    "jawa timur",
    "jatim",
    "kediri",
    "surabaya",
    "malang",
    "blitar",
    "tulungagung",
    "nganjuk",
    "jombang",
    "madiun",
    "gresik",
    "sidoarjo",
    "mojokerto",
    "pasuruan",
    "probolinggo",
    "banyuwangi",
    "jember",
    "lamongan",
    "tuban",
    "bojonegoro",
    "pare",
    "plosoklaten",
    "jarak",
  ];
  return jatimAreas.some((area) => value.includes(area))
    ? "jatim"
    : "luar_jatim";
}

export function normalizeOfferAvailabilityKey(item: DirectoryOfferItem): string {
  if (
    item.availabilityKey === "stok" ||
    item.availabilityKey === "po" ||
    item.availabilityKey === "musiman"
  ) {
    return item.availabilityKey;
  }
  const val = `${item.availability} ${item.harvestPeriod}`.toLowerCase();
  if (val.includes("po") || val.includes("pre-order") || val.includes("pesan")) {
    return "po";
  }
  if (val.includes("musim")) {
    return "musiman";
  }
  return "stok";
}

export function normalizeOfferAvailabilityLabel(item: DirectoryOfferItem): string {
  const key = normalizeOfferAvailabilityKey(item);
  if (key === "po") return "Pre-Order (PO)";
  if (key === "musiman") return "Musiman";
  return "Tersedia";
}

export function normalizeOfferStatus(item: DirectoryOfferItem): "Aktif" | "Selesai" {
  const val = `${item.status || ""} ${item.availability || ""}`.toLowerCase();
  if (val.includes("habis") || val.includes("tutup") || val.includes("selesai")) {
    return "Selesai";
  }
  return "Aktif";
}

export function getOfferEstimatedAvailabilityLabel(item: DirectoryOfferItem): string {
  const statusText = normalizeOfferStatus(item);
  if (statusText === "Selesai") return "-";
  const key = normalizeOfferAvailabilityKey(item);
  if (key === "stok") {
    return item.alwaysAvailable
      ? "Selalu tersedia"
      : item.estimatedAvailability || "Sesuai ketersediaan";
  }
  if (key === "musiman") {
    return item.estimatedAvailability || "Menunggu jadwal panen";
  }
  if (key === "po") {
    return item.estimatedAvailability || "Sesuai kesepakatan";
  }
  return item.estimatedAvailability || "Belum ditentukan";
}

export function getOfferCoverageKey(item: DirectoryOfferItem): string {
  if (
    item.coverageKey === "jawa_timur" ||
    item.coverageKey === "pulau_jawa" ||
    item.coverageKey === "nasional"
  ) {
    return item.coverageKey;
  }
  const text = `${item.terms.join(" ")} ${item.summary}`.toLowerCase();
  if (text.includes("nasional") || text.includes("seluruh indonesia")) {
    return "nasional";
  }
  if (
    text.includes("pulau jawa") ||
    text.includes("jakarta") ||
    text.includes("jawa tengah") ||
    text.includes("jawa barat")
  ) {
    return "pulau_jawa";
  }
  return "jawa_timur";
}
