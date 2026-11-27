import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

const UPLOADS_DIR = path.resolve(env.storageDir, 'uploads');
const PUBLIC_ASSETS_DIR = path.resolve(process.cwd(), 'public', 'assets');

const ALLOWED_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.csv',
  '.txt',
  '.zip',
]);

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

const MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv',
  '.txt': 'text/plain',
  '.zip': 'application/zip',
};

export interface StoredMediaResult {
  mediaUrl: string;
  mediaType: 'image' | 'document';
  mediaName: string;
  sizeBytes: number;
}

export function saveUploadedMedia(
  originalFilename: string,
  base64Content: string
): StoredMediaResult {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });

  const baseName = path.basename(originalFilename || 'attachment.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = path.extname(baseName).toLowerCase() || '.bin';
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(
      `Ekstensi file ${ext} tidak didukung. Gunakan gambar (PNG/JPG/WEBP), PDF, Office, CSV, TXT, atau ZIP.`
    );
  }

  // Strip optional data URL prefix
  const cleanBase64 = base64Content.includes(',') ? base64Content.split(',')[1] : base64Content;
  const buffer = Buffer.from(cleanBase64, 'base64');
  if (!buffer.length) {
    throw new Error('File yang diunggah kosong');
  }
  if (buffer.length > 10 * 1024 * 1024) {
    throw new Error('Ukuran file maksimal 10 MB');
  }

  const storedName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${baseName}`;
  const destPath = path.resolve(UPLOADS_DIR, storedName);
  if (!destPath.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Path upload tidak valid');
  }

  fs.writeFileSync(destPath, buffer);
  const mediaType = IMAGE_EXTENSIONS.has(ext) ? 'image' : 'document';

  return {
    mediaUrl: `/api/v1/media/${storedName}`,
    mediaType,
    mediaName: baseName,
    sizeBytes: buffer.length,
  };
}

export function resolveUploadedMediaPath(filename: string): string {
  const clean = path.basename(filename);
  const resolved = path.resolve(UPLOADS_DIR, clean);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
    throw new Error('File media tidak ditemukan');
  }
  return resolved;
}

export function readMediaBufferForSending(
  mediaUrl: string,
  mediaName?: string | null,
  mediaType?: string | null
): {
  buffer: Buffer;
  mediaType: 'image' | 'document';
  fileName: string;
  mimetype: string;
} {
  let filePath: string;

  if (mediaUrl.startsWith('/api/v1/media/')) {
    const fileName = mediaUrl.slice('/api/v1/media/'.length);
    filePath = resolveUploadedMediaPath(fileName);
  } else if (mediaUrl.startsWith('/assets/')) {
    const rel = mediaUrl.slice('/assets/'.length);
    const resolved = path.resolve(PUBLIC_ASSETS_DIR, rel);
    if (!resolved.startsWith(PUBLIC_ASSETS_DIR + path.sep) || !fs.existsSync(resolved)) {
      throw new Error(`Asset lokal tidak ditemukan: ${mediaUrl}`);
    }
    filePath = resolved;
  } else {
    throw new Error('URL lampiran media harus berasal dari penyimpanan lokal gateway');
  }

  const ext = path.extname(filePath).toLowerCase();
  const resolvedType: 'image' | 'document' =
    mediaType === 'image' || mediaType === 'document'
      ? mediaType
      : IMAGE_EXTENSIONS.has(ext)
        ? 'image'
        : 'document';

  return {
    buffer: fs.readFileSync(filePath),
    mediaType: resolvedType,
    fileName: mediaName || path.basename(filePath),
    mimetype: MIME_MAP[ext] || 'application/octet-stream',
  };
}
