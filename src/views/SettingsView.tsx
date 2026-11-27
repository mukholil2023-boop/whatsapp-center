import React, { useCallback, useEffect, useState } from 'react';
import {
  Database,
  Download,
  HardDrive,
  Link2,
  Plus,
  RotateCcw,
  Save,
  Send,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { apiRequest, getAuthToken } from '../lib/api';
import type { BackupFileInfo, SystemSettingRecord } from '../types';
import {
  Button,
  Card,
  Input,
  Modal,
  Select,
  useToast,
} from '../components/ui/Primitives';

interface AdminUserRow {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  role: string;
  isActive: boolean;
  lastLoginAt: string | null;
}

export const SettingsView: React.FC = () => {
  const { toast } = useToast();
  const [settingsMap, setSettingsMap] = useState<Record<string, string>>({});
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testConnResult, setTestConnResult] = useState<string | null>(null);
  const [testSendPhone, setTestSendPhone] = useState('');
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [newUser, setNewUser] = useState({
    username: '',
    fullName: '',
    email: '',
    password: '',
    role: 'OPERATOR',
  });
  const [restoreConfirmFile, setRestoreConfirmFile] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const rows = await apiRequest<SystemSettingRecord[]>('/api/v1/settings');
      const map: Record<string, string> = {};
      for (const r of rows) map[r.key] = r.value;
      setSettingsMap(map);
    } catch {
      // ignore if restricted
    }

    try {
      const bks = await apiRequest<BackupFileInfo[]>('/api/v1/backups');
      setBackups(bks);
    } catch {
      setBackups([]);
    }

    try {
      const usr = await apiRequest<AdminUserRow[]>('/api/auth/users');
      setUsers(usr);
    } catch {
      setUsers([]);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const setField = (key: string, val: string) => {
    setSettingsMap((prev) => ({ ...prev, [key]: val }));
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/v1/settings', {
        method: 'PUT',
        body: JSON.stringify({
          settings: [
            {
              key: 'send_delay_ms',
              value: settingsMap.send_delay_ms || '2500',
              category: 'queue',
            },
            {
              key: 'default_max_retries',
              value: settingsMap.default_max_retries || '3',
              category: 'queue',
            },
            {
              key: 'require_customer_consent',
              value: settingsMap.require_customer_consent || 'true',
              category: 'compliance',
            },
            {
              key: 'billing_base_url',
              value: settingsMap.billing_base_url || '',
              category: 'billing',
            },
            {
              key: 'billing_api_key',
              value: settingsMap.billing_api_key || '',
              category: 'billing',
              isEncrypted: true,
            },
            {
              key: 'billing_webhook_url',
              value: settingsMap.billing_webhook_url || '',
              category: 'billing',
            },
            {
              key: 'billing_webhook_secret',
              value: settingsMap.billing_webhook_secret || '',
              category: 'billing',
              isEncrypted: true,
            },
          ],
        }),
      });
      toast('Pengaturan gateway dan integrasi SakhaNet Billing disimpan', 'success');
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTestBillingConnection = async () => {
    setTestingConn(true);
    setTestConnResult(null);
    try {
      const res = await apiRequest<{
        reachable: boolean;
        statusCode?: number;
        latencyMs: number;
        error?: string;
      }>('/api/v1/billing/test-connection', {
        method: 'POST',
        body: JSON.stringify({ baseUrl: settingsMap.billing_base_url || '' }),
      });
      if (res.reachable) {
        setTestConnResult(`Terhubung (HTTP ${res.statusCode}, latensi ${res.latencyMs}ms)`);
        toast('Koneksi ke server SakhaNet Billing berhasil', 'success');
      } else {
        setTestConnResult(`Gagal: ${res.error}`);
        toast(res.error || 'Server SakhaNet Billing tidak dapat dijangkau', 'error');
      }
    } catch (err) {
      setTestConnResult(err instanceof Error ? err.message : 'Error');
      toast(err instanceof Error ? err.message : 'Gagal menguji koneksi', 'error');
    } finally {
      setTestingConn(false);
    }
  };

  const handleTestSendBilling = async () => {
    if (!testSendPhone.trim()) {
      toast('Masukkan nomor tujuan untuk tes kirim pesan', 'error');
      return;
    }
    try {
      const res = await apiRequest<{ message_id: string }>('/api/v1/messages', {
        method: 'POST',
        body: JSON.stringify({
          to: testSendPhone,
          message: 'Tes integrasi SakhaNet Billing → WhatsApp Gateway berhasil masuk antrean.',
          type: 'billing',
        }),
      });
      toast(`Tes kirim masuk antrean (${res.message_id})`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengirim tes pesan', 'error');
    }
  };

  const handleCreateBackup = async () => {
    try {
      await apiRequest('/api/v1/backups', { method: 'POST' });
      toast('Backup database & kredensial terenkripsi berhasil dibuat', 'success');
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal membuat backup', 'error');
    }
  };

  const handleDownloadBackup = async (filename: string) => {
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/v1/backups/${encodeURIComponent(filename)}/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Gagal mengunduh file backup');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengunduh', 'error');
    }
  };

  const handleRestoreBackup = async () => {
    if (!restoreConfirmFile) return;
    try {
      const res = await apiRequest<{
        restoredTemplates: number;
        restoredSettings: number;
        restoredSessionFiles: number;
      }>(`/api/v1/backups/${encodeURIComponent(restoreConfirmFile)}/restore`, {
        method: 'POST',
      });
      toast(
        `Restore selesai: ${res.restoredTemplates} template, ${res.restoredSettings} pengaturan, ${res.restoredSessionFiles} file sesi`,
        'success'
      );
      setRestoreConfirmFile(null);
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal melakukan restore', 'error');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/auth/users', {
        method: 'POST',
        body: JSON.stringify(newUser),
      });
      toast('Pengguna baru ditambahkan', 'success');
      setUserModalOpen(false);
      setNewUser({ username: '', fullName: '', email: '', password: '', role: 'OPERATOR' });
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal membuat pengguna', 'error');
    }
  };

  const handleDeleteUser = async (id: string) => {
    try {
      await apiRequest(`/api/auth/users/${id}`, { method: 'DELETE' });
      toast('Pengguna dinonaktifkan', 'info');
      await loadAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghapus pengguna', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSaveSettings} className="space-y-6">
        {/* Gateway Rate Limit & Compliance */}
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Pengaturan Antrean & Kepatuhan Gateway
              </h2>
              <p className="text-xs text-slate-500">
                Kontrol jeda pengiriman dan persetujuan penerima untuk menjaga kesehatan nomor WhatsApp.
              </p>
            </div>
            <Button type="submit" disabled={saving}>
              <Save className="w-4 h-4" />
              {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Jeda Antar Pesan (ms)
              </label>
              <Input
                type="number"
                min={500}
                value={settingsMap.send_delay_ms ?? '2500'}
                onChange={(e) => setField('send_delay_ms', e.target.value)}
                className="font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Maksimal Retry Otomatis
              </label>
              <Input
                type="number"
                min={0}
                max={10}
                value={settingsMap.default_max_retries ?? '3'}
                onChange={(e) => setField('default_max_retries', e.target.value)}
                className="font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Wajibkan Persetujuan Opt-In
              </label>
              <Select
                value={settingsMap.require_customer_consent ?? 'true'}
                onChange={(e) => setField('require_customer_consent', e.target.value)}
              >
                <option value="true">Ya — Wajibkan Opt-In (Direkomendasikan)</option>
                <option value="false">Tidak — Kirim ke Semua Pelanggan Terdaftar</option>
              </Select>
            </div>
          </div>
        </Card>

        {/* SakhaNet Billing Integration Module */}
        <Card className="p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Integrasi SakhaNet Billing & PPPoE Management
            </h2>
            <p className="text-xs text-slate-500">
              Modul integrasi terpisah. Gateway tidak mengambil alih fungsi billing atau konfigurasi router PPPoE—Billing hanya memanggil REST API Gateway.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Base URL SakhaNet Billing
              </label>
              <Input
                value={settingsMap.billing_base_url ?? ''}
                onChange={(e) => setField('billing_base_url', e.target.value)}
                placeholder="https://billing.sakhanet.id"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                API Key SakhaNet Billing (Terenkripsi)
              </label>
              <Input
                type="password"
                value={settingsMap.billing_api_key ?? ''}
                onChange={(e) => setField('billing_api_key', e.target.value)}
                placeholder="Masukkan key jika diperlukan"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Webhook URL Penerima di Billing
              </label>
              <Input
                value={settingsMap.billing_webhook_url ?? ''}
                onChange={(e) => setField('billing_webhook_url', e.target.value)}
                placeholder="https://billing.sakhanet.id/api/wa-webhook"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Webhook Secret (Terenkripsi)
              </label>
              <Input
                type="password"
                value={settingsMap.billing_webhook_secret ?? ''}
                onChange={(e) => setField('billing_webhook_secret', e.target.value)}
                placeholder="Secret HMAC-SHA256"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              onClick={handleTestBillingConnection}
              disabled={testingConn}
            >
              <Link2 className="w-4 h-4" />
              {testingConn ? 'Menguji...' : 'Test Connection'}
            </Button>

            <div className="flex items-center gap-2">
              <Input
                value={testSendPhone}
                onChange={(e) => setTestSendPhone(e.target.value)}
                placeholder="No. WA Uji (0812...)"
                className="w-48"
              />
              <Button type="button" variant="secondary" onClick={handleTestSendBilling}>
                <Send className="w-4 h-4" />
                Test Send Message
              </Button>
            </div>

            {testConnResult && (
              <span className="text-xs font-mono text-slate-700">{testConnResult}</span>
            )}
          </div>
        </Card>
      </form>

      {/* Backup & Restore */}
      <Card className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Backup Database & Kredensial Terenkripsi
            </h2>
            <p className="text-xs text-slate-500">
              Mencadangkan file SQLite serta bundle konfigurasi + sesi WhatsApp terenkripsi AES-256-GCM.
            </p>
          </div>
          <Button onClick={handleCreateBackup}>
            <HardDrive className="w-4 h-4" />
            Buat Backup Sekarang
          </Button>
        </div>

        {backups.length === 0 ? (
          <p className="text-xs text-slate-500">Belum ada file backup tersimpan.</p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-4 font-medium">Nama File</th>
                  <th className="py-2.5 px-4 font-medium">Tipe</th>
                  <th className="py-2.5 px-4 font-medium">Ukuran</th>
                  <th className="py-2.5 px-4 font-medium">Dibuat</th>
                  <th className="py-2.5 px-4 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {backups.map((b) => (
                  <tr key={b.filename}>
                    <td className="py-2 px-4 font-mono text-slate-900">{b.filename}</td>
                    <td className="py-2 px-4 text-slate-600">
                      {b.type === 'encrypted_bundle' ? 'Bundle Terenkripsi (.enc)' : 'SQLite (.db)'}
                    </td>
                    <td className="py-2 px-4 font-mono tabular-nums text-slate-600">
                      {Math.max(1, Math.round(b.sizeBytes / 1024))} KB
                    </td>
                    <td className="py-2 px-4 font-mono tabular-nums text-slate-500">
                      {new Date(b.createdAt).toLocaleString('id-ID')}
                    </td>
                    <td className="py-2 px-4 text-right space-x-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleDownloadBackup(b.filename)}
                      >
                        <Download className="w-3.5 h-3.5" />
                        Unduh
                      </Button>
                      {b.type === 'encrypted_bundle' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setRestoreConfirmFile(b.filename)}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Restore
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Admin Users */}
      <Card className="p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">Manajemen Akses Operator</h2>
            <p className="text-xs text-slate-500">
              Role-based access control untuk membatasi manajemen sesi QR dan API key.
            </p>
          </div>
          <Button variant="outline" onClick={() => setUserModalOpen(true)}>
            <UserPlus className="w-4 h-4" />
            Tambah Pengguna
          </Button>
        </div>

        {users.length > 0 && (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-4 font-medium">Username</th>
                  <th className="py-2.5 px-4 font-medium">Nama Lengkap</th>
                  <th className="py-2.5 px-4 font-medium">Role</th>
                  <th className="py-2.5 px-4 font-medium">Login Terakhir</th>
                  <th className="py-2.5 px-4 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2 px-4 font-mono font-semibold text-slate-900">{u.username}</td>
                    <td className="py-2 px-4 text-slate-700">{u.fullName}</td>
                    <td className="py-2 px-4 font-mono text-[#0284C7]">{u.role}</td>
                    <td className="py-2 px-4 font-mono tabular-nums text-slate-500">
                      {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('id-ID') : '-'}
                    </td>
                    <td className="py-2 px-4 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-red-600"
                        onClick={() => handleDeleteUser(u.id)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title="Tambah Akun Operator / Admin"
      >
        <form onSubmit={handleCreateUser} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Username</label>
            <Input
              value={newUser.username}
              onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nama Lengkap</label>
            <Input
              value={newUser.fullName}
              onChange={(e) => setNewUser({ ...newUser, fullName: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
            <Input
              type="password"
              value={newUser.password}
              onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
              minLength={8}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
            <Select
              value={newUser.role}
              onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
            >
              <option value="OPERATOR">OPERATOR (Kirim pesan & kelola pelanggan)</option>
              <option value="ADMIN">ADMIN (Akses penuh termasuk API Key & Backup)</option>
              <option value="VIEWER">VIEWER (Hanya baca)</option>
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setUserModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit">
              <Plus className="w-4 h-4" />
              Buat Akun
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(restoreConfirmFile)}
        onClose={() => setRestoreConfirmFile(null)}
        title="Konfirmasi Restore Konfigurasi & Sesi"
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-700">
            Anda akan memulihkan template, pengaturan, dan kredensial sesi WhatsApp dari file{' '}
            <span className="font-mono font-semibold">{restoreConfirmFile}</span>.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRestoreConfirmFile(null)}>
              Batal
            </Button>
            <Button onClick={handleRestoreBackup}>
              <Database className="w-4 h-4" />
              Ya, Restore Sekarang
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
