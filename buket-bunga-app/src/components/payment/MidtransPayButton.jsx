/**
 * MidtransPayButton.jsx — Tombol & status pembayaran Midtrans Snap
 * Sistem Informasi Buket Bunga — RIBINKKOCH
 */

import { useState } from 'react';
import {
  payWithMidtrans,
  verifyMidtransPayment,
  getPaymentBadgeStyle,
  PAYMENT_STATUS,
} from '../../services/midtransService.js';

export { getPaymentBadgeStyle };

export default function MidtransPayButton({ order, onPaymentUpdated, compact = false }) {
  const [paying, setPaying] = useState(false);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState(null);
  const [fallbackUrl, setFallbackUrl] = useState(order?.snapRedirectUrl || '');

  if (!order) return null;

  const isCancelled = order.status === 'Dibatalkan';
  const isPaid = order.paymentStatus === PAYMENT_STATUS.PAID;
  const isPending = order.paymentStatus === PAYMENT_STATUS.PENDING;
  const needsAdminPrice = !order.total || Number(order.total) <= 0;

  if (isCancelled) return null;

  if (isPaid) {
    return (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 'var(--space-2)',
          flexWrap: 'wrap',
        }}
      >
        <span className="badge badge-done">
          ✅ Lunas {order.paymentMethod ? `(${order.paymentMethod.replace(/_/g, ' ')})` : 'via Midtrans'}
        </span>
      </div>
    );
  }

  if (needsAdminPrice) {
    return (
      <span className="badge badge-pending" style={{ fontSize: 'var(--font-size-xs)' }}>
        💬 Pembayaran dibuka setelah Admin mengonfirmasi harga
      </span>
    );
  }

  function applyUpdatedOrder(updatedOrder) {
    if (!updatedOrder) return;
    onPaymentUpdated?.(updatedOrder);
    if (updatedOrder.paymentStatus === PAYMENT_STATUS.PAID) {
      setMessage({ type: 'success', text: 'Pembayaran berhasil dikonfirmasi oleh Midtrans!' });
    } else if (updatedOrder.paymentStatus === PAYMENT_STATUS.PENDING) {
      setMessage({ type: 'info', text: 'Pembayaran tercatat menunggu penyelesaian di Midtrans.' });
    }
  }

  async function syncVerification(targetMidtransId) {
    try {
      setChecking(true);
      const res = await verifyMidtransPayment(order.id, targetMidtransId);
      applyUpdatedOrder(res?.order);
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Gagal memverifikasi status pembayaran.' });
    } finally {
      setChecking(false);
    }
  }

  async function handlePayClick() {
    setPaying(true);
    setMessage(null);
    try {
      await payWithMidtrans(order.id, {
        onTransactionCreated: (tx) => {
          if (tx?.redirectUrl) setFallbackUrl(tx.redirectUrl);
          if (tx?.order) onPaymentUpdated?.(tx.order);
        },
        onSuccess: (updated) => applyUpdatedOrder(updated),
        onPending: (updated) => applyUpdatedOrder(updated),
        onClose: (updated) => applyUpdatedOrder(updated),
        onError: () => {
          setMessage({ type: 'error', text: 'Pembayaran gagal diproses. Silakan coba lagi.' });
        },
        onFallbackRedirect: () => {
          setMessage({
            type: 'info',
            text: 'Halaman pembayaran Midtrans dibuka di tab baru. Setelah bayar, klik "Cek Status Bayar".',
          });
        },
      });
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Gagal memulai pembayaran Midtrans.' });
    } finally {
      setPaying(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
      <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          className={`btn btn-primary ${compact ? 'btn-sm' : ''}`}
          onClick={handlePayClick}
          disabled={paying || checking}
        >
          {paying
            ? '⏳ Membuka Midtrans...'
            : isPending
            ? '💳 Lanjutkan / Ganti Metode Bayar'
            : '💳 Bayar Sekarang (Midtrans)'}
        </button>

        {(isPending || order.midtransOrderId) && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => syncVerification(order.midtransOrderId)}
            disabled={paying || checking}
          >
            {checking ? '⏳ Mengecek...' : '🔄 Cek Status Bayar'}
          </button>
        )}

        {fallbackUrl && (
          <a
            href={fallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-ghost btn-sm"
            style={{ fontSize: 'var(--font-size-xs)' }}
          >
            Buka Link Bayar ↗
          </a>
        )}
      </div>

      {message && (
        <div
          style={{
            fontSize: 'var(--font-size-xs)',
            padding: 'var(--space-2) var(--space-3)',
            borderRadius: 'var(--radius-sm)',
            background:
              message.type === 'success'
                ? 'var(--color-success-soft)'
                : message.type === 'error'
                ? 'var(--color-danger-soft)'
                : 'var(--color-yellow-soft)',
            color:
              message.type === 'success'
                ? 'var(--color-success)'
                : message.type === 'error'
                ? 'var(--color-danger)'
                : 'var(--color-warning)',
          }}
        >
          {message.text}
        </div>
      )}
    </div>
  );
}
