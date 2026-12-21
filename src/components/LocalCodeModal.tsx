import { useState } from 'react';
import { Check, Copy, Download, Info, Terminal, X } from 'lucide-react';
import { STANDALONE_INDEX_HTML, STANDALONE_SERVER_JS } from '../data/localTemplates';

interface LocalCodeModalProps {
  open: boolean;
  onClose: () => void;
}

type CodeTab = 'steps' | 'server' | 'html';

export function LocalCodeModal({ open, onClose }: LocalCodeModalProps) {
  const [tab, setTab] = useState<CodeTab>('steps');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!open) return null;

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const downloadFile = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const activeCode = tab === 'server' ? STANDALONE_SERVER_JS : STANDALONE_INDEX_HTML;
  const activeFilename = tab === 'server' ? 'server.js' : 'index.html';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="local-code-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2
              id="local-code-title"
              className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              Browser IMAP Limitation &amp; Local Source Code
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              This live app already runs the Node.js IMAP/SMTP bridge for you. You can also download
              the standalone files below to run locally.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Browser limitation notice */}
        <div className="flex items-start gap-3 border-b border-slate-200 bg-slate-50 px-6 py-3 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
          <p className="leading-relaxed">
            Web browsers cannot open raw TCP/TLS sockets to{' '}
            <code className="font-mono text-xs text-slate-900 dark:text-slate-100">
              imap.gmail.com:993
            </code>{' '}
            or{' '}
            <code className="font-mono text-xs text-slate-900 dark:text-slate-100">
              smtp.gmail.com:465
            </code>{' '}
            directly due to browser network sandboxing and missing CORS headers on IMAP/SMTP
            protocols. A lightweight Node.js bridge is required—avoid third-party public IMAP
            proxies since they would see your App Password.
          </p>
        </div>

        {/* Segmented tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-3 dark:border-slate-800">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => setTab('steps')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === 'steps'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              Run Instructions
            </button>
            <button
              type="button"
              onClick={() => setTab('server')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === 'server'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              server.js
            </button>
            <button
              type="button"
              onClick={() => setTab('html')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === 'html'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              index.html
            </button>
          </div>

          {tab !== 'steps' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => copyText(tab, activeCode)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {copiedKey === tab ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy {activeFilename}
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    activeFilename,
                    activeCode,
                    tab === 'server' ? 'text/javascript' : 'text/html'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </button>
            </div>
          )}
        </div>

        {/* Content */}
        <div className="mail-scroll flex-1 overflow-y-auto p-6">
          {tab === 'steps' ? (
            <div className="space-y-6 text-sm text-slate-700 dark:text-slate-300">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  01. Prepare your Gmail account
                </h3>
                <ol className="mt-2 list-decimal space-y-1.5 pl-5 leading-relaxed">
                  <li>
                    Open Gmail on desktop, click the gear icon → <strong>See all settings</strong> →{' '}
                    <strong>Forwarding and POP/IMAP</strong> → select <strong>Enable IMAP</strong> →
                    Save Changes.
                  </li>
                  <li>
                    Open your Google Account → <strong>Security</strong> → enable{' '}
                    <strong>2-Step Verification</strong>.
                  </li>
                  <li>
                    Under Security, search for <strong>App passwords</strong>, create one named
                    &ldquo;MailBridge&rdquo;, and copy the 16-character password.
                  </li>
                </ol>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    02. Install dependencies and start the local bridge
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'cmd',
                        'mkdir gmail-imap-reader && cd gmail-imap-reader\nnpm init -y\nnpm install express cors imapflow mailparser nodemailer\nnode server.js'
                      )
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap shrink-0"
                  >
                    {copiedKey === 'cmd' ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Terminal className="h-3.5 w-3.5" />
                        Copy commands
                      </>
                    )}
                  </button>
                </div>
                <pre className="mt-2 overflow-x-auto rounded-lg border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 dark:border-slate-800">
{`mkdir gmail-imap-reader && cd gmail-imap-reader
npm init -y
npm install express cors imapflow mailparser nodemailer
# Save server.js and index.html in this folder
node server.js`}
                </pre>
              </div>

              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  03. Open index.html and sign in
                </h3>
                <p className="mt-2 leading-relaxed">
                  Double-click <code className="font-mono text-xs">index.html</code> (or serve it
                  locally with <code className="font-mono text-xs">npx serve .</code>). It connects
                  directly to <code className="font-mono text-xs">http://localhost:3000</code>,
                  keeps your session token strictly in memory, and clears it immediately when you
                  click Disconnect.
                </p>
              </div>
            </div>
          ) : (
            <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 dark:border-slate-800">
              <code>{activeCode}</code>
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
