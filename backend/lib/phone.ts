import net from 'node:net';
import { getEnv } from '../config/env.js';

/**
 * Normalizes Indonesian phone numbers into international WhatsApp format (e.g. 6281274057800).
 * Accepts 08..., +628..., 628..., 8..., or numbers with spaces/hyphens.
 */
export function normalizeIndonesianPhone(input: string): string {
  const digits = String(input || '').replace(/[^\d]/g, '');
  if (!digits) return '';

  let normalized = digits;
  if (normalized.startsWith('0062')) {
    normalized = '62' + normalized.slice(4);
  } else if (normalized.startsWith('0')) {
    normalized = '62' + normalized.slice(1);
  } else if (normalized.startsWith('8')) {
    normalized = '62' + normalized;
  }

  return normalized;
}

export function isValidWhatsAppPhone(input: string): boolean {
  const normalized = normalizeIndonesianPhone(input);
  // International E.164 digits length 10..15; Indonesian mobile numbers start with 628 and have 10..15 digits
  if (!/^\d{10,15}$/.test(normalized)) return false;
  if (normalized.startsWith('62') && !normalized.startsWith('628')) {
    return false;
  }
  return true;
}

export function toWhatsAppJid(phone: string): string {
  const normalized = normalizeIndonesianPhone(phone);
  return `${normalized}@s.whatsapp.net`;
}

function isPrivateOrLoopbackIp(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '::1' || lower.endsWith('.local')) {
    return true;
  }
  const ipVersion = net.isIP(hostname);
  if (ipVersion === 4) {
    const parts = hostname.split('.').map(Number);
    const [a, b] = parts;
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 10) return true; // 10.0.0.0/8 private
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 169 && b === 254) return true; // link-local & cloud metadata
    if (a === 0) return true;
  }
  if (ipVersion === 6) {
    const norm = lower.replace(/^\[|\]$/g, '');
    if (norm === '::1' || norm.startsWith('fc') || norm.startsWith('fd') || norm.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

/**
 * Validates outbound webhook / billing URLs against SSRF vectors.
 * Cloud metadata IPs (169.254.169.254) are always blocked.
 * Private LAN / loopback addresses are blocked unless ALLOW_PRIVATE_WEBHOOKS=true.
 */
export function validateSafeExternalUrl(rawUrl: string): { valid: boolean; reason?: string; parsed?: URL } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'URL harus menggunakan protokol http:// atau https://' };
    }
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host) {
      return { valid: false, reason: 'Hostname URL tidak valid' };
    }
    // Always block cloud metadata addresses
    if (host === '169.254.169.254' || host === 'metadata.google.internal') {
      return { valid: false, reason: 'Akses ke alamat metadata internal diblokir demi keamanan' };
    }
    if (!getEnv().allowPrivateWebhooks && isPrivateOrLoopbackIp(host)) {
      return {
        valid: false,
        reason:
          'URL lokal/private diblokir oleh proteksi SSRF. Aktifkan ALLOW_PRIVATE_WEBHOOKS=true di .env jika SakhaNet Billing berada di jaringan LAN lokal.',
      };
    }
    return { valid: true, parsed };
  } catch {
    return { valid: false, reason: 'Format URL tidak valid' };
  }
}
