import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  CalendarClock,
  Eye,
  FileText,
  Italic,
  Paperclip,
  Play,
  QrCode,
  RefreshCw,
  Send,
  Smile,
  Strikethrough,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest, resolveMediaDisplayUrl, uploadMediaFile } from '../lib/api';
import type { CustomerRecord, ScheduledCampaignRecord, TemplateRecord } from '../types';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  StatusText,
  Textarea,
  useToast,
} from '../components/ui/Primitives';

interface SendMessageViewProps {
  preselectedCustomer?: CustomerRecord | null;
  onSent?: () => void;
}

const SAKHANET_QRIS_ASSET = {
  mediaUrl: '/assets/aistudio/image_ce20c8a0.png',
  mediaType: 'image' as const,
  mediaName: 'QRIS-SKNET-BNG-TMR.png',
};

function defaultScheduleInputValue(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function normalizePhonePreview(input: string): string {
  const digits = input.replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0062')) return '62' + digits.slice(4);
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  return digits;
}

function getJakartaNowLabels(): { fullDateLabel: string; monthYearLabel: string } {
  const now = new Date();
  return {
    fullDateLabel: new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(now),
    monthYearLabel: new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      month: 'long',
      year: 'numeric',
    }).format(now),
  };
}

function formatDueDateFromContact(dueDay?: number | null, packageName?: string): string {
  const { monthYearLabel } = getJakartaNowLabels();
  if (dueDay && dueDay >= 1 && dueDay <= 31) {
    return `${String(dueDay).padStart(2, '0')} ${monthYearLabel}`;
  }
  if (packageName && /biasa/i.test(packageName)) {
    return 'Biasa (Fleksibel)';
  }
  return `25 ${monthYearLabel}`;
}

/**
 * Safely renders WhatsApp-formatted text (*bold*, _italic_, ~strike~) into React nodes without HTML injection.
 */
function renderWhatsAppFormattedLine(line: string, lineIdx: number): React.ReactNode {
  const parts = line.split(/(\*[^*]+\*|_[^_]+_|~[^~]+~)/g);
  return (
    <React.Fragment key={lineIdx}>
      {parts.map((part, idx) => {
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
          return (
            <strong key={idx} className="font-semibold">
              {part.slice(1, -1)}
            </strong>
          );
        }
        if (part.startsWith('_') && part.endsWith('_') && part.length > 2) {
          return (
            <em key={idx} className="italic">
              {part.slice(1, -1)}
            </em>
          );
        }
        if (part.startsWith('~') && part.endsWith('~') && part.length > 2) {
          return (
            <del key={idx} className="line-through">
              {part.slice(1, -1)}
            </del>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
      {lineIdx >= 0 && <br />}
    </React.Fragment>
  );
}

const QUICK_EMOJIS = ['✅', '📶', '💳', '📄', '⚠️', '🙏', '📞', '🌐'];

export const SendMessageView: React.FC<SendMessageViewProps> = ({
  preselectedCustomer,
  onSent,
}) => {
  const { toast } = useToast();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [mode, setMode] = useState<'individual' | 'customer' | 'group'>('individual');
  const [to, setTo] = useState(preselectedCustomer?.phone || '');
  const [customerId, setCustomerId] = useState(preselectedCustomer?.customerCode || '');
  const [recipientName, setRecipientName] = useState(preselectedCustomer?.name || '');
  const [groupState, setGroupState] = useState<'ACTIVE' | 'ISOLATED' | ''>('ACTIVE');
  const [groupTag, setGroupTag] = useState('all');
  const [category, setCategory] = useState('billing');
  const [message, setMessage] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');

  // Media attachment state
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<'image' | 'document' | null>(null);
  const [mediaName, setMediaName] = useState<string | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);

  // Schedule state
  const [sendTiming, setSendTiming] = useState<'now' | 'scheduled'>('now');
  const [scheduleTitle, setScheduleTitle] = useState('');
  const [scheduledAtInput, setScheduledAtInput] = useState(defaultScheduleInputValue);
  const [recurrence, setRecurrence] = useState<'ONCE' | 'DAILY' | 'MONTHLY'>('ONCE');

  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [schedules, setSchedules] = useState<ScheduledCampaignRecord[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [showPreview, setShowPreview] = useState(true);
  const [sending, setSending] = useState(false);

  const loadSchedules = useCallback(async () => {
    setLoadingSchedules(true);
    try {
      const data = await apiRequest<ScheduledCampaignRecord[]>('/api/v1/schedules');
      setSchedules(data);
    } catch {
      // ignore initial load error
    } finally {
      setLoadingSchedules(false);
    }
  }, []);

  useEffect(() => {
    apiRequest<TemplateRecord[]>('/api/v1/templates').then(setTemplates).catch(() => {});
    apiRequest<{ items: CustomerRecord[] }>('/api/v1/customers?limit=100')
      .then((res) => setCustomers(res.items))
      .catch(() => {});
    loadSchedules();
  }, [loadSchedules]);

  useEffect(() => {
    if (preselectedCustomer) {
      setMode('customer');
      setCustomerId(preselectedCustomer.customerCode);
      setTo(preselectedCustomer.phone);
      setRecipientName(preselectedCustomer.name);
    }
  }, [preselectedCustomer]);

  const normalizedPhone = useMemo(() => normalizePhonePreview(to), [to]);

  const uniqueGroupTags = useMemo(() => {
    const tags = new Set<string>(['general']);
    for (const c of customers) {
      if (c.groupTag) tags.add(c.groupTag);
    }
    return Array.from(tags);
  }, [customers]);

  const applyTemplate = (tplId: string) => {
    setSelectedTemplateId(tplId);
    const tpl = templates.find((t) => t.id === tplId);
    if (tpl) {
      setMessage(tpl.content);
      setCategory(tpl.category);
      setMediaUrl(tpl.mediaUrl || null);
      setMediaType(tpl.mediaType || null);
      setMediaName(tpl.mediaName || null);
      if (!scheduleTitle.trim()) {
        setScheduleTitle(`Kirim ${tpl.name} Terjadwal`);
      }
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingMedia(true);
    try {
      const uploaded = await uploadMediaFile(file);
      setMediaUrl(uploaded.mediaUrl);
      setMediaType(uploaded.mediaType);
      setMediaName(uploaded.mediaName);
      toast(`File "${uploaded.mediaName}" siap dilampirkan`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengunggah file', 'error');
    } finally {
      setUploadingMedia(false);
      e.target.value = '';
    }
  };

  const clearMedia = () => {
    setMediaUrl(null);
    setMediaType(null);
    setMediaName(null);
  };

  const handleCustomerPick = (code: string) => {
    setCustomerId(code);
    const found = customers.find((c) => c.customerCode === code);
    if (found) {
      setTo(found.phone);
      setRecipientName(found.name);
    }
  };

  const insertFormat = (wrap: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = message.slice(start, end) || 'teks';
    const next = message.slice(0, start) + `${wrap}${selected}${wrap}` + message.slice(end);
    setMessage(next);
  };

  const insertEmoji = (emoji: string) => {
    const el = textareaRef.current;
    if (!el) {
      setMessage((prev) => prev + emoji);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    setMessage(message.slice(0, start) + emoji + message.slice(end));
  };

  const groupMatchingCustomers = useMemo(() => {
    const tag = groupTag.trim();
    return customers.filter((c) => {
      if (!c.waConsent) return false;
      if (groupState && c.serviceState !== groupState) return false;
      if (tag && tag !== 'all' && c.groupTag !== tag) return false;
      return true;
    });
  }, [customers, groupTag, groupState]);

  const matchedCustomer = useMemo(() => {
    if (mode === 'group') {
      return groupMatchingCustomers[0] || null;
    }
    if (customerId.trim()) {
      const byCode = customers.find((c) => c.customerCode === customerId.trim());
      if (byCode) return byCode;
    }
    if (normalizedPhone) {
      const byPhone = customers.find((c) => c.phone === normalizedPhone);
      if (byPhone) return byPhone;
    }
    return null;
  }, [mode, groupMatchingCustomers, customers, customerId, normalizedPhone]);

  const previewText = useMemo(() => {
    const { fullDateLabel, monthYearLabel } = getJakartaNowLabels();
    const nama = recipientName || matchedCustomer?.name || 'Pelanggan';
    const kode = customerId || matchedCustomer?.customerCode || '-';
    const paket = matchedCustomer?.packageName || 'Paket 5MB';
    const nominalNum = matchedCustomer?.monthlyFee ?? 100000;
    const nominal = new Intl.NumberFormat('id-ID').format(nominalNum);
    const jt = matchedCustomer
      ? formatDueDateFromContact(matchedCustomer.dueDay, matchedCustomer.packageName)
      : fullDateLabel;
    const noHp = normalizedPhone || matchedCustomer?.phone || '-';
    const kelompok =
      matchedCustomer?.groupTag || (groupTag && groupTag !== 'all' ? groupTag : 'general');

    return message
      .replace(/\{\s*nama_pelanggan\s*\}/g, nama)
      .replace(/\{\s*id_pelanggan\s*\}/g, kode)
      .replace(/\{\s*paket\s*\}/g, paket)
      .replace(/\{\s*nominal\s*\}/g, nominal)
      .replace(/\{\s*tanggal_jatuh_tempo\s*\}/g, jt)
      .replace(/\{\s*no_hp\s*\}/g, noHp)
      .replace(/\{\s*kelompok\s*\}/g, kelompok)
      .replace(/\{\s*tanggal_pembayaran\s*\}/g, fullDateLabel)
      .replace(/\{\s*periode\s*\}/g, monthYearLabel);
  }, [message, recipientName, customerId, normalizedPhone, matchedCustomer, groupTag]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) {
      toast('Isi pesan / caption tidak boleh kosong', 'error');
      return;
    }

    if (sendTiming === 'scheduled' && !scheduledAtInput) {
      toast('Pilih tanggal dan jam jadwal pengiriman terlebih dahulu', 'error');
      return;
    }

    setSending(true);
    try {
      // Scheduled Group Campaign flow
      if (mode === 'group' && sendTiming === 'scheduled') {
        const parsedDate = new Date(scheduledAtInput);
        if (Number.isNaN(parsedDate.getTime())) {
          toast('Format waktu jadwal tidak valid', 'error');
          setSending(false);
          return;
        }

        const created = await apiRequest<ScheduledCampaignRecord>('/api/v1/schedules', {
          method: 'POST',
          body: JSON.stringify({
            title:
              scheduleTitle.trim() ||
              `Pengiriman Kelompok (${groupTag || 'all'}) - ${mediaName || category}`,
            group_tag: groupTag || 'all',
            service_state: groupState || null,
            category,
            template_id: selectedTemplateId || null,
            message,
            media_url: mediaUrl,
            media_type: mediaType,
            media_name: mediaName,
            scheduled_at: parsedDate.toISOString(),
            recurrence,
          }),
        });

        toast(
          `Jadwal "${created.title}" disimpan (${created.totalRecipients} target pelanggan). Akan dikirim otomatis pada ${new Date(created.nextRunAt).toLocaleString('id-ID')}.`,
          'success'
        );
        await loadSchedules();
        onSent?.();
        return;
      }

      // Immediate or scheduled single/direct group queue flow
      const payload: Record<string, unknown> = {
        message,
        type: category,
        media_url: mediaUrl,
        media_type: mediaType,
        media_name: mediaName,
        ...(selectedTemplateId ? { template_id: selectedTemplateId } : {}),
        ...(idempotencyKey.trim() ? { idempotency_key: idempotencyKey.trim() } : {}),
      };

      if (sendTiming === 'scheduled' && scheduledAtInput) {
        const d = new Date(scheduledAtInput);
        if (Number.isNaN(d.getTime())) {
          toast('Format waktu jadwal tidak valid', 'error');
          setSending(false);
          return;
        }
        payload.scheduled_at = d.toISOString();
      }

      if (mode === 'individual') {
        payload.to = to;
        payload.recipient_name = recipientName || undefined;
        payload.customer_id = customerId || matchedCustomer?.customerCode || undefined;
      } else if (mode === 'customer') {
        payload.customer_id = customerId;
        payload.to = to || undefined;
        payload.recipient_name = recipientName || undefined;
      } else {
        payload.group_tag = groupTag;
        if (groupState) payload.service_state = groupState;
      }

      const res = await apiRequest<{ message_id?: string; batch_count?: number; deduplicated?: boolean }>(
        '/api/v1/messages',
        { method: 'POST', body: JSON.stringify(payload) }
      );

      if (res.batch_count) {
        toast(`${res.batch_count} pesan kelompok masuk ke antrean pengiriman`, 'success');
      } else if (res.deduplicated) {
        toast(`Request terdeteksi duplikat (idempotency): ${res.message_id}`, 'info');
      } else {
        toast(`Pesan berhasil dimasukkan ke antrean (${res.message_id})`, 'success');
      }
      onSent?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengirim pesan', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleRunScheduleNow = async (item: ScheduledCampaignRecord) => {
    try {
      const res = await apiRequest<{ queuedCount: number }>(
        `/api/v1/schedules/${item.id}/run-now`,
        { method: 'POST' }
      );
      toast(`${res.queuedCount} pesan dari jadwal "${item.title}" masuk ke antrean`, 'success');
      await loadSchedules();
      onSent?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menjalankan jadwal', 'error');
      await loadSchedules();
    }
  };

  const handleCancelSchedule = async (item: ScheduledCampaignRecord) => {
    try {
      await apiRequest(`/api/v1/schedules/${item.id}/cancel`, { method: 'POST' });
      toast(`Jadwal "${item.title}" dibatalkan`, 'info');
      await loadSchedules();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal membatalkan jadwal', 'error');
    }
  };

  const handleDeleteSchedule = async (item: ScheduledCampaignRecord) => {
    try {
      await apiRequest(`/api/v1/schedules/${item.id}`, { method: 'DELETE' });
      toast(`Jadwal "${item.title}" dihapus`, 'info');
      await loadSchedules();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghapus jadwal', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-7 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-base font-bold text-slate-900">Kirim Pesan & File WhatsApp</h2>
              <p className="text-xs text-slate-500">
                Mendukung teks terformat, lampiran QRIS / dokumen, dan jadwal otomatis ke kelompok.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {[
                { id: 'individual', label: 'Individual' },
                { id: 'customer', label: 'ID Pelanggan' },
                { id: 'group', label: 'Kelompok' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMode(tab.id as typeof mode)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    mode === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleSend} className="space-y-4">
            {mode === 'individual' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nomor Tujuan
                  </label>
                  <Input
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    placeholder="081274057800 / +62812..."
                    required
                  />
                  {normalizedPhone && (
                    <p className="text-[11px] font-mono text-slate-500 mt-1">
                      Normalisasi: {normalizedPhone}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nama Pelanggan
                  </label>
                  <Input
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    placeholder={matchedCustomer?.name || 'Nama pelanggan (opsional)'}
                  />
                </div>
                {normalizedPhone && (
                  <div className="sm:col-span-2 text-[11px] px-3 py-2 rounded-md border border-slate-200 bg-slate-50 text-slate-700">
                    {matchedCustomer ? (
                      <span>
                        Kontak cocok:{' '}
                        <strong className="text-slate-900">
                          {matchedCustomer.name} ({matchedCustomer.customerCode})
                        </strong>{' '}
                        · Tagihan Rp
                        {new Intl.NumberFormat('id-ID').format(matchedCustomer.monthlyFee)} · JT{' '}
                        {matchedCustomer.dueDay
                          ? `Tanggal ${String(matchedCustomer.dueDay).padStart(2, '0')}`
                          : 'Biasa'}
                      </span>
                    ) : (
                      <span>
                        Nomor belum terdaftar di Kontak Pelanggan — variabel otomatis memakai nilai default (Rp100.000 & tanggal hari ini).
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {mode === 'customer' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pilih / Ketik ID Pelanggan
                  </label>
                  <Select
                    value={customerId}
                    onChange={(e) => handleCustomerPick(e.target.value)}
                    required
                  >
                    <option value="">-- Pilih Pelanggan --</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.customerCode}>
                        {c.customerCode} — {c.name} ({c.phone})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nomor Tujuan Terkait
                  </label>
                  <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="628..." />
                </div>
              </div>
            )}

            {mode === 'group' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Filter Status Layanan
                  </label>
                  <Select
                    value={groupState}
                    onChange={(e) => setGroupState(e.target.value as typeof groupState)}
                  >
                    <option value="">Semua Status</option>
                    <option value="ACTIVE">Pelanggan Aktif (ACTIVE)</option>
                    <option value="ISOLATED">Pelanggan Terisolir (ISOLATED)</option>
                    <option value="SUSPENDED">Ditangguhkan (SUSPENDED)</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tag Kelompok
                  </label>
                  <Input
                    list="sakhanet-group-tags"
                    value={groupTag}
                    onChange={(e) => setGroupTag(e.target.value)}
                    placeholder="all / general / corporate"
                  />
                  <datalist id="sakhanet-group-tags">
                    <option value="all" />
                    {uniqueGroupTags.map((tag) => (
                      <option key={tag} value={tag} />
                    ))}
                  </datalist>
                </div>
                <div className="sm:col-span-2 p-3 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Pengiriman kelompok hanya mengirim ke pelanggan dengan persetujuan WhatsApp (opt-in) aktif dan mematuhi jeda anti-spam antrean.
                  </span>
                  <span className="font-mono font-semibold text-sky-950 tabular-nums whitespace-nowrap">
                    {groupMatchingCustomers.length} kontak Opt-In siap kirim
                  </span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  ID Pelanggan (Opsional)
                </label>
                <Input
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  placeholder="SKN001"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kategori Pesan
                </label>
                <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="billing">Billing / Tagihan</option>
                  <option value="reminder">Pengingat</option>
                  <option value="payment">Pembayaran</option>
                  <option value="network">Jaringan / PPPoE</option>
                  <option value="support">Layanan Pelanggan</option>
                  <option value="general">Umum</option>
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Muat dari Template
                </label>
                <Select
                  value={selectedTemplateId}
                  onChange={(e) => applyTemplate(e.target.value)}
                >
                  <option value="">-- Tulis Manual --</option>
                  {templates
                    .filter((t) => t.isActive)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </Select>
              </div>
            </div>

            {/* File / QRIS Attachment Box */}
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <label className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5 text-sky-600" />
                    Lampiran File / QRIS / Dokumen (Opsional)
                  </label>
                  <p className="text-[11px] text-slate-500">
                    Mendukung Gambar (PNG/JPG), PDF, Excel, Word, CSV, TXT, ZIP (maks. 10 MB).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMediaUrl(SAKHANET_QRIS_ASSET.mediaUrl);
                      setMediaType(SAKHANET_QRIS_ASSET.mediaType);
                      setMediaName(SAKHANET_QRIS_ASSET.mediaName);
                      toast('QRIS SakhaNet (SKNET, BNG TMR) dilampirkan', 'success');
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    Lampirkan QRIS
                  </button>
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingMedia ? 'Mengunggah...' : 'Pilih File'}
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

              {mediaUrl && (
                <div className="flex items-center justify-between gap-3 p-2.5 rounded-md bg-white border border-slate-200">
                  <div className="flex items-center gap-3 min-w-0">
                    {mediaType === 'image' ? (
                      <img
                        src={resolveMediaDisplayUrl(mediaUrl)}
                        alt={mediaName || 'Lampiran'}
                        className="w-12 h-14 object-cover rounded border border-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded bg-sky-50 border border-sky-200 flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5 text-sky-600" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {mediaName || 'Lampiran Siap Kirim'}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 truncate">
                        Tipe: {mediaType === 'image' ? 'Gambar + Caption' : 'Dokumen / File'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={clearMedia}
                    className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                    title="Hapus lampiran"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="text-xs font-medium text-slate-700">Isi Pesan / Caption File</label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => insertFormat('*')}
                    className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                    title="Tebal (*teks*)"
                  >
                    <Bold className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertFormat('_')}
                    className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                    title="Miring (_teks_)"
                  >
                    <Italic className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertFormat('~')}
                    className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                    title="Coret (~teks~)"
                  >
                    <Strikethrough className="w-3.5 h-3.5" />
                  </button>
                  <span className="h-4 w-px bg-slate-200 mx-1" />
                  {QUICK_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => insertEmoji(em)}
                      className="px-1.5 py-1 text-xs rounded hover:bg-slate-100 cursor-pointer"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              </div>

              <Textarea
                ref={textareaRef}
                rows={7}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Tulis pesan atau caption file multi-baris di sini... Gunakan *tebal*, _miring_, atau emoji."
                required
              />
            </div>

            {/* Schedule Timing Section */}
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                  <CalendarClock className="w-3.5 h-3.5 text-sky-600" />
                  Waktu Pengiriman
                </label>
                <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
                  <button
                    type="button"
                    onClick={() => setSendTiming('now')}
                    className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap shrink-0 ${
                      sendTiming === 'now'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Kirim Sekarang
                  </button>
                  <button
                    type="button"
                    onClick={() => setSendTiming('scheduled')}
                    className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap shrink-0 ${
                      sendTiming === 'scheduled'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Jadwalkan Otomatis
                  </button>
                </div>
              </div>

              {sendTiming === 'scheduled' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {mode === 'group' && (
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Nama / Judul Jadwal
                      </label>
                      <Input
                        value={scheduleTitle}
                        onChange={(e) => setScheduleTitle(e.target.value)}
                        placeholder="Contoh: Tagihan & QRIS Pelanggan Aktif - Desember"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Tanggal & Jam Kirim
                    </label>
                    <Input
                      type="datetime-local"
                      value={scheduledAtInput}
                      onChange={(e) => setScheduledAtInput(e.target.value)}
                      required
                    />
                  </div>
                  {mode === 'group' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Frekuensi Pengulangan
                      </label>
                      <Select
                        value={recurrence}
                        onChange={(e) =>
                          setRecurrence(e.target.value as 'ONCE' | 'DAILY' | 'MONTHLY')
                        }
                      >
                        <option value="ONCE">Sekali Kirim (ONCE)</option>
                        <option value="DAILY">Otomatis Harian (DAILY)</option>
                        <option value="MONTHLY">Otomatis Bulanan (MONTHLY)</option>
                      </Select>
                    </div>
                  )}
                </div>
              )}
            </div>

            {sendTiming === 'now' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Idempotency Key (Opsional — cegah duplikasi request)
                </label>
                <Input
                  value={idempotencyKey}
                  onChange={(e) => setIdempotencyKey(e.target.value)}
                  placeholder="invoice-SKN001-2026-11"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowPreview((p) => !p)}
              >
                <Eye className="w-4 h-4" />
                {showPreview ? 'Sembunyikan Preview' : 'Preview Pesan'}
              </Button>
              <Button type="submit" disabled={sending || uploadingMedia}>
                {sendTiming === 'scheduled' ? (
                  <CalendarClock className="w-4 h-4" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                {sending
                  ? 'Memproses...'
                  : sendTiming === 'scheduled'
                    ? mode === 'group'
                      ? 'Simpan Jadwal Kelompok'
                      : 'Jadwalkan Pesan'
                    : 'Kirim Pesan'}
              </Button>
            </div>
          </form>
        </Card>

        {showPreview && (
          <Card className="lg:col-span-5 p-6 bg-slate-900 border-slate-800 text-white">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-white">Preview Tampilan WhatsApp</h3>
                <p className="text-xs text-slate-400 font-mono tabular-nums">
                  Tujuan:{' '}
                  {mode === 'group'
                    ? `Kelompok (${groupTag || 'all'}${groupState ? ` · ${groupState}` : ''})`
                    : normalizedPhone || recipientName || 'Nomor Pelanggan'}
                </p>
              </div>
              <Smile className="w-4 h-4 text-emerald-400" />
            </div>

            <div className="bg-[#0B141A] rounded-xl p-4 border border-slate-800 min-h-[280px]">
              <div className="max-w-[92%] ml-auto bg-[#005C4B] text-white rounded-lg rounded-tr-xs px-3 py-2.5 text-sm leading-relaxed shadow space-y-2">
                {mediaUrl && mediaType === 'image' && (
                  <div className="rounded overflow-hidden border border-white/10 bg-black/20">
                    <img
                      src={resolveMediaDisplayUrl(mediaUrl)}
                      alt={mediaName || 'Preview Media'}
                      className="w-full max-h-60 object-contain bg-white"
                    />
                  </div>
                )}

                {mediaUrl && mediaType === 'document' && (
                  <div className="flex items-center gap-2.5 p-2.5 rounded bg-black/20 border border-white/10">
                    <FileText className="w-5 h-5 text-emerald-300 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">
                        {mediaName || 'Dokumen Terlampir'}
                      </p>
                      <p className="text-[10px] text-emerald-200/80 font-mono">Dokumen WhatsApp</p>
                    </div>
                  </div>
                )}

                {previewText.trim() ? (
                  <div className="break-words">
                    {previewText.split('\n').map((line, i) => renderWhatsAppFormattedLine(line, i))}
                  </div>
                ) : (
                  <span className="text-emerald-200/70 text-xs italic">
                    Ketik pesan di formulir sebelah kiri atau pilih template untuk melihat pratinjau pesan & lampiran.
                  </span>
                )}
                <div className="text-[10px] text-emerald-200/80 text-right font-mono mt-1">
                  {sendTiming === 'scheduled' && scheduledAtInput
                    ? `Terjadwal ${new Date(scheduledAtInput).toLocaleString('id-ID')}`
                    : new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}{' '}
                  ✓
                </div>
              </div>
            </div>
          </Card>
        )}
      </div>

      {/* Scheduled Group File Campaigns List */}
      <Card className="overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              File & Pesan Terjadwal ke Kelompok Pelanggan
            </h3>
            <p className="text-xs text-slate-500">
              Worker scheduler otomatis mengirim file dan pesan ke seluruh kontak kelompok tepat saat waktu jadwal tiba.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={loadSchedules} disabled={loadingSchedules}>
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Jadwal
          </Button>
        </div>

        {schedules.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Belum ada jadwal pengiriman kelompok"
              description="Pilih tab Kelompok, lampirkan file atau QRIS, lalu pilih 'Jadwalkan Otomatis' untuk mengirim otomatis sesuai jadwal."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                  <th className="py-3 px-4 font-medium">Judul Jadwal</th>
                  <th className="py-3 px-4 font-medium">Target Kelompok</th>
                  <th className="py-3 px-4 font-medium">Lampiran File</th>
                  <th className="py-3 px-4 font-medium">Jadwal Berikutnya</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {schedules.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="text-xs font-semibold text-slate-900">{item.title}</div>
                      <div className="text-[11px] text-slate-500 truncate max-w-xs">
                        {item.message}
                      </div>
                      {item.lastError && (
                        <div className="text-[11px] text-red-600 mt-0.5">{item.lastError}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 font-mono">
                      <div>tag: {item.groupTag}</div>
                      <div className="text-[11px] text-slate-500">
                        {item.serviceState || 'SEMUA'} · {item.totalRecipients} kontak
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {item.mediaUrl ? (
                        <div className="flex items-center gap-2">
                          {item.mediaType === 'image' ? (
                            <img
                              src={resolveMediaDisplayUrl(item.mediaUrl)}
                              alt={item.mediaName || 'Lampiran'}
                              className="w-8 h-9 object-cover rounded border border-slate-200 shrink-0"
                            />
                          ) : (
                            <FileText className="w-4 h-4 text-sky-600 shrink-0" />
                          )}
                          <span className="font-mono text-[11px] text-slate-700 truncate max-w-[140px]">
                            {item.mediaName || 'File'}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">Hanya teks</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] tabular-nums text-slate-700">
                      <div>{new Date(item.nextRunAt).toLocaleString('id-ID')}</div>
                      <div className="text-slate-500">
                        {item.recurrence === 'ONCE'
                          ? 'Sekali kirim'
                          : item.recurrence === 'DAILY'
                            ? 'Ulang harian'
                            : 'Ulang bulanan'}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={item.status} />
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        {item.status !== 'CANCELLED' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleRunScheduleNow(item)}
                            title="Kirim Sekarang"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Kirim
                          </Button>
                        )}
                        {item.status === 'SCHEDULED' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleCancelSchedule(item)}
                            title="Batalkan Jadwal"
                          >
                            <XCircle className="w-3.5 h-3.5 text-amber-600" />
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleDeleteSchedule(item)}
                          title="Hapus Jadwal"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-red-600" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
