/**
 * PaymentHistoryPage.jsx — Halaman Riwayat Pembayaran Pelanggan
 * Sistem Informasi Buket Bunga — RIBINKKOCH
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/useAuth.js';
import { ROUTES } from '../../app/routes.jsx';
import { formatRupiah } from '../../utils/currency.js';
import {
  getCustomerPaymentTransactions,
  verifyMidtransPayment,
  payWithMidtrans,
  getPaymentBadgeStyle,
  isPaidStatus,
  isPendingStatus,
  PAYMENT_STATUS,
} from '../../services/midtransService.js';
import { getOrdersByCustomer, checkOrderStatus } from '../../services/mockService.js';
import LoadingSpinner from '../../components/ui/LoadingSpinner.jsx';
import MidtransPayButton from '../../components/payment/MidtransPayButton.jsx';

export default function PaymentHistoryPage() {
  const { user, loading: authLoading } = useAuth();
  const [transactions, setTransactions] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState('Semua');
  const [busyId, setBusyId] = useState(null);
  const [feedback, setFeedback] = useState(null);

  // Guest lookup state (jika belum login)
  const [guestCode, setGuestCode] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestOrder, setGuestOrder] = useState(null);
  const [guestLoading, setGuestLoading] = useState(false);
  const [guestError, setGuestError] = useState('');

  const loadHistory = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const [txList, orderList] = await Promise.all([
        getCustomerPaymentTransactions(user.phone || user.id),
        getOrdersByCustomer(user.phone || user.id),
      ]);
      setTransactions(Array.isArray(txList) ? txList : []);
      setOrders(Array.isArray(orderList) ? orderList : []);
    } catch {
      setTransactions([]);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading) {
      loadHistory();
    }
  }, [authLoading, loadHistory]);

  // Gabungkan transaksi dari transactions.json dengan pesanan yang belum dibayar agar semua terlacak
  const mergedItems = useMemo(() => {
    const orderById = new Map(orders.map((o) => [o.id, o]));
    const seenOrderIds = new Set();

    const list = transactions.map((tx) => {
      seenOrderIds.add(tx.orderId);
      const ord = orderById.get(tx.orderId);
      return {
        ...tx,
        orderStatus: ord?.status || null,
        phone: tx.phone || ord?.phone || '',
      };
    });

    // Sertakan pesanan berbayar yang belum pernah menekan tombol Midtrans
    orders.forEach((ord) => {
      if (!seenOrderIds.has(ord.id) && Number(ord.total) > 0) {
        list.push({
          id: ord.transactionId || `ORDER-${ord.id}`,
          transactionId: ord.transactionId || 'Belum dibuat',
          midtransOrderId: ord.midtransOrderId || null,
          orderId: ord.id,
          customerName: ord.customerName,
          phone: ord.phone,
          amount: ord.total,
          paymentMethod: ord.paymentMethod || 'Belum dipilih',
          transactionDate: ord.paidAt || ord.createdAt,
          paymentStatus: ord.paymentStatus || PAYMENT_STATUS.UNPAID,
          orderStatus: ord.status,
          isUninitiatedOrder: true,
        });
      }
    });

    return list.sort((a, b) => new Date(b.transactionDate).getTime() - new Date(a.transactionDate).getTime());
  }, [transactions, orders]);

  const filteredItems = useMemo(() => {
    if (filterStatus === 'Semua') return mergedItems;
    if (filterStatus === 'LUNAS') return mergedItems.filter((t) => isPaidStatus(t.paymentStatus));
    if (filterStatus === 'Pending') return mergedItems.filter((t) => isPendingStatus(t.paymentStatus));
    return mergedItems.filter(
      (t) =>
        !isPaidStatus(t.paymentStatus) &&
        !isPendingStatus(t.paymentStatus)
    );
  }, [mergedItems, filterStatus]);

  const metrics = useMemo(() => {
    const paidList = mergedItems.filter((t) => isPaidStatus(t.paymentStatus));
    const pendingList = mergedItems.filter((t) => isPendingStatus(t.paymentStatus));
    const totalPaidAmount = paidList.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
    return {
      totalCount: mergedItems.length,
      paidCount: paidList.length,
      pendingCount: pendingList.length,
      totalPaidAmount,
    };
  }, [mergedItems]);

  async function handleVerify(item) {
    try {
      setBusyId(item.id);
      setFeedback(null);
      const res = await verifyMidtransPayment(item.orderId, item.midtransOrderId);
      await loadHistory();
      if (res?.order) {
        setFeedback({
          type: isPaidStatus(res.order.paymentStatus) ? 'success' : 'info',
          text: `Status pembayaran pesanan ${item.orderId}: ${res.order.paymentStatus}.`,
        });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Gagal memeriksa status pembayaran.' });
    } finally {
      setBusyId(null);
    }
  }

  async function handlePay(item) {
    try {
      setBusyId(item.id);
      setFeedback(null);
      await payWithMidtrans(item.orderId, {
        onSuccess: async () => {
          await loadHistory();
          setFeedback({ type: 'success', text: `Pembayaran pesanan ${item.orderId} berhasil (LUNAS)!` });
        },
        onPending: async () => {
          await loadHistory();
          setFeedback({ type: 'info', text: `Pembayaran pesanan ${item.orderId} tercatat Pending.` });
        },
        onClose: async () => {
          await loadHistory();
        },
        onError: () => {
          setFeedback({ type: 'error', text: 'Pembayaran gagal diproses. Silakan coba lagi.' });
        },
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Gagal membuka Midtrans Snap.' });
    } finally {
      setBusyId(null);
    }
  }

  async function handleGuestSearch(e) {
    e.preventDefault();
    if (!guestCode.trim() || !guestPhone.trim()) {
      setGuestError('Masukkan Kode Pesanan dan Nomor WhatsApp / HP.');
      return;
    }
    try {
      setGuestLoading(true);
      setGuestError('');
      const order = await checkOrderStatus(guestCode.trim(), guestPhone.trim());
      setGuestOrder(order);
    } catch (err) {
      setGuestOrder(null);
      setGuestError(err.message || 'Pesanan tidak ditemukan.');
    } finally {
      setGuestLoading(false);
    }
  }

  const formatDate = (iso) => {
    if (!iso) return '–';
    try {
      return new Intl.DateTimeFormat('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  };

  if (authLoading || loading) {
    return (
      <div className="container page-section" style={{ textAlign: 'center' }}>
        <LoadingSpinner label="Memuat riwayat pembayaran..." />
      </div>
    );
  }

  return (
    <div className="container page-section" style={{ maxWidth: '1040px' }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 'var(--space-4)',
          marginBottom: 'var(--space-8)',
        }}
      >
        <div>
          <span
            style={{
              display: 'inline-block',
              fontSize: 'var(--font-size-xs)',
              fontWeight: 600,
              color: 'var(--color-pink-primary)',
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              marginBottom: '4px',
            }}
          >
            💳 Pembayaran Midtrans
          </span>
          <h1 style={{ fontSize: 'var(--font-size-3xl)', margin: 0 }}>
            Riwayat Pembayaran
          </h1>
          <p style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)', marginTop: '4px' }}>
            Pantau status transaksi QRIS, Virtual Account, E-Wallet, dan pembayaran pesanan buket Anda secara real-time.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
          {user && (
            <button type="button" onClick={loadHistory} className="btn btn-secondary btn-sm">
              🔄 Refresh
            </button>
          )}
          <Link to={ROUTES.CATALOG} className="btn btn-primary btn-sm">
            🌸 Belanja Buket
          </Link>
        </div>
      </div>

      {/* Jika belum login: form cek transaksi tamu + ajakan login */}
      {!user ? (
        <div className="card card-body responsive-card-pad" style={{ maxWidth: '640px', margin: '0 auto' }}>
          <h2 style={{ fontSize: 'var(--font-size-xl)', marginBottom: 'var(--space-2)' }}>
            Cek Transaksi Pembayaran Anda
          </h2>
          <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginBottom: 'var(--space-5)' }}>
            Masuk ke akun Anda untuk melihat seluruh riwayat pembayaran secara otomatis, atau cari langsung dengan Kode Pesanan dan Nomor HP.
          </p>

          <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', marginBottom: 'var(--space-6)' }}>
            <Link to={ROUTES.CUSTOMER_LOGIN} className="btn btn-primary">
              🔑 Masuk Akun Pelanggan
            </Link>
            <Link to={ROUTES.ORDER_STATUS} className="btn btn-secondary">
              🔍 Halaman Status Pesanan
            </Link>
          </div>

          <form onSubmit={handleGuestSearch} style={{ borderTop: '1px dashed var(--color-border)', paddingTop: 'var(--space-5)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 'var(--space-3)', marginBottom: 'var(--space-3)' }}>
              <input
                type="text"
                className="form-input"
                placeholder="Kode Pesanan (ORD-...)"
                value={guestCode}
                onChange={(e) => setGuestCode(e.target.value)}
              />
              <input
                type="tel"
                className="form-input"
                placeholder="Nomor WhatsApp / HP"
                value={guestPhone}
                onChange={(e) => setGuestPhone(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-secondary" style={{ width: '100%' }} disabled={guestLoading}>
              {guestLoading ? 'Mencari...' : '🔍 Cari Transaksi Pembayaran'}
            </button>
          </form>

          {guestError && (
            <div className="form-error" style={{ marginTop: 'var(--space-3)' }}>
              ⚠️ {guestError}
            </div>
          )}

          {guestOrder && (
            <div style={{ marginTop: 'var(--space-5)', padding: 'var(--space-4)', borderRadius: 'var(--radius-md)', background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-2)', marginBottom: 'var(--space-3)' }}>
                <strong>{guestOrder.id} — {guestOrder.customerName}</strong>
                {(() => {
                  const badge = getPaymentBadgeStyle(guestOrder.paymentStatus);
                  return <span className={`badge ${badge.className}`}>{badge.label}</span>;
                })()}
              </div>
              <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', marginBottom: 'var(--space-3)' }}>
                Total: <strong>{formatRupiah(guestOrder.total)}</strong> • Metode: {guestOrder.paymentMethod || 'Belum dipilih'}
              </div>
              <MidtransPayButton order={guestOrder} onPaymentUpdated={(u) => setGuestOrder(u)} />
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Ringkasan Statistik Pembayaran */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
              gap: 'var(--space-4)',
              marginBottom: 'var(--space-6)',
            }}
          >
            <div className="card card-body" style={{ borderLeft: '4px solid var(--color-pink-primary)' }}>
              <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>
                Total Transaksi
              </span>
              <h2 style={{ fontSize: 'var(--font-size-2xl)', marginTop: '4px' }}>{metrics.totalCount}</h2>
            </div>
            <div className="card card-body" style={{ borderLeft: '4px solid var(--color-success)' }}>
              <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>
                Pembayaran Lunas
              </span>
              <h2 style={{ fontSize: 'var(--font-size-2xl)', marginTop: '4px', color: 'var(--color-success)' }}>{metrics.paidCount}</h2>
            </div>
            <div className="card card-body" style={{ borderLeft: '4px solid var(--color-yellow-primary)' }}>
              <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>
                Menunggu Bayar
              </span>
              <h2 style={{ fontSize: 'var(--font-size-2xl)', marginTop: '4px', color: '#d97706' }}>{metrics.pendingCount}</h2>
            </div>
            <div className="card card-body" style={{ borderLeft: '4px solid var(--color-pink-dark)' }}>
              <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>
                Total Sudah Dibayar
              </span>
              <h2 style={{ fontSize: 'var(--font-size-xl)', marginTop: '4px', color: 'var(--color-pink-primary)' }}>
                {formatRupiah(metrics.totalPaidAmount)}
              </h2>
            </div>
          </div>

          {feedback && (
            <div
              style={{
                padding: 'var(--space-3) var(--space-4)',
                borderRadius: 'var(--radius-md)',
                marginBottom: 'var(--space-5)',
                background:
                  feedback.type === 'success'
                    ? 'var(--color-success-soft)'
                    : feedback.type === 'error'
                    ? 'var(--color-danger-soft)'
                    : 'var(--color-yellow-soft)',
                color:
                  feedback.type === 'success'
                    ? 'var(--color-success)'
                    : feedback.type === 'error'
                    ? 'var(--color-danger)'
                    : 'var(--color-warning)',
                fontSize: 'var(--font-size-sm)',
              }}
            >
              {feedback.text}
            </div>
          )}

          {/* Filter Status */}
          <div className="category-pills" style={{ marginBottom: 'var(--space-6)' }}>
            {['Semua', 'LUNAS', 'Pending', 'Belum / Lainnya'].map((tab) => (
              <button
                key={tab}
                type="button"
                className={`category-pill ${filterStatus === tab ? 'active' : ''}`}
                onClick={() => setFilterStatus(tab)}
              >
                {tab}
              </button>
            ))}
          </div>

          {/* Daftar Kartu Transaksi */}
          {filteredItems.length === 0 ? (
            <div
              className="card card-body"
              style={{ textAlign: 'center', padding: 'var(--space-12) var(--space-4)' }}
            >
              <div style={{ fontSize: '3rem', marginBottom: 'var(--space-2)' }}>💳</div>
              <h3 style={{ fontSize: 'var(--font-size-lg)', marginBottom: 'var(--space-2)' }}>
                Belum Ada Riwayat Pembayaran
              </h3>
              <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)', marginBottom: 'var(--space-5)' }}>
                Transaksi pembayaran Anda melalui Midtrans akan tercatat otomatis di sini.
              </p>
              <Link to={ROUTES.CATALOG} className="btn btn-primary btn-sm">
                🌸 Jelajahi Katalog Buket
              </Link>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
              {filteredItems.map((tx) => {
                const badge = getPaymentBadgeStyle(tx.paymentStatus);
                const canPay = !isPaidStatus(tx.paymentStatus) && tx.orderStatus !== 'Dibatalkan' && Number(tx.amount) > 0;
                const isBusy = busyId === tx.id;

                return (
                  <div
                    key={`${tx.id}-${tx.orderId}`}
                    className="card card-body"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 'var(--space-3)',
                      borderLeft: `4px solid ${isPaidStatus(tx.paymentStatus) ? 'var(--color-success)' : isPendingStatus(tx.paymentStatus) ? 'var(--color-yellow-primary)' : 'var(--color-pink-primary)'}`,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                      <div>
                        <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-secondary)' }}>
                          ID Transaksi: <code style={{ fontWeight: 600 }}>{tx.transactionId}</code>
                        </div>
                        <strong style={{ fontSize: 'var(--font-size-base)', color: 'var(--color-pink-primary)' }}>
                          Pesanan {tx.orderId}
                        </strong>
                      </div>
                      <span className={`badge ${badge.className}`}>{badge.label}</span>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
                        gap: 'var(--space-3)',
                        background: 'var(--color-bg)',
                        padding: 'var(--space-3) var(--space-4)',
                        borderRadius: 'var(--radius-md)',
                        fontSize: 'var(--font-size-xs)',
                      }}
                    >
                      <div>
                        <span style={{ color: 'var(--color-text-secondary)', display: 'block' }}>Pelanggan</span>
                        <strong>{tx.customerName}</strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--color-text-secondary)', display: 'block' }}>Metode Pembayaran</span>
                        <strong>{tx.paymentMethod || 'Menunggu Pilihan'}</strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--color-text-secondary)', display: 'block' }}>Tanggal Transaksi</span>
                        <strong>{formatDate(tx.transactionDate)}</strong>
                      </div>
                      <div>
                        <span style={{ color: 'var(--color-text-secondary)', display: 'block' }}>Total Pembayaran</span>
                        <strong style={{ color: 'var(--color-pink-primary)', fontSize: 'var(--font-size-sm)' }}>
                          {formatRupiah(tx.amount)}
                        </strong>
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                      <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                        {canPay && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => handlePay(tx)}
                            disabled={isBusy}
                          >
                            {isBusy ? '⏳ Memproses...' : isPendingStatus(tx.paymentStatus) ? '💳 Lanjutkan Bayar' : '💳 Bayar Sekarang'}
                          </button>
                        )}
                        {tx.midtransOrderId && !isPaidStatus(tx.paymentStatus) && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleVerify(tx)}
                            disabled={isBusy}
                          >
                            {isBusy ? '⏳ Mengecek...' : '🔄 Cek Status'}
                          </button>
                        )}
                      </div>

                      <Link
                        to={`${ROUTES.ORDER_STATUS}?code=${encodeURIComponent(tx.orderId)}&phone=${encodeURIComponent(tx.phone || user.phone || '')}`}
                        className="btn btn-ghost btn-sm"
                      >
                        🔍 Detail Pesanan →
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
