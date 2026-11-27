import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { QueueJobRecord } from '../types';
import {
  Button,
  Card,
  EmptyState,
  StatusText,
  TableSkeleton,
  useToast,
} from '../components/ui/Primitives';

const QUEUE_TABS = ['ALL', 'PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'DEAD_LETTER', 'CANCELLED'] as const;

export const QueueView: React.FC = () => {
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [jobs, setJobs] = useState<QueueJobRecord[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        jobs: QueueJobRecord[];
        summary: Record<string, number>;
      }>(`/api/v1/queue?status=${statusFilter}`);
      setJobs(res.jobs);
      setSummary(res.summary);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal memuat antrean pesan', 'error');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, toast]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const handleCancel = async (jobId: string) => {
    try {
      await apiRequest(`/api/v1/queue/${jobId}/cancel`, { method: 'POST' });
      toast('Pesan dalam antrean dibatalkan', 'info');
      await loadQueue();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal membatalkan pesan', 'error');
    }
  };

  const handleRetry = async (jobId: string) => {
    try {
      await apiRequest(`/api/v1/queue/${jobId}/retry`, { method: 'POST' });
      toast('Pesan dijadwalkan ulang ke antrean PENDING', 'success');
      await loadQueue();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengulang pengiriman', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {(['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'DEAD_LETTER', 'CANCELLED'] as const).map(
          (st) => (
            <Card key={st} className="p-3.5">
              <StatusText status={st} />
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {summary[st] ?? 0}
              </p>
            </Card>
          )
        )}
      </div>

      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {QUEUE_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === tab
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
        <Button variant="outline" size="sm" onClick={loadQueue}>
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Antrean
        </Button>
      </Card>

      <Card className="overflow-hidden">
        {loading ? (
          <TableSkeleton />
        ) : jobs.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Antrean pesan kosong"
              description="Belum ada pekerjaan pengiriman pada filter status ini."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                  <th className="py-3 px-4 font-medium">ID Pesan</th>
                  <th className="py-3 px-4 font-medium">Tujuan</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Prioritas</th>
                  <th className="py-3 px-4 font-medium">Percobaan</th>
                  <th className="py-3 px-4 font-medium">Jadwal / Error</th>
                  <th className="py-3 px-4 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900">
                      {job.message.messageCode}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-mono text-xs tabular-nums text-slate-900">
                        {job.message.recipientPhone}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {job.message.recipientName || job.message.customerCode || '-'}
                      </div>
                    </td>
                    <td className="py-2.5 px-4">
                      <StatusText status={job.status} />
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-700">
                      P{job.priority}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-700">
                      {job.attempts}/{job.maxRetries}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 max-w-xs truncate">
                      {job.lastError ? (
                        <span className="text-red-700">{job.lastError}</span>
                      ) : (
                        <span className="font-mono tabular-nums">
                          {new Date(job.nextAttemptAt).toLocaleString('id-ID')}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        {job.status === 'PENDING' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleCancel(job.id)}
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Batalkan
                          </Button>
                        )}
                        {['FAILED', 'DEAD_LETTER', 'CANCELLED'].includes(job.status) && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleRetry(job.id)}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Coba Lagi
                          </Button>
                        )}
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
