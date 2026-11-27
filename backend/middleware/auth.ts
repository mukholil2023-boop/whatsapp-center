import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { prisma } from '../lib/prisma.js';
import { hashApiKey, verifySessionToken } from '../lib/crypto.js';

export interface AuthenticatedRequest extends Request {
  auth?: {
    type: 'admin_session' | 'api_key';
    userId?: string;
    username?: string;
    role: string;
    apiKeyId?: string;
    scopes: string[];
  };
}

export async function requireApiAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const apiKeyHeader = req.header('x-api-key')?.trim();
    const authHeader = req.header('authorization')?.trim();
    let bearerToken = '';
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      bearerToken = authHeader.slice(7).trim();
    }

    // 1. Check API Key (X-API-Key or Bearer skn_live_...)
    const candidateApiKey = apiKeyHeader || (bearerToken.startsWith('skn_') ? bearerToken : '');
    if (candidateApiKey) {
      const hashed = hashApiKey(candidateApiKey);
      const record = await prisma.apiKey.findUnique({
        where: { keyHash: hashed },
        include: { user: true },
      });

      if (!record || !record.isActive || record.deletedAt) {
        res.status(401).json({ success: false, error: 'API Key tidak valid atau nonaktif' });
        return;
      }

      if (record.expiresAt && record.expiresAt.getTime() < Date.now()) {
        res.status(401).json({ success: false, error: 'API Key telah kedaluwarsa' });
        return;
      }

      await prisma.apiKey.update({
        where: { id: record.id },
        data: { lastUsedAt: new Date() },
      });

      req.auth = {
        type: 'api_key',
        userId: record.userId || undefined,
        username: record.name,
        role: 'API_CLIENT',
        apiKeyId: record.id,
        scopes: record.scopes.split(',').map((s) => s.trim()).filter(Boolean),
      };
      next();
      return;
    }

    // 2. Check Dashboard Admin Session Bearer token
    if (bearerToken) {
      const payload = verifySessionToken(bearerToken);
      if (!payload) {
        res.status(401).json({ success: false, error: 'Sesi login tidak valid atau kedaluwarsa' });
        return;
      }
      req.auth = {
        type: 'admin_session',
        userId: payload.sub,
        username: payload.username,
        role: payload.role,
        scopes: ['*'],
      };
      next();
      return;
    }

    res.status(401).json({
      success: false,
      error: 'Autentikasi diperlukan (Authorization: Bearer atau X-API-Key)',
    });
  } catch (err) {
    next(err);
  }
}

export function requireAdminSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.auth) {
    res.status(401).json({ success: false, error: 'Autentikasi diperlukan' });
    return;
  }
  if (req.auth.type !== 'admin_session' || !['ADMIN', 'OPERATOR'].includes(req.auth.role)) {
    res.status(403).json({
      success: false,
      error: 'Akses ditolak. Endpoint ini hanya tersedia untuk admin dashboard berwenang.',
    });
    return;
  }
  next();
}

export function requireStrictAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.auth || req.auth.type !== 'admin_session' || req.auth.role !== 'ADMIN') {
    res.status(403).json({
      success: false,
      error: 'Hak akses ADMIN penuh diperlukan untuk operasi ini.',
    });
    return;
  }
  next();
}

export const authRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Terlalu banyak percobaan login. Coba lagi dalam 1 menit.' },
});

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Batas rate limit API tercapai. Silakan tunggu sebentar.' },
});
