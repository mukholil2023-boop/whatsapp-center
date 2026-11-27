import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Code2,
  FileText,
  History,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Menu,
  QrCode,
  Send,
  Settings,
  Users,
  Webhook,
  Workflow,
  X,
} from 'lucide-react';
import {
  apiRequest,
  createGatewayWebSocket,
  setAuthToken,
} from './lib/api';
import type {
  AuthUser,
  CustomerRecord,
  LogEntry,
  NavSection,
  StatisticsData,
  WaSessionSnapshot,
} from './types';
import { AuthScreen } from './components/AuthScreen';
import { StatusText, ToastProvider } from './components/ui/Primitives';
import { DashboardView } from './views/DashboardView';
import { ConnectionView } from './views/ConnectionView';
import { SendMessageView } from './views/SendMessageView';
import { CustomersView } from './views/CustomersView';
import { TemplatesView } from './views/TemplatesView';
import { AutomationView } from './views/AutomationView';
import { QueueView } from './views/QueueView';
import { HistoryView } from './views/HistoryView';
import { RestApiView } from './views/RestApiView';
import { WebhooksView } from './views/WebhooksView';
import { SettingsView } from './views/SettingsView';
import { SystemLogsView } from './views/SystemLogsView';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'connection', label: 'Koneksi WhatsApp', icon: QrCode },
  { id: 'send-message', label: 'Kirim Pesan', icon: Send },
  { id: 'customers', label: 'Kontak Pelanggan', icon: Users },
  { id: 'templates', label: 'Template Pesan', icon: FileText },
  { id: 'automation', label: 'Otomatisasi', icon: Workflow },
  { id: 'queue', label: 'Antrean Pesan', icon: ListOrdered },
  { id: 'history', label: 'Riwayat Pengiriman', icon: History },
  { id: 'rest-api', label: 'REST API', icon: Code2 },
  { id: 'webhooks', label: 'Webhook', icon: Webhook },
  { id: 'settings', label: 'Pengaturan', icon: Settings },
  { id: 'logs', label: 'Log Sistem', icon: Activity },
];

function GatewayShell() {
  const [authChecking, setAuthChecking] = useState(true);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);
  const [hasEnvPasscode, setHasEnvPasscode] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);

  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [stats, setStats] = useState<StatisticsData | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [sessionSnapshot, setSessionSnapshot] = useState<WaSessionSnapshot | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [liveLogs, setLiveLogs] = useState<LogEntry[]>([]);
  const [preselectedCustomer, setPreselectedCustomer] = useState<CustomerRecord | null>(null);

  useEffect(() => {
    apiRequest<{ needsInitialSetup: boolean; hasEnvPasscode: boolean }>('/api/auth/status')
      .then((res) => {
        setNeedsInitialSetup(res.needsInitialSetup);
        setHasEnvPasscode(res.hasEnvPasscode);
      })
      .catch(() => {})
      .finally(() => setAuthChecking(false));
  }, []);

  const refreshStatsAndSession = useCallback(async () => {
    if (!user) return;
    setStatsLoading(true);
    try {
      const data = await apiRequest<StatisticsData>('/api/v1/statistics');
      setStats(data);
      setSessionSnapshot(data.whatsapp);
    } catch {
      // ignore transient refresh failure
    } finally {
      setStatsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    refreshStatsAndSession();

    const cleanup = createGatewayWebSocket(
      (event, data) => {
        if (event === 'whatsapp:status') {
          const snap = data as WaSessionSnapshot;
          setSessionSnapshot(snap);
          setStats((prev) => (prev ? { ...prev, whatsapp: snap } : prev));
        } else if (event === 'queue:updated' || event === 'message:status') {
          refreshStatsAndSession();
        } else if (event === 'system:log') {
          const entry = data as LogEntry;
          setLiveLogs((prev) => [entry, ...prev].slice(0, 100));
        }
      },
      (connected) => setWsConnected(connected)
    );

    return cleanup;
  }, [user, refreshStatsAndSession]);

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
    setStats(null);
    setSessionSnapshot(null);
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#0A1120] flex items-center justify-center text-slate-300 text-sm">
        Memuat SAKHANET WHATSAPP CENTER...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        needsInitialSetup={needsInitialSetup}
        hasEnvPasscode={hasEnvPasscode}
        onAuthenticated={(authenticatedUser) => {
          setNeedsInitialSetup(false);
          setUser(authenticatedUser);
        }}
      />
    );
  }

  const activeNavMeta = NAV_ITEMS.find((item) => item.id === activeNav);
  const waStatus = sessionSnapshot?.status || 'DISCONNECTED';

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar (Dark Navy) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[260px] bg-[#0A1120] text-slate-200 border-r border-slate-800 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="min-w-0">
            <span className="text-sm font-bold tracking-tight text-white block truncate">
              SAKHANET
            </span>
            <span className="text-[11px] text-sky-400 font-medium block truncate">
              WHATSAPP CENTER
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Tutup menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveNav(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#0284C7] text-white'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3 text-xs shrink-0">
          <div className="flex items-center justify-between text-slate-400">
            <span>Live Socket</span>
            <span className={wsConnected ? 'text-emerald-400 font-mono' : 'text-amber-400 font-mono'}>
              {wsConnected ? 'SYNCED' : 'RECONNECTING'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
            <div className="min-w-0">
              <p className="text-white font-medium truncate">{user.fullName}</p>
              <p className="text-[11px] font-mono text-slate-400">{user.role}</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              title="Keluar"
              aria-label="Keluar dari dashboard"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
              aria-label="Buka navigasi"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-slate-900 truncate">
                {activeNavMeta?.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0 text-xs">
            <button
              type="button"
              onClick={() => setActiveNav('connection')}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  waStatus === 'CONNECTED'
                    ? 'bg-emerald-500'
                    : waStatus === 'WAITING FOR QR' || waStatus === 'CONNECTING'
                      ? 'bg-amber-500'
                      : 'bg-red-500'
                }`}
              />
              <StatusText status={waStatus} />
              {sessionSnapshot?.phoneNumber && (
                <span className="hidden sm:inline font-mono text-slate-600 tabular-nums">
                  +{sessionSnapshot.phoneNumber}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1400px] w-full mx-auto">
          {activeNav === 'dashboard' && (
            <DashboardView
              stats={stats}
              loading={statsLoading}
              onRefresh={refreshStatsAndSession}
              onNavigate={setActiveNav}
            />
          )}
          {activeNav === 'connection' && (
            <ConnectionView
              session={sessionSnapshot}
              onRefresh={refreshStatsAndSession}
            />
          )}
          {activeNav === 'send-message' && (
            <SendMessageView
              preselectedCustomer={preselectedCustomer}
              onSent={() => {
                setPreselectedCustomer(null);
                refreshStatsAndSession();
              }}
            />
          )}
          {activeNav === 'customers' && (
            <CustomersView
              onQuickSend={(cust) => {
                setPreselectedCustomer(cust);
                setActiveNav('send-message');
              }}
            />
          )}
          {activeNav === 'templates' && <TemplatesView />}
          {activeNav === 'automation' && <AutomationView />}
          {activeNav === 'queue' && <QueueView />}
          {activeNav === 'history' && <HistoryView />}
          {activeNav === 'rest-api' && <RestApiView />}
          {activeNav === 'webhooks' && <WebhooksView />}
          {activeNav === 'settings' && <SettingsView />}
          {activeNav === 'logs' && <SystemLogsView liveLogs={liveLogs} />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <GatewayShell />
    </ToastProvider>
  );
}
