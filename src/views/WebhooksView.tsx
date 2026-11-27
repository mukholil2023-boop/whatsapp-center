import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Plus, Send, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { WebhookEndpointRecord, WebhookLogRecord } from '../types';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  StatusText,
  useToast,
} from '../components/ui/Primitives';

const WEBHOOK_EVENTS = [
  'message.queued',
  'message.sent',
  'message.delivered',
  'message.read',
  'message.failed',
  'whatsapp.connected',
  'whatsapp.disconnected',
] as const;

export const WebhooksView: React.FC = () => {
  const { toast } = useToast();
  const [endpoints, setEndpoints] = useState<WebhookEndpointRecord[]>([]);
  const [logs, setLogs] = useState<WebhookLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: 'SakhaNet Billing Webhook',
    url: '',
    secret: '',
    events: ['message.sent', 'message.failed', 'whatsapp.connected', 'whatsapp.disconnected'] as string[],
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [eps, logRows] = await Promise.all([
        apiRequest<WebhookEndpointRecord[]>('/api/v1/webhooks'),
        apiRequest<WebhookLogRecord[]>('/api/v1/webhooks/logs'),
      ]);
      setEndpoints(eps);
      setLogs(logRows);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal memuat webhook', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const toggleEvent = (ev: string) => {
    setForm((prev) => ({
      ...prev,
      events: prev.events.includes(ev)
        ? prev.events.filter((x) => x !== ev)
        : [...prev.events, ev],
    }));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ secretOnce: string }>('/api/v1/webhooks', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          url: form.url,
          ...(form.secret.trim() ? { secret: form.secret.trim() } : {}),
          events: form.events,
        }),
      });
      setRevealedSecret(res.secretOnce);
      setModalOpen(false);
      toast('Webhook endpoint berhasil ditambahkan', 'success');
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menambahkan webhook', 'error');
    }
  };

  const handleTest = async (endpointId?: string) => {
    try {
      const res = await apiRequest<Array<{ success: boolean; error?: string }>>(
        '/api/v1/webhooks/test',
        {
          method: 'POST',
          body: JSON.stringify(endpointId ? { endpointId } : {}),
        }
      );
      if (res.length === 0) {
        toast('Tidak ada endpoint webhook aktif', 'info');
      } else if (res.every((r) => r.success)) {
        toast('Uji kirim webhook berhasil (HTTP 2xx)', 'success');
      } else {
        toast(res[0]?.error || 'Pengiriman webhook gagal', 'error');
      }
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menguji webhook', 'error');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest(`/api/v1/webhooks/${id}`, { method: 'DELETE' });
      toast('Webhook dihapus', 'info');
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghapus webhook', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Webhook SakhaNet Billing</h2>
            <p className="text-xs text-slate-500">
              Setiap request ditandatangani dengan <span className="font-mono">X-SakhaNet-Signature</span> (HMAC-SHA256) dan <span className="font-mono">X-SakhaNet-Timestamp</span> untuk proteksi replay.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => handleTest()}>
              <Send className="w-4 h-4" />
              Uji Semua Webhook
            </Button>
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="w-4 h-4" />
              Tambah Webhook
            </Button>
          </div>
        </div>

        {revealedSecret && (
          <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 space-y-2">
            <p className="text-xs font-semibold text-emerald-900">
              Webhook Secret HMAC-SHA256 (tampil sekali):
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 p-2 rounded bg-white border border-emerald-200 font-mono text-xs text-slate-900">
                {revealedSecret}
              </code>
              <Button
                size="sm"
                variant="success"
                onClick={() => {
                  navigator.clipboard.writeText(revealedSecret);
                  toast('Secret disalin', 'success');
                }}
              >
                <Copy className="w-3.5 h-3.5" />
                Salin
              </Button>
            </div>
          </div>
        )}

        {loading ? (
          <p className="text-xs text-slate-500">Memuat daftar webhook...</p>
        ) : endpoints.length === 0 ? (
          <EmptyState
            title="Belum ada endpoint webhook"
            description="Tambahkan URL penerima webhook pada aplikasi SakhaNet Billing untuk menerima pembaruan status pengiriman secara real-time."
            action={<Button onClick={() => setModalOpen(true)}>Tambah Endpoint</Button>}
          />
        ) : (
          <div className="space-y-3">
            {endpoints.map((ep) => {
              let evList: string[] = [];
              try {
                evList = JSON.parse(ep.events) as string[];
              } catch {
                evList = [];
              }
              return (
                <div
                  key={ep.id}
                  className="p-4 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{ep.name}</span>
                      <StatusText status={ep.isActive ? 'ACTIVE' : 'INACTIVE'} />
                    </div>
                    <p className="font-mono text-xs text-[#0284C7] truncate">{ep.url}</p>
                    <p className="font-mono text-[11px] text-slate-500">
                      Events: {evList.join(' · ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button size="sm" variant="outline" onClick={() => handleTest(ep.id)}>
                      <Send className="w-3.5 h-3.5" />
                      Test
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => handleDelete(ep.id)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Delivery Logs */}
      <Card className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-bold text-slate-900">Log Pengiriman Webhook</h3>
        </div>
        {logs.length === 0 ? (
          <div className="p-6 text-xs text-slate-500">Belum ada riwayat pengiriman webhook.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-4 font-medium">Waktu</th>
                  <th className="py-2.5 px-4 font-medium">Event</th>
                  <th className="py-2.5 px-4 font-medium">Endpoint</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">HTTP / Latensi</th>
                  <th className="py-2.5 px-4 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2 px-4 font-mono tabular-nums text-slate-500">
                      {new Date(l.createdAt).toLocaleString('id-ID')}
                    </td>
                    <td className="py-2 px-4 font-mono text-slate-900">{l.event}</td>
                    <td className="py-2 px-4 text-slate-700">{l.endpoint.name}</td>
                    <td className="py-2 px-4">
                      <StatusText status={l.status} />
                    </td>
                    <td className="py-2 px-4 font-mono tabular-nums text-slate-600">
                      {l.responseCode ?? '-'} · {l.latencyMs ?? 0}ms
                    </td>
                    <td className="py-2 px-4 text-red-700 max-w-xs truncate">
                      {l.errorMessage || 'OK'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Tambah Webhook Endpoint"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nama Endpoint</label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">URL Target</label>
            <Input
              type="url"
              value={form.url}
              onChange={(e) => setForm({ ...form, url: e.target.value })}
              placeholder="https://billing.sakhanet.id/api/webhooks/whatsapp"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Webhook Secret (Opsional — generate otomatis jika kosong)
            </label>
            <Input
              value={form.secret}
              onChange={(e) => setForm({ ...form, secret: e.target.value })}
              placeholder="Minimal 8 karakter"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-2">Event yang Diikuti</label>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {WEBHOOK_EVENTS.map((ev) => (
                <label key={ev} className="flex items-center gap-2 cursor-pointer font-mono">
                  <input
                    type="checkbox"
                    checked={form.events.includes(ev)}
                    onChange={() => toggleEvent(ev)}
                  />
                  {ev}
                </label>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit">Simpan Webhook</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
