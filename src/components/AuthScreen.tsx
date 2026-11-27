import React, { useState } from 'react';
import { ShieldCheck, Lock, UserPlus } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import type { AuthUser } from '../types';
import { Button, Card, Input, useToast } from './ui/Primitives';

interface AuthScreenProps {
  needsInitialSetup: boolean;
  hasEnvPasscode: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  needsInitialSetup,
  hasEnvPasscode,
  onAuthenticated,
}) => {
  const { toast } = useToast();
  const [username, setUsername] = useState(needsInitialSetup ? 'admin' : '');
  const [fullName, setFullName] = useState('Administrator SakhaNet');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (needsInitialSetup) {
      if (password.length < 8) {
        setError('Password admin minimal 8 karakter');
        return;
      }
      if (password !== confirmPassword) {
        setError('Konfirmasi password tidak cocok');
        return;
      }
      setLoading(true);
      try {
        const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/setup', {
          method: 'POST',
          body: JSON.stringify({ username, fullName, email, password }),
        });
        setAuthToken(res.token);
        toast('Akun administrator awal berhasil dibuat', 'success');
        onAuthenticated(res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal membuat akun admin');
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setAuthToken(res.token);
      toast(`Selamat datang, ${res.user.fullName}`, 'success');
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login gagal');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0A1120] flex flex-col justify-center items-center p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-[#0284C7]/20 border border-[#0284C7]/40 text-[#38BDF8]">
            {needsInitialSetup ? <UserPlus className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white">
            SAKHANET WHATSAPP CENTER
          </h1>
          <p className="text-xs text-slate-400">
            {needsInitialSetup
              ? 'Setup Administrator Awal — Self-Hosted ISP WhatsApp Gateway'
              : 'Masuk ke Konsol Manajemen Gateway & Automasi SakhaNet'}
          </p>
        </div>

        <Card className="p-6 shadow-2xl border-slate-800">
          {needsInitialSetup && (
            <div className="mb-4 p-3 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-900">
              Belum ada akun admin terdaftar. Buat akun administrator pertama untuk mengunci dan mengelola gateway ini.
            </div>
          )}

          {hasEnvPasscode && !needsInitialSetup && (
            <div className="mb-4 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
              Mode passcode environment aktif. Gunakan username <span className="font-mono font-semibold">admin</span> dengan passcode yang dikonfigurasi.
            </div>
          )}

          {error && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Username
              </label>
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                required
                autoComplete="username"
              />
            </div>

            {needsInitialSetup && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nama Lengkap
                  </label>
                  <Input
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Administrator SakhaNet"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Email (Opsional)
                  </label>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="noc@sakhanet.id"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Password
              </label>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsInitialSetup ? 'Minimal 8 karakter' : 'Masukkan password'}
                required
                autoComplete={needsInitialSetup ? 'new-password' : 'current-password'}
              />
            </div>

            {needsInitialSetup && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Konfirmasi Password
                </label>
                <Input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ulangi password"
                  required
                  autoComplete="new-password"
                />
              </div>
            )}

            <Button type="submit" className="w-full" disabled={loading}>
              <Lock className="w-4 h-4" />
              {loading
                ? 'Memproses...'
                : needsInitialSetup
                  ? 'Buat Akun Administrator'
                  : 'Masuk ke Dashboard'}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
};
