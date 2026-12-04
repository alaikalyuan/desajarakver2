"use client";

import { use, useState } from "react";
import Link from "next/link";
import { Navbar } from "@/components/navbar";
import { createClient } from "@/lib/supabase/client";
import "../masuk/login.css";

const TOKEN_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Status = "idle" | "saving" | "done" | "error";

// Opened from the link at the bottom of every notification email. Nothing
// happens on page load: mail scanners open links, and must not unsubscribe
// anyone. The person confirms with the button.
export default function BerhentiNotifikasiPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const raw = use(searchParams).token;
  const token = typeof raw === "string" && TOKEN_PATTERN.test(raw) ? raw : "";
  const [status, setStatus] = useState<Status>("idle");

  async function handleConfirm() {
    setStatus("saving");
    const supabase = createClient();
    const { data, error } = await supabase.rpc("unsubscribe_email", { p_token: token });
    setStatus(!error && data === true ? "done" : "error");
  }

  let message: string;
  if (!token) {
    message = "Tautan ini tidak lengkap. Buka lagi tautan dari email notifikasi Anda.";
  } else if (status === "done") {
    message =
      "Anda tidak akan menerima email notifikasi lagi. Minat dan penawaran baru tetap muncul di dasbor Anda.";
  } else if (status === "error") {
    message = "Permintaan belum dapat diproses. Tautan mungkin sudah tidak berlaku. Coba lagi nanti.";
  } else {
    message =
      "Anda akan berhenti menerima email saat ada yang menyatakan minat, mengirim penawaran, atau menanggapi penawaran Anda.";
  }

  return (
    <>
      <Navbar />
      <main className="login-page">
        <div className="login-container single-column">
          <section className="login-form-section">
            <div className="form-wrapper">
              <div className="form-heading">
                <h1>Berhenti Menerima Notifikasi</h1>
                <p role="status">{message}</p>
              </div>

              {token && status !== "done" && (
                <button
                  type="button"
                  className="login-button"
                  onClick={handleConfirm}
                  disabled={status === "saving"}
                >
                  {status === "saving" ? "Memproses..." : "Berhenti Menerima Email"}
                </button>
              )}

              <p className="register-text">
                <Link href="/">Kembali ke beranda</Link>
              </p>
            </div>
          </section>
        </div>
      </main>
    </>
  );
}
