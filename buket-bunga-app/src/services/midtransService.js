/**
 * midtransService.js — Modul Integrasi Midtrans Snap untuk Frontend
 *
 * File khusus yang siap dikonsumsi oleh komponen/halaman frontend React mana pun:
 * - Mengambil konfigurasi clientKey & Snap.js URL dari backend (/api/payment/config)
 * - Membuat transaksi Snap Midtrans (/api/payment/create-transaction)
 * - Memverifikasi status pembayaran ke Midtrans (/api/payment/verify/:orderId)
 * - Mengambil riwayat transaksi pembayaran (/api/payment/transactions/...)
 * - Membuka popup Midtrans Snap (`payWithMidtrans`) beserta fallback redirect URL
 *
 * Sistem Informasi Buket Bunga — RIBINKKOCH
 */

import { loadMidtransSnap } from '../utils/midtrans.js';

const BASE_URL = import.meta.env.VITE_API_URL || '/api';

export const PAYMENT_STATUS = {
  UNPAID:    'Belum Dibayar',
  PENDING:   'Pending',
  PAID:      'LUNAS',
  EXPIRED:   'Kedaluwarsa',
  CANCELLED: 'Dibatalkan',
  DENIED:    'Ditolak',
};

export function isPaidStatus(status) {
  return status === PAYMENT_STATUS.PAID || status === 'Sudah Dibayar';
}

export function isPendingStatus(status) {
  return status === PAYMENT_STATUS.PENDING || status === 'Menunggu Pembayaran';
}

async function paymentFetch(path, options = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error('Pembayaran online Midtrans membutuhkan server backend aktif (jalankan di laptop atau atur VITE_API_URL).');
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan pada layanan pembayaran.');
  return data;
}

/**
 * Ambil konfigurasi Midtrans (clientKey, snapJsUrl, mode sandbox/production)
 */
export async function getPaymentConfig() {
  try {
    return await paymentFetch('/payment/config');
  } catch {
    return { isConfigured: false, clientKey: '', snapJsUrl: '', isProduction: false };
  }
}

/**
 * Buat transaksi Snap Midtrans untuk orderId tertentu
 */
export async function createMidtransTransaction(orderId) {
  if (!orderId) throw new Error('orderId wajib diisi.');
  return paymentFetch('/payment/create-transaction', {
    method: 'POST',
    body: JSON.stringify({ orderId }),
  });
}

/**
 * Verifikasi dan sinkronkan status pembayaran dari server Midtrans ke database pesanan
 */
export async function verifyMidtransPayment(orderId, midtransOrderId) {
  if (!orderId) throw new Error('orderId wajib diisi.');
  return paymentFetch(`/payment/verify/${encodeURIComponent(orderId)}`, {
    method: 'POST',
    body: JSON.stringify(midtransOrderId ? { midtransOrderId } : {}),
  });
}

/**
 * Ambil semua riwayat transaksi pembayaran (Admin)
 */
export async function getAllPaymentTransactions() {
  try {
    return await paymentFetch('/payment/transactions');
  } catch {
    return [];
  }
}

/**
 * Ambil riwayat transaksi pembayaran milik pelanggan berdasarkan No. HP / userId
 */
export async function getCustomerPaymentTransactions(phoneOrUserId) {
  if (!phoneOrUserId) return [];
  try {
    return await paymentFetch(`/payment/transactions/customer/${encodeURIComponent(phoneOrUserId)}`);
  } catch {
    return [];
  }
}

/**
 * Alur lengkap pembayaran Snap:
 * 1. Membuat Snap token di backend
 * 2. Memuat Midtrans Snap.js secara dinamis
 * 3. Membuka popup pembayaran + verifikasi otomatis, atau fallback ke redirectUrl
 */
export async function payWithMidtrans(orderId, callbacks = {}) {
  const { onTransactionCreated, onSuccess, onPending, onError, onClose, onFallbackRedirect } = callbacks;
  const tx = await createMidtransTransaction(orderId);
  onTransactionCreated?.(tx);

  try {
    const snap = await loadMidtransSnap(tx.snapJsUrl, tx.clientKey);
    snap.pay(tx.token, {
      onSuccess: async (result) => {
        const verified = await verifyMidtransPayment(orderId, tx.midtransOrderId).catch(() => null);
        onSuccess?.(verified?.order || tx.order, result);
      },
      onPending: async (result) => {
        const verified = await verifyMidtransPayment(orderId, tx.midtransOrderId).catch(() => null);
        onPending?.(verified?.order || tx.order, result);
      },
      onError: (result) => {
        onError?.(result);
      },
      onClose: async () => {
        const verified = await verifyMidtransPayment(orderId, tx.midtransOrderId).catch(() => null);
        onClose?.(verified?.order || tx.order);
      },
    });
    return { mode: 'snap', tx };
  } catch {
    if (tx?.redirectUrl) {
      window.open(tx.redirectUrl, '_blank', 'noopener,noreferrer');
      onFallbackRedirect?.(tx);
      return { mode: 'redirect', tx };
    }
    throw new Error('Gagal membuka jendela pembayaran Midtrans.');
  }
}

/**
 * Helper label dan class badge status pembayaran untuk UI
 */
export function getPaymentBadgeStyle(paymentStatus) {
  if (isPaidStatus(paymentStatus)) {
    return { className: 'badge-done', label: '✅ LUNAS' };
  }
  if (isPendingStatus(paymentStatus)) {
    return { className: 'badge-pending', label: '⏳ Pending' };
  }
  if (paymentStatus === PAYMENT_STATUS.EXPIRED) {
    return { className: 'badge-cancelled', label: '⌛ Kedaluwarsa' };
  }
  if (paymentStatus === PAYMENT_STATUS.CANCELLED) {
    return { className: 'badge-cancelled', label: '🚫 Dibatalkan' };
  }
  if (paymentStatus === PAYMENT_STATUS.DENIED || paymentStatus === 'Gagal / Kedaluwarsa') {
    return { className: 'badge-cancelled', label: '❌ Ditolak / Gagal' };
  }
  return { className: 'badge-out-of-stock', label: '💳 Belum Dibayar' };
}

export { loadMidtransSnap };
