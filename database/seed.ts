import { prisma } from '../backend/lib/prisma.js';
import { hashPassword } from '../backend/lib/crypto.js';
import { env } from '../backend/config/env.js';

export const SAKHANET_QRIS_MEDIA = {
  mediaUrl: '/assets/aistudio/image_ce20c8a0.png',
  mediaType: 'image',
  mediaName: 'QRIS-SKNET-BNG-TMR.png',
};

export const DEFAULT_TEMPLATES = [
  {
    slug: 'tagihan-baru',
    name: 'Tagihan Baru',
    category: 'billing',
    isSystem: true,
    isActive: true,
    mediaUrl: SAKHANET_QRIS_MEDIA.mediaUrl,
    mediaType: SAKHANET_QRIS_MEDIA.mediaType,
    mediaName: SAKHANET_QRIS_MEDIA.mediaName,
    variables: JSON.stringify(['nama_pelanggan', 'id_pelanggan', 'paket', 'nominal', 'tanggal_jatuh_tempo']),
    content: `Halo {nama_pelanggan},

Tagihan internet SakhaNet Anda telah tersedia.

ID Pelanggan: {id_pelanggan}
Paket: {paket}
Tagihan: Rp{nominal}
Jatuh Tempo: {tanggal_jatuh_tempo}

Pembayaran dapat dilakukan melalui scan *QRIS SKNET, BNG TMR* (terlampir) dari GoPay, BCA, Mandiri, BNI, BRI, atau e-wallet/bank lainnya.

Terima kasih telah menggunakan SakhaNet.`,
  },
  {
    slug: 'pengingat-tagihan',
    name: 'Pengingat Tagihan',
    category: 'reminder',
    isSystem: true,
    isActive: true,
    mediaUrl: SAKHANET_QRIS_MEDIA.mediaUrl,
    mediaType: SAKHANET_QRIS_MEDIA.mediaType,
    mediaName: SAKHANET_QRIS_MEDIA.mediaName,
    variables: JSON.stringify(['nama_pelanggan', 'nominal', 'tanggal_jatuh_tempo']),
    content: `Halo {nama_pelanggan},

Kami mengingatkan bahwa tagihan internet Anda sebesar Rp{nominal} akan jatuh tempo pada {tanggal_jatuh_tempo}.

Silakan lakukan pembayaran tepat waktu melalui scan *QRIS SKNET, BNG TMR* terlampir.`,
  },
  {
    slug: 'pembayaran-berhasil',
    name: 'Pembayaran Berhasil',
    category: 'payment',
    isSystem: true,
    isActive: true,
    variables: JSON.stringify(['nama_pelanggan', 'nominal', 'tanggal_pembayaran', 'periode']),
    content: `Halo {nama_pelanggan},

Pembayaran internet Anda telah kami terima.

Nominal: Rp{nominal}
Tanggal: {tanggal_pembayaran}
Periode: {periode}

Terima kasih.`,
  },
  {
    slug: 'pemberitahuan-isolir',
    name: 'Pemberitahuan Isolir',
    category: 'network',
    isSystem: true,
    isActive: true,
    variables: JSON.stringify(['nama_pelanggan']),
    content: `Halo {nama_pelanggan},

Layanan internet SakhaNet Anda saat ini dinonaktifkan sementara karena tagihan belum dibayar.

Silakan hubungi admin untuk informasi pembayaran.`,
  },
  {
    slug: 'internet-aktif-kembali',
    name: 'Internet Aktif Kembali',
    category: 'network',
    isSystem: true,
    isActive: true,
    variables: JSON.stringify(['nama_pelanggan']),
    content: `Halo {nama_pelanggan},

Pembayaran telah dikonfirmasi.

Layanan internet SakhaNet Anda sudah aktif kembali.

Terima kasih.`,
  },
  {
    slug: 'registrasi-pelanggan',
    name: 'Selamat Datang Pelanggan Baru',
    category: 'support',
    isSystem: true,
    isActive: true,
    variables: JSON.stringify(['nama_pelanggan', 'id_pelanggan', 'paket']),
    content: `Halo {nama_pelanggan},

Selamat bergabung dengan SakhaNet Fiber Internet.

ID Pelanggan: {id_pelanggan}
Paket Aktif: {paket}

Simpan nomor ini untuk menerima info tagihan dan layanan resmi SakhaNet.`,
  },
];

export const DEFAULT_AUTOMATION_RULES = [
  {
    eventType: 'invoice.created',
    name: 'Notifikasi Tagihan Baru',
    description: 'Mengirim tagihan bulanan otomatis saat SakhaNet Billing menerbitkan invoice baru.',
    templateSlug: 'tagihan-baru',
    priority: 3,
    reminderDays: 0,
  },
  {
    eventType: 'invoice.reminder',
    name: 'Pengingat Sebelum Jatuh Tempo',
    description: 'Mengirim pengingat H-3 sebelum tanggal jatuh tempo tagihan.',
    templateSlug: 'pengingat-tagihan',
    priority: 4,
    reminderDays: 3,
  },
  {
    eventType: 'invoice.overdue',
    name: 'Pengingat Tagihan Terlambat',
    description: 'Mengirim notifikasi saat tagihan melewati tanggal jatuh tempo.',
    templateSlug: 'pengingat-tagihan',
    priority: 2,
    reminderDays: 1,
  },
  {
    eventType: 'payment.success',
    name: 'Konfirmasi Pembayaran Diterima',
    description: 'Mengirim bukti konfirmasi pembayaran otomatis setelah transaksi sukses.',
    templateSlug: 'pembayaran-berhasil',
    priority: 1,
    reminderDays: 0,
  },
  {
    eventType: 'customer.isolated',
    name: 'Notifikasi Isolir Layanan PPPoE',
    description: 'Memberitahu pelanggan saat layanan internet diisolir sementara oleh SakhaNet Billing.',
    templateSlug: 'pemberitahuan-isolir',
    priority: 1,
    reminderDays: 0,
  },
  {
    eventType: 'customer.reactivated',
    name: 'Notifikasi Layanan Aktif Kembali',
    description: 'Memberitahu pelanggan saat koneksi PPPoE diaktifkan kembali pasca pembayaran.',
    templateSlug: 'internet-aktif-kembali',
    priority: 1,
    reminderDays: 0,
  },
  {
    eventType: 'customer.registered',
    name: 'Sambutan Pelanggan Baru',
    description: 'Mengirim pesan selamat datang saat pelanggan baru terdaftar di SakhaNet Billing.',
    templateSlug: 'registrasi-pelanggan',
    priority: 3,
    reminderDays: 0,
  },
];

export async function ensureDatabaseSeeded(): Promise<void> {
  // Ensure primary WhatsApp session row exists (always DISCONNECTED until real Baileys connection opens)
  await prisma.whatsappSession.upsert({
    where: { sessionKey: 'sakhanet-primary' },
    update: {},
    create: {
      sessionKey: 'sakhanet-primary',
      label: 'SakhaNet Primary Gateway',
      status: 'DISCONNECTED',
    },
  });

  // Seed default templates
  const templateMap = new Map<string, string>();
  for (const tpl of DEFAULT_TEMPLATES) {
    const existing = await prisma.messageTemplate.findUnique({ where: { slug: tpl.slug } });
    const record = await prisma.messageTemplate.upsert({
      where: { slug: tpl.slug },
      update:
        existing && !existing.mediaUrl && 'mediaUrl' in tpl && tpl.mediaUrl
          ? {
              mediaUrl: tpl.mediaUrl,
              mediaType: tpl.mediaType,
              mediaName: tpl.mediaName,
              content: tpl.content,
            }
          : {},
      create: tpl,
    });
    templateMap.set(tpl.slug, record.id);
  }

  // Seed default automation rules
  for (const rule of DEFAULT_AUTOMATION_RULES) {
    const templateId = templateMap.get(rule.templateSlug) || null;
    await prisma.automationRule.upsert({
      where: { eventType: rule.eventType },
      update: {},
      create: {
        eventType: rule.eventType,
        name: rule.name,
        description: rule.description,
        isEnabled: true,
        templateId,
        sendWindowStart: '07:00',
        sendWindowEnd: '21:00',
        respectWindow: false,
        reminderDays: rule.reminderDays,
        maxRetries: 3,
        priority: rule.priority,
      },
    });
  }

  // Seed default system settings
  const defaultSettings: Array<{ key: string; value: string; category: string; description: string }> = [
    {
      key: 'send_delay_ms',
      value: String(env.waRateLimitMs),
      category: 'queue',
      description: 'Jeda minimum antar pengiriman pesan WhatsApp (ms) untuk kepatuhan anti-spam.',
    },
    {
      key: 'default_max_retries',
      value: '3',
      category: 'queue',
      description: 'Jumlah maksimal percobaan ulang otomatis jika pengiriman gagal sementara.',
    },
    {
      key: 'require_customer_consent',
      value: 'true',
      category: 'compliance',
      description: 'Wajibkan status persetujuan opt-in WhatsApp pelanggan sebelum mengirim notifikasi.',
    },
    {
      key: 'billing_base_url',
      value: env.billingBaseUrl,
      category: 'billing',
      description: 'Base URL aplikasi SakhaNet Billing & PPPoE Management.',
    },
    {
      key: 'auto_backup_enabled',
      value: 'true',
      category: 'backup',
      description: 'Aktifkan pencadangan database otomatis harian.',
    },
    {
      key: 'auto_jt_enabled',
      value: 'true',
      category: 'automation',
      description: 'Otomatis kirim pesan tagihan ke kontak pelanggan setiap tanggal jatuh tempo (WIB).',
    },
    {
      key: 'auto_jt_send_time',
      value: '08:00',
      category: 'automation',
      description: 'Jam pengiriman otomatis tagihan jatuh tempo harian (WIB HH:MM).',
    },
    {
      key: 'auto_jt_template_slug',
      value: 'tagihan-baru',
      category: 'automation',
      description: 'Slug template pesan yang digunakan untuk pengiriman otomatis tagihan jatuh tempo.',
    },
  ];

  for (const s of defaultSettings) {
    await prisma.systemSetting.upsert({
      where: { key: s.key },
      update: {},
      create: s,
    });
  }

  // If ADMIN_PASSCODE is explicitly configured in env and no admin user exists yet, ensure default admin exists
  if (env.adminPasscode) {
    const existingAdmin = await prisma.user.findUnique({ where: { username: 'admin' } });
    if (!existingAdmin) {
      await prisma.user.create({
        data: {
          username: 'admin',
          fullName: 'Administrator SakhaNet',
          passwordHash: hashPassword(env.adminPasscode),
          role: 'ADMIN',
          isActive: true,
        },
      });
    }
  }
}

// Run standalone if invoked via `npm run db:seed`
const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].endsWith('seed.ts');

if (isDirectExecution) {
  ensureDatabaseSeeded()
    .then(() => {
      console.log('Database SakhaNet WhatsApp Center berhasil di-seed.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Gagal melakukan seed database:', err);
      process.exit(1);
    });
}
