import React, { useCallback, useEffect, useState } from 'react';
import { Eye, FileText, Paperclip, RefreshCw, Search } from 'lucide-react';
import { apiRequest, resolveMediaDisplayUrl } from '../lib/api';
import type { MessageRecord } from '../types';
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

export const HistoryView: React.FC = () => {
  const { toast } = useToast();
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [selected, setSelected] = useState<MessageRecord | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: '20',
        ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}),
        ...(search ? { search } : {}),
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
      });
      const res = await apiRequest<{
        items: MessageRecord[];
        pagination: { totalPages: number };
      }>(`/api/v1/messages?${qs}`);
      setMessages(res.items);
      setTotalPages(res.pagination.totalPages);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal memuat riwayat pesan', 'error');
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, search, dateFrom, dateTo, toast]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari kode pesan, nama, nomor WA, atau isi..."
              className="pl-9"
            />
          </div>

          <Select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="ALL">Semua Status</option>
            <option value="QUEUED">QUEUED</option>
            <option value="PROCESSING">PROCESSING</option>
            <option value="SENT">SENT</option>
            <option value="DELIVERED">DELIVERED</option>
            <option value="READ">READ</option>
            <option value="FAILED">FAILED</option>
            <option value="CANCELLED">CANCELLED</option>
          </Select>

          <Input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            title="Dari Tanggal"
          />

          <div className="flex gap-2">
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              title="Sampai Tanggal"
            />
            <Button variant="outline" onClick={loadHistory} title="Refresh">
              <RefreshCw className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {loading ? (
          <TableSkeleton />
        ) : messages.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Belum ada riwayat pengiriman"
              description="Pesan yang dikirim melalui dashboard, REST API, maupun otomatisasi billing akan tercatat di sini."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                  <th className="py-3 px-4 font-medium">ID Pesan</th>
                  <th className="py-3 px-4 font-medium">Penerima</th>
                  <th className="py-3 px-4 font-medium">Kategori & Sumber</th>
                  <th className="py-3 px-4 font-medium">Ringkasan Pesan</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Waktu</th>
                  <th className="py-3 px-4 font-medium text-right">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {messages.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900">
                      {m.messageCode}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-mono text-xs tabular-nums text-slate-900">
                        {m.recipientPhone}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {m.recipientName || m.customerCode || '-'}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">
                      <div>
                        {m.category} · {m.source}
                      </div>
                      {m.mediaName && (
                        <div className="text-[11px] text-sky-700 font-mono flex items-center gap-1 mt-0.5 truncate max-w-[160px]">
                          <Paperclip className="w-3 h-3 shrink-0" />
                          <span className="truncate">{m.mediaName}</span>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-700 max-w-xs truncate">
                      {m.body}
                    </td>
                    <td className="py-2.5 px-4">
                      <StatusText status={m.status} />
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] tabular-nums text-slate-500">
                      {new Date(m.createdAt).toLocaleString('id-ID')}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <Button size="sm" variant="ghost" onClick={() => setSelected(m)}>
                        <Eye className="w-3.5 h-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 text-xs text-slate-500">
            <span className="font-mono tabular-nums">
              Halaman {page} dari {totalPages}
            </span>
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
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={`Detail Pesan ${selected?.messageCode || ''}`}
      >
        {selected && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="text-slate-500 block">Status</span>
                <StatusText status={selected.status} className="text-sm" />
              </div>
              <div>
                <span className="text-slate-500 block">Nomor Tujuan</span>
                <span className="font-mono text-slate-900">{selected.recipientPhone}</span>
              </div>
              <div>
                <span className="text-slate-500 block">ID Pelanggan</span>
                <span className="font-mono text-slate-900">{selected.customerCode || '-'}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Provider Message ID</span>
                <span className="font-mono text-slate-900 break-all">
                  {selected.providerMsgId || '-'}
                </span>
              </div>
            </div>

            {selected.mediaUrl && (
              <div>
                <span className="text-slate-500 block mb-1">Lampiran Media / File</span>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-3">
                  {selected.mediaType === 'image' ? (
                    <img
                      src={resolveMediaDisplayUrl(selected.mediaUrl)}
                      alt={selected.mediaName || 'Lampiran'}
                      className="w-16 h-20 object-cover rounded border border-slate-200 bg-white shrink-0"
                    />
                  ) : (
                    <FileText className="w-6 h-6 text-sky-600 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-900 truncate">
                      {selected.mediaName || 'Lampiran'}
                    </p>
                    <a
                      href={resolveMediaDisplayUrl(selected.mediaUrl)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-600 hover:underline font-mono text-[11px]"
                    >
                      Buka / Unduh File
                    </a>
                  </div>
                </div>
              </div>
            )}

            <div>
              <span className="text-slate-500 block mb-1">Isi Pesan</span>
              <pre className="p-3 rounded-lg bg-slate-50 border border-slate-200 whitespace-pre-wrap font-sans text-slate-800">
                {selected.body}
              </pre>
            </div>

            {selected.errorMessage && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700">
                <span className="font-semibold">Error: </span>
                {selected.errorMessage}
              </div>
            )}

            <div className="space-y-1 pt-2 border-t border-slate-200 font-mono text-[11px] text-slate-600 tabular-nums">
              {selected.scheduledAt && (
                <div>Scheduled: {new Date(selected.scheduledAt).toLocaleString('id-ID')}</div>
              )}
              <div>Queued: {new Date(selected.queuedAt).toLocaleString('id-ID')}</div>
              {selected.sentAt && <div>Sent: {new Date(selected.sentAt).toLocaleString('id-ID')}</div>}
              {selected.deliveredAt && (
                <div>Delivered: {new Date(selected.deliveredAt).toLocaleString('id-ID')}</div>
              )}
              {selected.readAt && <div>Read: {new Date(selected.readAt).toLocaleString('id-ID')}</div>}
              {selected.failedAt && (
                <div>Failed: {new Date(selected.failedAt).toLocaleString('id-ID')}</div>
              )}
              {selected.cancelledAt && (
                <div>Cancelled: {new Date(selected.cancelledAt).toLocaleString('id-ID')}</div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
