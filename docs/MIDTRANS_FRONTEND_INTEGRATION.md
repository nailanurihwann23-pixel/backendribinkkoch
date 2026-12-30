# Panduan Integrasi Midtrans untuk Frontend (`buket-bunga-app`)

Dokumentasi panduan dan referensi integrasi **Midtrans Snap (Sandbox / Production)** agar frontend **React + Vite** (`buket-bunga-app`) dapat mengonsumsi API pembayaran dari backend **Express** (`backend/`) dengan aman **tanpa menyimpan `Server Key` atau `Signature Secret Key` di browser**.

---

## 1. Arsitektur & Keamanan Singkat

- **Backend (`backend/midtrans.js` & `backend/server.js`)** menyimpan kredensial rahasia di `backend/.env` (`MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_KEY`, `MIDTRANS_CLIENT_KEY`, `MIDTRANS_IS_PRODUCTION`), memanggil Midtrans Snap API & Core Status API, serta memverifikasi signature webhook SHA-512.
- **Frontend (`buket-bunga-app/src/services/midtransService.js`)** memanggil endpoint `/api/payment/...` (otomatis melewati proxy Vite di lokal atau `VITE_API_URL` saat online), memuat script `snap.js` secara dinamis, dan membuka popup pembayaran Midtrans Snap.

---

## 2. Endpoint Backend yang Dikonsumsi Frontend

| Method & Path | Akses | Kegunaan |
| :--- | :--- | :--- |
| `GET /api/payment/config` | Publik | Mengambil `{ clientKey, snapJsUrl, isProduction, isConfigured }` tanpa membocorkan `Server Key`. |
| `POST /api/payment/create-transaction` | Publik | Mengirim `{ orderId }` untuk membuat Snap `token`, `redirectUrl`, dan `midtransOrderId` unik di Midtrans, lalu memperbarui status order menjadi `Pending` serta menyimpan transaksi awal ke `backend/data/transactions.json`. |
| `POST /api/payment/verify/:orderId` | Publik | Mengecek status transaksi langsung ke Midtrans API v2 (`/v2/:midtransOrderId/status`), memvalidasi nominal, dan menyinkronkan `paymentStatus` (`LUNAS`, `Pending`, `Kedaluwarsa`, `Dibatalkan`, `Ditolak`), `paymentMethod`, serta `paidAt` di `orders.json` dan `transactions.json`. |
| `GET /api/payment/transactions` | Admin | Mengambil seluruh riwayat transaksi pembayaran dari `backend/data/transactions.json`. |
| `GET /api/payment/transactions/customer/:phoneOrUserId` | Pelanggan | Mengambil riwayat transaksi pembayaran milik pelanggan untuk halaman `PaymentHistoryPage.jsx` (`/riwayat-pembayaran`). |
| `POST /api/payment/notification` | Webhook Midtrans | Menerima callback status transaksi dari server Midtrans dengan validasi SHA-512 signature (`MIDTRANS_SERVER_KEY` / `MIDTRANS_SIGNATURE_KEY`), validasi nominal pesanan, dan proteksi idempotency agar notifikasi ganda tidak diproses ulang. |

### Contoh Response `POST /api/payment/create-transaction`

Request body:
```json
{
  "orderId": "ORD-2026-005"
}
```

Response (`200 OK`):
```json
{
  "token": "173bccb8-06c7-4f1d-afb0-0e0728d80f34",
  "redirectUrl": "https://app.sandbox.midtrans.com/snap/v4/redirection/173bccb8-06c7-4f1d-afb0-0e0728d80f34",
  "midtransOrderId": "ORD-2026-005-123456",
  "clientKey": "Mid-client-xxxxxxxx",
  "snapJsUrl": "https://app.sandbox.midtrans.com/snap/snap.js",
  "isProduction": false,
  "order": {
    "id": "ORD-2026-005",
    "paymentStatus": "Pending"
  }
}
```

---

## 3. Fungsi yang Tersedia di `src/services/midtransService.js`

File integrasi utama berada di `buket-bunga-app/src/services/midtransService.js` (juga diekspor ulang lewat `src/services/mockService.js`):

```js
import {
  PAYMENT_STATUS,
  getPaymentConfig,
  createMidtransTransaction,
  verifyMidtransPayment,
  getAllPaymentTransactions,
  getCustomerPaymentTransactions,
  loadMidtransSnap,
  payWithMidtrans,
  getPaymentBadgeStyle,
} from '../services/midtransService.js';
```

### Ringkasan Fungsi

- **`PAYMENT_STATUS`**:
  - `UNPAID`: `'Belum Dibayar'`
  - `PENDING`: `'Pending'`
  - `PAID`: `'LUNAS'`
  - `EXPIRED`: `'Kedaluwarsa'`
  - `CANCELLED`: `'Dibatalkan'`
  - `DENIED`: `'Ditolak'`
- **`getPaymentConfig()`**: Mengambil konfigurasi publik Midtrans dari backend (`GET /api/payment/config`).
- **`createMidtransTransaction(orderId)`**: Membuat token Snap Midtrans untuk `orderId` tertentu. Mengembalikan error jika `order.total <= 0` (misalnya pesanan Custom Buket yang belum dikonfirmasi harganya oleh Admin) atau sudah berstatus `Sudah Dibayar`.
- **`verifyMidtransPayment(orderId, midtransOrderId?)`**: Memanggil backend untuk mengecek status terbaru ke Midtrans dan mengembalikan `{ order, midtrans }`.
- **`loadMidtransSnap(snapJsUrl, clientKey)`** *(dari `src/utils/midtrans.js`)*: Memuat script `snap.js` Midtrans sekali ke `<body />` dan mengembalikan `Promise<window.snap>`.
- **`payWithMidtrans(orderId, callbacks)`**: Alur lengkap 1 panggilan:
  1. Memanggil `createMidtransTransaction(orderId)`
  2. Memuat `snap.js` dan membuka `window.snap.pay(tx.token, ...)`
  3. Otomatis memanggil `verifyMidtransPayment(...)` saat `onSuccess`, `onPending`, atau `onClose`
  4. Otomatis membuka `tx.redirectUrl` di tab baru jika popup `snap.js` gagal dimuat / terblokir browser.
- **`getPaymentBadgeStyle(paymentStatus)`**: Mengembalikan `{ className, label }` untuk badge UI status pembayaran.

---

## 4. Contoh Penggunaan di Komponen React

### A. Pakai Komponen Siap Pakai (`MidtransPayButton.jsx`)

Komponen ini sudah terpasang di `OrderFormPage.jsx`, `OrderStatusPage.jsx`, dan `CustomerAccountPage.jsx`:

```jsx
import MidtransPayButton from '../../components/payment/MidtransPayButton.jsx';

<MidtransPayButton
  order={order}
  onPaymentUpdated={(updatedOrder) => setOrder(updatedOrder)}
/>
```

Untuk pesanan **Custom Buket** yang totalnya masih `0` (`Menunggu Konsultasi Admin`), komponen ini otomatis menampilkan pesan bahwa pembayaran dibuka setelah Admin mengonfirmasi harga. Begitu Admin mengisi harga kesepakatan di `OrderListPage.jsx`, tombol **💳 Bayar Sekarang (Midtrans)** otomatis aktif untuk pelanggan.

### B. Panggil Langsung Fungsi `payWithMidtrans`

```jsx
import { payWithMidtrans } from '../services/midtransService.js';

async function handleBayar(orderId) {
  await payWithMidtrans(orderId, {
    onTransactionCreated: (tx) => {
      console.log('Snap token dibuat:', tx.token);
    },
    onSuccess: (updatedOrder) => {
      setOrder(updatedOrder);
    },
    onPending: (updatedOrder) => {
      setOrder(updatedOrder);
    },
    onClose: (updatedOrder) => {
      if (updatedOrder) setOrder(updatedOrder);
    },
    onError: () => {
      alert('Pembayaran gagal diproses.');
    },
  });
}
```

---

## 5. Konfigurasi Environment

### Backend (`backend/.env`)

Salin dari `backend/.env.example` dan isi dengan key Midtrans Anda (file `.env` otomatis diabaikan Git agar aman):

```env
PORT=3001
MIDTRANS_SERVER_KEY=<isi-server-key-midtrans-anda>
MIDTRANS_SIGNATURE_KEY=<isi-signature-key-midtrans-anda>
MIDTRANS_CLIENT_KEY=<isi-client-key-midtrans-anda>
MIDTRANS_IS_PRODUCTION=false
```

### Frontend (`buket-bunga-app`)

- **Pengembangan lokal (Laptop / HP satu Wi-Fi):** Tidak perlu `.env` tambahan — `vite.config.js` sudah mem-proxy `/api` ke `http://localhost:3001`.
- **Deploy Online (Vercel + Render):** Atur Environment Variable di Vercel:
  - `VITE_API_URL=https://<url-backend-render-anda>/api`

---

## 6. Cara Uji Coba Pembayaran (Mode Sandbox)

1. Jalankan backend (`port 3001`) dan frontend (`port 5173`), lalu buat pesanan dari katalog (atau buat Custom Buket lalu tetapkan harganya dari Panel Admin).
2. Klik **💳 Bayar Sekarang (Midtrans)** untuk membuka popup Midtrans Snap Sandbox.
3. Pilih metode pembayaran (misalnya **Virtual Account BCA / BNI / QRIS**).
4. Selesaikan simulasi pembayaran melalui **Midtrans Sandbox Payment Simulator** (`https://simulator.sandbox.midtrans.com/`).
5. Klik **🔄 Cek Status Bayar** di halaman Status Pesanan / Akun Saya — status pembayaran otomatis berubah menjadi **✅ Sudah Dibayar**.
