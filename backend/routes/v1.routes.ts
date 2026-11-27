import { Router } from 'express';
import { z } from 'zod';
import { prisma, checkDatabaseHealth } from '../lib/prisma.js';
import {
  encryptSecret,
  generateApiKey,
  verifySessionToken,
} from '../lib/crypto.js';
import {
  isValidWhatsAppPhone,
  normalizeIndonesianPhone,
  validateSafeExternalUrl,
} from '../lib/phone.js';
import { logger } from '../lib/logger.js';
import {
  apiRateLimiter,
  requireAdminSession,
  requireApiAuth,
  requireStrictAdmin,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { getWhatsAppService } from '../services/whatsapp.service.js';
import {
  cancelQueuedMessage,
  enqueueMessage,
  queueWorker,
  retryQueueJob,
} from '../services/queue.service.js';
import {
  buildCustomerTemplateVariables,
  extractTemplateVariables,
  getJakartaDateParts,
  renderTemplate,
  resolvePackageNameAndFee,
} from '../services/template.service.js';
import { dispatchWebhookEvent } from '../services/webhook.service.js';
import { processBillingEvent } from '../services/billing.service.js';
import {
  createFullBackup,
  getBackupFilePath,
  listBackups,
  restoreEncryptedBundle,
} from '../services/backup.service.js';
import {
  resolveUploadedMediaPath,
  saveUploadedMedia,
} from '../services/media.service.js';
import { scheduledCampaignWorker } from '../services/scheduler.service.js';

export const v1Router = Router();
const gatewayBootTime = Date.now();

v1Router.use(apiRateLimiter);

// 1. HEALTH CHECK (Public)
v1Router.get('/health', async (_req, res) => {
  const db = await checkDatabaseHealth();
  const wa = getWhatsAppService().getSnapshot();
  res.status(db.ok ? 200 : 503).json({
    success: db.ok,
    data: {
      service: 'SAKHANET WHATSAPP CENTER',
      status: db.ok ? 'healthy' : 'degraded',
      uptimeSeconds: Math.floor((Date.now() - gatewayBootTime) / 1000),
      database: db,
      whatsappStatus: wa.status,
      queueWorkerActive: queueWorker.isActive(),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      timestamp: new Date().toISOString(),
    },
  });
});

// Authenticated media file preview/download (supports Bearer header, X-API-Key, or ?token= for <img> tags)
v1Router.get('/media/:filename', async (req: AuthenticatedRequest, res, next) => {
  try {
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (queryToken && verifySessionToken(queryToken)) {
      const filePath = resolveUploadedMediaPath(String(req.params.filename));
      res.sendFile(filePath, { dotfiles: 'deny' });
      return;
    }

    await new Promise<void>((resolve, reject) => {
      requireApiAuth(req, res, (err?: unknown) => {
        if (err) reject(err);
        else resolve();
      });
    });

    if (res.headersSent) return;
    const filePath = resolveUploadedMediaPath(String(req.params.filename));
    res.sendFile(filePath, { dotfiles: 'deny' });
  } catch (err) {
    if (err instanceof Error && err.message.includes('tidak ditemukan')) {
      res.status(404).json({ success: false, error: err.message });
      return;
    }
    next(err);
  }
});

// Require Auth for all remaining /api/v1 endpoints
v1Router.use(requireApiAuth);

// 1B. MEDIA / FILE ATTACHMENT UPLOAD
v1Router.post('/media/upload', async (req, res, next) => {
  try {
    const schema = z.object({
      filename: z.string().trim().min(1).max(180),
      contentBase64: z.string().min(4),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: 'Payload upload file tidak valid (wajib filename dan contentBase64)',
      });
      return;
    }

    const stored = saveUploadedMedia(parsed.data.filename, parsed.data.contentBase64);
    res.status(201).json({ success: true, data: stored });
  } catch (err) {
    if (err instanceof Error) {
      res.status(400).json({ success: false, error: err.message });
      return;
    }
    next(err);
  }
});

// 2. WHATSAPP SESSION & QR MANAGEMENT
v1Router.get('/session', (_req, res) => {
  const snapshot = getWhatsAppService().getSnapshot();
  res.json({ success: true, data: snapshot });
});

v1Router.get('/session/qr', requireAdminSession, (_req, res) => {
  const snapshot = getWhatsAppService().getSnapshot();
  res.json({
    success: true,
    data: {
      status: snapshot.status,
      qrRaw: snapshot.qrRaw,
      qrDataUrl: snapshot.qrDataUrl,
    },
  });
});

v1Router.post('/session/connect', requireAdminSession, async (req: AuthenticatedRequest, res, next) => {
  try {
    const wa = getWhatsAppService();
    void wa.connect();
    await prisma.auditLog.create({
      data: {
        actorType: 'admin',
        actorId: req.auth?.userId,
        actorLabel: req.auth?.username,
        action: 'whatsapp.connect_requested',
        targetType: 'whatsapp_session',
        targetId: 'sakhanet-primary',
        ipAddress: req.ip,
      },
    });
    res.json({ success: true, data: wa.getSnapshot() });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/session/disconnect', requireAdminSession, async (req: AuthenticatedRequest, res, next) => {
  try {
    const wa = getWhatsAppService();
    await wa.disconnect();
    await prisma.auditLog.create({
      data: {
        actorType: 'admin',
        actorId: req.auth?.userId,
        actorLabel: req.auth?.username,
        action: 'whatsapp.disconnected',
        targetType: 'whatsapp_session',
        targetId: 'sakhanet-primary',
        ipAddress: req.ip,
      },
    });
    res.json({ success: true, data: wa.getSnapshot() });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/session/logout', requireAdminSession, async (req: AuthenticatedRequest, res, next) => {
  try {
    const wa = getWhatsAppService();
    await wa.logout();
    await prisma.auditLog.create({
      data: {
        actorType: 'admin',
        actorId: req.auth?.userId,
        actorLabel: req.auth?.username,
        action: 'whatsapp.logged_out',
        targetType: 'whatsapp_session',
        targetId: 'sakhanet-primary',
        ipAddress: req.ip,
      },
    });
    res.json({ success: true, data: wa.getSnapshot() });
  } catch (err) {
    next(err);
  }
});

v1Router.delete('/session', requireAdminSession, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.body?.confirm !== true) {
      res.status(400).json({
        success: false,
        error: 'Konfirmasi diperlukan ({ "confirm": true }) untuk menghapus sesi autentikasi lokal.',
      });
      return;
    }
    const wa = getWhatsAppService();
    await wa.wipeSession();
    await prisma.auditLog.create({
      data: {
        actorType: 'admin',
        actorId: req.auth?.userId,
        actorLabel: req.auth?.username,
        action: 'whatsapp.session_wiped',
        targetType: 'whatsapp_session',
        targetId: 'sakhanet-primary',
        ipAddress: req.ip,
      },
    });
    res.json({ success: true, data: wa.getSnapshot() });
  } catch (err) {
    next(err);
  }
});

// 3. MESSAGES & SENDING ENGINE
const sendMessageSchema = z.object({
  to: z.string().optional(),
  customer_id: z.string().optional(),
  group_tag: z.string().optional(),
  service_state: z.enum(['ACTIVE', 'ISOLATED', 'SUSPENDED']).optional(),
  recipient_name: z.string().optional(),
  message: z.string().optional(),
  template_id: z.string().optional(),
  media_url: z.string().nullable().optional(),
  media_type: z.enum(['image', 'document']).nullable().optional(),
  media_name: z.string().nullable().optional(),
  scheduled_at: z.string().nullable().optional(),
  variables: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  type: z.string().default('billing'),
  idempotency_key: z.string().optional(),
  priority: z.number().int().min(1).max(10).optional(),
});

v1Router.post('/messages', async (req: AuthenticatedRequest, res, next) => {
  try {
    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || 'Payload pesan tidak valid',
      });
      return;
    }

    const body = parsed.data;
    const source = req.auth?.type === 'api_key' ? 'api' : 'dashboard';

    let scheduledDate: Date | undefined;
    if (body.scheduled_at) {
      const d = new Date(body.scheduled_at);
      if (Number.isNaN(d.getTime())) {
        res.status(400).json({ success: false, error: 'Format tanggal jadwal (scheduled_at) tidak valid' });
        return;
      }
      scheduledDate = d;
    }

    // Resolve template if provided
    let baseMessage = body.message || '';
    let resolvedTemplateId: string | undefined;
    let resolvedMediaUrl: string | null | undefined = body.media_url;
    let resolvedMediaType: string | null | undefined = body.media_type;
    let resolvedMediaName: string | null | undefined = body.media_name;

    if (body.template_id) {
      const tpl = await prisma.messageTemplate.findFirst({
        where: {
          OR: [{ id: body.template_id }, { slug: body.template_id }],
          deletedAt: null,
        },
      });
      if (!tpl) {
        res.status(404).json({ success: false, error: 'Template pesan tidak ditemukan' });
        return;
      }
      resolvedTemplateId = tpl.id;
      if (!baseMessage) {
        baseMessage = tpl.content;
      }
      if (resolvedMediaUrl === undefined) {
        resolvedMediaUrl = tpl.mediaUrl;
        resolvedMediaType = tpl.mediaType;
        resolvedMediaName = tpl.mediaName;
      }
    }

    if (!baseMessage.trim()) {
      res.status(400).json({ success: false, error: 'Isi pesan wajib diisi' });
      return;
    }

    // Group send mode (consented customers only)
    if (body.group_tag || body.service_state) {
      const customers = await prisma.customer.findMany({
        where: {
          deletedAt: null,
          waConsent: true,
          ...(body.group_tag && body.group_tag !== 'all' ? { groupTag: body.group_tag } : {}),
          ...(body.service_state ? { serviceState: body.service_state } : {}),
        },
        take: 200,
      });

      if (customers.length === 0) {
        res.status(404).json({
          success: false,
          error: 'Tidak ada pelanggan dengan persetujuan WA aktif pada kelompok tersebut.',
        });
        return;
      }

      const queuedItems = [];
      for (const c of customers) {
        const rendered = renderTemplate(
          baseMessage,
          buildCustomerTemplateVariables(c, body.variables)
        );
        const idemp = body.idempotency_key ? `${body.idempotency_key}:${c.customerCode}` : undefined;
        const result = await enqueueMessage({
          to: c.phone,
          message: rendered,
          category: body.type,
          customerId: c.id,
          customerCode: c.customerCode,
          recipientName: c.name,
          templateId: resolvedTemplateId,
          mediaUrl: resolvedMediaUrl,
          mediaType: resolvedMediaType,
          mediaName: resolvedMediaName,
          scheduledAt: scheduledDate,
          idempotencyKey: idemp,
          priority: body.priority ?? 6,
          source,
        });
        queuedItems.push({
          message_id: result.message.messageCode,
          customer_id: c.customerCode,
          status: 'queued',
        });
      }

      res.status(202).json({
        success: true,
        data: {
          batch_count: queuedItems.length,
          messages: queuedItems,
        },
      });
      return;
    }

    // Single customer_id lookup or direct phone
    let targetPhone = body.to || '';
    let targetName = body.recipient_name;
    let targetCustomerId: string | undefined;
    let targetCustomerCode = body.customer_id;
    let matchedCustomer: {
      id: string;
      customerCode: string;
      name: string;
      phone: string;
      packageName: string;
      monthlyFee: number;
      dueDay: number | null;
      groupTag: string;
    } | null = null;

    if (body.customer_id) {
      const cust = await prisma.customer.findFirst({
        where: {
          OR: [{ customerCode: body.customer_id }, { id: body.customer_id }],
          deletedAt: null,
        },
      });
      if (cust) {
        matchedCustomer = cust;
        targetCustomerId = cust.id;
        targetCustomerCode = cust.customerCode;
        targetName = targetName || cust.name;
        if (!targetPhone) targetPhone = cust.phone;
      } else if (!targetPhone) {
        res.status(404).json({
          success: false,
          error: `Pelanggan dengan ID ${body.customer_id} tidak ditemukan dan nomor tujuan tidak diberikan`,
        });
        return;
      }
    }

    if (!matchedCustomer && targetPhone) {
      const normalizedTarget = normalizeIndonesianPhone(targetPhone);
      if (normalizedTarget) {
        const byPhone = await prisma.customer.findFirst({
          where: { phone: normalizedTarget, deletedAt: null },
          orderBy: { createdAt: 'asc' },
        });
        if (byPhone) {
          matchedCustomer = byPhone;
          targetCustomerId = byPhone.id;
          targetCustomerCode = targetCustomerCode || byPhone.customerCode;
          targetName = targetName || byPhone.name;
        }
      }
    }

    if (!targetPhone) {
      res.status(400).json({ success: false, error: 'Nomor tujuan (to) atau customer_id wajib diisi' });
      return;
    }

    const jakarta = getJakartaDateParts();
    const singleVars = matchedCustomer
      ? buildCustomerTemplateVariables(matchedCustomer, {
          ...(targetName ? { nama_pelanggan: targetName } : {}),
          ...(body.variables || {}),
        })
      : {
          nama_pelanggan: targetName || 'Pelanggan',
          id_pelanggan: targetCustomerCode || '-',
          paket: 'Paket 5MB',
          nominal: '100.000',
          tanggal_jatuh_tempo: jakarta.fullDateLabel,
          no_hp: normalizeIndonesianPhone(targetPhone) || targetPhone,
          kelompok: 'general',
          periode: jakarta.monthYearLabel,
          tanggal_pembayaran: jakarta.fullDateLabel,
          ...(body.variables || {}),
        };

    const finalText = renderTemplate(baseMessage, singleVars);

    const result = await enqueueMessage({
      to: targetPhone,
      message: finalText,
      category: body.type,
      customerId: targetCustomerId,
      customerCode: targetCustomerCode,
      recipientName: targetName,
      templateId: resolvedTemplateId,
      mediaUrl: resolvedMediaUrl,
      mediaType: resolvedMediaType,
      mediaName: resolvedMediaName,
      scheduledAt: scheduledDate,
      idempotencyKey: body.idempotency_key,
      priority: body.priority ?? 5,
      source,
    });

    res.status(result.deduplicated ? 200 : 202).json({
      success: true,
      data: {
        id: result.message.id,
        message_id: result.message.messageCode,
        to: result.message.recipientPhone,
        status: result.message.status.toLowerCase(),
        deduplicated: result.deduplicated,
      },
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('Nomor tujuan WhatsApp tidak valid')) {
      res.status(400).json({ success: false, error: err.message });
      return;
    }
    next(err);
  }
});

v1Router.get('/messages', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
    const status = String(req.query.status || '').toUpperCase();
    const search = String(req.query.search || '').trim();
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();

    const where: Record<string, unknown> = {};
    if (status && status !== 'ALL') {
      where.status = status;
    }
    if (search) {
      where.OR = [
        { messageCode: { contains: search } },
        { recipientPhone: { contains: search } },
        { recipientName: { contains: search } },
        { customerCode: { contains: search } },
        { body: { contains: search } },
      ];
    }
    if (dateFrom || dateTo) {
      where.createdAt = {
        ...(dateFrom ? { gte: new Date(dateFrom) } : {}),
        ...(dateTo ? { lte: new Date(dateTo + 'T23:59:59.999Z') } : {}),
      };
    }

    const [items, total] = await Promise.all([
      prisma.message.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { queueJob: true },
      }),
      prisma.message.count({ where }),
    ]);

    res.json({
      success: true,
      data: {
        items,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

v1Router.get('/messages/:id', async (req, res, next) => {
  try {
    const param = String(req.params.id);
    const msg = await prisma.message.findFirst({
      where: { OR: [{ id: param }, { messageCode: param }] },
      include: { queueJob: true, template: true, customer: true },
    });
    if (!msg) {
      res.status(404).json({ success: false, error: 'Pesan tidak ditemukan' });
      return;
    }
    res.json({ success: true, data: msg });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/messages/:id/cancel', async (req, res, next) => {
  try {
    const result = await cancelQueuedMessage(String(req.params.id));
    if (!result.cancelled) {
      res.status(400).json({ success: false, error: result.reason });
      return;
    }
    res.json({ success: true, data: { cancelled: true } });
  } catch (err) {
    next(err);
  }
});

// 4. MESSAGE QUEUE
v1Router.get('/queue', async (req, res, next) => {
  try {
    const status = String(req.query.status || 'ALL').toUpperCase();
    const where = status !== 'ALL' ? { status } : {};

    const [jobs, counts] = await Promise.all([
      prisma.messageQueue.findMany({
        where,
        include: { message: true },
        orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }],
        take: 100,
      }),
      prisma.messageQueue.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
    ]);

    const summary = {
      PENDING: 0,
      PROCESSING: 0,
      COMPLETED: 0,
      FAILED: 0,
      DEAD_LETTER: 0,
      CANCELLED: 0,
    };
    for (const c of counts) {
      if (c.status in summary) {
        summary[c.status as keyof typeof summary] = c._count._all;
      }
    }

    res.json({ success: true, data: { jobs, summary } });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/queue/:id/retry', async (req, res, next) => {
  try {
    const result = await retryQueueJob(String(req.params.id));
    if (!result.retried) {
      res.status(400).json({ success: false, error: result.reason });
      return;
    }
    res.json({ success: true, data: { retried: true } });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/queue/:id/cancel', async (req, res, next) => {
  try {
    const job = await prisma.messageQueue.findUnique({ where: { id: String(req.params.id) } });
    if (!job) {
      res.status(404).json({ success: false, error: 'Antrean tidak ditemukan' });
      return;
    }
    const result = await cancelQueuedMessage(job.messageId);
    if (!result.cancelled) {
      res.status(400).json({ success: false, error: result.reason });
      return;
    }
    res.json({ success: true, data: { cancelled: true } });
  } catch (err) {
    next(err);
  }
});

// 5. TEMPLATES
const templateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().min(2).max(120).optional(),
  category: z.enum(['billing', 'reminder', 'payment', 'network', 'support', 'general']).default('billing'),
  content: z.string().trim().min(3),
  mediaUrl: z.string().nullable().optional(),
  mediaType: z.enum(['image', 'document']).nullable().optional(),
  mediaName: z.string().nullable().optional(),
  isActive: z.boolean().default(true),
});

v1Router.get('/templates', async (_req, res, next) => {
  try {
    const templates = await prisma.messageTemplate.findMany({
      where: { deletedAt: null },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    });
    res.json({ success: true, data: templates });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/templates', async (req, res, next) => {
  try {
    const parsed = templateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || 'Template tidak valid',
      });
      return;
    }
    const slug =
      parsed.data.slug ||
      parsed.data.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') +
        '-' +
        Date.now().toString(36).slice(-4);
    const variables = JSON.stringify(extractTemplateVariables(parsed.data.content));
    const created = await prisma.messageTemplate.create({
      data: {
        slug,
        name: parsed.data.name,
        category: parsed.data.category,
        content: parsed.data.content,
        variables,
        mediaUrl: parsed.data.mediaUrl || null,
        mediaType: parsed.data.mediaType || null,
        mediaName: parsed.data.mediaName || null,
        isActive: parsed.data.isActive,
      },
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

v1Router.put('/templates/:id', async (req, res, next) => {
  try {
    const parsed = templateSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Data template tidak valid' });
      return;
    }
    const id = String(req.params.id);
    const existing = await prisma.messageTemplate.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) {
      res.status(404).json({ success: false, error: 'Template tidak ditemukan' });
      return;
    }
    const variables = parsed.data.content
      ? JSON.stringify(extractTemplateVariables(parsed.data.content))
      : existing.variables;

    const updated = await prisma.messageTemplate.update({
      where: { id },
      data: {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.category !== undefined ? { category: parsed.data.category } : {}),
        ...(parsed.data.content !== undefined ? { content: parsed.data.content, variables } : {}),
        ...(parsed.data.mediaUrl !== undefined ? { mediaUrl: parsed.data.mediaUrl } : {}),
        ...(parsed.data.mediaType !== undefined ? { mediaType: parsed.data.mediaType } : {}),
        ...(parsed.data.mediaName !== undefined ? { mediaName: parsed.data.mediaName } : {}),
        ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
      },
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

v1Router.delete('/templates/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    await prisma.messageTemplate.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });
    res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});

// 6. CUSTOMERS
const customerSchema = z.object({
  customerCode: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(8).max(25),
  packageName: z.enum(['Paket 5MB', 'Paket 10MB']).default('Paket 5MB'),
  monthlyFee: z.number().int().min(0).default(100000),
  dueDay: z.number().int().min(1).max(31).nullable().optional(),
  serviceState: z.enum(['ACTIVE', 'ISOLATED', 'SUSPENDED']).default('ACTIVE'),
  groupTag: z.string().trim().default('general'),
  waConsent: z.boolean().default(true),
  notes: z.string().optional(),
});

v1Router.get('/customers', async (req, res, next) => {
  try {
    const search = String(req.query.search || '').trim();
    const state = String(req.query.state || '').toUpperCase();
    const dueDayParam = String(req.query.dueDay || '').trim();
    const packageParam = String(req.query.packageName || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));

    const where: Record<string, unknown> = { deletedAt: null };
    if (state && state !== 'ALL') where.serviceState = state;
    if (packageParam && packageParam !== 'ALL') where.packageName = packageParam;
    if (dueDayParam === 'BIASA') {
      where.dueDay = null;
    } else if (dueDayParam && /^\d{1,2}$/.test(dueDayParam)) {
      where.dueDay = Number(dueDayParam);
    }
    if (search) {
      where.OR = [
        { customerCode: { contains: search } },
        { name: { contains: search } },
        { phone: { contains: search } },
        { packageName: { contains: search } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.customer.findMany({
        where,
        orderBy: [{ customerCode: 'asc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.customer.count({ where }),
    ]);

    res.json({
      success: true,
      data: {
        items,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      },
    });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/customers', async (req, res, next) => {
  try {
    const parsed = customerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || 'Data pelanggan tidak valid',
      });
      return;
    }

    const normalized = normalizeIndonesianPhone(parsed.data.phone);
    if (!isValidWhatsAppPhone(normalized)) {
      res.status(400).json({ success: false, error: 'Nomor WhatsApp pelanggan tidak valid' });
      return;
    }

    const exists = await prisma.customer.findUnique({
      where: { customerCode: parsed.data.customerCode },
    });
    if (exists && !exists.deletedAt) {
      res.status(409).json({ success: false, error: 'ID Pelanggan sudah terdaftar' });
      return;
    }

    const computedGroupTag =
      parsed.data.groupTag && parsed.data.groupTag !== 'general'
        ? parsed.data.groupTag
        : parsed.data.dueDay
          ? `jt-${String(parsed.data.dueDay).padStart(2, '0')}`
          : 'general';

    const pkg = resolvePackageNameAndFee(parsed.data.packageName, parsed.data.monthlyFee);

    const created = await prisma.customer.upsert({
      where: { customerCode: parsed.data.customerCode },
      update: {
        name: parsed.data.name,
        phone: normalized,
        packageName: pkg.packageName,
        monthlyFee: pkg.monthlyFee,
        dueDay: parsed.data.dueDay ?? null,
        serviceState: parsed.data.serviceState,
        groupTag: computedGroupTag,
        waConsent: parsed.data.waConsent,
        consentAt: parsed.data.waConsent ? new Date() : null,
        notes: parsed.data.notes || null,
        deletedAt: null,
      },
      create: {
        customerCode: parsed.data.customerCode,
        name: parsed.data.name,
        phone: normalized,
        packageName: pkg.packageName,
        monthlyFee: pkg.monthlyFee,
        dueDay: parsed.data.dueDay ?? null,
        serviceState: parsed.data.serviceState,
        groupTag: computedGroupTag,
        waConsent: parsed.data.waConsent,
        consentAt: parsed.data.waConsent ? new Date() : null,
        notes: parsed.data.notes || null,
      },
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

v1Router.put('/customers/:id', async (req, res, next) => {
  try {
    const parsed = customerSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Data update pelanggan tidak valid' });
      return;
    }
    const data: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.packageName !== undefined || parsed.data.monthlyFee !== undefined) {
      const pkg = resolvePackageNameAndFee(parsed.data.packageName, parsed.data.monthlyFee);
      data.packageName = pkg.packageName;
      data.monthlyFee = pkg.monthlyFee;
    }
    if (parsed.data.phone) {
      const normalized = normalizeIndonesianPhone(parsed.data.phone);
      if (!isValidWhatsAppPhone(normalized)) {
        res.status(400).json({ success: false, error: 'Nomor WhatsApp tidak valid' });
        return;
      }
      data.phone = normalized;
    }
    if (parsed.data.waConsent !== undefined) {
      data.consentAt = parsed.data.waConsent ? new Date() : null;
    }

    const updated = await prisma.customer.update({
      where: { id: String(req.params.id) },
      data,
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

v1Router.delete('/customers/:id', async (req, res, next) => {
  try {
    await prisma.customer.update({
      where: { id: String(req.params.id) },
      data: { deletedAt: new Date() },
    });
    res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});

// 7. BILLING AUTOMATION RULES & EVENT RECEIVER
v1Router.get('/automation/rules', async (_req, res, next) => {
  try {
    const rules = await prisma.automationRule.findMany({
      include: { template: true },
      orderBy: { priority: 'asc' },
    });
    res.json({ success: true, data: rules });
  } catch (err) {
    next(err);
  }
});

v1Router.put('/automation/rules/:id', async (req, res, next) => {
  try {
    const schema = z.object({
      isEnabled: z.boolean().optional(),
      templateId: z.string().nullable().optional(),
      sendWindowStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      sendWindowEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      respectWindow: z.boolean().optional(),
      reminderDays: z.number().int().min(0).max(30).optional(),
      maxRetries: z.number().int().min(0).max(10).optional(),
      priority: z.number().int().min(1).max(10).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Konfigurasi aturan otomatisasi tidak valid' });
      return;
    }
    const updated = await prisma.automationRule.update({
      where: { id: String(req.params.id) },
      data: parsed.data,
      include: { template: true },
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

const billingEventSchema = z.object({
  event_type: z.enum([
    'invoice.created',
    'invoice.reminder',
    'invoice.overdue',
    'payment.success',
    'customer.isolated',
    'customer.reactivated',
    'customer.registered',
  ]),
  event_id: z.string().trim().min(1),
  customer_id: z.string().trim().min(1),
  customer_name: z.string().optional(),
  phone: z.string().optional(),
  package_name: z.string().optional(),
  amount: z.union([z.number(), z.string()]).optional(),
  due_date: z.string().optional(),
  payment_date: z.string().optional(),
  period: z.string().optional(),
  extra_variables: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

v1Router.post('/automation/events', async (req, res, next) => {
  try {
    const parsed = billingEventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || 'Payload event billing tidak valid',
      });
      return;
    }
    const result = await processBillingEvent(parsed.data);
    res.status(result.processed ? 202 : 200).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// 7B. DUE-DATE (JT) AUTOMATIC BILLING SCHEDULER
v1Router.get('/automation/due-date', async (_req, res, next) => {
  try {
    const status = await scheduledCampaignWorker.getDueDateAutomationStatus();
    res.json({ success: true, data: status });
  } catch (err) {
    next(err);
  }
});

v1Router.put('/automation/due-date', async (req: AuthenticatedRequest, res, next) => {
  try {
    const schema = z.object({
      enabled: z.boolean().optional(),
      sendTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      templateSlug: z.string().trim().min(1).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Konfigurasi otomatisasi JT tidak valid' });
      return;
    }

    const updates: Array<{ key: string; value: string }> = [];
    if (parsed.data.enabled !== undefined) {
      updates.push({ key: 'auto_jt_enabled', value: String(parsed.data.enabled) });
    }
    if (parsed.data.sendTime !== undefined) {
      updates.push({ key: 'auto_jt_send_time', value: parsed.data.sendTime });
    }
    if (parsed.data.templateSlug !== undefined) {
      updates.push({ key: 'auto_jt_template_slug', value: parsed.data.templateSlug });
    }

    for (const u of updates) {
      await prisma.systemSetting.upsert({
        where: { key: u.key },
        update: { value: u.value },
        create: { key: u.key, value: u.value, category: 'automation' },
      });
    }

    await prisma.auditLog.create({
      data: {
        actorType: req.auth?.type === 'api_key' ? 'api_key' : 'admin',
        actorId: req.auth?.userId,
        actorLabel: req.auth?.username,
        action: 'automation.due_date_updated',
        ipAddress: req.ip,
      },
    });

    scheduledCampaignWorker.resetJtCheckTimer();
    await scheduledCampaignWorker.runDueDateBillingCycle();

    const status = await scheduledCampaignWorker.getDueDateAutomationStatus();
    res.json({ success: true, data: status });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/automation/due-date/run', async (req, res, next) => {
  try {
    const schema = z.object({
      day: z.number().int().min(1).max(31).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Parameter tanggal JT tidak valid (1-31)' });
      return;
    }
    const result = await scheduledCampaignWorker.runDueDateBillingCycle({
      targetDay: parsed.data.day,
      forceIgnoreTime: true,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// 8. STATISTICS & ANALYTICS
v1Router.get('/statistics', async (_req, res, next) => {
  try {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const sevenDaysAgo = new Date(startOfToday);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

    const [
      todayMessages,
      monthTotal,
      allQueuedCount,
      recentMessages,
      queueBreakdown,
      customerCount,
      activeWebhookCount,
    ] = await Promise.all([
      prisma.message.findMany({
        where: { createdAt: { gte: startOfToday } },
        select: { status: true },
      }),
      prisma.message.count({ where: { createdAt: { gte: startOfMonth } } }),
      prisma.message.count({ where: { status: { in: ['QUEUED', 'PROCESSING'] } } }),
      prisma.message.findMany({
        where: { createdAt: { gte: sevenDaysAgo } },
        select: { status: true, createdAt: true },
      }),
      prisma.messageQueue.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.customer.count({ where: { deletedAt: null } }),
      prisma.webhookEndpoint.count({ where: { deletedAt: null, isActive: true } }),
    ]);

    const todayTotal = todayMessages.length;
    const todaySent = todayMessages.filter((m) =>
      ['SENT', 'DELIVERED', 'READ'].includes(m.status)
    ).length;
    const todayFailed = todayMessages.filter((m) => m.status === 'FAILED').length;
    const todayQueued = todayMessages.filter((m) =>
      ['QUEUED', 'PROCESSING'].includes(m.status)
    ).length;

    const completedToday = todaySent + todayFailed;
    const successRate =
      completedToday > 0 ? Math.round((todaySent / completedToday) * 1000) / 10 : 100;

    // Build 7-day daily chart
    const dailyMap = new Map<string, { date: string; label: string; sent: number; failed: number; total: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(startOfToday);
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric' });
      dailyMap.set(iso, { date: iso, label, sent: 0, failed: 0, total: 0 });
    }
    for (const m of recentMessages) {
      const key = m.createdAt.toISOString().slice(0, 10);
      const bucket = dailyMap.get(key);
      if (bucket) {
        bucket.total++;
        if (['SENT', 'DELIVERED', 'READ'].includes(m.status)) bucket.sent++;
        if (m.status === 'FAILED') bucket.failed++;
      }
    }

    // Build 6-month monthly chart from DB
    const monthlySeries: Array<{ month: string; sent: number; failed: number; total: number }> = [];
    for (let mOffset = 5; mOffset >= 0; mOffset--) {
      const mStart = new Date(now.getFullYear(), now.getMonth() - mOffset, 1);
      const mEnd = new Date(now.getFullYear(), now.getMonth() - mOffset + 1, 1);
      const monthMsgs = await prisma.message.findMany({
        where: { createdAt: { gte: mStart, lt: mEnd } },
        select: { status: true },
      });
      const sent = monthMsgs.filter((x) => ['SENT', 'DELIVERED', 'READ'].includes(x.status)).length;
      const failed = monthMsgs.filter((x) => x.status === 'FAILED').length;
      monthlySeries.push({
        month: mStart.toLocaleDateString('id-ID', { month: 'short', year: '2-digit' }),
        sent,
        failed,
        total: monthMsgs.length,
      });
    }

    const wa = getWhatsAppService().getSnapshot();

    res.json({
      success: true,
      data: {
        whatsapp: wa,
        gatewayUptimeSeconds: Math.floor((Date.now() - gatewayBootTime) / 1000),
        today: {
          total: todayTotal,
          sent: todaySent,
          failed: todayFailed,
          queued: todayQueued,
          successRate,
        },
        monthTotal,
        pendingQueueTotal: allQueuedCount,
        customerCount,
        activeWebhookCount,
        dailyChart: Array.from(dailyMap.values()),
        monthlyChart: monthlySeries,
        queueBreakdown: queueBreakdown.map((q) => ({ status: q.status, count: q._count._all })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// 9. WEBHOOKS
const webhookSchema = z.object({
  name: z.string().trim().min(2).max(100),
  url: z.string().trim().url(),
  secret: z.string().trim().min(8).max(128).optional(),
  events: z
    .array(
      z.enum([
        'message.queued',
        'message.sent',
        'message.delivered',
        'message.read',
        'message.failed',
        'whatsapp.connected',
        'whatsapp.disconnected',
      ])
    )
    .min(1),
  isActive: z.boolean().default(true),
  timeoutMs: z.number().int().min(1000).max(30000).default(8000),
  maxRetries: z.number().int().min(1).max(5).default(3),
});

v1Router.get('/webhooks', async (_req, res, next) => {
  try {
    const endpoints = await prisma.webhookEndpoint.findMany({
      where: { deletedAt: null },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        url: true,
        events: true,
        isActive: true,
        timeoutMs: true,
        maxRetries: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    res.json({ success: true, data: endpoints });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/webhooks', async (req, res, next) => {
  try {
    const parsed = webhookSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || 'Konfigurasi webhook tidak valid',
      });
      return;
    }

    const urlCheck = validateSafeExternalUrl(parsed.data.url);
    if (!urlCheck.valid) {
      res.status(400).json({ success: false, error: urlCheck.reason });
      return;
    }

    const rawSecret = parsed.data.secret || `whsec_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const created = await prisma.webhookEndpoint.create({
      data: {
        name: parsed.data.name,
        url: parsed.data.url,
        secretEncrypted: encryptSecret(rawSecret),
        events: JSON.stringify(parsed.data.events),
        isActive: parsed.data.isActive,
        timeoutMs: parsed.data.timeoutMs,
        maxRetries: parsed.data.maxRetries,
      },
    });

    res.status(201).json({
      success: true,
      data: {
        id: created.id,
        name: created.name,
        url: created.url,
        events: parsed.data.events,
        isActive: created.isActive,
        secretOnce: rawSecret,
      },
    });
  } catch (err) {
    next(err);
  }
});

v1Router.put('/webhooks/:id', async (req, res, next) => {
  try {
    const parsed = webhookSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Input update webhook tidak valid' });
      return;
    }
    if (parsed.data.url) {
      const urlCheck = validateSafeExternalUrl(parsed.data.url);
      if (!urlCheck.valid) {
        res.status(400).json({ success: false, error: urlCheck.reason });
        return;
      }
    }

    const updated = await prisma.webhookEndpoint.update({
      where: { id: String(req.params.id) },
      data: {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.url !== undefined ? { url: parsed.data.url } : {}),
        ...(parsed.data.secret ? { secretEncrypted: encryptSecret(parsed.data.secret) } : {}),
        ...(parsed.data.events ? { events: JSON.stringify(parsed.data.events) } : {}),
        ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
        ...(parsed.data.timeoutMs !== undefined ? { timeoutMs: parsed.data.timeoutMs } : {}),
        ...(parsed.data.maxRetries !== undefined ? { maxRetries: parsed.data.maxRetries } : {}),
      },
      select: {
        id: true,
        name: true,
        url: true,
        events: true,
        isActive: true,
        timeoutMs: true,
        maxRetries: true,
      },
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

v1Router.delete('/webhooks/:id', async (req, res, next) => {
  try {
    await prisma.webhookEndpoint.update({
      where: { id: String(req.params.id) },
      data: { deletedAt: new Date(), isActive: false },
    });
    res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});

v1Router.get('/webhooks/logs', async (_req, res, next) => {
  try {
    const logs = await prisma.webhookLog.findMany({
      include: { endpoint: { select: { name: true, url: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: logs });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/webhooks/test', async (req, res, next) => {
  try {
    const endpointId = typeof req.body?.endpointId === 'string' ? req.body.endpointId : undefined;
    const results = await dispatchWebhookEvent(
      'webhook.test',
      {
        message: 'Test webhook delivery from SAKHANET WHATSAPP CENTER',
        timestamp: new Date().toISOString(),
      },
      endpointId ? { onlyEndpointId: endpointId } : undefined
    );
    res.json({ success: true, data: results });
  } catch (err) {
    next(err);
  }
});

// 10. API KEY MANAGEMENT (Strict Admin)
v1Router.get('/api-keys', requireStrictAdmin, async (_req, res, next) => {
  try {
    const keys = await prisma.apiKey.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        isActive: true,
        lastUsedAt: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: keys });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/api-keys', requireStrictAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const schema = z.object({
      name: z.string().trim().min(2).max(80),
      scopes: z.string().default('messages:write,messages:read,templates:read,automation:write'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Nama API Key tidak valid' });
      return;
    }

    const { rawKey, prefix, hash } = generateApiKey();
    const created = await prisma.apiKey.create({
      data: {
        name: parsed.data.name,
        keyPrefix: prefix,
        keyHash: hash,
        scopes: parsed.data.scopes,
        userId: req.auth?.userId,
      },
    });

    await prisma.auditLog.create({
      data: {
        actorType: 'admin',
        actorId: req.auth?.userId,
        actorLabel: req.auth?.username,
        action: 'api_key.created',
        targetType: 'api_key',
        targetId: created.id,
        ipAddress: req.ip,
      },
    });

    res.status(201).json({
      success: true,
      data: {
        id: created.id,
        name: created.name,
        keyPrefix: created.keyPrefix,
        scopes: created.scopes,
        rawKeyOnce: rawKey,
      },
    });
  } catch (err) {
    next(err);
  }
});

v1Router.delete('/api-keys/:id', requireStrictAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    await prisma.apiKey.update({
      where: { id: String(req.params.id) },
      data: { isActive: false, deletedAt: new Date() },
    });
    res.json({ success: true, data: { revoked: true } });
  } catch (err) {
    next(err);
  }
});

// 11. SYSTEM SETTINGS & SAKHANET BILLING INTEGRATION TEST
v1Router.get('/settings', requireAdminSession, async (_req, res, next) => {
  try {
    const rows = await prisma.systemSetting.findMany({ orderBy: { key: 'asc' } });
    const sanitized = rows.map((r) => ({
      ...r,
      value: r.isEncrypted ? (r.value ? '********' : '') : r.value,
    }));
    res.json({ success: true, data: sanitized });
  } catch (err) {
    next(err);
  }
});

v1Router.put('/settings', requireStrictAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const schema = z.object({
      settings: z.array(
        z.object({
          key: z.string().trim().min(1).max(80),
          value: z.string(),
          category: z.string().optional(),
          isEncrypted: z.boolean().optional(),
        })
      ),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Payload pengaturan tidak valid' });
      return;
    }

    for (const s of parsed.data.settings) {
      if (s.isEncrypted && s.value === '********') continue;
      const finalValue = s.isEncrypted && s.value ? encryptSecret(s.value) : s.value;
      await prisma.systemSetting.upsert({
        where: { key: s.key },
        update: {
          value: finalValue,
          ...(s.category ? { category: s.category } : {}),
        },
        create: {
          key: s.key,
          value: finalValue,
          isEncrypted: Boolean(s.isEncrypted),
          category: s.category || 'general',
        },
      });
    }

    await prisma.auditLog.create({
      data: {
        actorType: 'admin',
        actorId: req.auth?.userId,
        actorLabel: req.auth?.username,
        action: 'settings.updated',
        ipAddress: req.ip,
      },
    });

    res.json({ success: true, data: { updated: true } });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/billing/test-connection', requireAdminSession, async (req, res, next) => {
  try {
    const url = String(req.body?.baseUrl || '').trim();
    if (!url) {
      res.status(400).json({ success: false, error: 'Base URL SakhaNet Billing belum diisi' });
      return;
    }
    const urlCheck = validateSafeExternalUrl(url);
    if (!urlCheck.valid) {
      res.status(400).json({ success: false, error: urlCheck.reason });
      return;
    }

    const start = Date.now();
    try {
      const resp = await fetch(url, {
        method: 'GET',
        signal: AbortSignal.timeout(6000),
      });
      res.json({
        success: true,
        data: {
          reachable: true,
          statusCode: resp.status,
          latencyMs: Date.now() - start,
        },
      });
    } catch (err) {
      res.json({
        success: true,
        data: {
          reachable: false,
          latencyMs: Date.now() - start,
          error: err instanceof Error ? err.message : 'Tidak dapat menjangkau server Billing',
        },
      });
    }
  } catch (err) {
    next(err);
  }
});

// 12. LOGS & AUDIT TRAIL
v1Router.get('/logs', requireAdminSession, async (req, res, next) => {
  try {
    const level = String(req.query.level || 'ALL').toUpperCase();
    const search = String(req.query.search || '').trim();
    const systemLogs = logger.getLogs({ level, search, limit: 150 });
    const auditLogs = await prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 80,
    });
    res.json({ success: true, data: { systemLogs, auditLogs } });
  } catch (err) {
    next(err);
  }
});

// 13. BACKUP & RESTORE
v1Router.get('/backups', requireStrictAdmin, (_req, res) => {
  res.json({ success: true, data: listBackups() });
});

v1Router.post('/backups', requireStrictAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await createFullBackup();
    await prisma.auditLog.create({
      data: {
        actorType: 'admin',
        actorId: req.auth?.userId,
        actorLabel: req.auth?.username,
        action: 'backup.created',
        ipAddress: req.ip,
      },
    });
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/backups/:filename/restore', requireStrictAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await restoreEncryptedBundle(String(req.params.filename));
    await prisma.auditLog.create({
      data: {
        actorType: 'admin',
        actorId: req.auth?.userId,
        actorLabel: req.auth?.username,
        action: 'backup.restored',
        targetId: String(req.params.filename),
        ipAddress: req.ip,
      },
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

v1Router.get('/backups/:filename/download', requireStrictAdmin, (req, res, next) => {
  try {
    const filePath = getBackupFilePath(String(req.params.filename));
    res.download(filePath);
  } catch (err) {
    next(err);
  }
});

// 14. SCHEDULED GROUP FILE / CAMPAIGN SENDING
const scheduleCampaignSchema = z.object({
  title: z.string().trim().min(2).max(120),
  group_tag: z.string().trim().default('all'),
  service_state: z.enum(['ACTIVE', 'ISOLATED', 'SUSPENDED']).nullable().optional(),
  category: z.string().trim().default('billing'),
  template_id: z.string().nullable().optional(),
  message: z.string().optional(),
  media_url: z.string().nullable().optional(),
  media_type: z.enum(['image', 'document']).nullable().optional(),
  media_name: z.string().nullable().optional(),
  scheduled_at: z.string().min(1),
  recurrence: z.enum(['ONCE', 'DAILY', 'MONTHLY']).default('ONCE'),
});

v1Router.get('/schedules', async (_req, res, next) => {
  try {
    const campaigns = await prisma.scheduledCampaign.findMany({
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
    });
    res.json({ success: true, data: campaigns });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/schedules', async (req: AuthenticatedRequest, res, next) => {
  try {
    const parsed = scheduleCampaignSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || 'Data jadwal pengiriman tidak valid',
      });
      return;
    }

    const body = parsed.data;
    const scheduledAt = new Date(body.scheduled_at);
    if (Number.isNaN(scheduledAt.getTime())) {
      res.status(400).json({ success: false, error: 'Format tanggal & jam jadwal tidak valid' });
      return;
    }

    let finalMessage = body.message || '';
    let resolvedTemplateId: string | undefined;
    let resolvedMediaUrl = body.media_url;
    let resolvedMediaType = body.media_type;
    let resolvedMediaName = body.media_name;

    if (body.template_id) {
      const tpl = await prisma.messageTemplate.findFirst({
        where: {
          OR: [{ id: body.template_id }, { slug: body.template_id }],
          deletedAt: null,
        },
      });
      if (!tpl) {
        res.status(404).json({ success: false, error: 'Template pesan tidak ditemukan' });
        return;
      }
      resolvedTemplateId = tpl.id;
      if (!finalMessage.trim()) finalMessage = tpl.content;
      if (resolvedMediaUrl === undefined) {
        resolvedMediaUrl = tpl.mediaUrl;
        resolvedMediaType = (tpl.mediaType as 'image' | 'document' | null) ?? null;
        resolvedMediaName = tpl.mediaName;
      }
    }

    if (!finalMessage.trim()) {
      res.status(400).json({ success: false, error: 'Isi pesan / caption jadwal wajib diisi' });
      return;
    }

    const matchingCount = await prisma.customer.count({
      where: {
        deletedAt: null,
        waConsent: true,
        ...(body.group_tag && body.group_tag !== 'all' ? { groupTag: body.group_tag } : {}),
        ...(body.service_state ? { serviceState: body.service_state } : {}),
      },
    });

    const created = await prisma.scheduledCampaign.create({
      data: {
        title: body.title,
        groupTag: body.group_tag || 'all',
        serviceState: body.service_state || null,
        category: body.category || 'billing',
        templateId: resolvedTemplateId || null,
        message: finalMessage.trim(),
        mediaUrl: resolvedMediaUrl || null,
        mediaType: resolvedMediaType || null,
        mediaName: resolvedMediaName || null,
        recurrence: body.recurrence,
        scheduledAt,
        nextRunAt: scheduledAt,
        status: 'SCHEDULED',
        totalRecipients: matchingCount,
      },
    });

    await prisma.auditLog.create({
      data: {
        actorType: req.auth?.type === 'api_key' ? 'api_key' : 'admin',
        actorId: req.auth?.userId,
        actorLabel: req.auth?.username,
        action: 'schedule.created',
        targetType: 'scheduled_campaign',
        targetId: created.id,
        ipAddress: req.ip,
      },
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

v1Router.post('/schedules/:id/run-now', async (req, res, next) => {
  try {
    const result = await scheduledCampaignWorker.executeCampaignById(String(req.params.id));
    res.json({ success: true, data: result });
  } catch (err) {
    if (err instanceof Error) {
      res.status(400).json({ success: false, error: err.message });
      return;
    }
    next(err);
  }
});

v1Router.post('/schedules/:id/cancel', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.scheduledCampaign.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Jadwal tidak ditemukan' });
      return;
    }
    const updated = await prisma.scheduledCampaign.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

v1Router.delete('/schedules/:id', async (req, res, next) => {
  try {
    await prisma.scheduledCampaign.delete({
      where: { id: String(req.params.id) },
    });
    res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});
