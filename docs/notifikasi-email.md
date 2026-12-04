# Notifikasi email transaksi

Email dikirim lewat **Resend** dari `notifikasi@mail.desajarak.my.id`. Domain `mail.desajarak.my.id` sudah terverifikasi di Resend (region Tokyo). Record DNS-nya ada di Vercel: DKIM, SPF (MX dan TXT di `send.mail`), CNAME `rsend.mail`, dan DMARC di `_dmarc`.

## Alur

```
Transaksi di browser (RPC atau insert, sama seperti sekarang)
  │
  ▼  trigger di database
private.notification_outbox  (1 baris per email, kunci unik per kejadian)
  │
  ▼  pg_net setelah commit, dan pg_cron tiap 5 menit untuk percobaan ulang
Edge Function send-email
  │  mengambil baris yang jatuh tempo, mencari email penerima di auth.users
  ▼
Resend (template dikirim berdasarkan alias) → inbox penerima
```

Alamat email penerima tidak pernah dikirim ke browser. Kegagalan pengiriman email tidak membatalkan transaksi. Error 429 dan 5xx dicoba ulang setelah 2, 4, 8, lalu 16 menit, maksimal 5 kali. Error lain langsung dicatat sebagai `failed`.

| Kejadian | Penerima | Template Resend (alias) |
|---|---|---|
| Nyatakan Minat pada penawaran | Pemilik penawaran | `minat-penawaran` |
| Nyatakan Minat pada permintaan | Pemilik permintaan | `minat-permintaan` |
| Penawaran dikirim ke permintaan | Pemilik permintaan | `penawaran-masuk` |
| Penawaran diterima | Pemilik penawaran | `penawaran-diterima` |
| Penawaran ditolak | Pemilik penawaran | `penawaran-ditolak` |
| Pesan chat belum dibaca lebih dari 10 menit | Lawan bicara di chat | `pesan-baru` |

### Email pesan chat

Email chat tidak dipicu langsung oleh setiap pesan. Job `pg_cron` bernama `chat-unread-emails` berjalan tiap 5 menit dan memanggil `private.enqueue_chat_emails()` (migrasi `20261204153954_chat_email_notifications.sql`, diterapkan 4 Des 2026). Aturannya:

- Email dikirim kalau pesan tertua yang belum dibaca sudah lebih dari **10 menit**. Jadi dalam praktiknya email tiba 10–15 menit setelah pesan masuk.
- **Satu email untuk satu rangkaian pesan yang belum dibaca.** Kalau penerima membuka chat lalu ada pesan baru lagi, itu dihitung rangkaian baru.
- Paling banyak **1 email per percakapan per jam** untuk penerima yang sama.
- Pesan yang lebih lama dari 3 hari diabaikan.
- Pengaturan berhenti berlangganan juga berlaku untuk email chat.

Isi emailnya: nama pengirim, judul listing, jumlah pesan yang belum dibaca, potongan pesan terakhir (maksimal 140 karakter), dan tombol **Balas Pesan** ke `/pesan/<id>`.

Isi dan desain email diubah di **Resend → Templates**, lalu klik **Publish**. Kode tidak perlu diubah selama nama variabel tetap sama.

Setiap email memuat tautan **Berhenti menerima notifikasi** ke `/berhenti-notifikasi?token=…`. Pengguna yang sudah login juga bisa memanggil RPC `set_email_notifications(boolean)`. Tombol pengaturannya di dasbor belum dibuat.

## Langkah pemasangan (sekali saja)

1. **API key khusus kirim.** Di Resend → API Keys, buat key dengan izin *Sending access* yang dibatasi ke domain `mail.desajarak.my.id`. Key yang sama juga dipakai untuk SMTP Supabase Auth di langkah 5.
2. **Secret Edge Function.** Di Supabase → Edge Functions → Secrets, isi:
   - `RESEND_API_KEY`: key dari langkah 1.
   - `EMAIL_WORKER_SECRET`: string acak panjang, misalnya hasil `openssl rand -hex 32`.
   - `SITE_URL`: `https://desajarak.my.id` (opsional, ini nilai bawaan).
3. **Deploy function** (sudah dilakukan 4 Des 2026, versi 1): `supabase functions deploy send-email`. `verify_jwt` sudah dimatikan di `supabase/config.toml` karena pemanggilnya pg_net, bukan pengguna.
4. **Jalankan migrasi** `20261204143558_email_notifications.sql` (sudah diterapkan 4 Des 2026). Migrasi ini juga menyalakan ekstensi `pg_net` dan `pg_cron`. Sampai langkah 6 selesai, email hanya menumpuk di outbox dengan status `pending`. Tidak ada yang terkirim dan tidak ada yang hilang.
5. **SMTP Supabase Auth** (email daftar dan reset kata sandi, sudah diisi 4 Des 2026): Authentication → SMTP Settings. Host `smtp.resend.com`, port `465`, username `resend`, password diisi key dari langkah 1, pengirim `notifikasi@mail.desajarak.my.id`. Setelah itu nyalakan lagi **Confirm email**.
6. **Vault**, di SQL Editor. Langkah ini yang mulai mengirim email:
   ```sql
   select vault.create_secret('https://sxhqfrvmdjkpbfoqdnhq.supabase.co/functions/v1/send-email', 'email_worker_url');
   select vault.create_secret('<nilai EMAIL_WORKER_SECRET yang sama>', 'email_worker_secret');
   ```

> **Catatan akun lama.** Akun yang mendaftar saat Confirm email masih mati sudah tercatat "terkonfirmasi" oleh Supabase, walaupun alamatnya bisa saja palsu. Notifikasi ke alamat seperti itu akan memantul (bounce), dan bounce yang banyak merusak reputasi domain yang masih baru. Sebelum langkah 6, periksa daftar pengguna di Authentication → Users dan hapus akun uji coba atau akun dengan alamat yang jelas palsu.

## Memeriksa

```sql
select id, kind, status, attempts, last_error, resend_id, created_at
from private.notification_outbox order by id desc limit 20;
```

`resend_id` bisa dicari di Resend → Emails untuk melihat status pengirimannya (`delivered`, `bounced`, dan seterusnya).
