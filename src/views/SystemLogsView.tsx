import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AuditLogRecord, LogEntry } from '../types';
import { Button, Card, Input, Select, StatusText, formatDuration } from '../components/ui/Primitives';

interface HealthData {
  status: string;
  uptimeSeconds: number;
  database: { ok: boolean; latencyMs: number };
  whatsappStatus: string;
  queueWorkerActive: boolean;
  memoryMb: number;
}

interface SystemLogsViewProps {
  liveLogs: LogEntry[];
}

export const SystemLogsView: React.FC<SystemLogsViewProps> = ({ liveLogs }) => {
  const [health, setHealth] = useState<HealthData | null>(null);
  const [systemLogs, setSystemLogs] = useState<LogEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [level, setLevel] = useState('ALL');
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'system' | 'audit'>('system');

  const loadData = useCallback(async () => {
    try {
      const [h, l] = await Promise.all([
        apiRequest<HealthData>('/api/v1/health'),
        apiRequest<{ systemLogs: LogEntry[]; auditLogs: AuditLogRecord[] }>(
          `/api/v1/logs?level=${level}&search=${encodeURIComponent(search)}`
        ),
      ]);
      setHealth(h);
      setSystemLogs(l.systemLogs);
      setAuditLogs(l.auditLogs);
    } catch {
      // ignore
    }
  }, [level, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const mergedLogs = React.useMemo(() => {
    const map = new Map<string, LogEntry>();
    for (const item of [...liveLogs, ...systemLogs]) {
      map.set(item.id, item);
    }
    let arr = Array.from(map.values()).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    if (level !== 'ALL') arr = arr.filter((l) => l.level === level);
    if (search.trim()) {
      const q = search.toLowerCase();
      arr = arr.filter(
        (l) => l.message.toLowerCase().includes(q) || l.module.toLowerCase().includes(q)
      );
    }
    return arr.slice(0, 150);
  }, [liveLogs, systemLogs, level, search]);

  return (
    <div className="space-y-6">
      {/* Server & Gateway Monitoring Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <p className="text-xs text-slate-500">Status Server Gateway</p>
          <p className="text-lg font-bold font-mono text-emerald-700 mt-1 uppercase">
            {health?.status || '-'}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            Uptime: {formatDuration(health?.uptimeSeconds || 0)}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500">Database SQLite / Prisma</p>
          <p className="text-lg font-bold font-mono text-slate-900 mt-1">
            {health?.database.ok ? 'TERHUBUNG' : 'GANGGUAN'}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            Latensi query: {health?.database.latencyMs ?? 0}ms
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500">Message Queue Worker</p>
          <p className="text-lg font-bold font-mono text-slate-900 mt-1">
            {health?.queueWorkerActive ? 'AKTIF' : 'BERHENTI'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Status WA: <StatusText status={health?.whatsappStatus || 'DISCONNECTED'} />
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500">Penggunaan Memori Proses</p>
          <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
            {health?.memoryMb ?? 0} MB
          </p>
          <p className="text-xs text-slate-500 mt-1">Rotasi log harian otomatis (5 MB)</p>
        </Card>
      </div>

      {/* Filter Toolbar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('system')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'system' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Log Sistem
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Audit Trail Keamanan
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tab === 'system' && (
            <>
              <div className="relative w-56">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter pesan log..."
                  className="pl-8 text-xs"
                />
              </div>
              <Select
                value={level}
                onChange={(e) => setLevel(e.target.value)}
                className="w-32 text-xs"
              >
                <option value="ALL">Semua Level</option>
                <option value="INFO">INFO</option>
                <option value="WARN">WARN</option>
                <option value="ERROR">ERROR</option>
              </Select>
            </>
          )}
          <Button variant="outline" size="sm" onClick={loadData}>
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>
        </div>
      </Card>

      {tab === 'system' ? (
        <Card className="bg-[#0A1120] border-slate-800 text-slate-200 p-4 font-mono text-xs overflow-x-auto max-h-[520px] overflow-y-auto space-y-1.5">
          {mergedLogs.length === 0 ? (
            <p className="text-slate-400">Belum ada entri log yang sesuai filter.</p>
          ) : (
            mergedLogs.map((l) => (
              <div key={l.id} className="flex items-start gap-3 py-1 border-b border-slate-800/60">
                <span className="text-slate-500 tabular-nums shrink-0">
                  {new Date(l.timestamp).toLocaleTimeString('id-ID')}
                </span>
                <span
                  className={`shrink-0 font-semibold w-12 ${
                    l.level === 'ERROR'
                      ? 'text-red-400'
                      : l.level === 'WARN'
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                  }`}
                >
                  {l.level}
                </span>
                <span className="text-sky-400 shrink-0 w-24 truncate">[{l.module}]</span>
                <span className="text-slate-100 break-all">
                  {l.message}{' '}
                  {l.meta ? (
                    <span className="text-slate-400">{JSON.stringify(l.meta)}</span>
                  ) : null}
                </span>
              </div>
            ))
          )}
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-4 font-medium">Waktu</th>
                  <th className="py-2.5 px-4 font-medium">Aktor</th>
                  <th className="py-2.5 px-4 font-medium">Aksi</th>
                  <th className="py-2.5 px-4 font-medium">Target</th>
                  <th className="py-2.5 px-4 font-medium">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 px-4 font-mono tabular-nums text-slate-500">
                      {new Date(a.createdAt).toLocaleString('id-ID')}
                    </td>
                    <td className="py-2 px-4 text-slate-900">
                      {a.actorLabel || a.actorType}
                    </td>
                    <td className="py-2 px-4 font-mono text-[#0284C7]">{a.action}</td>
                    <td className="py-2 px-4 font-mono text-slate-600">
                      {a.targetId || a.targetType || '-'}
                    </td>
                    <td className="py-2 px-4 font-mono text-slate-500">{a.ipAddress || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
};
