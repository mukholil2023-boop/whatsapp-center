import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { isValidWhatsAppPhone } from '../lib/phone.js';
import { wsHub } from '../ws/hub.js';
import { enqueueMessage } from './queue.service.js';
import {
  buildCustomerTemplateVariables,
  getJakartaDateParts,
  renderTemplate,
} from './template.service.js';

function computeNextRecurrenceDate(current: Date, recurrence: string): Date {
  const next = new Date(current.getTime());
  if (recurrence === 'DAILY') {
    next.setDate(next.getDate() + 1);
  } else if (recurrence === 'MONTHLY') {
    next.setMonth(next.getMonth() + 1);
  }
  return next;
}

class ScheduledCampaignWorker {
  private timer: NodeJS.Timeout | null = null;
  private isProcessing = false;
  private isRunningJt = false;
  private lastJtCheckTimestamp = 0;
  private running = false;
  private lastJtStatus: {
    checkedAt: string;
    ran: boolean;
    reason?: string;
    day: number;
    queuedCount: number;
  } | null = null;

  start(pollIntervalMs = 10000): void {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => {
      this.processDueCampaigns().catch((err) => {
        logger.error('scheduler', 'Scheduled campaign cycle error', {
          error: err instanceof Error ? err.message : String(err),
        });
      });

      if (Date.now() - this.lastJtCheckTimestamp >= 15_000) {
        this.lastJtCheckTimestamp = Date.now();
        this.runDueDateBillingCycle().catch((err) => {
          logger.error('scheduler', 'Auto JT billing cycle error', {
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }
    }, pollIntervalMs);
    this.timer.unref();
    logger.info('scheduler', 'Scheduled group campaign & JT due-date worker started');
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  resetJtCheckTimer(): void {
    this.lastJtCheckTimestamp = 0;
  }

  async executeCampaignById(campaignId: string): Promise<{ queuedCount: number }> {
    const campaign = await prisma.scheduledCampaign.findUnique({
      where: { id: campaignId },
    });
    if (!campaign) {
      throw new Error('Jadwal pengiriman tidak ditemukan');
    }

    await prisma.scheduledCampaign.update({
      where: { id: campaign.id },
      data: { status: 'PROCESSING', lastError: null },
    });

    try {
      const customers = await prisma.customer.findMany({
        where: {
          deletedAt: null,
          waConsent: true,
          ...(campaign.groupTag && campaign.groupTag !== 'all'
            ? { groupTag: campaign.groupTag }
            : {}),
          ...(campaign.serviceState ? { serviceState: campaign.serviceState } : {}),
        },
        take: 500,
      });

      if (customers.length === 0) {
        throw new Error(
          'Tidak ada pelanggan dengan persetujuan WA aktif yang cocok dengan filter kelompok.'
        );
      }

      const runStamp = new Date().toISOString().slice(0, 16);
      let queuedCount = 0;

      for (const c of customers) {
        const vars = buildCustomerTemplateVariables(c);
        const rendered = renderTemplate(campaign.message, vars);

        await enqueueMessage({
          to: c.phone,
          message: rendered,
          category: campaign.category,
          customerId: c.id,
          customerCode: c.customerCode,
          recipientName: c.name,
          templateId: campaign.templateId || undefined,
          mediaUrl: campaign.mediaUrl,
          mediaType: campaign.mediaType,
          mediaName: campaign.mediaName,
          idempotencyKey: `sched:${campaign.id}:${runStamp}:${c.customerCode}`,
          priority: 5,
          source: 'schedule',
        });
        queuedCount++;
      }

      const now = new Date();
      if (campaign.recurrence === 'DAILY' || campaign.recurrence === 'MONTHLY') {
        const nextRunAt = computeNextRecurrenceDate(campaign.nextRunAt, campaign.recurrence);
        await prisma.scheduledCampaign.update({
          where: { id: campaign.id },
          data: {
            status: 'SCHEDULED',
            lastRunAt: now,
            nextRunAt,
            totalRecipients: queuedCount,
          },
        });
      } else {
        await prisma.scheduledCampaign.update({
          where: { id: campaign.id },
          data: {
            status: 'COMPLETED',
            lastRunAt: now,
            totalRecipients: queuedCount,
          },
        });
      }

      wsHub.broadcast('queue:updated', {
        action: 'scheduled_campaign_executed',
        campaignId: campaign.id,
        queuedCount,
      });
      logger.info('scheduler', `Executed scheduled campaign "${campaign.title}"`, {
        campaignId: campaign.id,
        queuedCount,
      });

      return { queuedCount };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Gagal menjalankan jadwal pengiriman';
      await prisma.scheduledCampaign.update({
        where: { id: campaign.id },
        data: {
          status: 'FAILED',
          lastError: errMsg,
        },
      });
      throw err;
    }
  }

  async processDueCampaigns(): Promise<number> {
    if (this.isProcessing) return 0;
    this.isProcessing = true;

    try {
      const now = new Date();
      const dueList = await prisma.scheduledCampaign.findMany({
        where: {
          status: 'SCHEDULED',
          nextRunAt: { lte: now },
        },
        orderBy: { nextRunAt: 'asc' },
        take: 10,
      });

      let executed = 0;
      for (const c of dueList) {
        try {
          await this.executeCampaignById(c.id);
          executed++;
        } catch (err) {
          logger.error('scheduler', `Scheduled campaign "${c.title}" failed`, {
            campaignId: c.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return executed;
    } finally {
      this.isProcessing = false;
    }
  }

  async runDueDateBillingCycle(options?: {
    targetDay?: number;
    forceIgnoreTime?: boolean;
  }): Promise<{
    ran: boolean;
    reason?: string;
    day: number;
    yearMonth: string;
    totalMatched: number;
    queuedCount: number;
    deduplicatedCount: number;
    skippedInvalidPhone: number;
  }> {
    const jakarta = getJakartaDateParts();
    const dayToRun = options?.targetDay ?? jakarta.day;

    if (this.isRunningJt) {
      return {
        ran: false,
        reason: 'Siklus tagihan JT sedang berjalan',
        day: dayToRun,
        yearMonth: jakarta.yearMonth,
        totalMatched: 0,
        queuedCount: 0,
        deduplicatedCount: 0,
        skippedInvalidPhone: 0,
      };
    }

    this.isRunningJt = true;
    try {
      const settingsRows = await prisma.systemSetting.findMany({
        where: {
          key: {
            in: [
              'auto_jt_enabled',
              'auto_jt_send_time',
              'auto_jt_template_slug',
              'require_customer_consent',
            ],
          },
        },
      });
      const settingMap = new Map(settingsRows.map((s) => [s.key, s.value]));

      const enabled = (settingMap.get('auto_jt_enabled') ?? 'true') === 'true';
      const sendTime = settingMap.get('auto_jt_send_time') || '08:00';
      const templateSlug = settingMap.get('auto_jt_template_slug') || 'tagihan-baru';
      const requireConsent = (settingMap.get('require_customer_consent') ?? 'true') === 'true';

      if (!options?.forceIgnoreTime) {
        if (!enabled) {
          const reason = 'Otomatisasi tagihan JT sedang dinonaktifkan';
          this.lastJtStatus = {
            checkedAt: new Date().toISOString(),
            ran: false,
            reason,
            day: dayToRun,
            queuedCount: 0,
          };
          return {
            ran: false,
            reason,
            day: dayToRun,
            yearMonth: jakarta.yearMonth,
            totalMatched: 0,
            queuedCount: 0,
            deduplicatedCount: 0,
            skippedInvalidPhone: 0,
          };
        }
        if (jakarta.hhmm < sendTime) {
          const reason = `Menunggu jam kirim (${sendTime} WIB, sekarang ${jakarta.hhmm} WIB)`;
          this.lastJtStatus = {
            checkedAt: new Date().toISOString(),
            ran: false,
            reason,
            day: dayToRun,
            queuedCount: 0,
          };
          return {
            ran: false,
            reason,
            day: dayToRun,
            yearMonth: jakarta.yearMonth,
            totalMatched: 0,
            queuedCount: 0,
            deduplicatedCount: 0,
            skippedInvalidPhone: 0,
          };
        }
      }

      const template = await prisma.messageTemplate.findFirst({
        where: {
          OR: [{ slug: templateSlug }, { id: templateSlug }],
          deletedAt: null,
          isActive: true,
        },
      });
      if (!template) {
        const reason = `Template tagihan "${templateSlug}" nonaktif atau tidak ditemukan. Pilih template aktif di menu Otomatisasi.`;
        if (this.lastJtStatus?.reason !== reason) {
          logger.warn('scheduler', reason, { templateSlug, day: dayToRun });
        }
        this.lastJtStatus = {
          checkedAt: new Date().toISOString(),
          ran: false,
          reason,
          day: dayToRun,
          queuedCount: 0,
        };
        return {
          ran: false,
          reason,
          day: dayToRun,
          yearMonth: jakarta.yearMonth,
          totalMatched: 0,
          queuedCount: 0,
          deduplicatedCount: 0,
          skippedInvalidPhone: 0,
        };
      }

      const customers = await prisma.customer.findMany({
        where: {
          deletedAt: null,
          serviceState: 'ACTIVE',
          dueDay: dayToRun,
          ...(requireConsent ? { waConsent: true } : {}),
        },
        orderBy: { customerCode: 'asc' },
      });

      let queuedCount = 0;
      let deduplicatedCount = 0;
      let skippedInvalidPhone = 0;

      const dayPadded = String(dayToRun).padStart(2, '0');

      for (const c of customers) {
        if (!isValidWhatsAppPhone(c.phone)) {
          skippedInvalidPhone++;
          continue;
        }

        const vars = buildCustomerTemplateVariables(c);
        const body = renderTemplate(template.content, vars);
        const idempotencyKey = `auto-jt:${jakarta.yearMonth}:${dayPadded}:${c.customerCode}`;

        const res = await enqueueMessage({
          to: c.phone,
          message: body,
          category: template.category,
          customerId: c.id,
          customerCode: c.customerCode,
          recipientName: c.name,
          templateId: template.id,
          mediaUrl: template.mediaUrl,
          mediaType: template.mediaType,
          mediaName: template.mediaName,
          idempotencyKey,
          priority: 3,
          source: 'automation',
        });

        if (res.deduplicated) {
          deduplicatedCount++;
        } else {
          queuedCount++;
        }
      }

      if (queuedCount > 0) {
        logger.info('scheduler', `Auto JT Tgl ${dayPadded}: ${queuedCount} tagihan masuk antrean`, {
          day: dayToRun,
          yearMonth: jakarta.yearMonth,
          queuedCount,
          deduplicatedCount,
        });
        await prisma.auditLog.create({
          data: {
            actorType: 'system',
            actorLabel: 'Auto JT Scheduler',
            action: 'automation.due_date_dispatched',
            targetType: 'due_day',
            targetId: `${jakarta.yearMonth}-${dayPadded}`,
            metadata: JSON.stringify({
              day: dayToRun,
              queuedCount,
              deduplicatedCount,
              skippedInvalidPhone,
            }),
          },
        });
      }

      this.lastJtStatus = {
        checkedAt: new Date().toISOString(),
        ran: true,
        reason:
          queuedCount > 0
            ? `${queuedCount} tagihan JT Tgl ${dayPadded} masuk antrean`
            : deduplicatedCount > 0
              ? `Semua (${deduplicatedCount}) tagihan JT Tgl ${dayPadded} bulan ini sudah terkirim`
              : `Tidak ada kontak aktif siap kirim pada JT Tgl ${dayPadded}`,
        day: dayToRun,
        queuedCount,
      };

      return {
        ran: true,
        day: dayToRun,
        yearMonth: jakarta.yearMonth,
        totalMatched: customers.length,
        queuedCount,
        deduplicatedCount,
        skippedInvalidPhone,
      };
    } finally {
      this.isRunningJt = false;
    }
  }

  async getDueDateAutomationStatus() {
    const jakarta = getJakartaDateParts();
    const settingsRows = await prisma.systemSetting.findMany({
      where: {
        key: {
          in: ['auto_jt_enabled', 'auto_jt_send_time', 'auto_jt_template_slug'],
        },
      },
    });
    const map = new Map(settingsRows.map((s) => [s.key, s.value]));

    const templateSlug = map.get('auto_jt_template_slug') || 'tagihan-baru';
    const template = await prisma.messageTemplate.findFirst({
      where: {
        OR: [{ slug: templateSlug }, { id: templateSlug }],
        deletedAt: null,
      },
      select: { id: true, slug: true, name: true, mediaName: true, isActive: true },
    });

    const customers = await prisma.customer.findMany({
      where: { deletedAt: null, serviceState: 'ACTIVE' },
      select: { dueDay: true, waConsent: true, phone: true },
    });

    // Aggregate per dueDay
    const dayBuckets = new Map<number | null, { total: number; readyToSend: number }>();
    for (const c of customers) {
      const key = c.dueDay ?? null;
      const cur = dayBuckets.get(key) || { total: 0, readyToSend: 0 };
      cur.total++;
      if (c.waConsent && isValidWhatsAppPhone(c.phone)) {
        cur.readyToSend++;
      }
      dayBuckets.set(key, cur);
    }

    const scheduleBreakdown = Array.from(dayBuckets.entries())
      .map(([dueDay, stats]) => ({
        dueDay,
        label: dueDay ? `Tanggal ${String(dueDay).padStart(2, '0')}` : 'Biasa',
        total: stats.total,
        readyToSend: stats.readyToSend,
      }))
      .sort((a, b) => (a.dueDay ?? 99) - (b.dueDay ?? 99));

    const sentThisMonthForToday = await prisma.message.count({
      where: {
        idempotencyKey: {
          startsWith: `auto-jt:${jakarta.yearMonth}:${String(jakarta.day).padStart(2, '0')}:`,
        },
      },
    });

    const todayBucket = dayBuckets.get(jakarta.day) || { total: 0, readyToSend: 0 };

    return {
      enabled: (map.get('auto_jt_enabled') ?? 'true') === 'true',
      sendTime: map.get('auto_jt_send_time') || '08:00',
      templateSlug,
      template,
      lastCycleStatus: this.lastJtStatus,
      jakartaNow: {
        day: jakarta.day,
        yearMonth: jakarta.yearMonth,
        hhmm: jakarta.hhmm,
        fullDateLabel: jakarta.fullDateLabel,
      },
      todaySummary: {
        dueDay: jakarta.day,
        totalContacts: todayBucket.total,
        readyContacts: todayBucket.readyToSend,
        alreadyQueuedThisMonth: sentThisMonthForToday,
      },
      scheduleBreakdown,
    };
  }
}

export const scheduledCampaignWorker = new ScheduledCampaignWorker();
