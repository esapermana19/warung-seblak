# PRD & Implementation Plan — Project 1: Web Pelanggan & Backend Apps Script (v1.1)
**Tech Stack:** HTML5, CSS3, Vanilla JavaScript (Murni) + Google Apps Script (`Code.gs`) + Google Sheets + FCM HTTP v1  
**Acuan Kontrak:** Wajib membaca dan mematuhi `SHARED_API_CONTRACT.md`.

---

## 1. Tujuan Project 1

Menyediakan **Web Pemesanan Pelanggan** yang ringan, bersih (bebas AI slop), dan mengirim pesanan **langsung ke sistem (Google Sheets)** sekaligus memicu **Push Notification instan (FCM)** ke Aplikasi Android Admin — tanpa mewajibkan redirect ke WhatsApp.

---

## 2. Struktur Folder Project 1 (`warung-seblak-web`)

```text
warung-seblak-web/
├── backend/
│   └── Code.gs              # Script backend (API + Upload Drive + FCM HTTP v1)
├── docs/
│   ├── SHARED_API_CONTRACT.md
│   └── WEB_PROJECT_PRD_PLAN.md
├── img/                     # Aset foto menu awal
├── index.html               # Halaman utama pemesanan pelanggan
└── qr.html                  # Generator QR Code meja/kasir
```

---

## 3. Spesifikasi Fungsional Web Pelanggan (`index.html`)

### 3.1. Prinsip UI/UX (Sederhana, Bersih, Tanpa AI Slop)
* Latar `#ffffff`, teks `#333333`, satu warna aksen `#ab0e0e`, border tipis `#eeeeee`.
* **Tanpa** shadow berat, **tanpa** gradasi, **tanpa** emoji di tombol/judul/notifikasi.
* Grid 2 kolom responsif (`max-width: 480px` terpusat di desktop).

### 3.2. Pengambilan Data & Cache (`getPublicConfig`)
* Cek `localStorage` (`warung_menu_cache`) saat halaman dibuka agar menu tampil instan, lalu perbarui di latar belakang lewat `GET ?action=getPublicConfig`.
* Item berstatus `habis` tampil redup dengan label `"Habis"` dan tombol dinonaktifkan.

### 3.3. Modal Checkout (Direct Order — Tanpa Redirect WA Wajib)
1. **Nama Pemesan** (wajib).
2. **Tipe Pesanan:** `Dine-in`, `Takeaway`, `Delivery` (wajib).
3. **Level Pedas** (`Lv 0`, `Lv 1/2`, `Lv 1`–`Lv 5`) & **Pilihan Kuah** (`Asin Gurih`, `Manis Gurih`) — otomatis disembunyikan dan diisi `"-"` jika keranjang hanya berisi `minuman`.
4. **Catatan / Alamat** (wajib jika `Delivery`, opsional untuk lainnya).
5. **Rincian Biaya:**
   * List item & **Subtotal Produk**.
   * Jika `Delivery`, tampilkan baris rincian datar: `Estimasi Ongkir` | `Rp 2.000 – Rp 5.000 (sesuai jarak)`.
6. **Tombol Utama:** `"Kirim Pesanan"` (bukan *"Kirim ke WhatsApp"*).

### 3.4. Alur Konfirmasi Pesanan Berhasil (In-Page Success State)
Setelah `POST createOrder` berhasil:
1. Kosongkan `cart` dan tutup form checkout, lalu tampilkan **Panel/Modal Pesanan Diterima**:
   * Nomor Pesanan: **`#TRX-20261203-001`**
   * Status saat ini: **`Menunggu`** (dengan tombol **"Cek Status Pesanan"** yang memanggil `GET ?action=getOrderStatus&trx_id=...` agar pelanggan bisa memantau apakah pesanannya sudah `Diproses` / `Selesai`).
   * Ringkasan pesanan & total.
   * Tombol sekunder opsional (outline): **"Hubungi Warung via WhatsApp"** (mengarah ke `wa.me/<wa_number>?text=Halo, saya mau konfirmasi pesanan #TRX-...`) — hanya jika pelanggan perlu chat manual.
   * Tombol **"Pesan Lagi"** untuk kembali ke daftar menu.
2. Simpan `last_trx_id` di `localStorage` agar jika pelanggan tidak sengaja me-refresh halaman, mereka masih bisa melihat status pesanan terakhirnya.

---

## 4. Spesifikasi Backend (`backend/Code.gs`)

### Penambahan Fitur FCM HTTP v1 di `Code.gs`
1. Simpan 3 credential Firebase Service Account di **Project Settings → Script Properties** Google Apps Script:
   * `FCM_PROJECT_ID`
   * `FCM_CLIENT_EMAIL`
   * `FCM_PRIVATE_KEY` (pastikan `\n` ditangani dengan `.replace(/\\n/g, '\n')`)
2. Buat fungsi `getFcmAccessToken(clientEmail, privateKey)` murni di `Code.gs` tanpa library eksternal:
   * Buat JWT Header (`{"alg":"RS256","typ":"JWT"}`) dan Claim Set (`scope: "https://www.googleapis.com/auth/firebase.messaging"`, `aud: "https://oauth2.googleapis.com/token"`).
   * Tandatangani dengan `Utilities.computeRsaSha256Signature(...)`.
   * Tukar ke `https://oauth2.googleapis.com/token` dengan `UrlFetchApp.fetch` untuk mendapat `access_token`.
3. Buat fungsi `sendFcmOrderNotification(trxData)`:
   * Jika Script Properties FCM belum lengkap, langsung `return` tanpa error.
   * Panggil `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send` dengan payload `data` (format sesuai `SHARED_API_CONTRACT.md` bagian 5).
   * Bungkus dalam `try { ... } catch (err) { Logger.log(err); }` agar kegagalan FCM tidak menggagalkan penyimpanan order ke Google Sheets.
4. Di `doGet`: tambahkan `action=getOrderStatus` untuk cek status berdasarkan `trx_id`.
