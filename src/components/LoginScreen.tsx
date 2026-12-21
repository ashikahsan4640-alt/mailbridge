import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Code2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Moon,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import type { FolderSummary, SessionState } from '../types';

interface LoginScreenProps {
  darkMode: boolean;
  onToggleTheme: () => void;
  onOpenLocalCode: () => void;
  onConnected: (session: SessionState, folders: FolderSummary[]) => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function LoginScreen({
  darkMode,
  onToggleTheme,
  onOpenLocalCode,
  onConnected,
}: LoginScreenProps) {
  const [email, setEmail] = useState('');
  const [appPassword, setAppPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleanedPassword = appPassword.replace(/\s+/g, '');
  const passwordLen = cleanedPassword.length;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(trimmedEmail)) {
      setError('Please enter a valid Gmail address (for example, name@gmail.com).');
      return;
    }

    if (passwordLen !== 16) {
      setError(
        `App Password must be exactly 16 characters after removing spaces (currently ${passwordLen}).`
      );
      return;
    }

    setLoading(true);
    try {
      const response = await fetch('/api/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: trimmedEmail,
          appPassword: cleanedPassword,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        token?: string;
        email?: string;
        folders?: FolderSummary[];
        error?: string;
      };

      if (!response.ok || !data.token || !data.email) {
        setError(data.error || 'Could not connect to Gmail. Please check your credentials.');
        return;
      }

      // Clear password from input state immediately after successful handshake
      setAppPassword('');
      onConnected({ token: data.token, email: data.email }, data.folders ?? []);
    } catch {
      setError(
        'Network error while reaching the mail bridge. Verify the server is running and try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3 sm:px-6 dark:border-slate-800 dark:bg-slate-900">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-100">
          MailBridge
        </span>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenLocalCode}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Code2 className="h-3.5 w-3.5" />
            Local Code
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* Security Warning Banner */}
      <div className="flex items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900 sm:text-sm dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <span>Your credentials are used only in this browser session and are not stored anywhere.</span>
      </div>

      {/* Main Split Card */}
      <main className="flex flex-1 items-center justify-center px-4 py-8 sm:px-6 sm:py-12">
        <div className="grid w-full max-w-5xl items-stretch overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:grid-cols-12 dark:border-slate-800 dark:bg-slate-900">
          {/* Left Column */}
          <div className="flex flex-col justify-end border-b border-slate-200 bg-slate-50/80 p-6 sm:p-10 lg:col-span-6 lg:border-r lg:border-b-0 dark:border-slate-800 dark:bg-slate-900/60">
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <div className="flex items-center gap-2 font-mono tabular-nums">
                <span>imap.gmail.com:993</span>
                <span aria-hidden="true">·</span>
                <span>smtp.gmail.com:465</span>
              </div>
              <button
                type="button"
                onClick={onOpenLocalCode}
                className="font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 dark:text-blue-400"
              >
                View standalone code
              </button>
            </div>
          </div>

          {/* Right Form Column */}
          <div className="flex flex-col justify-center p-6 sm:p-10 lg:col-span-6">
            <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
              Connect your inbox
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              Sign in with your session-only Gmail App Password. Nothing is written to cookies or
              local storage.
            </p>

            <form onSubmit={handleSubmit} noValidate className="mt-7 space-y-5">
              {/* Gmail Address */}
              <div>
                <label
                  htmlFor="gmail-email"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  Gmail address
                </label>
                <div className="relative mt-1.5">
                  <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="gmail-email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="you@gmail.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={loading}
                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pr-3 pl-10 text-sm text-slate-900 placeholder-slate-400 transition-colors focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:border-blue-500"
                  />
                </div>
              </div>

              {/* 16-Character App Password */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="gmail-app-password"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    16-character App Password
                  </label>
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      passwordLen === 16
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {passwordLen}/16
                  </span>
                </div>
                <div className="relative mt-1.5">
                  <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="gmail-app-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="xxxx xxxx xxxx xxxx"
                    value={appPassword}
                    onChange={(e) => setAppPassword(e.target.value)}
                    disabled={loading}
                    className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pr-11 pl-10 font-mono text-sm tracking-wide text-slate-900 placeholder-slate-400 transition-colors focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide app password' : 'Show app password'}
                    className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  Spaces are stripped automatically. Do not use your regular Google password.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="leading-relaxed">{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-70"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Connecting to Gmail...
                  </>
                ) : (
                  'Connect'
                )}
              </button>
            </form>

            <div className="mt-6 border-t border-slate-200 pt-5 text-xs leading-relaxed text-slate-500 dark:border-slate-800 dark:text-slate-400">
              Browsers cannot speak raw IMAP/TCP directly, so this app bridges TLS connections via
              its in-memory Express server. Open{' '}
              <button
                type="button"
                onClick={onOpenLocalCode}
                className="font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Local Code
              </button>{' '}
              for a downloadable standalone{' '}
              <code className="font-mono text-slate-700 dark:text-slate-300">server.js</code> and{' '}
              <code className="font-mono text-slate-700 dark:text-slate-300">index.html</code>.
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
