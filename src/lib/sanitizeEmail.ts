import DOMPurify from 'dompurify';

/**
 * Sanitizes untrusted email HTML before mounting it inside a sandboxed iframe
 * without allow-scripts or allow-same-origin.
 */
export function buildSandboxedEmailSrcDoc(
  rawHtml: string,
  plainText: string,
  darkMode: boolean
): string {
  const baseTextColor = darkMode ? '#e2e8f0' : '#1e293b';
  const baseBgColor = darkMode ? '#0f172a' : '#ffffff';
  const linkColor = darkMode ? '#60a5fa' : '#2563eb';
  const mutedBorder = darkMode ? '#334155' : '#e2e8f0';

  let bodyMarkup = '';

  if (rawHtml && rawHtml.trim().length > 0) {
    const clean = DOMPurify.sanitize(rawHtml, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: [
        'script',
        'iframe',
        'frame',
        'frameset',
        'object',
        'embed',
        'applet',
        'form',
        'input',
        'button',
        'select',
        'textarea',
        'meta',
        'base',
        'link',
        'svg',
        'math',
      ],
      FORBID_ATTR: [
        'srcdoc',
        'formaction',
        'action',
        'xlink:href',
        'autofocus',
      ],
      ALLOW_DATA_ATTR: false,
      ADD_ATTR: ['target', 'rel'],
    });

    // Enforce safe external links opening in new tab
    const parser = new DOMParser();
    const doc = parser.parseFromString(clean, 'text/html');
    doc.querySelectorAll('a[href]').forEach((anchor) => {
      const href = (anchor.getAttribute('href') ?? '').trim();
      const lower = href.toLowerCase();
      if (
        lower.startsWith('javascript:') ||
        lower.startsWith('vbscript:') ||
        lower.startsWith('data:')
      ) {
        anchor.removeAttribute('href');
      } else {
        anchor.setAttribute('target', '_blank');
        anchor.setAttribute('rel', 'noopener noreferrer nofollow');
      }
    });

    bodyMarkup = doc.body.innerHTML;
  } else {
    const escaped = plainText
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    bodyMarkup = `<pre style="white-space: pre-wrap; word-wrap: break-word; font-family: 'DM Sans', system-ui, -apple-system, sans-serif; font-size: 14px; line-height: 1.65; margin: 0;">${escaped || '(This message has no body content.)'}</pre>`;
  }

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:;" />
    <style>
      :root { color-scheme: ${darkMode ? 'dark' : 'light'}; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 20px 24px 32px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
        font-size: 14px;
        line-height: 1.6;
        color: ${baseTextColor};
        background-color: ${baseBgColor};
        overflow-wrap: anywhere;
      }
      a { color: ${linkColor}; }
      img { max-width: 100%; height: auto; }
      table { max-width: 100% !important; }
      blockquote {
        margin: 12px 0;
        padding-left: 12px;
        border-left: 2px solid ${mutedBorder};
        opacity: 0.85;
      }
      pre { overflow-x: auto; }
    </style>
  </head>
  <body>${bodyMarkup}</body>
</html>`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatEmailDate(iso: string, detailed = false): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || date.getFullYear() < 1980) {
    return '';
  }
  const now = new Date();
  if (detailed) {
    return date.toLocaleString(undefined, {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}
