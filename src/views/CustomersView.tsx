import React, { useCallback, useEffect, useState } from 'react';
import { Edit2, Plus, Search, Send, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SAKHANET_PACKAGES, type CustomerRecord } from '../types';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Select,
  StatusText,
  TableSkeleton,
  useToast,
} from '../components/ui/Primitives';

interface CustomersViewProps {
  onQuickSend: (customer: CustomerRecord) => void;
}

export const CustomersView: React.FC<CustomersViewProps> = ({ onQuickSend }) => {
  const { toast } = useToast();
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [dueDayFilter, setDueDayFilter] = useState('ALL');
  const [packageFilter, setPackageFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerRecord | null>(null);
  const [form, setForm] = useState({
    customerCode: '',
    name: '',
    phone: '',
    packageName: 'Paket 5MB',
    monthlyFee: '100000',
    dueDay: '',
    serviceState: 'ACTIVE' as 'ACTIVE' | 'ISOLATED' | 'SUSPENDED',
    groupTag: 'general',
    waConsent: true,
    notes: '',
  });
  const [saving, setSaving] = useState(false);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: '25',
        ...(search ? { search } : {}),
        ...(stateFilter !== 'ALL' ? { state: stateFilter } : {}),
        ...(dueDayFilter !== 'ALL' ? { dueDay: dueDayFilter } : {}),
        ...(packageFilter !== 'ALL' ? { packageName: packageFilter } : {}),
      });
      const res = await apiRequest<{
        items: CustomerRecord[];
        pagination: { total: number; totalPages: number };
      }>(`/api/v1/customers?${qs}`);
      setCustomers(res.items);
      setTotalPages(res.pagination.totalPages);
      setTotalCount(res.pagination.total);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal memuat kontak pelanggan', 'error');
    } finally {
      setLoading(false);
    }
  }, [page, search, stateFilter, dueDayFilter, packageFilter, toast]);

  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      customerCode: '',
      name: '',
      phone: '',
      packageName: 'Paket 5MB',
      monthlyFee: '100000',
      dueDay: '',
      serviceState: 'ACTIVE',
      groupTag: 'general',
      waConsent: true,
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (c: CustomerRecord) => {
    setEditing(c);
    const matchedPkg =
      SAKHANET_PACKAGES.find((p) => p.name === c.packageName) ||
      (c.monthlyFee === 150000 ? SAKHANET_PACKAGES[1] : SAKHANET_PACKAGES[0]);
    setForm({
      customerCode: c.customerCode,
      name: c.name,
      phone: c.phone,
      packageName: matchedPkg.name,
      monthlyFee: String(matchedPkg.monthlyFee),
      dueDay: c.dueDay ? String(c.dueDay) : '',
      serviceState: c.serviceState,
      groupTag: c.groupTag,
      waConsent: c.waConsent,
      notes: c.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const parsedDueDay = form.dueDay.trim() ? Number(form.dueDay.trim()) : null;
      const computedGroupTag =
        form.groupTag.trim() && form.groupTag.trim() !== 'general'
          ? form.groupTag.trim()
          : parsedDueDay
            ? `jt-${String(parsedDueDay).padStart(2, '0')}`
            : 'general';

      const payload = {
        customerCode: form.customerCode.trim(),
        name: form.name.trim(),
        phone: form.phone.trim(),
        packageName: form.packageName.trim(),
        monthlyFee: Number(form.monthlyFee) || 0,
        dueDay: parsedDueDay,
        serviceState: form.serviceState,
        groupTag: computedGroupTag,
        waConsent: form.waConsent,
        notes: form.notes.trim() || undefined,
      };
      if (editing) {
        await apiRequest(`/api/v1/customers/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        toast('Data pelanggan diperbarui', 'success');
      } else {
        await apiRequest('/api/v1/customers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast('Pelanggan baru ditambahkan', 'success');
      }
      setModalOpen(false);
      await loadCustomers();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan pelanggan', 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleConsent = async (c: CustomerRecord) => {
    try {
      await apiRequest(`/api/v1/customers/${c.id}`, {
        method: 'PUT',
        body: JSON.stringify({ waConsent: !c.waConsent }),
      });
      toast(`Persetujuan WA untuk ${c.name} ${!c.waConsent ? 'diaktifkan' : 'dinonaktifkan'}`, 'info');
      await loadCustomers();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengubah status persetujuan', 'error');
    }
  };

  const handleDelete = async (c: CustomerRecord) => {
    try {
      await apiRequest(`/api/v1/customers/${c.id}`, { method: 'DELETE' });
      toast(`Kontak ${c.name} dihapus`, 'info');
      await loadCustomers();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghapus pelanggan', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari ID pelanggan, nama, atau nomor WA..."
                className="pl-9"
              />
            </div>
            <Select
              value={stateFilter}
              onChange={(e) => {
                setStateFilter(e.target.value);
                setPage(1);
              }}
              className="w-40"
            >
              <option value="ALL">Semua Layanan</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="ISOLATED">ISOLATED</option>
              <option value="SUSPENDED">SUSPENDED</option>
            </Select>
            <Select
              value={dueDayFilter}
              onChange={(e) => {
                setDueDayFilter(e.target.value);
                setPage(1);
              }}
              className="w-44"
            >
              <option value="ALL">Semua Tanggal JT</option>
              <option value="1">JT Tgl 01</option>
              <option value="5">JT Tgl 05</option>
              <option value="8">JT Tgl 08</option>
              <option value="9">JT Tgl 09</option>
              <option value="10">JT Tgl 10</option>
              <option value="15">JT Tgl 15</option>
              <option value="16">JT Tgl 16</option>
              <option value="17">JT Tgl 17</option>
              <option value="18">JT Tgl 18</option>
              <option value="22">JT Tgl 22</option>
              <option value="25">JT Tgl 25</option>
              <option value="BIASA">JT Biasa</option>
            </Select>
            <Select
              value={packageFilter}
              onChange={(e) => {
                setPackageFilter(e.target.value);
                setPage(1);
              }}
              className="w-40"
            >
              <option value="ALL">Semua Paket</option>
              <option value="Paket 5MB">Paket 5MB</option>
              <option value="Paket 10MB">Paket 10MB</option>
            </Select>
          </div>
          <Button onClick={openCreate}>
            <Plus className="w-4 h-4" />
            Tambah Pelanggan
          </Button>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {loading ? (
          <TableSkeleton />
        ) : customers.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Belum ada kontak pelanggan"
              description="Tambahkan kontak pelanggan SakhaNet atau kirim event registrasi dari SakhaNet Billing untuk sinkronisasi otomatis."
              action={
                <Button onClick={openCreate}>
                  <Plus className="w-4 h-4" />
                  Tambah Pelanggan Pertama
                </Button>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                  <th className="py-3 px-4 font-medium">ID Pelanggan</th>
                  <th className="py-3 px-4 font-medium">Nama & Paket</th>
                  <th className="py-3 px-4 font-medium">No. WhatsApp</th>
                  <th className="py-3 px-4 font-medium">Jatuh Tempo</th>
                  <th className="py-3 px-4 font-medium">Tagihan/Bln</th>
                  <th className="py-3 px-4 font-medium">Layanan</th>
                  <th className="py-3 px-4 font-medium">Persetujuan WA</th>
                  <th className="py-3 px-4 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900">
                      {c.customerCode}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-900 text-xs">{c.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {c.packageName} · {c.groupTag}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-700">
                      {c.phone}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-700">
                      {c.dueDay ? `Tgl ${String(c.dueDay).padStart(2, '0')}` : 'Biasa'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-700">
                      Rp{new Intl.NumberFormat('id-ID').format(c.monthlyFee)}
                    </td>
                    <td className="py-2.5 px-4">
                      <StatusText status={c.serviceState} />
                    </td>
                    <td className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => toggleConsent(c)}
                        className={`text-xs font-medium cursor-pointer underline-offset-2 hover:underline ${
                          c.waConsent ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {c.waConsent ? 'Disetujui (Opt-In)' : 'Opt-Out'}
                      </button>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onQuickSend(c)}
                          title="Kirim Pesan"
                        >
                          <Send className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openEdit(c)}
                          title="Edit"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleDelete(c)}
                          title="Hapus"
                          className="text-red-600 hover:text-red-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 text-xs text-slate-500">
          <span className="font-mono tabular-nums">
            Total {totalCount} kontak · Halaman {page} dari {totalPages}
          </span>
          {totalPages > 1 && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Sebelumnya
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Berikutnya
              </Button>
            </div>
          )}
        </div>
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Data Pelanggan' : 'Tambah Kontak Pelanggan'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">ID Pelanggan</label>
              <Input
                value={form.customerCode}
                onChange={(e) => setForm({ ...form, customerCode: e.target.value })}
                placeholder="PPPOE-01"
                required
                disabled={Boolean(editing)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">No. WhatsApp</label>
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="6281274057800"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nama Pelanggan / PPPoE</label>
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="ANDRE"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Paket Internet</label>
              <Select
                value={form.packageName}
                onChange={(e) => {
                  const chosen =
                    SAKHANET_PACKAGES.find((p) => p.name === e.target.value) || SAKHANET_PACKAGES[0];
                  setForm({
                    ...form,
                    packageName: chosen.name,
                    monthlyFee: String(chosen.monthlyFee),
                  });
                }}
                required
              >
                {SAKHANET_PACKAGES.map((pkg) => (
                  <option key={pkg.name} value={pkg.name}>
                    {pkg.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tagihan Bulanan (Rp)</label>
              <Select
                value={form.monthlyFee}
                onChange={(e) => {
                  const feeNum = Number(e.target.value);
                  const chosen =
                    SAKHANET_PACKAGES.find((p) => p.monthlyFee === feeNum) || SAKHANET_PACKAGES[0];
                  setForm({
                    ...form,
                    packageName: chosen.name,
                    monthlyFee: String(chosen.monthlyFee),
                  });
                }}
                required
              >
                {SAKHANET_PACKAGES.map((pkg) => (
                  <option key={pkg.monthlyFee} value={String(pkg.monthlyFee)}>
                    Rp{new Intl.NumberFormat('id-ID').format(pkg.monthlyFee)} ({pkg.name})
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tanggal JT (1–31)
              </label>
              <Input
                type="number"
                min={1}
                max={31}
                value={form.dueDay}
                onChange={(e) => setForm({ ...form, dueDay: e.target.value })}
                placeholder="Kosong = Biasa"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status Layanan</label>
              <Select
                value={form.serviceState}
                onChange={(e) =>
                  setForm({ ...form, serviceState: e.target.value as typeof form.serviceState })
                }
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="ISOLATED">ISOLATED</option>
                <option value="SUSPENDED">SUSPENDED</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tag Kelompok</label>
              <Input
                value={form.groupTag}
                onChange={(e) => setForm({ ...form, groupTag: e.target.value })}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Catatan (Opsional)</label>
            <Input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Catatan tambahan..."
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.waConsent}
              onChange={(e) => setForm({ ...form, waConsent: e.target.checked })}
              className="rounded border-slate-300"
            />
            Pelanggan menyetujui menerima notifikasi tagihan & layanan via WhatsApp (Opt-In)
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Menyimpan...' : 'Simpan Pelanggan'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
