"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { MessageCircle } from "lucide-react";
import type { UserProfile } from "@/lib/auth";
import { telUrl, whatsAppUrl } from "@/lib/contact";
import { todayWIB } from "@/lib/format";
import {
  getOfferEstimatedAvailabilityLabel,
  getRequestStatusClass,
  hasContact,
  isPastDeadline,
  mapRowToDirectoryOffer,
  mapRowToDirectoryRequest,
  normalizeOfferAvailabilityLabel,
  normalizeOfferStatus,
  normalizeRequestStatus,
  type DirectoryOfferItem,
  type DirectoryRequestItem,
  type InterestDetails,
} from "@/lib/listings-shared";

export type SelectedDirectoryModal =
  | { type: "request"; item: DirectoryRequestItem }
  | { type: "offer"; item: DirectoryOfferItem };

function PhoneLink({ phone, whatsapp }: { phone: string; whatsapp?: boolean }) {
  const href = whatsapp ? whatsAppUrl(phone) : telUrl(phone);
  if (!href) return <>{phone || "-"}</>;
  return (
    <a
      href={href}
      {...(whatsapp ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    >
      {phone}
    </a>
  );
}

/**
 * Shown to a logged-in viewer before the contact is revealed (decision D2):
 * pressing the button records interest, which the owner can see.
 */
function InterestGate({
  ownerLabel,
  busy,
  error,
  onConfirm,
}: {
  ownerLabel: string;
  busy: boolean;
  error: string;
  onConfirm: () => void;
}) {
  return (
    <div className="modal-contact-locked">
      <span className="modal-lock-icon" aria-hidden="true">
        🔒
      </span>
      <div>
        <strong>Kontak terlihat setelah Anda menyatakan minat</strong>
        <p>
          Dengan menekan tombol ini, {ownerLabel} akan melihat nama dan nomor HP
          akun Anda agar bisa saling menghubungi. Anda bisa menyatakan minat pada
          10 listing per hari.
        </p>
        <button
          type="button"
          className="card-button button-offer"
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? "Mencatat minat..." : "Nyatakan Minat & Lihat Kontak"}
        </button>
        {error && (
          <p className="modal-interest-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * "Nyatakan Minat" on an offer: the buyer fills a short form, which the
 * seller reads on their dashboard. The seller's contact shows after sending.
 */
function BuyerInterestForm({
  offer,
  defaultBuyerName,
  busy,
  error,
  onSubmit,
}: {
  offer: DirectoryOfferItem;
  defaultBuyerName: string;
  busy: boolean;
  error: string;
  onSubmit: (details: InterestDetails) => void;
}) {
  const [buyerName, setBuyerName] = useState(defaultBuyerName);
  const [quantity, setQuantity] = useState("");
  const [neededDate, setNeededDate] = useState("");
  const [deliveryLocation, setDeliveryLocation] = useState("");
  const [note, setNote] = useState("");
  const [missing, setMissing] = useState(false);
  const unit = offer.capacity.split(" ").slice(1).join(" ");

  return (
    <form
      className="buyer-interest-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!buyerName.trim() || !quantity.trim()) {
          setMissing(true);
          return;
        }
        setMissing(false);
        onSubmit({ buyerName, quantity, neededDate, deliveryLocation, note });
      }}
    >
      <strong>Form Minat Pembeli</strong>
      <p>
        Isi kebutuhan Anda. Penjual akan melihat isian ini beserta nama dan
        nomor HP akun Anda, lalu kontak penjual muncul di sini.
      </p>

      <label>
        <span>Nama pembeli / instansi *</span>
        <input
          type="text"
          value={buyerName}
          maxLength={200}
          onChange={(e) => setBuyerName(e.target.value)}
          aria-invalid={missing && !buyerName.trim()}
        />
      </label>
      <label>
        <span>Jumlah yang dibutuhkan *</span>
        <input
          type="text"
          inputMode="decimal"
          value={quantity}
          maxLength={100}
          placeholder={unit ? `Contoh: 500 ${unit}` : "Contoh: 500 kg"}
          onChange={(e) => setQuantity(e.target.value)}
          aria-invalid={missing && !quantity.trim()}
        />
      </label>
      <label>
        <span>Kapan dibutuhkan</span>
        <input
          type="date"
          value={neededDate}
          min={todayWIB()}
          onChange={(e) => setNeededDate(e.target.value)}
        />
      </label>
      <label>
        <span>Lokasi pengiriman</span>
        <input
          type="text"
          value={deliveryLocation}
          maxLength={200}
          placeholder="Contoh: Gudang Kediri"
          onChange={(e) => setDeliveryLocation(e.target.value)}
        />
      </label>
      <label>
        <span>Catatan untuk penjual</span>
        <textarea
          rows={3}
          value={note}
          maxLength={500}
          placeholder="Contoh: mutu, kemasan, atau cara bayar yang diinginkan"
          onChange={(e) => setNote(e.target.value)}
        />
      </label>

      {missing && (
        <p className="modal-interest-error" role="alert">
          Isi nama pembeli dan jumlah yang dibutuhkan.
        </p>
      )}
      <button type="submit" className="card-button button-offer" disabled={busy}>
        {busy ? "Mengirim..." : "Kirim Minat"}
      </button>
      {error && (
        <p className="modal-interest-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

interface DirektoriModalProps {
  selectedModal: SelectedDirectoryModal;
  user: UserProfile | null;
  revealedIds: Set<string>;
  onMarkRevealed: (listingId: string) => void;
  onUpdateRequest: (next: DirectoryRequestItem) => void;
  onUpdateOffer: (next: DirectoryOfferItem) => void;
  onAddOfferClick: (requestId?: string) => void;
  onStartChat: (listingId: string) => Promise<void>;
  chatBusyId: string | null;
  chatError: { id: string; message: string } | null;
  onClose: () => void;
}

export function DirektoriModal({
  selectedModal,
  user,
  revealedIds,
  onMarkRevealed,
  onUpdateRequest,
  onUpdateOffer,
  onAddOfferClick,
  onStartChat,
  chatBusyId,
  chatError,
  onClose,
}: DirektoriModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const [interestBusyId, setInterestBusyId] = useState<string | null>(null);
  const [interestError, setInterestError] = useState<{
    id: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    lastFocusRef.current = document.activeElement as HTMLElement | null;
    const dialog = modalRef.current;
    dialog?.querySelector<HTMLElement>(".modal-close")?.focus();

    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      lastFocusRef.current?.focus();
    };
  }, [onClose]);

  function isRevealed(item: {
    id: string;
    contact: { pic: string; phone: string; email: string };
  }) {
    return revealedIds.has(item.id) || hasContact(item.contact);
  }

  function canChat(item: { ownerId?: string | null }) {
    return Boolean(item.ownerId) && item.ownerId !== user?.id;
  }

  function chatErrorFor(itemId: string) {
    return chatError?.id === itemId ? (
      <p className="chat-start-error" role="alert">
        {chatError.message}
      </p>
    ) : null;
  }

  async function handleExpressInterest(
    listingId: string,
    kind: "request" | "offer",
    details?: InterestDetails
  ) {
    setInterestBusyId(listingId);
    setInterestError(null);
    try {
      const [{ expressInterest }, { createClient }] = await Promise.all([
        import("@/lib/listings"),
        import("@/lib/supabase/client"),
      ]);
      await expressInterest(listingId, details);
      const supabase = createClient();
      const { data: row } = await supabase
        .from("listings")
        .select(
          "id, owner_id, kind, status, reference, format, data, photo_path, created_at, listing_contacts(contact)"
        )
        .eq("id", listingId)
        .maybeSingle();
      onMarkRevealed(listingId);
      if (row) {
        const r = row as unknown as Record<string, unknown>;
        if (kind === "request") {
          onUpdateRequest(mapRowToDirectoryRequest(r));
        } else {
          onUpdateOffer(mapRowToDirectoryOffer(r));
        }
      }
    } catch (err) {
      setInterestError({
        id: listingId,
        message: err instanceof Error ? err.message : "Minat gagal dicatat.",
      });
    } finally {
      setInterestBusyId(null);
    }
  }

  function handleBuyerInterestSubmit(offerId: string, details: InterestDetails) {
    return handleExpressInterest(offerId, "offer", details);
  }

  return (
    <div
      id="detailModal"
      className="modal show"
      role="dialog"
      aria-modal="true"
      aria-label={`Detail ${selectedModal.item.title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-content" ref={modalRef}>
        <button
          type="button"
          className="modal-close"
          id="closeModal"
          aria-label="Tutup detail"
          onClick={onClose}
        >
          ×
        </button>

        <div id="modalBody">
          {selectedModal.type === "request" ? (
            (() => {
              const reqItem = selectedModal.item;
              const pastDeadline = isPastDeadline(reqItem);
              const statusText = pastDeadline
                ? "Ditutup"
                : normalizeRequestStatus(reqItem.status);
              const statusClass = pastDeadline
                ? "status-selesai"
                : getRequestStatusClass(reqItem.status);
              const isClosed = pastDeadline || statusText === "Selesai";
              const requestedQuantity = Number(reqItem.requestedQuantity) || 0;
              const fulfilledQuantity = Math.min(
                requestedQuantity,
                Math.max(0, Number(reqItem.fulfilledQuantity) || 0)
              );
              const remainingQuantity = Math.max(
                0,
                requestedQuantity - fulfilledQuantity
              );
              const fulfillmentPercent =
                requestedQuantity > 0
                  ? Math.round((fulfilledQuantity / requestedQuantity) * 100)
                  : 0;
              const remainingLabel =
                requestedQuantity > 0
                  ? `${remainingQuantity.toLocaleString("id-ID")} ${reqItem.unit}`
                  : reqItem.volume;

              return (
                <>
                  <div className="modal-image-wrapper">
                    <Image
                      src={reqItem.image}
                      alt={`Foto ${reqItem.title}`}
                      width={701}
                      height={438}
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      quality={70}
                      unoptimized={reqItem.image.startsWith("data:")}
                      className="modal-image"
                    />
                    <span className={`modal-status ${statusClass}`}>
                      {statusText}
                    </span>
                  </div>

                  <div className="modal-section">
                    <h2>{reqItem.title}</h2>
                    <p className="modal-partner">{reqItem.company}</p>
                  </div>

                  <div className="modal-section">
                    <h4>Detail Permintaan</h4>
                    <div className="modal-info-grid">
                      <div>
                        <small>Jumlah</small>
                        <strong>{reqItem.volume}</strong>
                      </div>
                      <div>
                        <small>Harga yang Diinginkan</small>
                        <strong>{reqItem.priceLabel || "Belum dicantumkan"}</strong>
                      </div>
                      <div>
                        <small>Tanggal Pengajuan</small>
                        <strong>{reqItem.submissionDate}</strong>
                      </div>
                      <div>
                        <small>Tanggal Dibutuhkan</small>
                        <strong>{reqItem.deadline}</strong>
                      </div>
                      <div>
                        <small>Lokasi Pengiriman</small>
                        <strong>{reqItem.location}</strong>
                      </div>
                    </div>

                    <div className="fulfillment-panel">
                      <div className="fulfillment-heading">
                        <h4>Progres Pemenuhan</h4>
                        <strong className="fulfillment-percent">
                          {fulfillmentPercent}%
                        </strong>
                      </div>

                      <div
                        className="fulfillment-track"
                        role="progressbar"
                        aria-label="Persentase pemenuhan permintaan"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={fulfillmentPercent}
                      >
                        <span style={{ width: `${fulfillmentPercent}%` }} />
                      </div>

                      <div className="fulfillment-stats">
                        <span>Sisa kebutuhan</span>
                        <strong>{remainingLabel}</strong>
                      </div>
                    </div>
                  </div>

                  <div className="modal-section">
                    <h4>Informasi Mitra</h4>
                    {user && !isRevealed(reqItem) ? (
                      <InterestGate
                        ownerLabel="pembeli"
                        busy={interestBusyId === reqItem.id}
                        error={
                          interestError?.id === reqItem.id
                            ? interestError.message
                            : ""
                        }
                        onConfirm={() =>
                          void handleExpressInterest(reqItem.id, "request")
                        }
                      />
                    ) : user ? (
                      <div className="modal-contact">
                        <p>
                          <strong>Penanggung jawab:</strong>{" "}
                          {reqItem.contact.pic || "-"} (
                          {reqItem.contact.role || "Penanggung Jawab"})
                        </p>
                        <p>
                          <strong>Alamat:</strong>{" "}
                          {reqItem.partnerAddress || reqItem.location}
                        </p>
                        <p>
                          <strong>Email:</strong> {reqItem.contact.email || "-"}
                        </p>
                        <p>
                          <strong>Telepon:</strong>{" "}
                          <PhoneLink phone={reqItem.contact.phone} />
                        </p>
                        <p>
                          <strong>WhatsApp:</strong>{" "}
                          <PhoneLink
                            phone={
                              reqItem.contact.whatsapp || reqItem.contact.phone
                            }
                            whatsapp
                          />
                        </p>
                      </div>
                    ) : (
                      <div className="modal-contact-locked">
                        <span className="modal-lock-icon" aria-hidden="true">
                          🔒
                        </span>
                        <div>
                          <strong>Informasi kontak dibatasi</strong>
                          <p>
                            Masuk sebagai pelaku usaha desa untuk melihat
                            informasi kontak mitra.
                          </p>
                          <Link href="/masuk?next=/direktori">
                            Masuk ke akun
                          </Link>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="modal-section modal-note-section">
                    <h4>Catatan</h4>
                    <p>{reqItem.summary}</p>
                  </div>

                  <div className="modal-action">
                    {canChat(reqItem) && (
                      <button
                        type="button"
                        className="modal-chat-button"
                        disabled={chatBusyId === reqItem.id}
                        onClick={() => void onStartChat(reqItem.id)}
                      >
                        <MessageCircle size={18} aria-hidden="true" />
                        {user ? "Chat Pembeli" : "Masuk untuk Chat"}
                      </button>
                    )}
                    <button
                      type="button"
                      className={isClosed ? "button-disabled" : "button-offer"}
                      aria-disabled={isClosed ? "true" : "false"}
                      disabled={isClosed}
                      title={
                        isClosed
                          ? pastDeadline
                            ? "Batas waktu permintaan sudah lewat"
                            : "Permintaan mitra sudah terpenuhi"
                          : "Ajukan penawaran untuk permintaan ini"
                      }
                      onClick={() => {
                        if (!isClosed) {
                          const reqId = reqItem.id;
                          onClose();
                          onAddOfferClick(reqId);
                        }
                      }}
                    >
                      Ajukan Penawaran
                    </button>
                  </div>
                  {chatErrorFor(reqItem.id)}
                </>
              );
            })()
          ) : (
            (() => {
              const offerItem = selectedModal.item;
              const statusText = normalizeOfferStatus(offerItem);
              const isActive = statusText === "Aktif";
              const statusClass = isActive ? "status-proses" : "status-selesai";
              const availLabel = normalizeOfferAvailabilityLabel(offerItem);
              const estAvailLabel =
                getOfferEstimatedAvailabilityLabel(offerItem);
              const isFarmerGroup =
                /^kelompok[_ ]tani$/i.test(offerItem.providerType) ||
                offerItem.business.toLowerCase().includes("kelompok tani");

              return (
                <>
                  {offerItem.image ? (
                    <div className="modal-image-wrapper">
                      <Image
                        src={offerItem.image}
                        alt={offerItem.title}
                        width={701}
                        height={438}
                        sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                        quality={70}
                        unoptimized={offerItem.image.startsWith("data:")}
                        className="modal-image"
                      />
                      <span className={`modal-status ${statusClass}`}>
                        {statusText}
                      </span>
                    </div>
                  ) : (
                    <div className="modal-section">
                      <span className={`modal-status ${statusClass}`}>
                        {statusText}
                      </span>
                    </div>
                  )}

                  <div className="modal-section">
                    <h2>{offerItem.title}</h2>
                    <p className="modal-partner">{offerItem.business}</p>
                  </div>

                  <div className="modal-section">
                    <h4>Detail Penawaran</h4>
                    <div className="modal-info-grid">
                      <div>
                        <small>Jumlah</small>
                        <strong>{offerItem.capacity || "-"}</strong>
                      </div>
                      <div>
                        <small>Tanggal Penawaran</small>
                        <strong>
                          {offerItem.offerDate || "Belum dicantumkan"}
                        </strong>
                      </div>
                      <div>
                        <small>Status Ketersediaan</small>
                        <strong>{availLabel}</strong>
                      </div>
                      <div>
                        <small>Estimasi Ketersediaan</small>
                        <strong>{estAvailLabel}</strong>
                      </div>
                    </div>
                  </div>

                  <div className="modal-section">
                    <h4>Informasi Pelaku Usaha</h4>
                    {user && !isRevealed(offerItem) ? (
                      <BuyerInterestForm
                        key={offerItem.id}
                        offer={offerItem}
                        defaultBuyerName={
                          user.businessName || user.fullName || ""
                        }
                        busy={interestBusyId === offerItem.id}
                        error={
                          interestError?.id === offerItem.id
                            ? interestError.message
                            : ""
                        }
                        onSubmit={(details) =>
                          void handleBuyerInterestSubmit(offerItem.id, details)
                        }
                      />
                    ) : user ? (
                      <div className="modal-contact">
                        {revealedIds.has(offerItem.id) && (
                          <p className="buyer-interest-sent" role="status">
                            Minat Anda sudah terkirim ke penjual.
                          </p>
                        )}
                        <p>
                          <strong>Nama penawar:</strong> {offerItem.business}
                        </p>
                        {offerItem.contact.pic && (
                          <p>
                            <strong>Penanggung jawab:</strong>{" "}
                            {offerItem.contact.pic}
                          </p>
                        )}
                        {offerItem.contact.phone && (
                          <p>
                            <strong>Nomor HP:</strong>{" "}
                            <PhoneLink phone={offerItem.contact.phone} />
                          </p>
                        )}
                        {whatsAppUrl(offerItem.contact.phone) && (
                          <p>
                            <a
                              className="button-offer card-button"
                              href={
                                whatsAppUrl(
                                  offerItem.contact.phone,
                                  `Halo ${offerItem.business}, saya tertarik dengan penawaran ${offerItem.title} di Direktori Desa Jarak.`
                                )!
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Hubungi lewat WhatsApp
                            </a>
                          </p>
                        )}

                        {isFarmerGroup && (
                          <>
                            <h4>Anggota yang Menyediakan</h4>
                            <div className="modal-farmer-list">
                              {offerItem.farmers.length > 0 ? (
                                offerItem.farmers.map((farmer, idx) => (
                                  <div key={idx} className="modal-farmer-item">
                                    <strong>{farmer.name}</strong>
                                    {farmer.phone && (
                                      <span>
                                        <PhoneLink phone={farmer.phone} />
                                      </span>
                                    )}
                                    {farmer.quantity && (
                                      <small>
                                        Pasokan:{" "}
                                        {`${farmer.quantity} ${farmer.unit}`.trim()}
                                      </small>
                                    )}
                                    {farmer.price && (
                                      <small>Harga: {farmer.price}</small>
                                    )}
                                  </div>
                                ))
                              ) : (
                                <p>Daftar anggota belum dicantumkan.</p>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    ) : (
                      <div className="modal-contact-locked">
                        <span className="modal-lock-icon" aria-hidden="true">
                          🔒
                        </span>
                        <div>
                          <strong>Informasi kontak dibatasi</strong>
                          <p>
                            Masuk ke akun untuk melihat informasi penawar dan
                            menghubungi secara langsung.
                          </p>
                          <Link href="/masuk?next=/direktori">
                            Masuk ke akun
                          </Link>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="modal-section modal-note-section">
                    <h4>Catatan Penawaran</h4>
                    <p>
                      {offerItem.note ||
                        offerItem.summary ||
                        "Belum ada catatan tambahan."}
                    </p>
                  </div>

                  {canChat(offerItem) && (
                    <div className="modal-action">
                      <button
                        type="button"
                        className="modal-chat-button"
                        disabled={chatBusyId === offerItem.id}
                        onClick={() => void onStartChat(offerItem.id)}
                      >
                        <MessageCircle size={18} aria-hidden="true" />
                        {user ? "Chat Penjual" : "Masuk untuk Chat"}
                      </button>
                    </div>
                  )}
                  {chatErrorFor(offerItem.id)}
                </>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
}
