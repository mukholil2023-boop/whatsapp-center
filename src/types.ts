export type NavSection =
  | 'dashboard'
  | 'connection'
  | 'send-message'
  | 'customers'
  | 'templates'
  | 'automation'
  | 'queue'
  | 'history'
  | 'rest-api'
  | 'webhooks'
  | 'settings'
  | 'logs';

export type WaConnectionState =
  | 'DISCONNECTED'
  | 'WAITING FOR QR'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'LOGGED OUT'
  | 'ERROR';

export interface WaSessionSnapshot {
  sessionKey: string;
  label: string;
  status: WaConnectionState;
  phoneNumber: string | null;
  pushName: string | null;
  qrRaw: string | null;
  qrDataUrl: string | null;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastDisconnectReason: string | null;
  reconnectAttempts: number;
  uptimeSeconds: number;
  hasSavedCredentials: boolean;
}

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  role: 'ADMIN' | 'OPERATOR' | 'VIEWER';
}

export interface StatisticsData {
  whatsapp: WaSessionSnapshot;
  gatewayUptimeSeconds: number;
  today: {
    total: number;
    sent: number;
    failed: number;
    queued: number;
    successRate: number;
  };
  monthTotal: number;
  pendingQueueTotal: number;
  customerCount: number;
  activeWebhookCount: number;
  dailyChart: Array<{ date: string; label: string; sent: number; failed: number; total: number }>;
  monthlyChart: Array<{ month: string; sent: number; failed: number; total: number }>;
  queueBreakdown: Array<{ status: string; count: number }>;
}

export interface CustomerRecord {
  id: string;
  customerCode: string;
  name: string;
  phone: string;
  packageName: string;
  monthlyFee: number;
  dueDay: number | null;
  serviceState: 'ACTIVE' | 'ISOLATED' | 'SUSPENDED';
  groupTag: string;
  waConsent: boolean;
  notes: string | null;
  createdAt: string;
}

export const SAKHANET_PACKAGES = [
  { name: 'Paket 5MB', monthlyFee: 100000, label: 'Paket 5MB — Rp100.000' },
  { name: 'Paket 10MB', monthlyFee: 150000, label: 'Paket 10MB — Rp150.000' },
] as const;

export interface TemplateRecord {
  id: string;
  slug: string;
  name: string;
  category: 'billing' | 'reminder' | 'payment' | 'network' | 'support' | 'general';
  content: string;
  variables: string;
  mediaUrl: string | null;
  mediaType: 'image' | 'document' | null;
  mediaName: string | null;
  isActive: boolean;
  isSystem: boolean;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  messageCode: string;
  customerCode: string | null;
  recipientName: string | null;
  recipientPhone: string;
  category: string;
  body: string;
  mediaUrl: string | null;
  mediaType: 'image' | 'document' | null;
  mediaName: string | null;
  status: 'QUEUED' | 'PROCESSING' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'CANCELLED';
  providerMsgId: string | null;
  idempotencyKey: string | null;
  source: string;
  errorMessage: string | null;
  scheduledAt: string | null;
  queuedAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  failedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export interface ScheduledCampaignRecord {
  id: string;
  title: string;
  groupTag: string;
  serviceState: 'ACTIVE' | 'ISOLATED' | 'SUSPENDED' | null;
  category: string;
  templateId: string | null;
  message: string;
  mediaUrl: string | null;
  mediaType: 'image' | 'document' | null;
  mediaName: string | null;
  recurrence: 'ONCE' | 'DAILY' | 'MONTHLY';
  scheduledAt: string;
  nextRunAt: string;
  lastRunAt: string | null;
  status: 'SCHEDULED' | 'PROCESSING' | 'COMPLETED' | 'CANCELLED' | 'FAILED';
  totalRecipients: number;
  lastError: string | null;
  createdAt: string;
}

export interface QueueJobRecord {
  id: string;
  messageId: string;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'DEAD_LETTER' | 'CANCELLED';
  priority: number;
  attempts: number;
  maxRetries: number;
  nextAttemptAt: string;
  lastError: string | null;
  completedAt: string | null;
  createdAt: string;
  message: MessageRecord;
}

export interface AutomationRuleRecord {
  id: string;
  eventType: string;
  name: string;
  description: string | null;
  isEnabled: boolean;
  templateId: string | null;
  sendWindowStart: string;
  sendWindowEnd: string;
  respectWindow: boolean;
  reminderDays: number;
  maxRetries: number;
  priority: number;
  template: TemplateRecord | null;
}

export interface DueDateAutomationStatus {
  enabled: boolean;
  sendTime: string;
  templateSlug: string;
  template: {
    id: string;
    slug: string;
    name: string;
    mediaName: string | null;
    isActive: boolean;
  } | null;
  lastCycleStatus?: {
    checkedAt: string;
    ran: boolean;
    reason?: string;
    day: number;
    queuedCount: number;
  } | null;
  jakartaNow: {
    day: number;
    yearMonth: string;
    hhmm: string;
    fullDateLabel: string;
  };
  todaySummary: {
    dueDay: number;
    totalContacts: number;
    readyContacts: number;
    alreadyQueuedThisMonth: number;
  };
  scheduleBreakdown: Array<{
    dueDay: number | null;
    label: string;
    total: number;
    readyToSend: number;
  }>;
}

export interface WebhookEndpointRecord {
  id: string;
  name: string;
  url: string;
  events: string;
  isActive: boolean;
  timeoutMs: number;
  maxRetries: number;
  createdAt: string;
}

export interface WebhookLogRecord {
  id: string;
  endpointId: string;
  deliveryId: string;
  event: string;
  payload: string;
  responseCode: number | null;
  responseBody: string | null;
  latencyMs: number | null;
  attempt: number;
  status: 'PENDING' | 'SUCCESS' | 'FAILED';
  errorMessage: string | null;
  createdAt: string;
  endpoint: { name: string; url: string };
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string;
  isActive: boolean;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface SystemSettingRecord {
  key: string;
  value: string;
  isEncrypted: boolean;
  category: string;
  description: string | null;
}

export interface BackupFileInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  type: 'database' | 'encrypted_bundle';
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  module: string;
  message: string;
  meta?: Record<string, unknown>;
}

export interface AuditLogRecord {
  id: string;
  actorType: string;
  actorLabel: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  ipAddress: string | null;
  metadata: string | null;
  createdAt: string;
}
