# Shared System & API Contract (SSOT)
## Sistem Pemesanan & Manajemen Warung Seblak (v1.1 — Direct Order + FCM Push)

> **Penting untuk AI Agent:** Sistem ini terdiri dari **2 project terpisah** (Project 1: Web Pelanggan HTML/CSS/JS + Backend `Code.gs`, dan Project 2: Aplikasi Android Admin Kotlin Native).  
> File ini adalah **Single Source of Truth (SSOT)**. Kedua project wajib mengikuti nama field, tipe data, nilai enum, dan kontrak endpoint di bawah ini secara persis agar saling sinkron.

---

## 1. Arsitektur Lintas Project

```text
[Project 1: Web Pelanggan]                     [Project 2: Android Admin (Kotlin)]
  (HTML + CSS + JS Murni)                                (Kotlin Native)
            │                                                   ▲
            │  GET (getPublicConfig / getOrderStatus)           │ FCM Push Notification
            │  POST (createOrder)                               │ (Topic: warung_orders)
            ▼                                                   │
      ┌─────────────────────────────────────────────────────────┴────┐
      │     Google Apps Script (Code.gs) — Deployed as Web App       │
      │     (Simpan ke Sheets + Kirim FCM HTTP v1 saat order masuk)  │
      └──────────────────────────────┬───────────────────────────────┘
                                     │
            ┌────────────────────────┴────────────────────────┐
            ▼                                                 ▼
  [Google Sheets: DB_WarungSeblak]                  [Google Drive Folder]
  - Sheet: Menu                                     - Foto menu (JPEG <150KB)
  - Sheet: Transactions
  - Sheet: Settings
```

**Prinsip Biaya:** Rp 0 biaya server/database/hosting/push notification.

---

## 2. Alur Pemesanan Baru (Tanpa Redirect WA Wajib)

1. Pelanggan mengisi keranjang dan form checkout di **Web Pelanggan**, lalu menekan **"Kirim Pesanan"**.
2. Web mengirim `POST createOrder` ke `Code.gs`.
3. `Code.gs`:
   * Menghitung ulang total dari sheet `Menu`.
   * Menyimpan baris baru ke sheet `Transactions` dengan status `"Menunggu"`.
   * Mengirim **Push Notification via FCM HTTP v1 API** ke topic `warung_orders`.
   * Mengembalikan `{ ok: true, data: { trx_id, total, status: "Menunggu" } }`.
4. **Web Pelanggan** menampilkan **Tampilan Konfirmasi Pesanan Berhasil** di halaman yang sama (menampilkan `trx_id`, status pesanan, ringkasan, serta tombol cek status & tombol opsional `"Hubungi Warung via WhatsApp"` jika pembeli butuh konfirmasi manual). **Tidak ada redirect paksa ke WhatsApp.**
5. **Android Admin** menerima notifikasi instan (berbunyi), lalu kasir membuka detail pesanan dan mengubah status (`Menunggu` → `Diproses` → `Selesai`).

---

## 3. Skema Database Google Sheets (`DB_WarungSeblak`)

### 3.1. Sheet: `Menu`
Urutan kolom (Baris 1 = Header):
`id` | `category` | `name` | `price` | `img` | `status` | `updated_at`

| Field | Tipe | Aturan / Nilai Valid |
| :--- | :--- | :--- |
| `id` | String | Unik, contoh: `s1`..`s28`, `m1`..`m7`, atau `menu_<timestamp>` |
| `category` | String | Wajib huruf kecil: `"seblak"` atau `"minuman"` |
| `name` | String | Nama menu, contoh: `"Cuanki lidah"` |
| `price` | Number | Integer Rupiah tanpa titik (`1000`, `3000`, atau `0` untuk Gratis) |
| `img` | String | URL Google Drive (`https://lh3.googleusercontent.com/d/<FILE_ID>=w600`) atau path lokal web (`img/s1_telur.jpg`) |
| `status` | String | Wajib salah satu: `"tersedia"` atau `"habis"` |
| `updated_at` | String | Format `"YYYY-MM-DD HH:mm:ss"` (Zona waktu `Asia/Jakarta` / WIB) |

### 3.2. Sheet: `Transactions`
Urutan kolom (Baris 1 = Header):
`trx_id` | `created_at` | `customer_name` | `customer_wa` | `order_type` | `level` | `kuah` | `items_json` | `items_summary` | `total` | `notes` | `status` | `source` | `updated_at`

| Field | Tipe | Aturan / Nilai Valid |
| :--- | :--- | :--- |
| `trx_id` | String | Format `"TRX-YYYYMMDD-NNN"` (contoh: `"TRX-20261203-001"`) |
| `created_at` | String | `"YYYY-MM-DD HH:mm:ss"` (WIB) |
| `customer_name` | String | Nama pemesan |
| `customer_wa` | String | Nomor WhatsApp pembeli format `628...` (wajib untuk `source: "Web"`, boleh `""` untuk `"Kasir"` / data lama) |
| `order_type` | String | Wajib salah satu: `"Dine-in"`, `"Takeaway"`, `"Delivery"` |
| `level` | String | Wajib salah satu: `"0"`, `"1/2"`, `"1"`, `"2"`, `"3"`, `"4"`, `"5"`, atau `"-"` (jika hanya minuman) |
| `kuah` | String | Wajib salah satu: `"Asin Gurih"`, `"Manis Gurih"`, atau `"-"` (jika hanya minuman) |
| `items_json` | String (JSON) | Array JSON: `[{"id":"s1","name":"Telur","qty":1,"price":3000,"subtotal":3000}]` |
| `items_summary` | String | Teks ringkas: `"1x Telur, 2x Basreng"` |
| `total` | Number | Total harga produk (Integer, belum termasuk ongkir) |
| `notes` | String | Catatan tambahan / alamat delivery (boleh kosong `""`) |
| `status` | String | Wajib salah satu: `"Menunggu"`, `"Diproses"`, `"Selesai"`, `"Dibatalkan"` |
| `source` | String | Wajib salah satu: `"Web"` atau `"Kasir"` |
| `updated_at` | String | `"YYYY-MM-DD HH:mm:ss"` (WIB) |

### 3.3. Sheet: `Settings`
Urutan kolom (Kolom A = `key`, Kolom B = `value`):
* `store_name` → default `"Warung Seblak"`
* `wa_number` → default `"6282214011646"` *(Opsional untuk tombol bantuan/konfirmasi chat WA)*
* `admin_pin` → default `"123456"`
* `delivery_note` → default `"Estimasi ongkos kirim Rp 2.000 – Rp 5.000 menyesuaikan jarak."`
* `drive_folder_id` → ID folder Google Drive untuk foto menu

---

## 4. Kontrak API Google Apps Script (`Code.gs`)

### Format Response Standar
* Sukses: `{ "ok": true, "data": ... }`
* Gagal: `{ "ok": false, "error": "Pesan error singkat berbahasa Indonesia" }`

### 4.1. Endpoint `GET` (`<WEB_APP_URL>?action=...`)

1. **`action=getPublicConfig`** *(Tanpa PIN — Dipakai Web Pelanggan)*
   * Mengembalikan `{ menu: [...], settings: { store_name, wa_number, delivery_note } }`.
   * **DILARANG** mengembalikan `admin_pin` atau `drive_folder_id`.
2. **`action=getOrderStatus&trx_id=TRX-20261203-001`** *(Tanpa PIN — Dipakai Web Pelanggan untuk cek status pesanan)*
   * Mengembalikan `{ trx_id, status, updated_at, total, items_summary }` (hanya info aman, tidak mengekspos data pelanggan lain).
3. **`action=verifyPin&pin=123456`** *(Dipakai Android Admin)*
   * Mengembalikan `{ valid: true/false }`.
4. **`action=getMenu&pin=123456`** *(Dipakai Android Admin)*
   * Mengembalikan array seluruh menu.
5. **`action=getTransactions&pin=123456&start_date=YYYY-MM-DD&end_date=YYYY-MM-DD`** *(PIN Wajib)*
   * Mengembalikan array transaksi urut terbaru di atas.
6. **`action=getReport&pin=123456&start_date=YYYY-MM-DD&end_date=YYYY-MM-DD`** *(PIN Wajib)*
   * Mengembalikan `{ total_revenue, completed_count, pending_count, cancelled_count, avg_order, top_items, daily_breakdown }`.
7. **`action=getAdminSettings&pin=123456`** *(PIN Wajib)*
   * Mengembalikan `{ store_name, wa_number, delivery_note, drive_folder_id }`.

### 4.2. Endpoint `POST` (`<WEB_APP_URL>`)
* Request POST dikirim dengan `Content-Type: text/plain;charset=utf-8` berisi JSON string.

1. **`createOrder`** *(Tanpa PIN — Dipakai Web Pelanggan & Kasir Android)*
   * Request: `{ action: "createOrder", customer_name, customer_wa, order_type, level, kuah, items: [{ id, qty }], notes, source, client_order_id }`
   * Jika `source === "Web"`, `customer_wa` wajib (10–15 digit angka, dinormalkan ke `628...`) dan `Code.gs` wajib memicu fungsi `sendFcmOrderNotification(trxData)`.
   * Response: `{ ok: true, data: { trx_id, total, status: "Menunggu" } }`
2. **`addOrderItems`** *(Tanpa PIN — Dipakai Web Pelanggan untuk menambah menu saat status masih `"Menunggu"`)*
   * Request: `{ action: "addOrderItems", trx_id, items: [{ id, qty }] }`
   * Perilaku Server: Wajib menggunakan `LockService.getScriptLock().waitLock(15000)`. Cek status `trx_id` langsung dari sheet `Transactions`; jika `status !== "Menunggu"`, kembalikan `{ ok: false, error: "Pesanan sudah diproses oleh dapur, tidak bisa menambah menu. Silakan buat pesanan baru." }`. Jika masih `"Menunggu"`, validasi stok menu tambahan, gabungkan ke `items_json`, hitung ulang `items_summary` & `total`, simpan ke sheet, dan kirim FCM `type: "ORDER_UPDATED"`.
   * Response: `{ ok: true, data: { trx_id, total, items_summary, status: "Menunggu" } }`
3. **`updateOrderStatus`** *(PIN Wajib)* → `{ action: "updateOrderStatus", pin, trx_id, status }`
4. **`saveMenu`** *(PIN Wajib)* → `{ action: "saveMenu", pin, item: { id, category, name, price, status, img, image_base64 } }`
5. **`toggleMenuStatus`** *(PIN Wajib)* → `{ action: "toggleMenuStatus", pin, id, status }`
6. **`deleteMenu`** *(PIN Wajib)* → `{ action: "deleteMenu", pin, id }`
7. **`updateSettings`** *(PIN Wajib)* → `{ action: "updateSettings", pin, store_name, wa_number, delivery_note, new_pin }`

---

## 5. Kontrak Push Notification (FCM HTTP v1 API)

1. **Endpoint FCM:** `POST https://fcm.googleapis.com/v1/projects/<FCM_PROJECT_ID>/messages:send`
2. **Kredensial di `Code.gs`:** Disimpan di `PropertiesService.getScriptProperties()` (bukan di Google Sheet agar aman):
   * `FCM_PROJECT_ID`
   * `FCM_CLIENT_EMAIL`
   * `FCM_PRIVATE_KEY`
3. **Target:** Topic `"warung_orders"` (Android Admin melakukan `subscribeToTopic("warung_orders")` setelah login PIN berhasil, dan `unsubscribeFromTopic("warung_orders")` saat logout).
4. **Format Payload FCM (Hybrid `notification` + `android.notification` + `data`, `android.priority: "HIGH"`):**
   * `data.type`: `"NEW_ORDER"` (saat `createOrder` dari `Web`) atau `"ORDER_UPDATED"` (saat `addOrderItems`).
   ```json
   {
     "message": {
       "topic": "warung_orders",
       "notification": {
         "title": "Pesanan Baru - Budi",
         "body": "Delivery • Rp 5.000 • 1x Telur, 2x Basreng"
       },
       "android": {
         "priority": "HIGH",
         "notification": {
           "channel_id": "orders_channel_v2",
           "sound": "default"
         }
       },
       "data": {
         "type": "NEW_ORDER",
         "trx_id": "TRX-20261203-001",
         "customer_name": "Budi",
         "order_type": "Delivery",
         "total": "5000",
         "items_summary": "1x Telur, 2x Basreng"
       }
     }
   }
   ```
5. **Resiliensi:** Jika FCM gagal terkirim (misalnya kredensial belum diisi), `createOrder` **tetap harus mengembalikan sukses** ke Web Pelanggan agar order tidak gagal disimpan.

---

## 6. Pedoman Desain Anti-"AI Slop" (Wajib Ditaati Kedua Project)

1. **Estetika Flat & Utilitarian:** Background bersih (`#FFFFFF` / `#F8F9FA`), border tipis `1px`/`1dp` (`#E5E7EB` / `#EEEEEE`), **tanpa drop-shadow berat, glassmorphism, atau gradasi warna**.
2. **Satu Warna Aksen:** Merah warung **`#AB0E0E`** untuk tombol utama, harga, dan indikator aktif.
3. **Bebas Emoji Dekoratif:** Tidak ada emoji di judul, label, tombol, atau notifikasi. Gunakan teks lugas atau ikon monokrom standar (`Icons.Outlined.*` di Android).
4. **Tanpa Kartu Bertumpuk (*Nested Cards*):** Gunakan list dengan garis pemisah tipis (`divider`).
5. **Bahasa Langsung & Jelas:** Gunakan istilah operasional warung Indonesia yang wajar dan ringkas.
