import React, { useCallback, useEffect, useState } from 'react';
import { Edit2, FileText, ImageIcon, Paperclip, Plus, QrCode, Trash2, Upload, X } from 'lucide-react';
import { apiRequest, resolveMediaDisplayUrl, uploadMediaFile } from '../lib/api';
import type { TemplateRecord } from '../types';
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

const DYNAMIC_VARS = [
  'nama_pelanggan',
  'id_pelanggan',
  'paket',
  'nominal',
  'tanggal_jatuh_tempo',
  'no_hp',
  'kelompok',
  'periode',
  'tanggal_pembayaran',
];

const SAKHANET_QRIS_ASSET = {
  mediaUrl: '/assets/aistudio/image_ce20c8a0.png',
  mediaType: 'image' as const,
  mediaName: 'QRIS-SKNET-BNG-TMR.png',
};

export const TemplatesView: React.FC = () => {
  const { toast } = useToast();
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TemplateRecord | null>(null);
  const [form, setForm] = useState<{
    name: string;
    category: TemplateRecord['category'];
    content: string;
    mediaUrl: string | null;
    mediaType: 'image' | 'document' | null;
    mediaName: string | null;
    isActive: boolean;
  }>({
    name: '',
    category: 'billing',
    content: '',
    mediaUrl: null,
    mediaType: null,
    mediaName: null,
    isActive: true,
  });
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<TemplateRecord[]>('/api/v1/templates');
      setTemplates(data);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal memuat template pesan', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      category: 'billing',
      content: '',
      mediaUrl: null,
      mediaType: null,
      mediaName: null,
      isActive: true,
    });
    setModalOpen(true);
  };

  const openEdit = (t: TemplateRecord) => {
    setEditing(t);
    setForm({
      name: t.name,
      category: t.category,
      content: t.content,
      mediaUrl: t.mediaUrl || null,
      mediaType: t.mediaType || null,
      mediaName: t.mediaName || null,
      isActive: t.isActive,
    });
    setModalOpen(true);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingMedia(true);
    try {
      const uploaded = await uploadMediaFile(file);
      setForm((prev) => ({
        ...prev,
        mediaUrl: uploaded.mediaUrl,
        mediaType: uploaded.mediaType,
        mediaName: uploaded.mediaName,
      }));
      toast(`Lampiran "${uploaded.mediaName}" berhasil diunggah`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengunggah lampiran', 'error');
    } finally {
      setUploadingMedia(false);
      e.target.value = '';
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await apiRequest(`/api/v1/templates/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        toast('Template diperbarui', 'success');
      } else {
        await apiRequest('/api/v1/templates', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        toast('Template baru ditambahkan', 'success');
      }
      setModalOpen(false);
      await loadTemplates();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan template', 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (t: TemplateRecord) => {
    try {
      await apiRequest(`/api/v1/templates/${t.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !t.isActive }),
      });
      await loadTemplates();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengubah status template', 'error');
    }
  };

  const handleDelete = async (t: TemplateRecord) => {
    try {
      await apiRequest(`/api/v1/templates/${t.id}`, { method: 'DELETE' });
      toast(`Template "${t.name}" dihapus`, 'info');
      await loadTemplates();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghapus template', 'error');
    }
  };

  const filtered =
    categoryFilter === 'all'
      ? templates
      : templates.filter((t) => t.category === categoryFilter);

  const previewRendered = form.content
    .replace(/\{nama_pelanggan\}/g, 'ANDRE')
    .replace(/\{id_pelanggan\}/g, 'PPPOE-39')
    .replace(/\{paket\}/g, 'Paket 5MB')
    .replace(/\{nominal\}/g, '100.000')
    .replace(/\{tanggal_jatuh_tempo\}/g, '25 November 2026')
    .replace(/\{no_hp\}/g, '6285762287674')
    .replace(/\{kelompok\}/g, 'jt-25')
    .replace(/\{tanggal_pembayaran\}/g, new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }))
    .replace(/\{periode\}/g, new Date().toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }));

  return (
    <div className="space-y-5">
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {['all', 'billing', 'reminder', 'payment', 'network', 'support'].map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer whitespace-nowrap shrink-0 ${
                categoryFilter === cat
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {cat === 'all' ? 'Semua' : cat}
            </button>
          ))}
        </div>

        <Button onClick={openCreate}>
          <Plus className="w-4 h-4" />
          Tambah Template
        </Button>
      </Card>

      {loading ? (
        <Card className="p-6">Memuat template pesan...</Card>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Tidak ada template"
          description="Buat template baru dengan variabel dinamis untuk otomatisasi SakhaNet Billing."
          action={<Button onClick={openCreate}>Buat Template</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((tpl) => {
            let vars: string[] = [];
            try {
              vars = JSON.parse(tpl.variables) as string[];
            } catch {
              vars = [];
            }

            return (
              <Card key={tpl.id} className="p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="capitalize">{tpl.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{tpl.slug}</span>
                      </div>
                      <h3 className="text-sm font-bold text-slate-900 mt-0.5">{tpl.name}</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleActive(tpl)}
                      className={`text-xs font-mono font-medium cursor-pointer ${
                        tpl.isActive ? 'text-emerald-700' : 'text-slate-400'
                      }`}
                    >
                      {tpl.isActive ? 'AKTIF' : 'NONAKTIF'}
                    </button>
                  </div>

                  {tpl.mediaUrl && (
                    <div className="flex items-center gap-3 p-2.5 rounded-lg bg-sky-50/70 border border-sky-200/80">
                      {tpl.mediaType === 'image' ? (
                        <img
                          src={resolveMediaDisplayUrl(tpl.mediaUrl)}
                          alt={tpl.mediaName || tpl.name}
                          className="w-14 h-16 object-cover rounded border border-slate-200 bg-white shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded bg-white border border-slate-200 flex items-center justify-center shrink-0">
                          <FileText className="w-5 h-5 text-sky-600" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-800 truncate flex items-center gap-1.5">
                          <Paperclip className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          <span>{tpl.mediaName || 'Lampiran Media'}</span>
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {tpl.mediaType === 'image'
                            ? 'Dikirim otomatis sebagai gambar + caption'
                            : 'Dikirim otomatis sebagai dokumen'}
                        </p>
                      </div>
                    </div>
                  )}

                  <pre className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 text-xs text-slate-700 whitespace-pre-wrap font-sans leading-relaxed">
                    {tpl.content}
                  </pre>

                  {vars.length > 0 && (
                    <div className="text-[11px] text-slate-500 font-mono">
                      Variabel: {vars.map((v) => `{${v}}`).join(' · ')}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                  <Button size="sm" variant="outline" onClick={() => openEdit(tpl)}>
                    <Edit2 className="w-3.5 h-3.5" />
                    Edit
                  </Button>
                  {!tpl.isSystem && (
                    <Button size="sm" variant="danger" onClick={() => handleDelete(tpl)}>
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Template: ${editing.name}` : 'Buat Template Pesan Baru'}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nama Template</label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Kategori</label>
              <Select
                value={form.category}
                onChange={(e) =>
                  setForm({ ...form, category: e.target.value as TemplateRecord['category'] })
                }
              >
                <option value="billing">billing</option>
                <option value="reminder">reminder</option>
                <option value="payment">payment</option>
                <option value="network">network</option>
                <option value="support">support</option>
                <option value="general">general</option>
              </Select>
            </div>
          </div>

          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">
                Lampiran Gambar / QRIS / Dokumen (Opsional)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, ...SAKHANET_QRIS_ASSET }))}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded border border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100 cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  Gunakan QRIS SakhaNet
                </button>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingMedia ? 'Mengunggah...' : 'Upload File'}
                  <input
                    type="file"
                    accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip"
                    onChange={handleFileUpload}
                    className="hidden"
                    disabled={uploadingMedia}
                  />
                </label>
              </div>
            </div>

            {form.mediaUrl ? (
              <div className="flex items-center justify-between gap-3 p-2 rounded bg-white border border-slate-200">
                <div className="flex items-center gap-2.5 min-w-0">
                  {form.mediaType === 'image' ? (
                    <img
                      src={resolveMediaDisplayUrl(form.mediaUrl)}
                      alt={form.mediaName || 'Preview'}
                      className="w-12 h-14 object-cover rounded border border-slate-200 shrink-0"
                    />
                  ) : (
                    <FileText className="w-5 h-5 text-sky-600 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-800 truncate">{form.mediaName}</p>
                    <p className="text-[11px] text-slate-500 font-mono truncate">{form.mediaUrl}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({ ...prev, mediaUrl: null, mediaType: null, mediaName: null }))
                  }
                  className="p-1.5 text-slate-500 hover:text-red-600 cursor-pointer"
                  title="Hapus lampiran"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5" />
                Belum ada lampiran. Template tagihan dapat melampirkan QRIS atau PDF invoice.
              </p>
            )}
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="text-xs font-medium text-slate-700">Variabel Dinamis (klik untuk sisipkan)</label>
            </div>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {DYNAMIC_VARS.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setForm({ ...form, content: form.content + `{${v}}` })}
                  className="px-2 py-1 text-[11px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 rounded cursor-pointer"
                >
                  {`{${v}}`}
                </button>
              ))}
            </div>
            <Textarea
              rows={6}
              value={form.content}
              onChange={(e) => setForm({ ...form, content: e.target.value })}
              required
            />
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <p className="text-[11px] font-medium text-slate-500 mb-1">Preview Hasil Variabel:</p>
            <p className="text-xs text-slate-800 whitespace-pre-wrap">{previewRendered || '-'}</p>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
            />
            Aktifkan template ini untuk otomatisasi & pengiriman
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" disabled={saving || uploadingMedia}>
              {saving ? 'Menyimpan...' : 'Simpan Template'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
