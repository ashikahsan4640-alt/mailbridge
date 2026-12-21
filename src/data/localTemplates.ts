export const STANDALONE_SERVER_JS = `/**
 * server.js — Local Node.js IMAP/SMTP bridge for Gmail
 *
 * Why this is needed:
 * Browsers cannot open raw TCP sockets (IMAP port 993 / SMTP port 465).
 * Run this file locally to bridge index.html to imap.gmail.com and smtp.gmail.com.
 *
 * Credentials are kept strictly in RAM for the active session and never saved to disk.
 *
 * Install & Run:
 *   npm init -y
 *   npm install express cors imapflow mailparser nodemailer
 *   node server.js
 */

const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const nodemailer = require('nodemailer');

const PORT = 3000;
const app = express();

// Allow requests from local index.html opened via localhost or file://
app.use(cors({ origin: true, credentials: false }));
app.use(express.json({ limit: '2mb' }));

// In-memory session store (cleared on disconnect or server exit)
const sessions = new Map();

function makeImapClient(email, appPassword) {
  return new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: email, pass: appPassword },
    logger: false,
  });
}

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const session = sessions.get(token);
  if (!session) {
    return res.status(401).json({ error: 'Session expired. Please reconnect.' });
  }
  req.session = session;
  req.token = token;
  next();
}

// 1. Connect & list folders
app.post('/api/connect', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const appPassword = String(req.body.appPassword || '').replace(/\\s+/g, '');

  if (!email.includes('@') || appPassword.length !== 16) {
    return res.status(400).json({ error: 'Enter a valid Gmail and 16-character App Password.' });
  }

  const client = makeImapClient(email, appPassword);
  try {
    await client.connect();
    const list = await client.list();
    const folders = list
      .filter((m) => !m.flags.has('\\\\Noselect'))
      .map((m) => ({ path: m.path, name: m.name, specialUse: m.specialUse || null }));
    await client.logout();

    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { email, appPassword });
    res.json({ token, email, folders });
  } catch (err) {
    res.status(401).json({ error: err.responseText || err.message || 'IMAP login failed.' });
  }
});

// 2. Disconnect & wipe memory
app.post('/api/disconnect', (req, res) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  sessions.delete(token);
  res.json({ ok: true });
});

// 3. List messages in a folder (supports pagination + keyword search)
app.get('/api/messages', auth, async (req, res) => {
  const folder = String(req.query.folder || 'INBOX');
  const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 50);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const search = String(req.query.search || '').trim();

  const client = makeImapClient(req.session.email, req.session.appPassword);
  try {
    await client.connect();
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const status = await client.status(folder, { messages: true, unseen: true });
      const criteria = search
        ? { or: [{ subject: search }, { from: search }, { body: search }] }
        : { all: true };
      const allUids = ((await client.search(criteria, { uid: true })) || []).sort((a, b) => b - a);
      const pageUids = allUids.slice(offset, offset + limit);

      const messages = [];
      if (pageUids.length > 0) {
        for await (const msg of client.fetch(
          pageUids.join(','),
          { uid: true, flags: true, envelope: true },
          { uid: true }
        )) {
          const from = msg.envelope.from?.[0];
          messages.push({
            uid: msg.uid,
            fromName: from?.name || from?.address || 'Unknown',
            fromAddress: from?.address || '',
            subject: msg.envelope.subject || '(No subject)',
            date: msg.envelope.date,
            isRead: msg.flags.has('\\\\Seen'),
          });
        }
        messages.sort((a, b) => b.uid - a.uid);
      }

      res.json({
        folder,
        total: status.messages || 0,
        unread: status.unseen || 0,
        messages,
        hasMore: offset + limit < allUids.length,
        nextOffset: offset + messages.length,
      });
    } finally {
      lock.release();
    }
    await client.logout();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Read full message
app.get('/api/message', auth, async (req, res) => {
  const folder = String(req.query.folder || 'INBOX');
  const uid = String(Number(req.query.uid));

  const client = makeImapClient(req.session.email, req.session.appPassword);
  try {
    await client.connect();
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const msg = await client.fetchOne(uid, { source: true, flags: true }, { uid: true });
      if (!msg) return res.status(404).json({ error: 'Message not found' });
      const parsed = await simpleParser(msg.source);
      res.json({
        uid: Number(uid),
        subject: parsed.subject || '(No subject)',
        from: parsed.from?.text || '',
        to: parsed.to?.text || '',
        date: parsed.date,
        text: parsed.text || '',
        html: typeof parsed.html === 'string' ? parsed.html : '',
        isRead: msg.flags.has('\\\\Seen'),
      });
    } finally {
      lock.release();
    }
    await client.logout();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Mark read/unread
app.post('/api/message/flags', auth, async (req, res) => {
  const { folder, uid, read } = req.body;
  const client = makeImapClient(req.session.email, req.session.appPassword);
  try {
    await client.connect();
    const lock = await client.getMailboxLock(String(folder));
    try {
      if (read) {
        await client.messageFlagsAdd(String(uid), ['\\\\Seen'], { uid: true });
      } else {
        await client.messageFlagsRemove(String(uid), ['\\\\Seen'], { uid: true });
      }
    } finally {
      lock.release();
    }
    await client.logout();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 6. Move to Trash
app.post('/api/message/delete', auth, async (req, res) => {
  const { folder, uid } = req.body;
  const client = makeImapClient(req.session.email, req.session.appPassword);
  try {
    await client.connect();
    const list = await client.list();
    const trash = list.find((m) => m.specialUse === '\\\\Trash')?.path || '[Gmail]/Trash';
    const lock = await client.getMailboxLock(String(folder));
    try {
      if (folder === trash) {
        await client.messageDelete(String(uid), { uid: true });
      } else {
        await client.messageMove(String(uid), trash, { uid: true });
      }
    } finally {
      lock.release();
    }
    await client.logout();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 7. Send reply via SMTP port 465 SSL
app.post('/api/send', auth, async (req, res) => {
  const { to, subject, body } = req.body;
  try {
    const transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user: req.session.email, pass: req.session.appPassword },
    });
    await transporter.sendMail({
      from: req.session.email,
      to,
      subject,
      text: body,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log('Gmail IMAP/SMTP bridge running on http://localhost:' + PORT);
});
`;

export const STANDALONE_INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Local Gmail IMAP Reader</title>
  <!-- DOMPurify CDN for safe email HTML sanitization before sandboxed iframe render -->
  <script src="https://cdn.jsdelivr.net/npm/dompurify@3.2.4/dist/purify.min.js"></script>
  <style>
    :root {
      --bg: #ffffff; --panel: #f8fafc; --border: #e2e8f0;
      --text: #0f172a; --muted: #64748b; --accent: #2563eb;
    }
    body.dark {
      --bg: #0b1120; --panel: #0f172a; --border: #1e293b;
      --text: #f1f5f9; --muted: #94a3b8; --accent: #3b82f6;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; background: var(--bg); color: var(--text); height: 100vh; display: flex; flex-direction: column; }
    .banner { padding: 8px 16px; background: #fef3c7; color: #78350f; font-size: 13px; text-align: center; border-bottom: 1px solid #fde68a; }
    .topbar { display: flex; align-items: center; justify-content: space-between; padding: 10px 16px; border-bottom: 1px solid var(--border); gap: 8px; }
    .hidden { display: none !important; }
    .login-wrap { max-width: 440px; margin: 48px auto; padding: 24px; border: 1px solid var(--border); border-radius: 12px; background: var(--panel); }
    input, textarea, button { font: inherit; }
    input[type=email], input[type=password], input[type=text], textarea {
      width: 100%; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px;
      background: var(--bg); color: var(--text); margin-top: 6px;
    }
    button { padding: 8px 14px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg); color: var(--text); cursor: pointer; }
    button.primary { background: var(--accent); color: #fff; border-color: transparent; }
    .workspace { flex: 1; display: grid; grid-template-columns: 220px 320px 1fr; min-height: 0; }
    .col { border-right: 1px solid var(--border); overflow-y: auto; display: flex; flex-direction: column; }
    .folder-btn { width: 100%; text-align: left; border: 0; border-radius: 6px; padding: 8px 12px; background: transparent; cursor: pointer; }
    .folder-btn.active { background: var(--panel); font-weight: 600; color: var(--accent); }
    .msg-row { padding: 12px 14px; border-bottom: 1px solid var(--border); cursor: pointer; }
    .msg-row.unread strong { color: var(--accent); }
    iframe { flex: 1; width: 100%; border: 0; background: #fff; }
    @media (max-width: 820px) { .workspace { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <div class="banner">Your credentials are used only in this browser session and are not stored anywhere.</div>
  <div class="topbar">
    <strong>Gmail IMAP Reader</strong>
    <div>
      <button onclick="document.body.classList.toggle('dark')">Theme</button>
      <button id="disconnectBtn" class="hidden" onclick="disconnect()">Disconnect</button>
    </div>
  </div>

  <!-- LOGIN VIEW -->
  <div id="loginView" class="login-wrap">
    <h2 style="margin-top:0">Connect Gmail via IMAP</h2>
    <p style="font-size:13px;color:var(--muted)">Requires local backend: <code>node server.js</code> on http://localhost:3000</p>
    <form onsubmit="connect(event)">
      <label>Gmail Address<input id="email" type="email" required placeholder="you@gmail.com" /></label>
      <br /><br />
      <label>16-Character App Password<input id="password" type="password" required placeholder="xxxx xxxx xxxx xxxx" /></label>
      <div id="loginErr" style="color:#dc2626;font-size:13px;margin-top:10px"></div>
      <br />
      <button type="submit" class="primary" style="width:100%">Connect</button>
    </form>
  </div>

  <!-- MAIN 3-PANE VIEW -->
  <div id="mailView" class="workspace hidden">
    <div id="folders" class="col" style="padding:10px"></div>
    <div class="col">
      <div style="padding:10px;border-bottom:1px solid var(--border);display:flex;gap:6px">
        <input id="searchInput" type="text" placeholder="Search..." style="margin:0" />
        <button onclick="loadMessages(currentFolder, 0, false)">Go</button>
      </div>
      <div id="counts" style="padding:8px 12px;font-size:12px;color:var(--muted);border-bottom:1px solid var(--border)"></div>
      <div id="list" style="flex:1;overflow-y:auto"></div>
      <button id="loadMoreBtn" class="hidden" onclick="loadMessages(currentFolder, nextOffset, true)" style="margin:10px">Load more</button>
    </div>
    <div class="col" style="border-right:0">
      <div id="readerHeader" style="padding:14px 18px;border-bottom:1px solid var(--border)">Select an email to read</div>
      <iframe id="readerFrame" sandbox="allow-popups allow-popups-to-escape-sandbox"></iframe>
    </div>
  </div>

  <script>
    const API = 'http://localhost:3000';
    let token = ''; // Kept strictly in memory (never localStorage or cookies)
    let currentFolder = 'INBOX';
    let nextOffset = 0;

    async function connect(e) {
      e.preventDefault();
      const email = document.getElementById('email').value.trim();
      const appPassword = document.getElementById('password').value.replace(/\\s+/g, '');
      const err = document.getElementById('loginErr');
      err.textContent = '';
      if (appPassword.length !== 16) { err.textContent = 'App Password must be 16 characters.'; return; }

      const res = await fetch(API + '/api/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, appPassword })
      });
      const data = await res.json();
      if (!res.ok) { err.textContent = data.error || 'Connection failed'; return; }

      token = data.token;
      document.getElementById('password').value = '';
      document.getElementById('loginView').classList.add('hidden');
      document.getElementById('mailView').classList.remove('hidden');
      document.getElementById('disconnectBtn').classList.remove('hidden');
      renderFolders(data.folders);
      loadMessages('INBOX', 0, false);
    }

    function renderFolders(folders) {
      const wrap = document.getElementById('folders');
      wrap.innerHTML = '';
      folders.forEach((f) => {
        const b = document.createElement('button');
        b.className = 'folder-btn' + (f.path === currentFolder ? ' active' : '');
        b.textContent = f.name;
        b.onclick = () => { currentFolder = f.path; renderFolders(folders); loadMessages(f.path, 0, false); };
        wrap.appendChild(b);
      });
    }

    async function loadMessages(folder, offset, append) {
      const q = encodeURIComponent(document.getElementById('searchInput').value.trim());
      const res = await fetch(\`\${API}/api/messages?folder=\${encodeURIComponent(folder)}&offset=\${offset}&search=\${q}\`, {
        headers: { Authorization: 'Bearer ' + token }
      });
      const data = await res.json();
      document.getElementById('counts').textContent = \`\${data.unread} unread · \${data.total} total\`;
      const list = document.getElementById('list');
      if (!append) list.innerHTML = '';
      (data.messages || []).forEach((m) => {
        const row = document.createElement('div');
        row.className = 'msg-row' + (m.isRead ? '' : ' unread');
        const sender = document.createElement('strong');
        sender.textContent = m.fromName;
        const subj = document.createElement('div');
        subj.textContent = m.subject;
        row.appendChild(sender);
        row.appendChild(subj);
        row.onclick = () => openMessage(folder, m.uid);
        list.appendChild(row);
      });
      nextOffset = data.nextOffset || 0;
      document.getElementById('loadMoreBtn').classList.toggle('hidden', !data.hasMore);
    }

    async function openMessage(folder, uid) {
      const res = await fetch(\`\${API}/api/message?folder=\${encodeURIComponent(folder)}&uid=\${uid}\`, {
        headers: { Authorization: 'Bearer ' + token }
      });
      const m = await res.json();
      const hdr = document.getElementById('readerHeader');
      hdr.innerHTML = '';
      const h = document.createElement('strong');
      h.textContent = m.subject;
      const meta = document.createElement('div');
      meta.style.cssText = 'font-size:12px;color:#64748b;margin-top:4px';
      meta.textContent = 'From: ' + m.from + ' | To: ' + m.to;
      hdr.appendChild(h);
      hdr.appendChild(meta);

      const safeHtml = m.html
        ? DOMPurify.sanitize(m.html, {
            FORBID_TAGS: ['script', 'iframe', 'frame', 'object', 'embed', 'form', 'input', 'button', 'meta', 'base', 'link', 'svg', 'math'],
            FORBID_ATTR: ['srcdoc', 'formaction', 'action', 'autofocus'],
            ALLOW_DATA_ATTR: false
          })
        : '<pre style="white-space:pre-wrap">' + (m.text || '').replace(/</g, '&lt;') + '</pre>';
      document.getElementById('readerFrame').srcdoc =
        '<meta http-equiv="Content-Security-Policy" content="default-src \\'none\\'; img-src https: data:; style-src \\'unsafe-inline\\'">' + safeHtml;
    }

    async function disconnect() {
      await fetch(API + '/api/disconnect', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
      token = '';
      document.getElementById('mailView').classList.add('hidden');
      document.getElementById('disconnectBtn').classList.add('hidden');
      document.getElementById('loginView').classList.remove('hidden');
    }
  </script>
</body>
</html>
`;
