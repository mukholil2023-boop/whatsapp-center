import React, { useState } from 'react';
import type { StatisticsData } from '../../types';

export const DailyDeliveryChart: React.FC<{
  data: StatisticsData['dailyChart'];
}> = ({ data }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const maxVal = Math.max(5, ...data.map((d) => d.sent + d.failed));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>7 Hari Terakhir</span>
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#0284C7]" /> Terkirim
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-red-500" /> Gagal
          </span>
        </div>
      </div>

      <div className="h-44 flex items-end justify-between gap-2 pt-4 border-b border-slate-200 pb-2">
        {data.map((item, idx) => {
          const sentPct = Math.round((item.sent / maxVal) * 100);
          const failPct = Math.round((item.failed / maxVal) * 100);
          const isHovered = hoveredIdx === idx;

          return (
            <div
              key={item.date}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="relative flex-1 h-full flex flex-col justify-end items-center gap-1 group"
            >
              {isHovered && (
                <div className="absolute -top-2 z-10 px-2 py-1 rounded bg-slate-900 text-white text-[11px] font-mono tabular-nums whitespace-nowrap shadow">
                  {item.sent} terkirim · {item.failed} gagal
                </div>
              )}
              <div className="w-full max-w-[36px] h-full flex flex-col justify-end gap-0.5">
                {item.failed > 0 && (
                  <div
                    className="w-full bg-red-500 rounded-t-sm transition-all duration-150"
                    style={{ height: `${Math.max(4, failPct)}%` }}
                  />
                )}
                <div
                  className="w-full bg-[#0284C7] group-hover:bg-[#0369A1] rounded-t-sm transition-all duration-150"
                  style={{ height: `${item.sent > 0 ? Math.max(6, sentPct) : 2}%`, opacity: item.sent > 0 ? 1 : 0.15 }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
        {data.map((item) => (
          <div key={item.date} className="flex-1 text-center truncate">
            {item.label}
          </div>
        ))}
      </div>
    </div>
  );
};

export const MonthlyDeliveryChart: React.FC<{
  data: StatisticsData['monthlyChart'];
}> = ({ data }) => {
  const maxVal = Math.max(5, ...data.map((d) => d.total));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>6 Bulan Terakhir</span>
        <span className="font-mono tabular-nums">
          Total: {data.reduce((acc, x) => acc + x.total, 0)} pesan
        </span>
      </div>

      <div className="h-44 flex items-end justify-between gap-3 pt-4 border-b border-slate-200 pb-2">
        {data.map((item) => {
          const pct = Math.round((item.total / maxVal) * 100);
          return (
            <div key={item.month} className="flex-1 h-full flex flex-col justify-end items-center gap-1">
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {item.total}
              </span>
              <div className="w-full max-w-[40px] h-[82%] flex items-end">
                <div
                  className="w-full bg-[#0F172A] hover:bg-[#1E293B] rounded-t-sm transition-all duration-150"
                  style={{ height: `${item.total > 0 ? Math.max(6, pct) : 2}%`, opacity: item.total > 0 ? 1 : 0.15 }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500 font-mono">
        {data.map((item) => (
          <div key={item.month} className="flex-1 text-center truncate">
            {item.month}
          </div>
        ))}
      </div>
    </div>
  );
};

export const SentFailedRatioBar: React.FC<{
  sent: number;
  failed: number;
  queued: number;
}> = ({ sent, failed, queued }) => {
  const total = Math.max(1, sent + failed + queued);
  const sentPct = Math.round((sent / total) * 100);
  const failedPct = Math.round((failed / total) * 100);
  const queuedPct = Math.max(0, 100 - sentPct - failedPct);

  return (
    <div className="space-y-3">
      <div className="h-3 w-full rounded-full overflow-hidden bg-slate-100 flex">
        {sent > 0 && <div className="bg-emerald-600 h-full" style={{ width: `${sentPct}%` }} />}
        {queued > 0 && <div className="bg-amber-500 h-full" style={{ width: `${queuedPct}%` }} />}
        {failed > 0 && <div className="bg-red-600 h-full" style={{ width: `${failedPct}%` }} />}
      </div>
      <div className="grid grid-cols-3 gap-3 text-xs">
        <div>
          <p className="text-slate-500">Berhasil</p>
          <p className="font-mono font-semibold text-emerald-700 tabular-nums mt-0.5">
            {sent} ({sentPct}%)
          </p>
        </div>
        <div>
          <p className="text-slate-500">Dalam Antrean</p>
          <p className="font-mono font-semibold text-amber-700 tabular-nums mt-0.5">
            {queued} ({queuedPct}%)
          </p>
        </div>
        <div>
          <p className="text-slate-500">Gagal</p>
          <p className="font-mono font-semibold text-red-700 tabular-nums mt-0.5">
            {failed} ({failedPct}%)
          </p>
        </div>
      </div>
    </div>
  );
};
