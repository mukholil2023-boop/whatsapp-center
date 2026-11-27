import { prisma } from '../lib/prisma.js';
import { isValidWhatsAppPhone, normalizeIndonesianPhone } from '../lib/phone.js';
import { logger } from '../lib/logger.js';
import { wsHub } from '../ws/hub.js';
import { getWhatsAppService } from './whatsapp.service.js';
import { dispatchWebhookEvent } from './webhook.service.js';
import { env } from '../config/env.js';

import { readMediaBufferForSending } from './media.service.js';

export interface EnqueueMessageInput {
  to: string;
  message: string;
  category?: string;
  customerId?: string;
  customerCode?: string;
  recipientName?: string;
  templateId?: string;
  mediaUrl?: string | null;
  mediaType?: string | null;
  mediaName?: string | null;
  idempotencyKey?: string;
  priority?: number;
  maxRetries?: number;
  scheduledAt?: Date;
  source?: 'dashboard' | 'api' | 'automation' | 'schedule';
}

export interface EnqueueResult {
  deduplicated: boolean;
  message: {
    id: string;
    messageCode: string;
    status: string;
    recipientPhone: string;
    queuedAt: Date;
  };
}

async function generateNextMessageCode(): Promise<string> {
  const count = await prisma.message.count();
  const num = count + 1;
  const suffix = String(num).padStart(5, '0');
  const candidate = `SKN-WA-${suffix}`;
  const exists = await prisma.message.findUnique({ where: { messageCode: candidate } });
  if (!exists) return candidate;
  return `SKN-WA-${suffix}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

export async function enqueueMessage(input: EnqueueMessageInput): Promise<EnqueueResult> {
  const trimmedBody = String(input.message || '').trim();
  if (!trimmedBody) {
    throw new Error('Isi pesan tidak boleh kosong');
  }

  const normalizedPhone = normalizeIndonesianPhone(input.to);
  if (!isValidWhatsAppPhone(normalizedPhone)) {
    throw new Error(`Nomor tujuan WhatsApp tidak valid: ${input.to}`);
  }

  const idempKey = input.idempotencyKey?.trim() || undefined;
  if (idempKey) {
    const existing = await prisma.message.findUnique({
      where: { idempotencyKey: idempKey },
    });
    if (existing) {
      return {
        deduplicated: true,
        message: {
          id: existing.id,
          messageCode: existing.messageCode,
          status: existing.status,
          recipientPhone: existing.recipientPhone,
          queuedAt: existing.queuedAt,
        },
      };
    }
  }

  // Resolve customer by customerId or customerCode if provided
  let resolvedCustomerId = input.customerId || null;
  let resolvedCustomerCode = input.customerCode || null;
  let resolvedName = input.recipientName || null;

  if (!resolvedCustomerId && resolvedCustomerCode) {
    const cust = await prisma.customer.findUnique({
      where: { customerCode: resolvedCustomerCode },
    });
    if (cust) {
      resolvedCustomerId = cust.id;
      resolvedName = resolvedName || cust.name;
    }
  }

  const defaultRetrySetting = await prisma.systemSetting.findUnique({
    where: { key: 'default_max_retries' },
  });
  const fallbackRetries = Number(defaultRetrySetting?.value || 3);
  const maxRetries = Math.max(0, Math.min(10, input.maxRetries ?? fallbackRetries));

  const messageCode = await generateNextMessageCode();
  const nextAttemptAt = input.scheduledAt || new Date();

  const created = await prisma.$transaction(async (tx) => {
    const msg = await tx.message.create({
      data: {
        messageCode,
        customerId: resolvedCustomerId,
        customerCode: resolvedCustomerCode,
        recipientName: resolvedName,
        recipientPhone: normalizedPhone,
        category: input.category || 'billing',
        templateId: input.templateId || null,
        body: trimmedBody,
        mediaUrl: input.mediaUrl || null,
        mediaType: input.mediaType || null,
        mediaName: input.mediaName || null,
        scheduledAt: input.scheduledAt || null,
        status: 'QUEUED',
        idempotencyKey: idempKey,
        source: input.source || 'dashboard',
      },
    });

    await tx.messageQueue.create({
      data: {
        messageId: msg.id,
        status: 'PENDING',
        priority: Math.max(1, Math.min(10, input.priority ?? 5)),
        attempts: 0,
        maxRetries,
        nextAttemptAt,
      },
    });

    return msg;
  });

  wsHub.broadcast('queue:updated', { action: 'enqueued', messageCode: created.messageCode });
  dispatchWebhookEvent('message.queued', {
    message_id: created.messageCode,
    to: created.recipientPhone,
    customer_id: created.customerCode,
    status: 'queued',
    queued_at: created.queuedAt.toISOString(),
  }).catch(() => {});

  return {
    deduplicated: false,
    message: {
      id: created.id,
      messageCode: created.messageCode,
      status: created.status,
      recipientPhone: created.recipientPhone,
      queuedAt: created.queuedAt,
    },
  };
}

export async function cancelQueuedMessage(messageIdOrCode: string): Promise<{ cancelled: boolean; reason?: string }> {
  const msg = await prisma.message.findFirst({
    where: { OR: [{ id: messageIdOrCode }, { messageCode: messageIdOrCode }] },
    include: { queueJob: true },
  });

  if (!msg) {
    return { cancelled: false, reason: 'Pesan tidak ditemukan' };
  }

  if (msg.status !== 'QUEUED' || (msg.queueJob && msg.queueJob.status !== 'PENDING')) {
    return {
      cancelled: false,
      reason: `Pesan dengan status ${msg.status} tidak dapat dibatalkan`,
    };
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.message.update({
      where: { id: msg.id },
      data: { status: 'CANCELLED', cancelledAt: now },
    });
    if (msg.queueJob) {
      await tx.messageQueue.update({
        where: { id: msg.queueJob.id },
        data: { status: 'CANCELLED', completedAt: now },
      });
    }
  });

  wsHub.broadcast('queue:updated', { action: 'cancelled', messageCode: msg.messageCode });
  return { cancelled: true };
}

export async function retryQueueJob(queueId: string): Promise<{ retried: boolean; reason?: string }> {
  const job = await prisma.messageQueue.findUnique({
    where: { id: queueId },
    include: { message: true },
  });
  if (!job) {
    return { retried: false, reason: 'Antrean tidak ditemukan' };
  }
  if (!['FAILED', 'DEAD_LETTER', 'CANCELLED'].includes(job.status)) {
    return { retried: false, reason: `Job dengan status ${job.status} tidak perlu diulang` };
  }

  await prisma.$transaction(async (tx) => {
    await tx.messageQueue.update({
      where: { id: job.id },
      data: {
        status: 'PENDING',
        nextAttemptAt: new Date(),
        lastError: null,
        lockedAt: null,
      },
    });
    await tx.message.update({
      where: { id: job.messageId },
      data: {
        status: 'QUEUED',
        errorMessage: null,
      },
    });
  });

  wsHub.broadcast('queue:updated', { action: 'retried', queueId });
  return { retried: true };
}

class MessageQueueWorker {
  private timer: NodeJS.Timeout | null = null;
  private isProcessing = false;
  private lastSentTimestamp = 0;
  private running = false;

  async recoverOnStartup(): Promise<number> {
    const recovered = await prisma.messageQueue.updateMany({
      where: { status: 'PROCESSING' },
      data: { status: 'PENDING', lockedAt: null },
    });
    if (recovered.count > 0) {
      await prisma.message.updateMany({
        where: { status: 'PROCESSING' },
        data: { status: 'QUEUED' },
      });
      logger.info('queue', `Recovered ${recovered.count} interrupted queue jobs on startup`);
    }
    return recovered.count;
  }

  start(pollIntervalMs = 1000): void {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => {
      this.processNext().catch((err) => {
        logger.error('queue', 'Queue worker cycle error', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, pollIntervalMs);
    logger.info('queue', 'Message queue worker started');
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isActive(): boolean {
    return this.running;
  }

  private async getConfiguredDelayMs(): Promise<number> {
    const setting = await prisma.systemSetting.findUnique({ where: { key: 'send_delay_ms' } });
    const parsed = Number(setting?.value || env.waRateLimitMs);
    return Math.max(500, Number.isFinite(parsed) ? parsed : env.waRateLimitMs);
  }

  async processNext(): Promise<boolean> {
    if (this.isProcessing) return false;
    this.isProcessing = true;

    try {
      const delayMs = await this.getConfiguredDelayMs();
      if (Date.now() - this.lastSentTimestamp < delayMs) {
        return false;
      }

      const now = new Date();
      const job = await prisma.messageQueue.findFirst({
        where: {
          status: 'PENDING',
          nextAttemptAt: { lte: now },
        },
        orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
        include: { message: true },
      });

      if (!job) return false;

      // Check WhatsApp connection state before locking & consuming attempts if disconnected?
      // Actually if WA is disconnected, attempt fails cleanly or waits; let's check WA status first
      const wa = getWhatsAppService();
      const snapshot = wa.getSnapshot();
      if (snapshot.status !== 'CONNECTED') {
        // Leave pending if not connected so we don't burn retries while waiting for QR scan,
        // UNLESS it was explicitly queued and we want retry backoff. Better: delay nextAttemptAt by 10s without burning retry,
        // or if maxRetries == 0 fail immediately. Let's handle cleanly:
        if (job.maxRetries === 0) {
          await this.markFailed(job.id, job.messageId, job.attempts + 1, job.maxRetries, `WhatsApp belum terhubung (${snapshot.status})`);
          return true;
        }
        return false;
      }

      await prisma.$transaction(async (tx) => {
        await tx.messageQueue.update({
          where: { id: job.id },
          data: { status: 'PROCESSING', lockedAt: new Date() },
        });
        await tx.message.update({
          where: { id: job.messageId },
          data: { status: 'PROCESSING' },
        });
      });

      wsHub.broadcast('queue:updated', { action: 'processing', messageCode: job.message.messageCode });

      try {
        let result;
        if (job.message.mediaUrl) {
          const media = readMediaBufferForSending(
            job.message.mediaUrl,
            job.message.mediaName,
            job.message.mediaType
          );
          result = await wa.sendMedia(job.message.recipientPhone, {
            caption: job.message.body,
            mediaBuffer: media.buffer,
            mediaType: media.mediaType,
            fileName: media.fileName,
            mimetype: media.mimetype,
          });
        } else {
          result = await wa.sendText(job.message.recipientPhone, job.message.body);
        }
        this.lastSentTimestamp = Date.now();
        const sentAt = new Date();

        const updatedMsg = await prisma.$transaction(async (tx) => {
          await tx.messageQueue.update({
            where: { id: job.id },
            data: {
              status: 'COMPLETED',
              attempts: job.attempts + 1,
              completedAt: sentAt,
              lockedAt: null,
              lastError: null,
            },
          });
          return tx.message.update({
            where: { id: job.messageId },
            data: {
              status: 'SENT',
              providerMsgId: result.providerMsgId,
              sentAt,
              errorMessage: null,
            },
          });
        });

        wsHub.broadcast('message:status', updatedMsg);
        wsHub.broadcast('queue:updated', { action: 'completed', messageCode: updatedMsg.messageCode });

        await dispatchWebhookEvent('message.sent', {
          message_id: updatedMsg.messageCode,
          provider_message_id: result.providerMsgId,
          to: updatedMsg.recipientPhone,
          customer_id: updatedMsg.customerCode,
          status: 'sent',
          sent_at: sentAt.toISOString(),
        }).catch(() => {});

        return true;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Pengiriman WhatsApp gagal';
        await this.markFailed(job.id, job.messageId, job.attempts + 1, job.maxRetries, errMsg);
        return true;
      }
    } finally {
      this.isProcessing = false;
    }
  }

  private async markFailed(
    queueId: string,
    messageId: string,
    nextAttempts: number,
    maxRetries: number,
    errMsg: string
  ): Promise<void> {
    if (nextAttempts <= maxRetries) {
      const backoffSec = Math.min(300, 10 * Math.pow(2, nextAttempts - 1));
      const nextAttemptAt = new Date(Date.now() + backoffSec * 1000);
      await prisma.$transaction(async (tx) => {
        await tx.messageQueue.update({
          where: { id: queueId },
          data: {
            status: 'PENDING',
            attempts: nextAttempts,
            nextAttemptAt,
            lastError: errMsg,
            lockedAt: null,
          },
        });
        await tx.message.update({
          where: { id: messageId },
          data: {
            status: 'QUEUED',
            errorMessage: `Percobaan ${nextAttempts}/${maxRetries} gagal: ${errMsg}`,
          },
        });
      });
      logger.warn('queue', `Scheduled retry ${nextAttempts}/${maxRetries}`, { messageId, errMsg });
      wsHub.broadcast('queue:updated', { action: 'retry_scheduled', messageId });
    } else {
      const failedAt = new Date();
      const updatedMsg = await prisma.$transaction(async (tx) => {
        await tx.messageQueue.update({
          where: { id: queueId },
          data: {
            status: 'DEAD_LETTER',
            attempts: nextAttempts,
            lastError: errMsg,
            lockedAt: null,
            completedAt: failedAt,
          },
        });
        return tx.message.update({
          where: { id: messageId },
          data: {
            status: 'FAILED',
            failedAt,
            errorMessage: errMsg,
          },
        });
      });
      logger.error('queue', 'Message moved to dead-letter queue', {
        messageCode: updatedMsg.messageCode,
        errMsg,
      });
      wsHub.broadcast('message:status', updatedMsg);
      wsHub.broadcast('queue:updated', { action: 'dead_letter', messageCode: updatedMsg.messageCode });

      await dispatchWebhookEvent('message.failed', {
        message_id: updatedMsg.messageCode,
        to: updatedMsg.recipientPhone,
        customer_id: updatedMsg.customerCode,
        status: 'failed',
        error: errMsg,
        failed_at: failedAt.toISOString(),
      }).catch(() => {});
    }
  }
}

export const queueWorker = new MessageQueueWorker();
