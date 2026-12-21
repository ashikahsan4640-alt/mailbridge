/**
 * MailBridge — Express API app (shared by local/AI Studio server.ts and Vercel serverless api/index.ts).
 *
 * Security design:
 * - Zero disk persistence, zero cookies, zero credential logging.
 * - When process.env.SESSION_SECRET is configured (recommended for Vercel serverless),
 *   session tokens are AES-256-GCM encrypted and held strictly in client React memory so
 *   sessions survive serverless cold starts without any database.
 * - Otherwise, sessions use a random 32-byte bearer token mapped strictly in server RAM
 *   (automatically expired after 30 minutes and wiped on /api/disconnect).
 */

import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { ImapFlow, type ListResponse, type MessageAddressObject } from 'imapflow';
import { simpleParser, type AddressObject } from 'mailparser';
import nodemailer from 'nodemailer';

const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes idle timeout
const CONNECT_RATE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const CONNECT_RATE_MAX = 15; // max attempts per IP per window

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CONTROL_CHAR_RE = /[\r\n\0]/;

interface SessionEntry {
  email: string;
  appPassword: string;
  trashPath: string | null;
  lastActive: number;
}

interface AuthenticatedRequest extends Request {
  sessionToken?: string;
  session?: SessionEntry;
}

const sessions = new Map<string, SessionEntry>();
const revokedTokenHashes = new Map<string, number>();
const connectAttempts = new Map<string, number[]>();

// Periodically purge expired sessions, revocations, and stale rate-limit records
setInterval(() => {
  const now = Date.now();
  for (const [token, entry] of sessions.entries()) {
    if (now - entry.lastActive > SESSION_TTL_MS) {
      entry.appPassword = '';
      sessions.delete(token);
    }
  }
  for (const [hash, exp] of revokedTokenHashes.entries()) {
    if (now > exp) {
      revokedTokenHashes.delete(hash);
    }
  }
  for (const [ip, timestamps] of connectAttempts.entries()) {
    const recent = timestamps.filter((ts) => now - ts < CONNECT_RATE_WINDOW_MS);
    if (recent.length === 0) {
      connectAttempts.delete(ip);
    } else {
      connectAttempts.set(ip, recent);
    }
  }
}, 5 * 60 * 1000).unref();

function getStatelessKey(): Buffer | null {
  const secret = (process.env.SESSION_SECRET ?? '').trim();
  if (secret.length < 16) return null;
  return crypto.createHash('sha256').update(secret).digest();
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function issueSessionToken(entry: SessionEntry): string {
  const key = getStatelessKey();
  if (key) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const payload = JSON.stringify({
      email: entry.email,
      appPassword: entry.appPassword,
      trashPath: entry.trashPath,
      exp: Date.now() + SESSION_TTL_MS,
    });
    const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
  }

  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { ...entry, lastActive: Date.now() });
  return token;
}

function readSessionToken(token: string): SessionEntry | null {
  if (revokedTokenHashes.has(hashToken(token))) {
    return null;
  }

  if (token.startsWith('v1.')) {
    const key = getStatelessKey();
    if (!key) return null;
    const parts = token.split('.');
    if (parts.length !== 4) return null;
    try {
      const iv = Buffer.from(parts[1], 'base64url');
      const tag = Buffer.from(parts[2], 'base64url');
      const ciphertext = Buffer.from(parts[3], 'base64url');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(decrypted) as {
        email?: string;
        appPassword?: string;
        trashPath?: string | null;
        exp?: number;
      };
      if (
        typeof parsed.email !== 'string' ||
        typeof parsed.appPassword !== 'string' ||
        typeof parsed.exp !== 'number' ||
        Date.now() > parsed.exp
      ) {
        return null;
      }
      return {
        email: parsed.email,
        appPassword: parsed.appPassword,
        trashPath: typeof parsed.trashPath === 'string' ? parsed.trashPath : null,
        lastActive: Date.now(),
      };
    } catch {
      return null;
    }
  }

  const session = sessions.get(token);
  if (!session || Date.now() - session.lastActive > SESSION_TTL_MS) {
    if (session) {
      session.appPassword = '';
      sessions.delete(token);
    }
    return null;
  }
  session.lastActive = Date.now();
  return session;
}

function revokeSessionToken(token: string): void {
  const entry = sessions.get(token);
  if (entry) {
    entry.appPassword = '';
    sessions.delete(token);
  }
  if (token.startsWith('v1.')) {
    revokedTokenHashes.set(hashToken(token), Date.now() + SESSION_TTL_MS);
  }
}

function checkConnectRateLimit(ip: string): boolean {
  const now = Date.now();
  const existing = (connectAttempts.get(ip) ?? []).filter(
    (ts) => now - ts < CONNECT_RATE_WINDOW_MS
  );
  if (existing.length >= CONNECT_RATE_MAX) {
    connectAttempts.set(ip, existing);
    return false;
  }
  existing.push(now);
  connectAttempts.set(ip, existing);
  return true;
}

function normalizeAppPassword(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, '');
}

function isValidFolder(folder: unknown): folder is string {
  return (
    typeof folder === 'string' &&
    folder.length > 0 &&
    folder.length <= 200 &&
    !CONTROL_CHAR_RE.test(folder)
  );
}

function parsePositiveInt(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function authenticate(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Session missing or expired. Please reconnect.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token || token.length < 32) {
    res.status(401).json({ error: 'Invalid session token. Please reconnect.' });
    return;
  }
  const session = readSessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Your session timed out. Please reconnect.' });
    return;
  }
  req.sessionToken = token;
  req.session = session;
  next();
}

function createImapClient(email: string, appPassword: string): ImapFlow {
  return new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: {
      user: email,
      pass: appPassword,
    },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });
}

async function withImap<T>(
  email: string,
  appPassword: string,
  fn: (client: ImapFlow) => Promise<T>
): Promise<T> {
  const client = createImapClient(email, appPassword);
  client.on('error', () => {
    // Handled via awaited promises
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.logout().catch(() => {
      client.close();
    });
  }
}

function formatMailError(err: unknown): { status: number; message: string } {
  const e = err as {
    responseText?: string;
    message?: string;
    code?: string;
    authenticationFailed?: boolean;
  };
  const combined = `${e?.responseText ?? ''} ${e?.message ?? ''} ${e?.code ?? ''}`.toLowerCase();

  if (
    e?.authenticationFailed ||
    combined.includes('authenticationfailed') ||
    combined.includes('invalid credentials') ||
    combined.includes('username and password not accepted') ||
    combined.includes('535')
  ) {
    return {
      status: 401,
      message:
        'Gmail rejected the email or App Password. Verify 2-Step Verification is enabled and you entered a valid 16-character App Password (not your regular Gmail password).',
    };
  }

  if (
    combined.includes('web login required') ||
    combined.includes('log in via your web browser') ||
    combined.includes('imap access is disabled') ||
    combined.includes('imap is disabled')
  ) {
    return {
      status: 403,
      message:
        'IMAP access appears to be disabled on this Gmail account. Open Gmail Settings → See all settings → Forwarding and POP/IMAP → Enable IMAP.',
    };
  }

  if (
    combined.includes('etimedout') ||
    combined.includes('econnrefused') ||
    combined.includes('enotfound') ||
    combined.includes('socket timeout') ||
    combined.includes('network')
  ) {
    return {
      status: 502,
      message:
        'Could not reach imap.gmail.com:993 or smtp.gmail.com:465. Check your internet connection or firewall settings and try again.',
    };
  }

  if (combined.includes('mailbox doesn') || combined.includes('no such mailbox')) {
    return {
      status: 404,
      message: 'The requested Gmail folder could not be found.',
    };
  }

  return {
    status: 500,
    message: 'Unable to complete the Gmail request. Please try again.',
  };
}

function getFolderSortRank(folder: { path: string; specialUse?: string }): number {
  const pathLower = folder.path.toLowerCase();
  const special = folder.specialUse ?? '';
  if (pathLower === 'inbox' || special === '\\Inbox') return 0;
  if (special === '\\Sent') return 1;
  if (special === '\\Drafts') return 2;
  if (special === '\\Flagged') return 3;
  if (special === '\\Important') return 4;
  if (special === '\\All') return 5;
  if (special === '\\Junk') return 6;
  if (special === '\\Trash') return 7;
  return 10;
}

function getFolderDisplayName(mailbox: ListResponse): string {
  if (mailbox.path.toUpperCase() === 'INBOX') return 'Inbox';
  if (mailbox.specialUse === '\\Sent') return 'Sent';
  if (mailbox.specialUse === '\\Drafts') return 'Drafts';
  if (mailbox.specialUse === '\\Flagged') return 'Starred';
  if (mailbox.specialUse === '\\Important') return 'Important';
  if (mailbox.specialUse === '\\All') return 'All Mail';
  if (mailbox.specialUse === '\\Junk') return 'Spam';
  if (mailbox.specialUse === '\\Trash') return 'Trash';
  return mailbox.name || mailbox.path;
}

function getFolderKind(mailbox: ListResponse): string {
  if (mailbox.path.toUpperCase() === 'INBOX') return 'inbox';
  if (mailbox.specialUse === '\\Sent') return 'sent';
  if (mailbox.specialUse === '\\Drafts') return 'drafts';
  if (mailbox.specialUse === '\\Flagged') return 'starred';
  if (mailbox.specialUse === '\\Important') return 'important';
  if (mailbox.specialUse === '\\All') return 'all';
  if (mailbox.specialUse === '\\Junk') return 'spam';
  if (mailbox.specialUse === '\\Trash') return 'trash';
  return 'custom';
}

interface FolderSummary {
  path: string;
  name: string;
  kind: string;
  specialUse: string | null;
  total: number;
  unread: number;
}

async function fetchFolderList(client: ImapFlow): Promise<{
  folders: FolderSummary[];
  trashPath: string | null;
}> {
  const rawList = await client.list();
  let trashPath: string | null = null;

  const selectable = rawList.filter((m) => {
    if (m.flags?.has('\\Noselect')) return false;
    if (m.specialUse === '\\Trash') {
      trashPath = m.path;
    }
    return true;
  });

  selectable.sort((a, b) => {
    const rankA = getFolderSortRank(a);
    const rankB = getFolderSortRank(b);
    if (rankA !== rankB) return rankA - rankB;
    return a.path.localeCompare(b.path);
  });

  const folders: FolderSummary[] = [];
  for (let i = 0; i < selectable.length; i++) {
    const m = selectable[i];
    let total = 0;
    let unread = 0;
    if (i < 16 || getFolderSortRank(m) < 10) {
      try {
        const status = await client.status(m.path, {
          messages: true,
          unseen: true,
        });
        if (status) {
          total = status.messages ?? 0;
          unread = status.unseen ?? 0;
        }
      } catch {
        // Ignore status errors for restricted mailboxes
      }
    }
    folders.push({
      path: m.path,
      name: getFolderDisplayName(m),
      kind: getFolderKind(m),
      specialUse: m.specialUse ?? null,
      total,
      unread,
    });
  }

  return { folders, trashPath };
}

function formatEnvelopeSender(from?: MessageAddressObject[]): {
  name: string;
  address: string;
} {
  const first = from?.[0];
  if (!first) return { name: 'Unknown Sender', address: '' };
  const address = first.address ?? '';
  const name = (first.name ?? '').trim() || address || 'Unknown Sender';
  return { name, address };
}

function formatAddressField(
  field?: AddressObject | AddressObject[]
): Array<{ name: string; address: string }> {
  if (!field) return [];
  const list = Array.isArray(field) ? field : [field];
  const out: Array<{ name: string; address: string }> = [];
  for (const group of list) {
    for (const item of group.value ?? []) {
      const address = item.address ?? '';
      const name = (item.name ?? '').trim() || address;
      if (address || name) {
        out.push({ name, address });
      }
    }
  }
  return out;
}

function decodeQuotedPrintable(input: string): string {
  const unfolded = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i++) {
    if (
      unfolded[i] === '=' &&
      i + 2 < unfolded.length &&
      /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))
    ) {
      bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unfolded.charCodeAt(i) & 0xff);
    }
  }
  try {
    return Buffer.from(bytes).toString('utf8');
  } catch {
    return unfolded;
  }
}

function stripHtmlToSnippet(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#\d+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSnippetFromSource(source?: Buffer): string {
  if (!source || source.length === 0) return '';
  const raw = source.toString('utf8');
  const splitMatch = raw.match(/\r?\n\r?\n/);
  if (!splitMatch || splitMatch.index === undefined) return '';
  const body = raw.slice(splitMatch.index + splitMatch[0].length);
  const topHeaders = raw.slice(0, splitMatch.index);

  const boundaryMatch = topHeaders.match(/boundary=(?:"([^"]+)"|([^;\r\n]+))/i);
  if (boundaryMatch) {
    const boundary = (boundaryMatch[1] || boundaryMatch[2] || '').trim();
    if (boundary) {
      const parts = body.split(`--${boundary}`);
      for (const targetType of ['text/plain', 'text/html']) {
        for (const part of parts) {
          if (!part || part.trim() === '--') continue;
          const partSplit = part.match(/\r?\n\r?\n/);
          if (!partSplit || partSplit.index === undefined) continue;
          const partHeaders = part.slice(0, partSplit.index).toLowerCase();
          if (
            !partHeaders.includes(`content-type: ${targetType}`) &&
            !partHeaders.includes(`content-type:${targetType}`)
          ) {
            continue;
          }
          let partContent = part.slice(partSplit.index + partSplit[0].length);
          const nextBoundaryIdx = partContent.search(/\r?\n--/);
          if (nextBoundaryIdx !== -1) {
            partContent = partContent.slice(0, nextBoundaryIdx);
          }
          if (partHeaders.includes('quoted-printable')) {
            partContent = decodeQuotedPrintable(partContent);
          } else if (partHeaders.includes('base64')) {
            const cleanB64 = partContent.replace(/[^A-Za-z0-9+/=]/g, '');
            const aligned = cleanB64.slice(0, cleanB64.length - (cleanB64.length % 4));
            if (aligned.length >= 4) {
              partContent = Buffer.from(aligned, 'base64').toString('utf8');
            }
          }
          const cleaned =
            targetType === 'text/html'
              ? stripHtmlToSnippet(partContent)
              : partContent.replace(/\s+/g, ' ').trim();
          if (cleaned) return cleaned.slice(0, 140);
        }
      }
    }
  }

  const lowerHeaders = topHeaders.toLowerCase();
  let text = body;
  if (lowerHeaders.includes('content-transfer-encoding: quoted-printable')) {
    text = decodeQuotedPrintable(text);
  } else if (lowerHeaders.includes('content-transfer-encoding: base64')) {
    const cleanB64 = text.replace(/[^A-Za-z0-9+/=]/g, '');
    const aligned = cleanB64.slice(0, cleanB64.length - (cleanB64.length % 4));
    if (aligned.length >= 4) {
      text = Buffer.from(aligned, 'base64').toString('utf8');
    }
  }
  const cleaned = lowerHeaders.includes('text/html')
    ? stripHtmlToSnippet(text)
    : text.replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, 140);
}

function sanitizeDownloadFilename(name?: string): string {
  const base = (name || 'attachment').replace(/[^\w.\- ]+/g, '_').trim();
  return base.slice(0, 120) || 'attachment';
}

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/connect', async (req: Request, res: Response) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkConnectRateLimit(clientIp)) {
      res.status(429).json({
        error: 'Too many connection attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const appPassword = normalizeAppPassword(req.body?.appPassword);

    if (!EMAIL_RE.test(email) || email.length > 254) {
      res.status(400).json({ error: 'Please enter a valid Gmail address.' });
      return;
    }

    if (appPassword.length !== 16 || CONTROL_CHAR_RE.test(appPassword)) {
      res.status(400).json({
        error: 'App Password must be exactly 16 characters (spaces are ignored).',
      });
      return;
    }

    try {
      const { folders, trashPath } = await withImap(email, appPassword, (client) =>
        fetchFolderList(client)
      );

      const token = issueSessionToken({
        email,
        appPassword,
        trashPath,
        lastActive: Date.now(),
      });

      res.json({ token, email, folders });
    } catch (err) {
      const { status, message } = formatMailError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/disconnect', (req: Request, res: Response) => {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      const token = header.slice('Bearer '.length).trim();
      revokeSessionToken(token);
    }
    res.json({ ok: true });
  });

  app.get('/api/folders', authenticate, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.session!;
    try {
      const { folders, trashPath } = await withImap(
        session.email,
        session.appPassword,
        (client) => fetchFolderList(client)
      );
      session.trashPath = trashPath;
      res.json({ folders });
    } catch (err) {
      const { status, message } = formatMailError(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/messages', authenticate, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.session!;
    const folder = req.query.folder ?? 'INBOX';
    if (!isValidFolder(folder)) {
      res.status(400).json({ error: 'Invalid folder name.' });
      return;
    }

    const rawLimit = Number(req.query.limit ?? 25);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 50) : 25;
    const rawOffset = Number(req.query.offset ?? 0);
    const offset = Number.isFinite(rawOffset) ? Math.max(Math.trunc(rawOffset), 0) : 0;
    const rawSearch = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const search = rawSearch.slice(0, 150);

    try {
      const result = await withImap(session.email, session.appPassword, async (client) => {
        const lock = await client.getMailboxLock(folder, { readOnly: true });
        try {
          const mailboxStatus = await client.status(folder, {
            messages: true,
            unseen: true,
          });
          const totalInFolder = mailboxStatus ? (mailboxStatus.messages ?? 0) : 0;
          const unreadInFolder = mailboxStatus ? (mailboxStatus.unseen ?? 0) : 0;

          let allUids: number[] = [];
          if (search.length > 0) {
            const matched = await client.search(
              {
                or: [{ subject: search }, { from: search }, { body: search }],
              },
              { uid: true }
            );
            allUids = Array.isArray(matched) ? matched : [];
          } else {
            const matched = await client.search({ all: true }, { uid: true });
            allUids = Array.isArray(matched) ? matched : [];
          }

          allUids.sort((a, b) => b - a);
          const totalMatched = allUids.length;
          const pageUids = allUids.slice(offset, offset + limit);

          if (pageUids.length === 0) {
            return {
              folder,
              total: totalInFolder,
              unread: unreadInFolder,
              matchedCount: totalMatched,
              messages: [],
              hasMore: false,
              nextOffset: offset,
            };
          }

          const items: Array<{
            uid: number;
            fromName: string;
            fromAddress: string;
            subject: string;
            date: string;
            snippet: string;
            isRead: boolean;
            isFlagged: boolean;
          }> = [];

          for await (const msg of client.fetch(
            pageUids.join(','),
            {
              uid: true,
              flags: true,
              envelope: true,
              source: { start: 0, maxLength: 8192 },
            },
            { uid: true }
          )) {
            const sender = formatEnvelopeSender(msg.envelope?.from);
            const rawDate = msg.envelope?.date;
            const isoDate =
              rawDate instanceof Date && !Number.isNaN(rawDate.getTime())
                ? rawDate.toISOString()
                : new Date(0).toISOString();
            items.push({
              uid: msg.uid,
              fromName: sender.name,
              fromAddress: sender.address,
              subject: (msg.envelope?.subject ?? '').trim() || '(No subject)',
              date: isoDate,
              snippet: extractSnippetFromSource(msg.source),
              isRead: Boolean(msg.flags?.has('\\Seen')),
              isFlagged: Boolean(msg.flags?.has('\\Flagged')),
            });
          }

          items.sort((a, b) => b.uid - a.uid);

          return {
            folder,
            total: totalInFolder,
            unread: unreadInFolder,
            matchedCount: totalMatched,
            messages: items,
            hasMore: offset + limit < totalMatched,
            nextOffset: offset + items.length,
          };
        } finally {
          lock.release();
        }
      });

      res.json(result);
    } catch (err) {
      const { status, message } = formatMailError(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/message', authenticate, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.session!;
    const folder = req.query.folder ?? 'INBOX';
    const uid = parsePositiveInt(req.query.uid);

    if (!isValidFolder(folder) || uid === null) {
      res.status(400).json({ error: 'Invalid folder or message identifier.' });
      return;
    }

    try {
      const detail = await withImap(session.email, session.appPassword, async (client) => {
        const lock = await client.getMailboxLock(folder, { readOnly: true });
        try {
          const msg = await client.fetchOne(
            String(uid),
            {
              uid: true,
              flags: true,
              envelope: true,
              source: true,
            },
            { uid: true }
          );

          if (!msg || !msg.source) {
            return null;
          }

          const parsed = await simpleParser(msg.source);
          const dateVal = parsed.date ?? msg.envelope?.date;
          const isoDate =
            dateVal instanceof Date && !Number.isNaN(dateVal.getTime())
              ? dateVal.toISOString()
              : new Date(0).toISOString();

          const referencesRaw = parsed.references;
          const references = Array.isArray(referencesRaw)
            ? referencesRaw.join(' ')
            : typeof referencesRaw === 'string'
              ? referencesRaw
              : '';

          return {
            uid: msg.uid,
            folder,
            subject: (parsed.subject ?? msg.envelope?.subject ?? '').trim() || '(No subject)',
            from: formatAddressField(parsed.from),
            to: formatAddressField(parsed.to),
            cc: formatAddressField(parsed.cc),
            date: isoDate,
            messageId: parsed.messageId ?? '',
            inReplyTo: parsed.inReplyTo ?? '',
            references,
            text: parsed.text ?? '',
            html: typeof parsed.html === 'string' ? parsed.html : '',
            isRead: Boolean(msg.flags?.has('\\Seen')),
            isFlagged: Boolean(msg.flags?.has('\\Flagged')),
            attachments: (parsed.attachments ?? []).map((att, index) => ({
              index,
              filename: att.filename || `attachment-${index + 1}`,
              contentType: att.contentType || 'application/octet-stream',
              size: att.size || att.content?.length || 0,
            })),
          };
        } finally {
          lock.release();
        }
      });

      if (!detail) {
        res.status(404).json({ error: 'Message not found.' });
        return;
      }

      res.json(detail);
    } catch (err) {
      const { status, message } = formatMailError(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/attachment', authenticate, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.session!;
    const folder = req.query.folder ?? 'INBOX';
    const uid = parsePositiveInt(req.query.uid);
    const rawIdx = Number(req.query.index);

    if (!isValidFolder(folder) || uid === null || !Number.isInteger(rawIdx) || rawIdx < 0) {
      res.status(400).json({ error: 'Invalid attachment request.' });
      return;
    }

    try {
      const attachment = await withImap(session.email, session.appPassword, async (client) => {
        const lock = await client.getMailboxLock(folder, { readOnly: true });
        try {
          const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
          if (!msg || !msg.source) return null;
          const parsed = await simpleParser(msg.source);
          return parsed.attachments?.[rawIdx] ?? null;
        } finally {
          lock.release();
        }
      });

      if (!attachment) {
        res.status(404).json({ error: 'Attachment not found.' });
        return;
      }

      const safeName = sanitizeDownloadFilename(attachment.filename);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.send(attachment.content);
    } catch (err) {
      const { status, message } = formatMailError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/message/flags', authenticate, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.session!;
    const folder = req.body?.folder;
    const uid = parsePositiveInt(req.body?.uid);
    const read = req.body?.read;

    if (!isValidFolder(folder) || uid === null || typeof read !== 'boolean') {
      res.status(400).json({ error: 'Invalid flag update request.' });
      return;
    }

    try {
      await withImap(session.email, session.appPassword, async (client) => {
        const lock = await client.getMailboxLock(folder);
        try {
          if (read) {
            await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
          } else {
            await client.messageFlagsRemove(String(uid), ['\\Seen'], { uid: true });
          }
        } finally {
          lock.release();
        }
      });

      res.json({ ok: true, uid, isRead: read });
    } catch (err) {
      const { status, message } = formatMailError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/message/delete', authenticate, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.session!;
    const folder = req.body?.folder;
    const uid = parsePositiveInt(req.body?.uid);

    if (!isValidFolder(folder) || uid === null) {
      res.status(400).json({ error: 'Invalid delete request.' });
      return;
    }

    try {
      const outcome = await withImap(session.email, session.appPassword, async (client) => {
        let trashPath = session.trashPath;
        if (!trashPath) {
          const list = await client.list();
          const trashBox = list.find((m) => m.specialUse === '\\Trash');
          trashPath = trashBox?.path ?? '[Gmail]/Trash';
          session.trashPath = trashPath;
        }

        const lock = await client.getMailboxLock(folder);
        try {
          if (folder === trashPath) {
            await client.messageDelete(String(uid), { uid: true });
            return { deletedPermanently: true };
          }
          await client.messageMove(String(uid), trashPath, { uid: true });
          return { deletedPermanently: false, movedTo: trashPath };
        } finally {
          lock.release();
        }
      });

      res.json({ ok: true, uid, ...outcome });
    } catch (err) {
      const { status, message } = formatMailError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/send', authenticate, async (req: AuthenticatedRequest, res: Response) => {
    const session = req.session!;
    const rawTo: string = typeof req.body?.to === 'string' ? req.body.to.trim() : '';
    const rawSubject = typeof req.body?.subject === 'string' ? req.body.subject : '';
    const body = typeof req.body?.body === 'string' ? req.body.body : '';
    const inReplyTo =
      typeof req.body?.inReplyTo === 'string'
        ? req.body.inReplyTo.replace(CONTROL_CHAR_RE, '').slice(0, 500)
        : undefined;
    const references =
      typeof req.body?.references === 'string'
        ? req.body.references.replace(CONTROL_CHAR_RE, '').slice(0, 2000)
        : undefined;

    const recipients = rawTo
      .split(',')
      .map((addr: string) => addr.trim())
      .filter((addr: string) => addr.length > 0);

    if (
      recipients.length === 0 ||
      recipients.length > 20 ||
      recipients.some((addr: string) => !EMAIL_RE.test(addr) || CONTROL_CHAR_RE.test(addr))
    ) {
      res.status(400).json({ error: 'Please provide valid recipient email address(es).' });
      return;
    }

    const subject = rawSubject.replace(CONTROL_CHAR_RE, ' ').trim().slice(0, 300);
    if (!body.trim() || body.length > 100000) {
      res.status(400).json({ error: 'Reply message body cannot be empty.' });
      return;
    }

    try {
      const transporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: {
          user: session.email,
          pass: session.appPassword,
        },
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 30000,
      });

      await transporter.sendMail({
        from: session.email,
        to: recipients.join(', '),
        subject: subject || '(No subject)',
        text: body,
        inReplyTo: inReplyTo || undefined,
        references: references || undefined,
      });

      res.json({ ok: true });
    } catch (err) {
      const { status, message } = formatMailError(err);
      res.status(status).json({ error: message });
    }
  });

  // Unknown API route safeguard
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}

export default createApiApp();
