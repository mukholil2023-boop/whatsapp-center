import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import {
  createSessionToken,
  hashPassword,
  timingSafeEqualStr,
  verifyPassword,
} from '../lib/crypto.js';
import {
  authRateLimiter,
  requireApiAuth,
  requireStrictAdmin,
  type AuthenticatedRequest,
} from '../middleware/auth.js';

export const authRouter = Router();

const setupSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9_.-]+$/),
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().optional().or(z.literal('')),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

authRouter.get('/status', async (_req, res, next) => {
  try {
    const userCount = await prisma.user.count({ where: { deletedAt: null } });
    const hasEnvPasscode = Boolean(env.adminPasscode);
    res.json({
      success: true,
      data: {
        needsInitialSetup: userCount === 0 && !hasEnvPasscode,
        hasEnvPasscode,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/setup', authRateLimiter, async (req, res, next) => {
  try {
    if (env.adminPasscode) {
      res.status(403).json({
        success: false,
        error: 'Setup awal dinonaktifkan karena ADMIN_PASSCODE telah dikonfigurasi di environment.',
      });
      return;
    }

    const parsed = setupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || 'Data registrasi admin tidak valid',
      });
      return;
    }

    const createdUser = await prisma.$transaction(async (tx) => {
      const existingCount = await tx.user.count({ where: { deletedAt: null } });
      if (existingCount > 0) {
        return null;
      }

      return tx.user.create({
        data: {
          username: parsed.data.username.toLowerCase(),
          fullName: parsed.data.fullName,
          email: parsed.data.email ? parsed.data.email.toLowerCase() : null,
          passwordHash: hashPassword(parsed.data.password),
          role: 'ADMIN',
          isActive: true,
          lastLoginAt: new Date(),
        },
      });
    });

    if (!createdUser) {
      res.status(409).json({
        success: false,
        error: 'Akun admin awal sudah dibuat sebelumnya. Silakan login.',
      });
      return;
    }

    await prisma.auditLog.create({
      data: {
        actorType: 'admin',
        actorId: createdUser.id,
        actorLabel: createdUser.username,
        action: 'auth.initial_setup',
        targetType: 'user',
        targetId: createdUser.id,
        ipAddress: req.ip,
        userId: createdUser.id,
      },
    });

    const token = createSessionToken({
      id: createdUser.id,
      username: createdUser.username,
      role: createdUser.role,
    });

    res.status(201).json({
      success: true,
      data: {
        token,
        user: {
          id: createdUser.id,
          username: createdUser.username,
          fullName: createdUser.fullName,
          email: createdUser.email,
          role: createdUser.role,
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', authRateLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Username dan password wajib diisi' });
      return;
    }

    const username = parsed.data.username.toLowerCase();
    const password = parsed.data.password;

    // If ADMIN_PASSCODE env var is configured, it overrides/authenticates 'admin'
    if (env.adminPasscode && username === 'admin' && timingSafeEqualStr(password, env.adminPasscode)) {
      let adminUser = await prisma.user.findUnique({ where: { username: 'admin' } });
      if (!adminUser) {
        adminUser = await prisma.user.create({
          data: {
            username: 'admin',
            fullName: 'Administrator SakhaNet',
            passwordHash: hashPassword(env.adminPasscode),
            role: 'ADMIN',
            isActive: true,
          },
        });
      }
      await prisma.user.update({
        where: { id: adminUser.id },
        data: { lastLoginAt: new Date() },
      });

      const token = createSessionToken({
        id: adminUser.id,
        username: adminUser.username,
        role: adminUser.role,
      });

      res.json({
        success: true,
        data: {
          token,
          user: {
            id: adminUser.id,
            username: adminUser.username,
            fullName: adminUser.fullName,
            email: adminUser.email,
            role: adminUser.role,
          },
        },
      });
      return;
    }

    const user = await prisma.user.findUnique({ where: { username } });
    if (!user || user.deletedAt || !user.isActive || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ success: false, error: 'Username atau password salah' });
      return;
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await prisma.auditLog.create({
      data: {
        actorType: 'admin',
        actorId: user.id,
        actorLabel: user.username,
        action: 'auth.login',
        targetType: 'user',
        targetId: user.id,
        ipAddress: req.ip,
        userId: user.id,
      },
    });

    const token = createSessionToken({
      id: user.id,
      username: user.username,
      role: user.role,
    });

    res.json({
      success: true,
      data: {
        token,
        user: {
          id: user.id,
          username: user.username,
          fullName: user.fullName,
          email: user.email,
          role: user.role,
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireApiAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (!req.auth?.userId) {
      res.status(401).json({ success: false, error: 'Tidak terautentikasi' });
      return;
    }
    const user = await prisma.user.findUnique({
      where: { id: req.auth.userId },
      select: {
        id: true,
        username: true,
        fullName: true,
        email: true,
        role: true,
        lastLoginAt: true,
      },
    });
    if (!user) {
      res.status(404).json({ success: false, error: 'Pengguna tidak ditemukan' });
      return;
    }
    res.json({ success: true, data: user });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/users', requireApiAuth, requireStrictAdmin, async (_req, res, next) => {
  try {
    const users = await prisma.user.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        username: true,
        fullName: true,
        email: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    res.json({ success: true, data: users });
  } catch (err) {
    next(err);
  }
});

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9_.-]+$/),
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().optional().or(z.literal('')),
  password: z.string().min(8).max(128),
  role: z.enum(['ADMIN', 'OPERATOR', 'VIEWER']).default('OPERATOR'),
});

authRouter.post('/users', requireApiAuth, requireStrictAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || 'Input pengguna tidak valid',
      });
      return;
    }

    const exists = await prisma.user.findUnique({
      where: { username: parsed.data.username.toLowerCase() },
    });
    if (exists) {
      res.status(409).json({ success: false, error: 'Username sudah terdaftar' });
      return;
    }

    const created = await prisma.user.create({
      data: {
        username: parsed.data.username.toLowerCase(),
        fullName: parsed.data.fullName,
        email: parsed.data.email ? parsed.data.email.toLowerCase() : null,
        passwordHash: hashPassword(parsed.data.password),
        role: parsed.data.role,
        isActive: true,
      },
      select: {
        id: true,
        username: true,
        fullName: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });

    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

authRouter.delete('/users/:id', requireApiAuth, requireStrictAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const id = String(req.params.id);
    if (id === req.auth?.userId) {
      res.status(400).json({ success: false, error: 'Tidak dapat menghapus akun Anda sendiri' });
      return;
    }
    await prisma.user.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });
    res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    next(err);
  }
});
