import express, { type NextFunction, type Request, type Response } from 'express';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { authRouter } from './routes/auth.routes.js';
import { v1Router } from './routes/v1.routes.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers (iframe-compatible for AI Studio preview, no X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // CORS whitelist (never wildcard '*' on authenticated endpoints)
  app.use((req, res, next) => {
    const origin = req.header('origin');
    if (origin) {
      const host = req.header('x-forwarded-host') || req.header('host') || '';
      const sameHost = host && (origin === `https://${host}` || origin === `http://${host}`);
      const allowed = sameHost || env.corsOrigins.includes(origin);
      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-API-Key, X-Requested-With'
        );
      }
      if (req.method === 'OPTIONS') {
        res.status(allowed ? 204 : 403).end();
        return;
      }
    }
    next();
  });

  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ extended: false, limit: '15mb' }));

  app.use('/api/auth', authRouter);
  app.use('/api/v1', v1Router);

  // API 404 fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ success: false, error: 'Endpoint API tidak ditemukan' });
  });

  // Centralized error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    logger.error('http', 'Unhandled API error', {
      message: err.message,
    });
    res.status(500).json({
      success: false,
      error: env.nodeEnv === 'development' ? err.message : 'Terjadi kesalahan internal server',
    });
  });

  return app;
}
