import React, { useState } from 'react';
import {
  AlertTriangle,
  LogOut,
  Power,
  PowerOff,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { WaSessionSnapshot } from '../types';
import {
  Button,
  Card,
  Modal,
  StatusText,
  formatDuration,
  useToast,
} from '../components/ui/Primitives';

interface ConnectionViewProps {
  session: WaSessionSnapshot | null;
  onRefresh: () => Promise<void>;
}

const ALL_STATES = [
  'DISCONNECTED',
  'WAITING FOR QR',
  'CONNECTING',
  'CONNECTED',
  'RECONNECTING',
  'LOGGED OUT',
  'ERROR',
] as const;

export const ConnectionView: React.FC<ConnectionViewProps> = ({ session, onRefresh }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [wipeModalOpen, setWipeModalOpen] = useState(false);

  const status = session?.status || 'DISCONNECTED';

  const runAction = async (
    endpoint: string,
    method: 'POST' | 'DELETE',
    successMessage: string,
    body?: Record<string, unknown>
  ) => {
    setBusy(true);
    try {
      await apiRequest(endpoint, {
        method,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      toast(successMessage, 'info');
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Operasi koneksi gagal', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Status State Machine Indicator Strip */}
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Status Koneksi Gateway Baileys
            </h2>
            <p className="text-xs text-slate-500">
              Pembaruan real-time melalui WebSocket. Kredensial sesi disimpan persisten di server lokal.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={busy}>
            <RefreshCw className="w-3.5 h-3.5" />
            Sinkronkan Status
          </Button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {ALL_STATES.map((stateName) => {
            const active = status === stateName;
            return (
              <div
                key={stateName}
                className={`px-3 py-2 rounded-lg border text-center transition-colors ${
                  active
                    ? 'bg-[#0F172A] border-[#0F172A] text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-400'
                }`}
              >
                <span className="font-mono text-[11px] font-medium block truncate">
                  {stateName}
                </span>
              </div>
            );
          })}
        </div>
      </Card>

      {/* QR Code + Session Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <Card className="lg:col-span-5 p-6 flex flex-col items-center justify-center text-center">
          {status === 'WAITING FOR QR' && session?.qrDataUrl ? (
            <div className="space-y-3">
              <div className="p-3 bg-white border border-slate-200 rounded-xl inline-block">
                <img
                  src={session.qrDataUrl}
                  alt="QR Code Autentikasi WhatsApp Baileys"
                  className="w-60 h-60 object-contain"
                />
              </div>
              <p className="text-xs font-medium text-slate-900">
                Scan QR ini dari WhatsApp di ponsel SakhaNet
              </p>
              <p className="text-xs text-slate-500">
                Buka WhatsApp &gt; Perangkat Tertaut &gt; Tautkan Perangkat
              </p>
            </div>
          ) : status === 'CONNECTED' ? (
            <div className="space-y-3 py-8">
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center mx-auto">
                <Power className="w-7 h-7" />
              </div>
              <h3 className="text-base font-bold text-slate-900">WhatsApp Terhubung</h3>
              <p className="font-mono text-sm text-slate-700 tabular-nums">
                +{session?.phoneNumber || '-'}
              </p>
              <p className="text-xs text-slate-500">
                Nama Profil: {session?.pushName || 'SakhaNet Official'}
              </p>
            </div>
          ) : (
            <div className="space-y-3 py-8">
              <div className="w-14 h-14 rounded-2xl bg-slate-100 border border-slate-200 text-slate-500 flex items-center justify-center mx-auto">
                <QrCode className="w-7 h-7" />
              </div>
              <h3 className="text-sm font-semibold text-slate-900">
                QR Code Belum Aktif
              </h3>
              <p className="text-xs text-slate-500 max-w-xs">
                Tekan tombol Hubungkan WhatsApp untuk menghasilkan QR Code autentikasi langsung dari server Baileys.
              </p>
            </div>
          )}
        </Card>

        <Card className="lg:col-span-7 p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Detail Sesi Perangkat</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
                <span className="text-slate-500 block">Status Koneksi</span>
                <StatusText status={status} className="mt-1 inline-block text-sm" />
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
                <span className="text-slate-500 block">Nomor Terhubung</span>
                <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums mt-1 block">
                  {session?.phoneNumber ? `+${session.phoneNumber}` : 'Belum ada'}
                </span>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
                <span className="text-slate-500 block">Waktu Aktif Sesi</span>
                <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums mt-1 block">
                  {formatDuration(session?.uptimeSeconds || 0)}
                </span>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
                <span className="text-slate-500 block">Kredensial Lokal</span>
                <span className="font-mono text-sm font-semibold text-slate-900 mt-1 block">
                  {session?.hasSavedCredentials ? 'Tersimpan di Server' : 'Belum Ada'}
                </span>
              </div>
            </div>

            {session?.lastDisconnectReason && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                <span className="font-semibold">Info Sesi Terakhir: </span>
                {session.lastDisconnectReason}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2.5 pt-4 border-t border-slate-200">
            <Button
              variant="success"
              disabled={busy || status === 'CONNECTED'}
              onClick={() =>
                runAction('/api/v1/session/connect', 'POST', 'Menghubungkan ke server WhatsApp...')
              }
            >
              <Power className="w-4 h-4" />
              Hubungkan / Generate QR
            </Button>

            <Button
              variant="outline"
              disabled={busy || status === 'DISCONNECTED'}
              onClick={() =>
                runAction('/api/v1/session/disconnect', 'POST', 'Sesi WhatsApp diputuskan sementara')
              }
            >
              <PowerOff className="w-4 h-4" />
              Putuskan Sementara
            </Button>

            <Button
              variant="secondary"
              disabled={busy || status !== 'CONNECTED'}
              onClick={() =>
                runAction('/api/v1/session/logout', 'POST', 'Berhasil logout dari perangkat WhatsApp')
              }
            >
              <LogOut className="w-4 h-4" />
              Logout Perangkat
            </Button>

            <Button
              variant="danger"
              disabled={busy}
              onClick={() => setWipeModalOpen(true)}
            >
              <Trash2 className="w-4 h-4" />
              Hapus Sesi Lokal
            </Button>
          </div>
        </Card>
      </div>

      {/* Unofficial Baileys Compliance & Meta Cloud API Migration Guide */}
      <Card className="p-6 space-y-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900">
              Catatan Kepatuhan & Risiko Baileys (Non-Resmi) vs Meta Cloud API Resmi
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Gateway ini menggunakan library open-source <span className="font-mono">@whiskeysockets/baileys</span> melalui protokol WhatsApp Web multi-device dan <strong>bukan</strong> WhatsApp Business API resmi dari Meta.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <p className="font-semibold text-slate-900">1. Risiko Pembatasan Nomor</p>
            <p className="text-slate-600 leading-relaxed">
              Pengiriman massal agresif atau pesan tanpa persetujuan dapat memicu pembatasan/blokir nomor oleh sistem anti-spam WhatsApp. Gunakan nomor khusus operasional SakhaNet, bukan nomor pribadi.
            </p>
          </div>
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <p className="font-semibold text-slate-900">2. Kontrol Persetujuan & Throttling</p>
            <p className="text-slate-600 leading-relaxed">
              Selalu aktifkan opsi persetujuan opt-in pelanggan pada menu Kontak Pelanggan serta pertahankan jeda antar pesan (minimal 2.500 ms) untuk menjaga reputasi nomor.
            </p>
          </div>
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <p className="font-semibold text-slate-900">3. Jalur Migrasi ke Meta Cloud API</p>
            <p className="text-slate-600 leading-relaxed">
              Arsitektur gateway memisahkan <span className="font-mono">WhatsAppTransport</span> di backend. Untuk volume enterprise atau jaminan SLA resmi Meta, cukup implementasikan transport baru menuju Graph API v21+ tanpa mengubah integrasi SakhaNet Billing.
            </p>
          </div>
        </div>
      </Card>

      <Modal
        open={wipeModalOpen}
        onClose={() => setWipeModalOpen(false)}
        title="Konfirmasi Hapus Sesi Autentikasi"
        description="Seluruh file kredensial Baileys lokal akan dihapus permanen. Anda perlu scan QR Code ulang untuk menghubungkan kembali."
      >
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Pastikan tidak ada proses pengiriman penting yang sedang berlangsung sebelum menghapus sesi.</span>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setWipeModalOpen(false)}>
              Batal
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                await runAction('/api/v1/session', 'DELETE', 'Sesi autentikasi lokal berhasil dihapus', {
                  confirm: true,
                });
                setWipeModalOpen(false);
              }}
            >
              Ya, Hapus Sesi Sekarang
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
