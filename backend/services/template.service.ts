export function extractTemplateVariables(content: string): string[] {
  const matches = content.match(/\{\s*([a-zA-Z0-9_]+)\s*\}/g) || [];
  const unique = new Set<string>();
  for (const m of matches) {
    unique.add(m.replace(/^\{|\}$/g, '').trim());
  }
  return Array.from(unique);
}

export function renderTemplate(
  content: string,
  variables: Record<string, string | number | undefined | null>
): string {
  return content.replace(/\{\s*([a-zA-Z0-9_]+)\s*\}/g, (full, key: string) => {
    const val = variables[key.trim()];
    if (val === undefined || val === null) {
      return full;
    }
    return String(val);
  });
}

export function formatRupiah(amount: number | string | undefined | null): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return String(amount || '0');
  return new Intl.NumberFormat('id-ID').format(num);
}

export function getJakartaDateParts(now = new Date()): {
  year: number;
  month: number;
  day: number;
  yearMonth: string;
  hhmm: string;
  fullDateLabel: string;
  monthYearLabel: string;
} {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }

  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = map.hour === '24' ? '00' : map.hour;
  const minute = map.minute;

  const monthYearLabel = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    month: 'long',
    year: 'numeric',
  }).format(now);

  const fullDateLabel = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);

  return {
    year,
    month,
    day,
    yearMonth: `${year}-${String(month).padStart(2, '0')}`,
    hhmm: `${hour}:${minute}`,
    fullDateLabel,
    monthYearLabel,
  };
}

export const SAKHANET_PACKAGES = {
  'Paket 5MB': 100000,
  'Paket 10MB': 150000,
} as const;

export type SakhaNetPackageName = keyof typeof SAKHANET_PACKAGES;

export function resolvePackageNameAndFee(
  packageName?: string | null,
  monthlyFee?: number | null
): { packageName: SakhaNetPackageName; monthlyFee: number } {
  if (packageName === 'Paket 10MB') {
    return { packageName: 'Paket 10MB', monthlyFee: 150000 };
  }
  if (packageName === 'Paket 5MB') {
    return { packageName: 'Paket 5MB', monthlyFee: 100000 };
  }
  if (monthlyFee === 150000) {
    return { packageName: 'Paket 10MB', monthlyFee: 150000 };
  }
  return { packageName: 'Paket 5MB', monthlyFee: 100000 };
}

export function formatCustomerDueDateLabel(
  dueDay?: number | null,
  _packageName?: string | null,
  now = new Date()
): string {
  const { monthYearLabel } = getJakartaDateParts(now);
  if (dueDay && Number.isFinite(dueDay) && dueDay >= 1 && dueDay <= 31) {
    return `${String(dueDay).padStart(2, '0')} ${monthYearLabel}`;
  }
  return 'Biasa (Fleksibel)';
}

export interface ContactTemplateSource {
  customerCode: string;
  name: string;
  phone: string;
  packageName: string;
  monthlyFee: number;
  dueDay?: number | null;
  groupTag?: string | null;
}

export function buildCustomerTemplateVariables(
  customer: ContactTemplateSource,
  overrides?: Record<string, string | number>
): Record<string, string> {
  const { fullDateLabel, monthYearLabel } = getJakartaDateParts();
  return {
    nama_pelanggan: customer.name,
    id_pelanggan: customer.customerCode,
    paket: customer.packageName,
    nominal: formatRupiah(customer.monthlyFee),
    tanggal_jatuh_tempo: formatCustomerDueDateLabel(customer.dueDay, customer.packageName),
    no_hp: customer.phone,
    kelompok: customer.groupTag || 'general',
    periode: monthYearLabel,
    tanggal_pembayaran: fullDateLabel,
    ...(overrides
      ? Object.fromEntries(Object.entries(overrides).map(([k, v]) => [k, String(v)]))
      : {}),
  };
}
