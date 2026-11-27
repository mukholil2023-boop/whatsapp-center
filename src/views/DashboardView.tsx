import React, { useState } from 'react';
import { Power, PowerOff, RefreshCw, Send, ArrowRight } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { NavSection, StatisticsData } from '../types';
import {
  Button,
  Card,
  Input,
  Modal,
  StatusText,
  formatDuration,
  useToast,
} from '../components/ui/Primitives';
import {
  DailyDeliveryChart,
  MonthlyDeliveryChart,
  SentFailedRatioBar,
} from '../components/charts/AnalyticsCharts';

interface DashboardViewProps {
  stats: StatisticsData | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNavigate: (section: NavSection) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  stats,
  loading,
  onRefresh,
  onNavigate,
}) => {
  const { toast } = useToast();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [testText, setTestText] = useState(
    'Halo, ini pesan uji coba dari SAKHANET WHATSAPP CENTER.'
  );

  const wa = stats?.whatsapp;
  const isConnected = wa?.status === 'CONNECTED';

  const handleConnect = async () => {
    setBusyAction('connect');
    try {
      await apiRequest('/api/v1/session/connect', { method: 'POST' });
      toast('Memulai sesi koneksi WhatsApp. Silakan cek QR Code.', 'info');
      await onRefresh();
      onNavigate('connection');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghubungkan WhatsApp', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async () => {
    setBusyAction('disconnect');
    try {
      await apiRequest('/api/v1/session/disconnect', { method: 'POST' });
      toast('Koneksi WhatsApp diputuskan.', 'info');
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal memutuskan koneksi', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('test-send');
    try {
      const res = await apiRequest<{ message_id: string }>('/api/v1/messages', {
        method: 'POST',
        body: JSON.stringify({
          to: testPhone,
          message: testText,
          type: 'general',
        }),
      });
      toast(`Pesan uji masuk antrean (${res.message_id})`, 'success');
      setTestModalOpen(false);
      await onRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengirim pesan uji', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action & Real Connection Bar */}
      <Card className="p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <span>Status Sesi Baileys</span>
              <span aria-hidden="true">·</span>
              <StatusText status={wa?.status || 'DISCONNECTED'} />
              {wa?.phoneNumber && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-900 font-medium tabular-nums">
                    +{wa.phoneNumber}
                  </span>
                </>
              )}
            </div>
            <h2 className="text-lg font-bold text-slate-900">
              {isConnected
                ? `Gateway Terhubung (${wa?.pushName || wa?.phoneNumber || 'SakhaNet WA'})`
                : 'Gateway WhatsApp Belum Terhubung'}
            </h2>
            <p className="text-xs text-slate-500">
              {wa?.lastDisconnectReason
                ? wa.lastDisconnectReason
                : isConnected
                  ? `Waktu aktif sesi: ${formatDuration(wa?.uptimeSeconds || 0)}`
                  : 'Klik Hubungkan WhatsApp untuk memulai autentikasi QR Code.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!isConnected ? (
              <Button
                variant="success"
                onClick={handleConnect}
                disabled={busyAction !== null}
              >
                <Power className="w-4 h-4" />
                Hubungkan WhatsApp
              </Button>
            ) : (
              <Button
                variant="danger"
                onClick={handleDisconnect}
                disabled={busyAction !== null}
              >
                <PowerOff className="w-4 h-4" />
                Putuskan Koneksi
              </Button>
            )}
            <Button
              variant="primary"
              onClick={() => setTestModalOpen(true)}
              disabled={busyAction !== null}
            >
              <Send className="w-4 h-4" />
              Tes Pengiriman
            </Button>
            <Button
              variant="outline"
              onClick={onRefresh}
              disabled={loading || busyAction !== null}
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh Status
            </Button>
          </div>
        </div>
      </Card>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <p className="text-xs text-slate-500">Total Pesan Hari Ini</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {stats?.today.total ?? 0}
          </p>
          <div className="flex items-center gap-2 text-xs text-slate-500 mt-2 font-mono tabular-nums">
            <span className="text-emerald-700">{stats?.today.sent ?? 0} berhasil</span>
            <span aria-hidden="true">·</span>
            <span className="text-red-700">{stats?.today.failed ?? 0} gagal</span>
          </div>
        </Card>

        <Card className="p-4">
          <p className="text-xs text-slate-500">Pesan Dalam Antrean</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {stats?.pendingQueueTotal ?? 0}
          </p>
          <div className="flex items-center justify-between text-xs text-slate-500 mt-2">
            <span>Antrean aktif</span>
            <button
              type="button"
              onClick={() => onNavigate('queue')}
              className="text-[#0284C7] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Lihat <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </Card>

        <Card className="p-4">
          <p className="text-xs text-slate-500">Total Pesan Bulan Ini</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {stats?.monthTotal ?? 0}
          </p>
          <p className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
            Persentase sukses: {stats?.today.successRate ?? 100}%
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-xs text-slate-500">Waktu Aktif Gateway</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {formatDuration(stats?.gatewayUptimeSeconds ?? 0)}
          </p>
          <p className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
            {stats?.customerCount ?? 0} pelanggan · {stats?.activeWebhookCount ?? 0} webhook
          </p>
        </Card>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">
            Statistik Pengiriman Harian
          </h3>
          <DailyDeliveryChart data={stats?.dailyChart || []} />
        </Card>

        <Card className="p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">
            Statistik Pengiriman Bulanan
          </h3>
          <MonthlyDeliveryChart data={stats?.monthlyChart || []} />
        </Card>
      </div>

      {/* Sent vs Failed + Queue Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">
            Rasio Pengiriman Hari Ini (Berhasil vs Gagal)
          </h3>
          <SentFailedRatioBar
            sent={stats?.today.sent ?? 0}
            failed={stats?.today.failed ?? 0}
            queued={stats?.today.queued ?? 0}
          />
        </Card>

        <Card className="p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">
            Aktivitas Antrean Pesan
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'DEAD_LETTER', 'CANCELLED'].map(
              (st) => {
                const found = stats?.queueBreakdown.find((q) => q.status === st);
                return (
                  <div key={st} className="p-3 rounded-lg bg-slate-50 border border-slate-200/80">
                    <StatusText status={st} />
                    <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                      {found?.count ?? 0}
                    </p>
                  </div>
                );
              }
            )}
          </div>
        </Card>
      </div>

      <Modal
        open={testModalOpen}
        onClose={() => setTestModalOpen(false)}
        title="Tes Pengiriman Pesan WhatsApp"
        description="Pesan akan masuk ke antrean pengiriman dan diproses jika sesi WhatsApp terhubung."
      >
        <form onSubmit={handleTestSend} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nomor WhatsApp Tujuan (08... atau 628...)
            </label>
            <Input
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="081274057800"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Isi Pesan Uji
            </label>
            <Input
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setTestModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" disabled={busyAction === 'test-send'}>
              <Send className="w-4 h-4" />
              {busyAction === 'test-send' ? 'Mengirim...' : 'Kirim ke Antrean'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
