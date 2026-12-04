import Image from "next/image";
import Link from "next/link";
import { AuthCtaLink } from "@/components/auth-cta-link";
import { Navbar } from "@/components/navbar";

export default function HomePage() {
  return (
    <>
      <Navbar />
      <main>
        <section className="hero hero-video">
          <Image
            src="/assets/Images/Gambar Padi Beras Desa Jarak.jpg"
            alt=""
            fill
            sizes="100vw"
            preload
            quality={75}
            className="hero-video-bg"
          />

          <div className="hero-overlay"></div>

          <p className="hero-label">SELAMAT DATANG DI</p>

          <h1>JARAK CONNECT</h1>

          <p className="hero-description">
            Jual hasil Desa Jarak, atau cari pemasok dari desa. Gratis.
          </p>

          <Link href="/direktori" className="button">
            Jelajahi Direktori Usaha
          </Link>
        </section>

        <section className="home-paths" aria-label="Apa yang bisa Anda lakukan">
          <AuthCtaLink
            className="home-path"
            defaultHref="/daftar"
            defaultLabel="Daftar sebagai Pelaku Usaha →"
            signedInHref={{
              mitra: "/direktori",
              usaha: "/usaha/penawaran/baru",
              bumdes: "/usaha/penawaran/baru",
            }}
            signedInLabel="Buat penawaran →"
            labelClassName="home-path-cta"
            prefix={
              <>
                <span className="home-path-icon" aria-hidden="true">🌾</span>
                <h2>Jual hasil desa Anda</h2>
                <p>
                  Untuk petani, kelompok tani, UMKM, dan BUMDes. Tawarkan hasil
                  panen dan olahan ke pembeli dari luar desa.
                </p>
              </>
            }
          />
          <Link className="home-path" href="/direktori">
            <span className="home-path-icon" aria-hidden="true">🔎</span>
            <h2>Cari hasil desa</h2>
            <p>
              Untuk pembeli, toko, dan pengolah. Lihat barang yang tersedia,
              atau tulis kebutuhan Anda agar penjual mengirim penawaran.
            </p>
            <span className="home-path-cta">Buka Direktori →</span>
          </Link>
          <p className="home-steps-link">
            Baru di sini? <Link href="/cara-kerja">Baca cara kerjanya (2 menit)</Link>
          </p>
        </section>
      </main>
    </>
  );
}
