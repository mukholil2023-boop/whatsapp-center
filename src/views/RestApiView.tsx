import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Key, Play, Plus, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { ApiKeyRecord } from '../types';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Select,
  Textarea,
  useToast,
} from '../components/ui/Primitives';

const ENDPOINTS = [
  { method: 'GET', path: '/api/v1/health', desc: 'Cek kesehatan gateway, database, & worker' },
  { method: 'GET', path: '/api/v1/session', desc: 'Status sesi WhatsApp aktif' },
  { method: 'GET', path: '/api/v1/session/qr', desc: 'Ambil QR code autentikasi aktif' },
  { method: 'POST', path: '/api/v1/session/connect', desc: 'Mulai koneksi Baileys' },
  { method: 'POST', path: '/api/v1/session/logout', desc: 'Logout perangkat WhatsApp' },
  { method: 'POST', path: '/api/v1/messages', desc: 'Kirim pesan ke antrean' },
  { method: 'GET', path: '/api/v1/messages', desc: 'Daftar riwayat pesan (paginated)' },
  { method: 'GET', path: '/api/v1/messages/:id', desc: 'Detail status pesan' },
  { method: 'POST', path: '/api/v1/messages/:id/cancel', desc: 'Batalkan pesan queued' },
  { method: 'GET', path: '/api/v1/templates', desc: 'Daftar template pesan' },
  { method: 'POST', path: '/api/v1/templates', desc: 'Tambah template baru' },
  { method: 'PUT', path: '/api/v1/templates/:id', desc: 'Update template' },
  { method: 'DELETE', path: '/api/v1/templates/:id', desc: 'Hapus template' },
  { method: 'GET', path: '/api/v1/queue', desc: 'Monitor antrean pesan' },
  { method: 'GET', path: '/api/v1/statistics', desc: 'Statistik pengiriman & metrik' },
  { method: 'POST', path: '/api/v1/automation/events', desc: 'Terima event SakhaNet Billing' },
  { method: 'POST', path: '/api/v1/webhooks/test', desc: 'Uji pengiriman webhook' },
];

export const RestApiView: React.FC = () => {
  const { toast } = useToast();
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [newKeyModal, setNewKeyModal] = useState(false);
  const [keyName, setKeyName] = useState('SakhaNet Billing Production');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);

  const [testMethod, setTestMethod] = useState<'GET' | 'POST'>('POST');
  const [testPath, setTestPath] = useState('/api/v1/messages');
  const [testBody, setTestBody] = useState(
    JSON.stringify(
      {
        to: '6281274057800',
        message: 'Tagihan internet SakhaNet Anda sudah tersedia.',
        type: 'billing',
        customer_id: 'SKN001',
        idempotency_key: 'invoice-SKN001-2026-11',
      },
      null,
      2
    )
  );
  const [testOutput, setTestOutput] = useState<string>('');
  const [runningTest, setRunningTest] = useState(false);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<ApiKeyRecord[]>('/api/v1/api-keys');
      setKeys(data);
    } catch {
      // Operator/viewer might not have strict admin permission to view keys
      setKeys([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ rawKeyOnce: string }>('/api/v1/api-keys', {
        method: 'POST',
        body: JSON.stringify({ name: keyName }),
      });
      setRevealedKey(res.rawKeyOnce);
      setNewKeyModal(false);
      toast('API Key baru berhasil dibuat', 'success');
      await loadKeys();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal membuat API Key', 'error');
    }
  };

  const handleRevoke = async (id: string) => {
    try {
      await apiRequest(`/api/v1/api-keys/${id}`, { method: 'DELETE' });
      toast('API Key dicabut', 'info');
      await loadKeys();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mencabut API Key', 'error');
    }
  };

  const runApiPlayground = async () => {
    setRunningTest(true);
    try {
      const res = await apiRequest<unknown>(testPath, {
        method: testMethod,
        ...(testMethod === 'POST' ? { body: testBody } : {}),
      });
      setTestOutput(JSON.stringify({ success: true, data: res }, null, 2));
    } catch (err) {
      setTestOutput(
        JSON.stringify(
          { success: false, error: err instanceof Error ? err.message : 'Request failed' },
          null,
          2
        )
      );
    } finally {
      setRunningTest(false);
    }
  };

  const copyText = (txt: string) => {
    navigator.clipboard.writeText(txt);
    toast('Disalin ke clipboard', 'success');
  };

  return (
    <div className="space-y-6">
      {/* API Keys Management */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Manajemen API Key</h2>
            <p className="text-xs text-slate-500">
              Gunakan header <span className="font-mono">X-API-Key</span> atau{' '}
              <span className="font-mono">Authorization: Bearer skn_live_...</span> dari SakhaNet Billing.
            </p>
          </div>
          <Button onClick={() => setNewKeyModal(true)}>
            <Plus className="w-4 h-4" />
            Buat API Key
          </Button>
        </div>

        {revealedKey && (
          <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 space-y-2">
            <p className="text-xs font-semibold text-emerald-900">
              Simpan API Key ini sekarang. Kunci ini hanya ditampilkan satu kali demi keamanan:
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 p-2 rounded bg-white border border-emerald-200 font-mono text-xs text-slate-900 break-all">
                {revealedKey}
              </code>
              <Button size="sm" variant="success" onClick={() => copyText(revealedKey)}>
                <Copy className="w-3.5 h-3.5" />
                Salin
              </Button>
            </div>
          </div>
        )}

        {loading ? (
          <p className="text-xs text-slate-500">Memuat API Key...</p>
        ) : keys.length === 0 ? (
          <EmptyState
            title="Belum ada API Key aktif"
            description="Buat API Key untuk menghubungkan aplikasi SakhaNet Billing & PPPoE Management ke gateway ini."
            action={
              <Button onClick={() => setNewKeyModal(true)}>
                <Key className="w-4 h-4" />
                Buat API Key Pertama
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-4 font-medium">Nama Integrasi</th>
                  <th className="py-2.5 px-4 font-medium">Prefix</th>
                  <th className="py-2.5 px-4 font-medium">Terakhir Dipakai</th>
                  <th className="py-2.5 px-4 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{k.name}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">{k.keyPrefix}...</td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 tabular-nums">
                      {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString('id-ID') : 'Belum pernah'}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <Button size="sm" variant="danger" onClick={() => handleRevoke(k.id)}>
                        <Trash2 className="w-3.5 h-3.5" />
                        Cabut
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Live API Playground + Endpoint Reference */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-6 p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900">Uji Endpoint REST API</h3>
          <div className="flex gap-2">
            <Select
              value={testMethod}
              onChange={(e) => setTestMethod(e.target.value as 'GET' | 'POST')}
              className="w-28 font-mono"
            >
              <option value="GET">GET</option>
              <option value="POST">POST</option>
            </Select>
            <Input
              value={testPath}
              onChange={(e) => setTestPath(e.target.value)}
              className="font-mono text-xs"
            />
            <Button onClick={runApiPlayground} disabled={runningTest}>
              <Play className="w-4 h-4" />
              Kirim
            </Button>
          </div>

          {testMethod === 'POST' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">JSON Body</label>
              <Textarea
                rows={7}
                value={testBody}
                onChange={(e) => setTestBody(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
          )}

          {testOutput && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Response JSON</label>
              <pre className="p-3 rounded-lg bg-[#0A1120] text-emerald-300 font-mono text-xs overflow-x-auto max-h-64">
                {testOutput}
              </pre>
            </div>
          )}
        </Card>

        <Card className="lg:col-span-6 p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Daftar Endpoint /api/v1</h3>
          <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
            {ENDPOINTS.map((ep) => (
              <div
                key={`${ep.method}-${ep.path}`}
                className="py-2 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono font-semibold text-[#0284C7] mr-2">{ep.method}</span>
                  <span className="font-mono text-slate-900">{ep.path}</span>
                  <p className="text-[11px] text-slate-500 mt-0.5">{ep.desc}</p>
                </div>
                {['GET', 'POST'].includes(ep.method) && !ep.path.includes(':') && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setTestMethod(ep.method as 'GET' | 'POST');
                      setTestPath(ep.path);
                    }}
                  >
                    Coba
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Modal
        open={newKeyModal}
        onClose={() => setNewKeyModal(false)}
        title="Buat API Key Baru"
      >
        <form onSubmit={handleCreateKey} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nama Aplikasi / Server Pemanggil
            </label>
            <Input
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="SakhaNet Billing Core"
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setNewKeyModal(false)}>
              Batal
            </Button>
            <Button type="submit">Generate API Key</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
