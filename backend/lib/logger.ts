import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export interface LogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  module: string;
  message: string;
  meta?: Record<string, unknown>;
}

const REDACT_KEYS = new Set([
  'password',
  'passwordHash',
  'secret',
  'secretEncrypted',
  'apiKey',
  'rawKey',
  'token',
  'authorization',
  'creds',
  'noiseKey',
  'signedIdentityKey',
  'signedPreKey',
]);

function redactObject(obj: unknown, depth = 0): unknown {
  if (depth > 4 || obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') {
    if (obj.startsWith('skn_live_') || obj.startsWith('Bearer ')) {
      return '[REDACTED]';
    }
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.slice(0, 20).map((item) => redactObject(item, depth + 1));
  }
  if (typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (REDACT_KEYS.has(k) || k.toLowerCase().includes('secret') || k.toLowerCase().includes('password')) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactObject(v, depth + 1);
      }
    }
    return out;
  }
  return obj;
}

class SystemLogger {
  private buffer: LogEntry[] = [];
  private maxBufferSize = 400;
  private listeners: Set<(entry: LogEntry) => void> = new Set();
  private maxLogFileBytes = 5 * 1024 * 1024; // 5MB rotation

  constructor() {
    fs.mkdirSync(env.logDir, { recursive: true });
  }

  onLog(listener: (entry: LogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private writeToFile(line: string): void {
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      const logFile = path.join(env.logDir, `gateway-${dateStr}.log`);
      if (fs.existsSync(logFile)) {
        const stat = fs.statSync(logFile);
        if (stat.size >= this.maxLogFileBytes) {
          const rotated = path.join(env.logDir, `gateway-${dateStr}-${Date.now()}.log`);
          fs.renameSync(logFile, rotated);
          this.pruneOldLogs();
        }
      }
      fs.appendFileSync(logFile, line + '\n', 'utf8');
    } catch {
      // Avoid crashing app on file log failure
    }
  }

  private pruneOldLogs(): void {
    try {
      const files = fs
        .readdirSync(env.logDir)
        .filter((f) => f.endsWith('.log'))
        .map((f) => ({ name: f, mtime: fs.statSync(path.join(env.logDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      for (const old of files.slice(14)) {
        fs.unlinkSync(path.join(env.logDir, old.name));
      }
    } catch {
      // ignore
    }
  }

  log(level: LogLevel, module: string, message: string, meta?: Record<string, unknown>): LogEntry {
    const entry: LogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      level,
      module,
      message,
      meta: meta ? (redactObject(meta) as Record<string, unknown>) : undefined,
    };

    this.buffer.unshift(entry);
    if (this.buffer.length > this.maxBufferSize) {
      this.buffer.length = this.maxBufferSize;
    }

    this.writeToFile(JSON.stringify(entry));

    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {
        // ignore listener failure
      }
    }

    if (level === 'ERROR') {
      console.error(`[${entry.timestamp}] [${module}] ${message}`, entry.meta || '');
    } else if (level === 'WARN') {
      console.warn(`[${entry.timestamp}] [${module}] ${message}`, entry.meta || '');
    } else if (process.env.NODE_ENV !== 'test') {
      console.log(`[${entry.timestamp}] [${module}] ${message}`);
    }

    return entry;
  }

  info(module: string, message: string, meta?: Record<string, unknown>) {
    return this.log('INFO', module, message, meta);
  }

  warn(module: string, message: string, meta?: Record<string, unknown>) {
    return this.log('WARN', module, message, meta);
  }

  error(module: string, message: string, meta?: Record<string, unknown>) {
    return this.log('ERROR', module, message, meta);
  }

  getLogs(opts?: { level?: string; search?: string; limit?: number }): LogEntry[] {
    let items = this.buffer;
    if (opts?.level && opts.level !== 'ALL') {
      items = items.filter((l) => l.level === opts.level);
    }
    if (opts?.search) {
      const q = opts.search.toLowerCase();
      items = items.filter(
        (l) =>
          l.message.toLowerCase().includes(q) ||
          l.module.toLowerCase().includes(q) ||
          JSON.stringify(l.meta || {}).toLowerCase().includes(q)
      );
    }
    return items.slice(0, opts?.limit || 150);
  }
}

export const logger = new SystemLogger();
