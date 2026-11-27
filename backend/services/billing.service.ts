import { prisma } from '../lib/prisma.js';
import { isValidWhatsAppPhone, normalizeIndonesianPhone } from '../lib/phone.js';
import { logger } from '../lib/logger.js';
import { enqueueMessage } from './queue.service.js';
import { formatCustomerDueDateLabel, formatRupiah, renderTemplate } from './template.service.js';

export type BillingEventType =
  | 'invoice.created'
  | 'invoice.reminder'
  | 'invoice.overdue'
  | 'payment.success'
  | 'customer.isolated'
  | 'customer.reactivated'
  | 'customer.registered';

export interface BillingEventPayload {
  event_type: BillingEventType;
  event_id: string;
  customer_id: string;
  customer_name?: string;
  phone?: string;
  package_name?: string;
  amount?: number | string;
  due_date?: string;
  payment_date?: string;
  period?: string;
  extra_variables?: Record<string, string | number>;
}

function computeNextSendWindowDate(startHHMM: string, endHHMM: string): Date | undefined {
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  if (!Number.isFinite(sh) || !Number.isFinite(eh)) return undefined;

  const now = new Date();
  const currentMins = now.getHours() * 60 + now.getMinutes();
  const startMins = sh * 60 + (sm || 0);
  const endMins = eh * 60 + (em || 0);

  if (currentMins >= startMins && currentMins <= endMins) {
    return undefined; // Inside window right now
  }

  const target = new Date(now);
  if (currentMins > endMins) {
    target.setDate(target.getDate() + 1);
  }
  target.setHours(sh, sm || 0, 0, 0);
  return target;
}

export async function processBillingEvent(payload: BillingEventPayload): Promise<{
  processed: boolean;
  deduplicated?: boolean;
  skippedReason?: string;
  messageId?: string;
  messageCode?: string;
  scheduledAt?: string;
}> {
  const rule = await prisma.automationRule.findUnique({
    where: { eventType: payload.event_type },
    include: { template: true },
  });

  if (!rule) {
    return { processed: false, skippedReason: `Aturan otomatisasi untuk ${payload.event_type} tidak ditemukan` };
  }

  if (!rule.isEnabled) {
    return { processed: false, skippedReason: `Otomatisasi ${payload.event_type} sedang dinonaktifkan` };
  }

  if (!rule.template || !rule.template.isActive || rule.template.deletedAt) {
    return { processed: false, skippedReason: `Template untuk ${payload.event_type} belum dipilih atau nonaktif` };
  }

  // Lookup or sync customer record from SakhaNet Billing metadata
  let customer = await prisma.customer.findUnique({
    where: { customerCode: payload.customer_id },
  });

  const rawPhone = payload.phone || customer?.phone || '';
  const normalizedPhone = normalizeIndonesianPhone(rawPhone);

  if (!isValidWhatsAppPhone(normalizedPhone)) {
    return {
      processed: false,
      skippedReason: `Nomor WhatsApp pelanggan ${payload.customer_id} tidak valid atau kosong`,
    };
  }

  if (!customer && payload.customer_name) {
    customer = await prisma.customer.create({
      data: {
        customerCode: payload.customer_id,
        name: payload.customer_name,
        phone: normalizedPhone,
        packageName: payload.package_name || 'Paket 5MB',
        monthlyFee: Number(payload.amount || 0) || 100000,
        waConsent: true,
        consentAt: new Date(),
      },
    });
  }

  // Check recipient opt-in consent requirement
  const consentSetting = await prisma.systemSetting.findUnique({
    where: { key: 'require_customer_consent' },
  });
  const requireConsent = (consentSetting?.value ?? 'true') === 'true';

  if (requireConsent && customer && !customer.waConsent) {
    logger.warn('billing', 'Skipped billing event due to missing customer WA opt-in consent', {
      customerCode: payload.customer_id,
      eventType: payload.event_type,
    });
    return {
      processed: false,
      skippedReason: `Pelanggan ${payload.customer_id} belum memberikan persetujuan notifikasi WhatsApp (opt-out)`,
    };
  }

  const variables: Record<string, string> = {
    nama_pelanggan: payload.customer_name || customer?.name || 'Pelanggan SakhaNet',
    id_pelanggan: payload.customer_id,
    paket: payload.package_name || customer?.packageName || 'Paket 5MB',
    nominal: formatRupiah(payload.amount ?? customer?.monthlyFee ?? 100000),
    tanggal_jatuh_tempo:
      payload.due_date ||
      (customer ? formatCustomerDueDateLabel(customer.dueDay, customer.packageName) : '-'),
    no_hp: normalizedPhone,
    kelompok: customer?.groupTag || 'general',
    tanggal_pembayaran: payload.payment_date || new Date().toLocaleDateString('id-ID'),
    periode: payload.period || new Date().toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }),
    ...(payload.extra_variables
      ? Object.fromEntries(Object.entries(payload.extra_variables).map(([k, v]) => [k, String(v)]))
      : {}),
  };

  const renderedMessage = renderTemplate(rule.template.content, variables);
  const idempotencyKey = `billing:${payload.event_type}:${payload.event_id}`;
  const scheduledAt = rule.respectWindow
    ? computeNextSendWindowDate(rule.sendWindowStart, rule.sendWindowEnd)
    : undefined;

  const enqueued = await enqueueMessage({
    to: normalizedPhone,
    message: renderedMessage,
    category: rule.template.category,
    customerId: customer?.id,
    customerCode: payload.customer_id,
    recipientName: variables.nama_pelanggan,
    templateId: rule.template.id,
    mediaUrl: rule.template.mediaUrl,
    mediaType: rule.template.mediaType,
    mediaName: rule.template.mediaName,
    idempotencyKey,
    priority: rule.priority,
    maxRetries: rule.maxRetries,
    scheduledAt,
    source: 'automation',
  });

  await prisma.auditLog.create({
    data: {
      actorType: 'billing_webhook',
      actorLabel: 'SakhaNet Billing',
      action: `billing.event.${payload.event_type}`,
      targetType: 'message',
      targetId: enqueued.message.messageCode,
      metadata: JSON.stringify({
        eventId: payload.event_id,
        customerCode: payload.customer_id,
        deduplicated: enqueued.deduplicated,
      }),
    },
  });

  return {
    processed: true,
    deduplicated: enqueued.deduplicated,
    messageId: enqueued.message.id,
    messageCode: enqueued.message.messageCode,
    scheduledAt: scheduledAt ? scheduledAt.toISOString() : undefined,
  };
}
