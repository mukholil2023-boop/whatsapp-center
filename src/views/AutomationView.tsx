import React, { useCallback, useEffect, useState } from 'react';
import { CalendarCheck2, Clock, Play, Save, Send } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  AutomationRuleRecord,
  DueDateAutomationStatus,
  TemplateRecord,
} from '../types';
import {
  Button,
  Card,
  Input,
  Modal,
  Select,
  useToast,
} from '../components/ui/Primitives';

export const AutomationView: React.FC = () => {
  const { toast } = useToast();
  const [rules, setRules] = useState<AutomationRuleRecord[]>([]);
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [dueDateStatus, setDueDateStatus] = useState<DueDateAutomationStatus | null>(null);
  const [jtEnabled, setJtEnabled] = useState(true);
  const [jtSendTime, setJtSendTime] = useState('08:00');
  const [jtTemplateSlug, setJtTemplateSlug] = useState('tagihan-baru');
  const [runDay, setRunDay] = useState<string>('');
  const [savingJt, setSavingJt] = useState(false);
  const [runningJt, setRunningJt] = useState(false);

  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);

  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testEvent, setTestEvent] = useState({
    event_type: 'invoice.created',
    event_id: `INV-${Date.now()}`,
    customer_id: 'PPPOE-39',
    customer_name: 'ANDRE',
    phone: '6285762287674',
    package_name: 'Paket 5MB',
    amount: '100000',
    due_date: '25 November 2026',
  });
  const [simulating, setSimulating] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [rulesData, tplData, jtData] = await Promise.all([
        apiRequest<AutomationRuleRecord[]>('/api/v1/automation/rules'),
        apiRequest<TemplateRecord[]>('/api/v1/templates'),
        apiRequest<DueDateAutomationStatus>('/api/v1/automation/due-date'),
      ]);
      setRules(rulesData);
      setTemplates(tplData);
      setDueDateStatus(jtData);
      setJtEnabled(jtData.enabled);
      setJtSendTime(jtData.sendTime);
      setJtTemplateSlug(jtData.templateSlug);
      setRunDay((prev) => prev || String(jtData.jakartaNow.day));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal memuat aturan otomatisasi', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const saveDueDateSettings = async () => {
    if (!/^\d{2}:\d{2}$/.test(jtSendTime)) {
      toast('Format jam kirim harus HH:MM (contoh 08:00)', 'error');
      return;
    }
    setSavingJt(true);
    try {
      const updated = await apiRequest<DueDateAutomationStatus>('/api/v1/automation/due-date', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: jtEnabled,
          sendTime: jtSendTime,
          templateSlug: jtTemplateSlug,
        }),
      });
      setDueDateStatus(updated);
      if (updated.lastCycleStatus && !updated.lastCycleStatus.ran && updated.lastCycleStatus.reason) {
        toast(`Pengaturan disimpan · ${updated.lastCycleStatus.reason}`, 'info');
      } else if (updated.lastCycleStatus && updated.lastCycleStatus.queuedCount > 0) {
        toast(
          `Pengaturan disimpan & ${updated.lastCycleStatus.queuedCount} tagihan JT langsung masuk antrean`,
          'success'
        );
      } else {
        toast('Pengaturan otomatisasi tagihan jatuh tempo (JT) disimpan', 'success');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan JT', 'error');
    } finally {
      setSavingJt(false);
    }
  };

  const handleRunDueDateNow = async () => {
    const target = Number(runDay) || dueDateStatus?.jakartaNow.day || 1;
    setRunningJt(true);
    try {
      const res = await apiRequest<{
        ran: boolean;
        reason?: string;
        day: number;
        totalMatched: number;
        queuedCount: number;
        deduplicatedCount: number;
        skippedInvalidPhone: number;
      }>('/api/v1/automation/due-date/run', {
        method: 'POST',
        body: JSON.stringify({ day: target }),
      });

      if (!res.ran) {
        toast(res.reason || 'Eksekusi tagihan JT dilewati', 'info');
      } else {
        toast(
          `JT Tgl ${String(res.day).padStart(2, '0')}: ${res.queuedCount} tagihan masuk antrean, ${res.deduplicatedCount} sudah terkirim bulan ini${
            res.skippedInvalidPhone > 0 ? `, ${res.skippedInvalidPhone} nomor belum lengkap` : ''
          }.`,
          res.queuedCount > 0 ? 'success' : 'info'
        );
      }
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menjalankan tagihan JT', 'error');
    } finally {
      setRunningJt(false);
    }
  };

  const updateLocalRule = (id: string, patch: Partial<AutomationRuleRecord>) => {
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const saveRule = async (rule: AutomationRuleRecord) => {
    setSavingId(rule.id);
    try {
      await apiRequest(`/api/v1/automation/rules/${rule.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          isEnabled: rule.isEnabled,
          templateId: rule.templateId,
          sendWindowStart: rule.sendWindowStart,
          sendWindowEnd: rule.sendWindowEnd,
          respectWindow: rule.respectWindow,
          reminderDays: Number(rule.reminderDays),
          maxRetries: Number(rule.maxRetries),
          priority: Number(rule.priority),
        }),
      });
      toast(`Aturan ${rule.eventType} berhasil disimpan`, 'success');
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan aturan', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const handleSimulateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimulating(true);
    try {
      const res = await apiRequest<{
        processed: boolean;
        messageCode?: string;
        skippedReason?: string;
        deduplicated?: boolean;
      }>('/api/v1/automation/events', {
        method: 'POST',
        body: JSON.stringify({
          ...testEvent,
          amount: Number(testEvent.amount) || 0,
        }),
      });
      if (res.processed) {
        toast(
          `Event diproses & masuk antrean (${res.messageCode})${res.deduplicated ? ' [Idempotent]' : ''}`,
          'success'
        );
        setTestModalOpen(false);
      } else {
        toast(res.skippedReason || 'Event dilewati oleh aturan', 'info');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal memproses event billing', 'error');
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Daily JT Automatic Billing Scheduler Card */}
      <Card className="p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-[#0284C7]">
              <CalendarCheck2 className="w-4 h-4" />
              <span>AUTO-JT SCHEDULER (ASIA/JAKARTA WIB)</span>
            </div>
            <h2 className="text-base font-bold text-slate-900 mt-1">
              Otomatisasi Tagihan Harian Sesuai Tanggal Jatuh Tempo (JT)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Setiap hari pada jam kirim yang ditentukan, gateway otomatis mengirim tagihan beserta QRIS ke seluruh kontak aktif yang tanggal jatuh temponya cocok dengan tanggal hari itu (1× per bulan per pelanggan).
            </p>
          </div>

          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-slate-200 bg-slate-50 text-xs font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={jtEnabled}
              onChange={(e) => setJtEnabled(e.target.checked)}
            />
            <span className={jtEnabled ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
              {jtEnabled ? 'Otomatisasi Aktif' : 'Nonaktif'}
            </span>
          </label>
        </div>

        {dueDateStatus && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] text-slate-500">Waktu Server (WIB)</p>
                <p className="text-sm font-bold text-slate-900 mt-0.5 tabular-nums">
                  {dueDateStatus.jakartaNow.fullDateLabel}
                </p>
                <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                  Pukul {dueDateStatus.jakartaNow.hhmm} WIB
                </p>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] text-slate-500">Target JT Hari Ini</p>
                <p className="text-sm font-bold text-slate-900 mt-0.5 tabular-nums">
                  Tanggal {String(dueDateStatus.todaySummary.dueDay).padStart(2, '0')}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {dueDateStatus.todaySummary.readyContacts} kontak siap dari{' '}
                  {dueDateStatus.todaySummary.totalContacts} aktif
                </p>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] text-slate-500">Terkirim Bulan Ini (JT Hari Ini)</p>
                <p className="text-sm font-bold text-emerald-700 mt-0.5 tabular-nums">
                  {dueDateStatus.todaySummary.alreadyQueuedThisMonth} pesan
                </p>
                <p className="text-[11px] text-slate-500">Idempoten per bulan</p>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] text-slate-500">Template & Lampiran</p>
                <p className="text-sm font-bold text-slate-900 mt-0.5 truncate">
                  {dueDateStatus.template?.name || dueDateStatus.templateSlug}
                  {dueDateStatus.template && !dueDateStatus.template.isActive ? ' (Nonaktif)' : ''}
                </p>
                <p className="text-[11px] font-mono text-slate-500 truncate">
                  {dueDateStatus.template?.mediaName || 'Tanpa lampiran'}
                </p>
              </div>
            </div>

            {dueDateStatus.template && !dueDateStatus.template.isActive && (
              <div className="p-3 rounded-lg border border-amber-300 bg-amber-50 text-xs text-amber-900">
                <strong>Perhatian:</strong> Template <strong>{dueDateStatus.template.name}</strong> saat ini berstatus <strong>Nonaktif</strong> sehingga pengiriman otomatis dilewati. Pilih template aktif di bawah ini lalu klik <strong>Simpan Pengaturan JT</strong>, atau aktifkan kembali template tersebut di menu Template Pesan.
              </div>
            )}

            {dueDateStatus.lastCycleStatus?.reason && (
              <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Status scheduler terakhir:{' '}
                  <strong className="text-slate-900">{dueDateStatus.lastCycleStatus.reason}</strong>
                </span>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  Dicek {new Date(dueDateStatus.lastCycleStatus.checkedAt).toLocaleTimeString('id-ID')}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-1">
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jam Kirim Otomatis (WIB)
                </label>
                <div className="relative">
                  <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    type="time"
                    value={jtSendTime}
                    onChange={(e) => setJtSendTime(e.target.value)}
                    className="pl-8 font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="md:col-span-6">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Template Pesan Tagihan (Variabel Kontak + QRIS)
                </label>
                <Select
                  value={jtTemplateSlug}
                  onChange={(e) => setJtTemplateSlug(e.target.value)}
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.slug} disabled={!t.isActive}>
                      {t.name}
                      {!t.isActive ? ' [Nonaktif]' : ''}
                      {t.mediaName ? ` (+ ${t.mediaName})` : ''}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="md:col-span-3 flex justify-end">
                <Button
                  className="w-full"
                  onClick={saveDueDateSettings}
                  disabled={savingJt}
                >
                  <Save className="w-4 h-4" />
                  {savingJt ? 'Menyimpan...' : 'Simpan Pengaturan JT'}
                </Button>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-800">
                  Distribusi Kontak per Tanggal Jatuh Tempo (Klik tanggal untuk memilih eksekusi manual)
                </p>
                <span className="text-[11px] text-slate-500">
                  Nominal dan JT diambil langsung dari data masing-masing kontak
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
                {dueDateStatus.scheduleBreakdown.map((item) => {
                  const isSelected =
                    item.dueDay !== null && String(item.dueDay) === String(runDay);
                  const isToday = item.dueDay === dueDateStatus.jakartaNow.day;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      disabled={item.dueDay === null}
                      onClick={() => item.dueDay !== null && setRunDay(String(item.dueDay))}
                      className={`text-left p-2.5 rounded-md border transition-colors tabular-nums ${
                        item.dueDay === null
                          ? 'border-slate-200 bg-slate-50 text-slate-400 cursor-default'
                          : isSelected
                            ? 'border-[#0284C7] bg-sky-50 text-slate-900 cursor-pointer'
                            : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-xs font-semibold">
                        <span>{item.label}</span>
                        {isToday && (
                          <span className="text-[10px] font-mono text-emerald-700">HARI INI</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {item.readyToSend} siap / {item.total} total
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
                <div className="w-full sm:w-64">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pilih Tanggal JT untuk Jalankan Sekarang
                  </label>
                  <Select value={runDay} onChange={(e) => setRunDay(e.target.value)}>
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => {
                      const matched = dueDateStatus.scheduleBreakdown.find((b) => b.dueDay === d);
                      return (
                        <option key={d} value={String(d)}>
                          Tanggal {String(d).padStart(2, '0')}
                          {matched ? ` (${matched.readyToSend} kontak siap)` : ' (0 kontak)'}
                        </option>
                      );
                    })}
                  </Select>
                </div>

                <Button
                  variant="secondary"
                  onClick={handleRunDueDateNow}
                  disabled={runningJt}
                >
                  <Send className="w-4 h-4" />
                  {runningJt
                    ? 'Memasukkan Antrean...'
                    : `Jalankan Tagihan JT Tgl ${String(Number(runDay) || dueDateStatus.jakartaNow.day).padStart(2, '0')}`}
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Otomatisasi Event SakhaNet Billing
          </h2>
          <p className="text-xs text-slate-500">
            Hubungkan event billing dengan template pesan, jam operasional pengiriman, idempotency, dan batas retry.
          </p>
        </div>
        <Button onClick={() => setTestModalOpen(true)}>
          <Play className="w-4 h-4" />
          Uji Event Billing
        </Button>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Memuat aturan otomatisasi...</Card>
      ) : (
        <div className="space-y-4">
          {rules.map((rule) => (
            <Card key={rule.id} className="p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-mono text-[#0284C7]">
                    <span>{rule.eventType}</span>
                    <span aria-hidden="true">·</span>
                    <span>Prioritas {rule.priority}</span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 mt-0.5">{rule.name}</h3>
                  {rule.description && (
                    <p className="text-xs text-slate-500 mt-0.5">{rule.description}</p>
                  )}
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rule.isEnabled}
                    onChange={(e) => updateLocalRule(rule.id, { isEnabled: e.target.checked })}
                  />
                  <span className={rule.isEnabled ? 'text-emerald-700' : 'text-slate-500'}>
                    {rule.isEnabled ? 'Aktif' : 'Nonaktif'}
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                <div className="lg:col-span-2">
                  <label className="block text-slate-600 mb-1">Template Pesan</label>
                  <Select
                    value={rule.templateId || ''}
                    onChange={(e) =>
                      updateLocalRule(rule.id, { templateId: e.target.value || null })
                    }
                  >
                    <option value="">-- Pilih Template --</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div>
                  <label className="block text-slate-600 mb-1">Jam Kirim</label>
                  <div className="flex items-center gap-1">
                    <Input
                      value={rule.sendWindowStart}
                      onChange={(e) =>
                        updateLocalRule(rule.id, { sendWindowStart: e.target.value })
                      }
                      className="font-mono text-xs"
                    />
                    <span>-</span>
                    <Input
                      value={rule.sendWindowEnd}
                      onChange={(e) =>
                        updateLocalRule(rule.id, { sendWindowEnd: e.target.value })
                      }
                      className="font-mono text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-slate-600 mb-1">Batas Retry</label>
                  <Input
                    type="number"
                    min={0}
                    max={10}
                    value={rule.maxRetries}
                    onChange={(e) =>
                      updateLocalRule(rule.id, { maxRetries: Number(e.target.value) })
                    }
                    className="font-mono"
                  />
                </div>

                <div className="flex items-end justify-between gap-2">
                  <label className="flex items-center gap-1.5 text-xs text-slate-600 pb-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rule.respectWindow}
                      onChange={(e) =>
                        updateLocalRule(rule.id, { respectWindow: e.target.checked })
                      }
                    />
                    Patuhi Jam
                  </label>

                  <Button
                    size="sm"
                    disabled={savingId === rule.id}
                    onClick={() => saveRule(rule)}
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingId === rule.id ? '...' : 'Simpan'}
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={testModalOpen}
        onClose={() => setTestModalOpen(false)}
        title="Simulasi Event dari SakhaNet Billing"
        description="Mengirim payload event ke POST /api/v1/automation/events untuk menguji template, idempotency, dan antrean."
      >
        <form onSubmit={handleSimulateEvent} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Jenis Event</label>
              <Select
                value={testEvent.event_type}
                onChange={(e) => setTestEvent({ ...testEvent, event_type: e.target.value })}
              >
                <option value="invoice.created">invoice.created</option>
                <option value="invoice.reminder">invoice.reminder</option>
                <option value="invoice.overdue">invoice.overdue</option>
                <option value="payment.success">payment.success</option>
                <option value="customer.isolated">customer.isolated</option>
                <option value="customer.reactivated">customer.reactivated</option>
                <option value="customer.registered">customer.registered</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Event ID (Idempotency)
              </label>
              <Input
                value={testEvent.event_id}
                onChange={(e) => setTestEvent({ ...testEvent, event_id: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">ID Pelanggan</label>
              <Input
                value={testEvent.customer_id}
                onChange={(e) => setTestEvent({ ...testEvent, customer_id: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">No. WhatsApp</label>
              <Input
                value={testEvent.phone}
                onChange={(e) => setTestEvent({ ...testEvent, phone: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nama Pelanggan</label>
              <Input
                value={testEvent.customer_name}
                onChange={(e) => setTestEvent({ ...testEvent, customer_name: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Paket & Nominal</label>
              <Select
                value={testEvent.package_name}
                onChange={(e) => {
                  const is10Mb = e.target.value === 'Paket 10MB';
                  setTestEvent({
                    ...testEvent,
                    package_name: is10Mb ? 'Paket 10MB' : 'Paket 5MB',
                    amount: is10Mb ? '150000' : '100000',
                  });
                }}
              >
                <option value="Paket 5MB">Paket 5MB — Rp100.000</option>
                <option value="Paket 10MB">Paket 10MB — Rp150.000</option>
              </Select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setTestModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" disabled={simulating}>
              <Play className="w-4 h-4" />
              {simulating ? 'Memproses...' : 'Kirim Event ke Gateway'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
