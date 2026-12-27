import React, { useState } from 'react';
import { Lock, Radio, ShieldCheck } from 'lucide-react';

interface LoginScreenProps {
  setupRequired: boolean;
  tokenAuthEnabled: boolean;
  onAuthenticated: (token: string) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  setupRequired,
  tokenAuthEnabled,
  onAuthenticated,
}) => {
  const [secret, setSecret] = useState('');
  const [confirmSecret, setConfirmSecret] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (setupRequired) {
      if (secret.trim().length < 6) {
        setError('Choose a station password of at least 6 characters.');
        return;
      }
      if (secret !== confirmSecret) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!secret.trim()) {
      setError('Enter your operator password or access token.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = setupRequired ? '/api/auth/setup' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: secret }),
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        setError(data.error || 'Authentication failed.');
        return;
      }
      onAuthenticated(data.token);
    } catch {
      setError('Cannot reach the transceiver server.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0D12] text-slate-100 flex items-center justify-center px-6 py-12">
      <div className="w-full max-w-md bg-[#11161F] border border-[#232C3D] rounded-lg p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded bg-[#161E2B] border border-[#293548] flex items-center justify-center text-sky-400">
            <Radio className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-slate-100">
              Yaesu SCU-Web Console
            </h1>
            <p className="text-xs text-slate-400">
              FT-710 · FTX-1 Network Remote Server
            </p>
          </div>
        </div>

        <div className="border-t border-[#1E2736] pt-6">
          <h2 className="text-sm font-semibold text-slate-200 mb-1.5">
            {setupRequired ? 'Initial Station Password Setup' : 'Operator Sign In'}
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed mb-6">
            {setupRequired
              ? 'No station password is set yet. Create an operator password to protect remote CAT control, TX keying, and audio over WireGuard, Tailscale, or WAN.'
              : tokenAuthEnabled
                ? 'Authenticate with your station password or static API bearer token.'
                : 'Authenticate with your station password to connect to the active transceiver.'}
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="station-secret"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                {setupRequired ? 'New Station Password' : 'Password or Access Token'}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="station-secret"
                  type="password"
                  autoComplete={setupRequired ? 'new-password' : 'current-password'}
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder={setupRequired ? 'Minimum 6 characters' : 'Enter operator credentials'}
                  className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#0A0D12] border border-[#263144] rounded text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                />
              </div>
            </div>

            {setupRequired && (
              <div>
                <label
                  htmlFor="station-secret-confirm"
                  className="block text-xs font-medium text-slate-300 mb-1.5"
                >
                  Confirm Station Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="station-secret-confirm"
                    type="password"
                    autoComplete="new-password"
                    value={confirmSecret}
                    onChange={(e) => setConfirmSecret(e.target.value)}
                    placeholder="Re-enter station password"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#0A0D12] border border-[#263144] rounded text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                  />
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="text-xs text-rose-300 bg-rose-950/50 border border-rose-800/70 rounded px-3 py-2"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 transition-colors cursor-pointer"
            >
              {loading
                ? 'Authenticating...'
                : setupRequired
                  ? 'Save Password & Connect'
                  : 'Connect to Console'}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-[#1E2736] flex items-start gap-2.5 text-xs text-slate-400">
            <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <span>
              Protected by scrypt hashing, in-memory HMAC session tokens, and a 1.5 s server-side PTT dead-man&apos;s switch.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
