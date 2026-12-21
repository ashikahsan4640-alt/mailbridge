import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  Code2,
  FileText,
  Folder,
  Inbox,
  Loader2,
  LogOut,
  Mail,
  MailOpen,
  Menu,
  Moon,
  Paperclip,
  RefreshCw,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Star,
  Sun,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildSandboxedEmailSrcDoc,
  formatBytes,
  formatEmailDate,
} from '../lib/sanitizeEmail';
import type {
  EmailAttachment,
  EmailDetail,
  EmailListItem,
  FolderSummary,
  SessionState,
} from '../types';

interface MailWorkspaceProps {
  session: SessionState;
  initialFolders: FolderSummary[];
  darkMode: boolean;
  onToggleTheme: () => void;
  onOpenLocalCode: () => void;
  onDisconnect: () => void;
}

const PAGE_SIZE = 25;

function FolderIcon({ kind }: { kind: FolderSummary['kind'] }) {
  const cls = 'h-4 w-4 shrink-0';
  switch (kind) {
    case 'inbox':
      return <Inbox className={cls} />;
    case 'sent':
      return <Send className={cls} />;
    case 'drafts':
      return <FileText className={cls} />;
    case 'starred':
      return <Star className={cls} />;
    case 'important':
      return <Tag className={cls} />;
    case 'all':
      return <Archive className={cls} />;
    case 'spam':
      return <AlertCircle className={cls} />;
    case 'trash':
      return <Trash2 className={cls} />;
    default:
      return <Folder className={cls} />;
  }
}

export function MailWorkspace({
  session,
  initialFolders,
  darkMode,
  onToggleTheme,
  onOpenLocalCode,
  onDisconnect,
}: MailWorkspaceProps) {
  const [folders, setFolders] = useState<FolderSummary[]>(initialFolders);
  const [selectedFolder, setSelectedFolder] = useState<string>(() => {
    const inbox = initialFolders.find((f) => f.kind === 'inbox');
    return inbox?.path ?? initialFolders[0]?.path ?? 'INBOX';
  });

  const [messages, setMessages] = useState<EmailListItem[]>([]);
  const [folderTotal, setFolderTotal] = useState<number>(0);
  const [folderUnread, setFolderUnread] = useState<number>(0);
  const [matchedCount, setMatchedCount] = useState<number>(0);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [nextOffset, setNextOffset] = useState<number>(0);

  const [searchInput, setSearchInput] = useState<string>('');
  const [activeSearch, setActiveSearch] = useState<string>('');

  const [loadingList, setLoadingList] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedUid, setSelectedUid] = useState<number | null>(null);
  const [activeEmail, setActiveEmail] = useState<EmailDetail | null>(null);
  const [loadingEmail, setLoadingEmail] = useState<boolean>(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [viewPlainText, setViewPlainText] = useState<boolean>(false);

  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);

  // Reply composer state
  const [replyOpen, setReplyOpen] = useState<boolean>(false);
  const [replyTo, setReplyTo] = useState<string>('');
  const [replySubject, setReplySubject] = useState<string>('');
  const [replyBody, setReplyBody] = useState<string>('');
  const [sendingReply, setSendingReply] = useState<boolean>(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  // Toast feedback
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const authHeaders = useMemo(
    () => ({
      Authorization: `Bearer ${session.token}`,
      'Content-Type': 'application/json',
    }),
    [session.token]
  );

  const handleAuthFailure = useCallback(
    (status: number, message?: string) => {
      if (status === 401) {
        onDisconnect();
        return true;
      }
      if (message) {
        setListError(message);
      }
      return false;
    },
    [onDisconnect]
  );

  const refreshFolders = useCallback(async () => {
    try {
      const res = await fetch('/api/folders', { headers: authHeaders });
      if (res.status === 401) {
        onDisconnect();
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as { folders?: FolderSummary[] };
      if (data.folders) setFolders(data.folders);
    } catch {
      // Keep existing folder list on transient failure
    }
  }, [authHeaders, onDisconnect]);

  const loadMessages = useCallback(
    async (folder: string, search: string, offset: number, append: boolean) => {
      if (append) {
        setLoadingMore(true);
      } else {
        setLoadingList(true);
        setListError(null);
      }

      try {
        const params = new URLSearchParams({
          folder,
          limit: String(PAGE_SIZE),
          offset: String(offset),
        });
        if (search.trim()) params.set('search', search.trim());

        const res = await fetch(`/api/messages?${params.toString()}`, {
          headers: authHeaders,
        });
        const data = (await res.json().catch(() => ({}))) as {
          total?: number;
          unread?: number;
          matchedCount?: number;
          messages?: EmailListItem[];
          hasMore?: boolean;
          nextOffset?: number;
          error?: string;
        };

        if (!res.ok) {
          handleAuthFailure(res.status, data.error || 'Could not load emails.');
          return;
        }

        const fetched = data.messages ?? [];
        setMessages((prev) => {
          if (!append) return fetched;
          const seen = new Set(prev.map((m) => m.uid));
          return [...prev, ...fetched.filter((m) => !seen.has(m.uid))];
        });
        setFolderTotal(data.total ?? 0);
        setFolderUnread(data.unread ?? 0);
        setMatchedCount(data.matchedCount ?? fetched.length);
        setHasMore(Boolean(data.hasMore));
        setNextOffset(data.nextOffset ?? offset + fetched.length);

        // Keep sidebar count synchronized for active folder
        setFolders((prev) =>
          prev.map((f) =>
            f.path === folder
              ? { ...f, total: data.total ?? f.total, unread: data.unread ?? f.unread }
              : f
          )
        );
      } catch {
        setListError('Network error while fetching messages. Check your connection and retry.');
      } finally {
        setLoadingList(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    },
    [authHeaders, handleAuthFailure]
  );

  useEffect(() => {
    void loadMessages(selectedFolder, activeSearch, 0, false);
  }, [selectedFolder, activeSearch, loadMessages]);

  const handleSelectFolder = (path: string) => {
    if (path === selectedFolder) {
      setMobileMenuOpen(false);
      return;
    }
    setSelectedFolder(path);
    setSelectedUid(null);
    setActiveEmail(null);
    setEmailError(null);
    setReplyOpen(false);
    setConfirmDelete(false);
    setSearchInput('');
    setActiveSearch('');
    setMobileMenuOpen(false);
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSelectedUid(null);
    setActiveEmail(null);
    setReplyOpen(false);
    setActiveSearch(searchInput.trim());
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setActiveSearch('');
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      refreshFolders(),
      loadMessages(selectedFolder, activeSearch, 0, false),
    ]);
    showToast('Inbox refreshed');
  };

  const updateReadFlag = useCallback(
    async (folder: string, uid: number, read: boolean, silent = false) => {
      try {
        const res = await fetch('/api/message/flags', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ folder, uid, read }),
        });
        if (res.status === 401) {
          onDisconnect();
          return false;
        }
        if (!res.ok) {
          if (!silent) showToast('Could not update read status.');
          return false;
        }
        let changedDelta = 0;
        setMessages((prev) =>
          prev.map((m) => {
            if (m.uid !== uid) return m;
            if (m.isRead !== read) changedDelta = read ? -1 : 1;
            return { ...m, isRead: read };
          })
        );
        if (changedDelta !== 0) {
          setFolderUnread((u) => Math.max(0, u + changedDelta));
          setFolders((prev) =>
            prev.map((f) =>
              f.path === folder ? { ...f, unread: Math.max(0, f.unread + changedDelta) } : f
            )
          );
        }
        setActiveEmail((prev) => (prev && prev.uid === uid ? { ...prev, isRead: read } : prev));
        if (!silent) showToast(read ? 'Marked as read' : 'Marked as unread');
        return true;
      } catch {
        if (!silent) showToast('Network error updating message.');
        return false;
      }
    },
    [authHeaders, onDisconnect, showToast]
  );

  const handleOpenEmail = async (item: EmailListItem) => {
    setSelectedUid(item.uid);
    setLoadingEmail(true);
    setEmailError(null);
    setViewPlainText(false);
    setReplyOpen(false);
    setReplyError(null);
    setConfirmDelete(false);

    try {
      const params = new URLSearchParams({
        folder: selectedFolder,
        uid: String(item.uid),
      });
      const res = await fetch(`/api/message?${params.toString()}`, {
        headers: authHeaders,
      });
      const data = (await res.json().catch(() => ({}))) as EmailDetail & { error?: string };

      if (!res.ok) {
        if (res.status === 401) {
          onDisconnect();
          return;
        }
        setEmailError(data.error || 'Could not load this message.');
        setActiveEmail(null);
        return;
      }

      setActiveEmail(data);

      // Automatically mark unread emails as read on open
      if (!item.isRead) {
        void updateReadFlag(selectedFolder, item.uid, true, true);
      }
    } catch {
      setEmailError('Network error while loading message.');
      setActiveEmail(null);
    } finally {
      setLoadingEmail(false);
    }
  };

  const handleToggleRead = async () => {
    if (!activeEmail || busyAction) return;
    setBusyAction(true);
    await updateReadFlag(activeEmail.folder, activeEmail.uid, !activeEmail.isRead);
    setBusyAction(false);
  };

  const handleDelete = async () => {
    if (!activeEmail || busyAction) return;
    const isTrashFolder =
      folders.find((f) => f.path === activeEmail.folder)?.kind === 'trash';

    if (isTrashFolder && !confirmDelete) {
      setConfirmDelete(true);
      return;
    }

    setBusyAction(true);
    setConfirmDelete(false);
    try {
      const res = await fetch('/api/message/delete', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ folder: activeEmail.folder, uid: activeEmail.uid }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        deletedPermanently?: boolean;
        error?: string;
      };
      if (res.status === 401) {
        onDisconnect();
        return;
      }
      if (!res.ok) {
        showToast(data.error || 'Could not delete email.');
        return;
      }

      const wasUnread = !activeEmail.isRead;
      setMessages((prev) => prev.filter((m) => m.uid !== activeEmail.uid));
      setFolderTotal((t) => Math.max(0, t - 1));
      setMatchedCount((c) => Math.max(0, c - 1));
      if (wasUnread) setFolderUnread((u) => Math.max(0, u - 1));
      setFolders((prev) =>
        prev.map((f) =>
          f.path === activeEmail.folder
            ? {
                ...f,
                total: Math.max(0, f.total - 1),
                unread: wasUnread ? Math.max(0, f.unread - 1) : f.unread,
              }
            : f
        )
      );
      setActiveEmail(null);
      setSelectedUid(null);
      setReplyOpen(false);
      showToast(data.deletedPermanently ? 'Message permanently deleted' : 'Moved to Trash');
    } catch {
      showToast('Network error while deleting message.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleOpenReply = () => {
    if (!activeEmail) return;
    const senderAddr = activeEmail.from[0]?.address || '';
    const baseSubj = activeEmail.subject || '';
    const reSubj = /^re:/i.test(baseSubj) ? baseSubj : `Re: ${baseSubj}`;
    setReplyTo(senderAddr);
    setReplySubject(reSubj);
    setReplyBody('');
    setReplyError(null);
    setReplyOpen(true);
  };

  const handleSendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeEmail || sendingReply) return;
    setReplyError(null);

    if (!replyTo.trim() || !replyBody.trim()) {
      setReplyError('Please enter a recipient and message body.');
      return;
    }

    setSendingReply(true);
    try {
      const references = [activeEmail.references, activeEmail.messageId]
        .filter(Boolean)
        .join(' ')
        .trim();

      const res = await fetch('/api/send', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          to: replyTo.trim(),
          subject: replySubject.trim(),
          body: replyBody,
          inReplyTo: activeEmail.messageId || undefined,
          references: references || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 401) {
        onDisconnect();
        return;
      }
      if (!res.ok) {
        setReplyError(data.error || 'Could not send reply via Gmail SMTP.');
        return;
      }

      setReplyOpen(false);
      setReplyBody('');
      showToast('Reply sent');
    } catch {
      setReplyError('Network error while sending reply.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleDownloadAttachment = async (att: EmailAttachment) => {
    if (!activeEmail) return;
    try {
      const params = new URLSearchParams({
        folder: activeEmail.folder,
        uid: String(activeEmail.uid),
        index: String(att.index),
      });
      const res = await fetch(`/api/attachment?${params.toString()}`, {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      if (res.status === 401) {
        onDisconnect();
        return;
      }
      if (!res.ok) {
        showToast('Could not download attachment.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = att.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      showToast('Failed to download attachment.');
    }
  };

  const activeFolderObj = folders.find((f) => f.path === selectedFolder);
  const systemFolders = folders.filter((f) => f.kind !== 'custom');
  const customFolders = folders.filter((f) => f.kind === 'custom');
  const isTrashFolder = activeFolderObj?.kind === 'trash';

  const iframeSrcDoc = useMemo(() => {
    if (!activeEmail) return '';
    return buildSandboxedEmailSrcDoc(
      viewPlainText ? '' : activeEmail.html,
      activeEmail.text,
      darkMode
    );
  }, [activeEmail, viewPlainText, darkMode]);

  const folderSidebarContent = (
    <nav className="mail-scroll flex-1 overflow-y-auto px-3 py-3" aria-label="Mail folders">
      <div className="space-y-0.5">
        {systemFolders.map((folder) => {
          const active = folder.path === selectedFolder;
          return (
            <button
              key={folder.path}
              type="button"
              onClick={() => handleSelectFolder(folder.path)}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                active
                  ? 'bg-blue-50 font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <FolderIcon kind={folder.kind} />
                <span className="truncate">{folder.name}</span>
              </span>
              {folder.unread > 0 && (
                <span className="font-mono text-xs font-medium tabular-nums text-slate-600 dark:text-slate-400">
                  {folder.unread}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {customFolders.length > 0 && (
        <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="px-3 pb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            Labels
          </div>
          <div className="space-y-0.5">
            {customFolders.map((folder) => {
              const active = folder.path === selectedFolder;
              return (
                <button
                  key={folder.path}
                  type="button"
                  onClick={() => handleSelectFolder(folder.path)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                    active
                      ? 'bg-blue-50 font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <FolderIcon kind={folder.kind} />
                    <span className="truncate">{folder.name}</span>
                  </span>
                  {folder.unread > 0 && (
                    <span className="font-mono text-xs font-medium tabular-nums text-slate-600 dark:text-slate-400">
                      {folder.unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </nav>
  );

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-3 sm:px-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open folders"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 md:hidden dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-100">
            MailBridge
          </span>
          <span className="hidden truncate text-sm text-slate-500 sm:inline dark:text-slate-400">
            {session.email}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            title="Refresh inbox"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={onOpenLocalCode}
            title="View standalone code"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Code2 className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Local Code</span>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onDisconnect}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Disconnect</span>
          </button>
        </div>
      </header>

      {/* Session Security Banner */}
      <div className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-center text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
        <span>Your credentials are used only in this browser session and are not stored anywhere.</span>
      </div>

      {/* Main 3-Pane Area */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Desktop Left Sidebar */}
        <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-slate-50/70 md:flex dark:border-slate-800 dark:bg-slate-900/50">
          {folderSidebarContent}
        </aside>

        {/* Mobile Drawer Sidebar */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex md:hidden">
            <div
              className="fixed inset-0 bg-slate-950/50"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative z-10 flex w-72 max-w-[82vw] flex-col border-r border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                <span className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                  {session.email}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close folders"
                  className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {folderSidebarContent}
            </aside>
          </div>
        )}

        {/* Middle Pane: Message List */}
        <section
          className={`flex w-full shrink-0 flex-col border-r border-slate-200 bg-white md:w-80 lg:w-96 dark:border-slate-800 dark:bg-slate-950 ${
            selectedUid !== null ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Search Bar */}
          <form
            onSubmit={handleSearchSubmit}
            className="flex items-center gap-2 border-b border-slate-200 px-3 py-2.5 dark:border-slate-800"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search subject, sender, or body"
                aria-label="Search emails"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-8 pl-8 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:border-blue-500 dark:focus:bg-slate-950"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="submit"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Search
            </button>
          </form>

          {/* Folder Count Summary */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <span className="truncate font-medium text-slate-700 dark:text-slate-300">
              {activeFolderObj?.name ?? selectedFolder}
            </span>
            <div className="flex items-center gap-1.5 font-mono tabular-nums whitespace-nowrap shrink-0">
              {activeSearch ? (
                <span>{matchedCount} matched</span>
              ) : (
                <>
                  <span>{folderUnread} unread</span>
                  <span aria-hidden="true">·</span>
                  <span>{folderTotal} total</span>
                </>
              )}
            </div>
          </div>

          {/* Email Rows */}
          <div className="mail-scroll flex-1 overflow-y-auto">
            {loadingList ? (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <div key={idx} className="space-y-2 px-4 py-3.5 animate-pulse">
                    <div className="flex justify-between gap-4">
                      <div className="h-3.5 w-32 rounded bg-slate-200 dark:bg-slate-800" />
                      <div className="h-3 w-12 rounded bg-slate-200 dark:bg-slate-800" />
                    </div>
                    <div className="h-3.5 w-4/5 rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-3 w-full rounded bg-slate-100 dark:bg-slate-800/60" />
                  </div>
                ))}
              </div>
            ) : listError ? (
              <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                <AlertCircle className="h-7 w-7 text-red-500" />
                <p className="text-sm text-slate-700 dark:text-slate-300">{listError}</p>
                <button
                  type="button"
                  onClick={() => void loadMessages(selectedFolder, activeSearch, 0, false)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Try again
                </button>
              </div>
            ) : messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
                <Mail className="h-7 w-7 text-slate-300 dark:text-slate-700" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  {activeSearch ? 'No matching messages' : 'This folder is empty'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {activeSearch
                    ? 'Try a different keyword or clear the search filter.'
                    : 'Messages in this Gmail folder will appear here.'}
                </p>
                {activeSearch && (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    className="mt-2 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Clear search
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {messages.map((item) => {
                    const isSelected = item.uid === selectedUid;
                    return (
                      <button
                        key={item.uid}
                        type="button"
                        onClick={() => void handleOpenEmail(item)}
                        className={`block w-full px-4 py-3.5 text-left transition-colors ${
                          isSelected
                            ? 'bg-blue-50/90 dark:bg-blue-950/50'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-900/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            {!item.isRead && (
                              <span
                                className="h-2 w-2 shrink-0 rounded-full bg-blue-600 dark:bg-blue-400"
                                aria-label="Unread"
                              />
                            )}
                            <span
                              className={`truncate text-sm ${
                                !item.isRead
                                  ? 'font-semibold text-slate-900 dark:text-slate-50'
                                  : 'font-medium text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {item.fromName}
                            </span>
                          </div>
                          <span className="font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap shrink-0 dark:text-slate-400">
                            {formatEmailDate(item.date)}
                          </span>
                        </div>
                        <p
                          className={`mt-1 truncate text-sm ${
                            !item.isRead
                              ? 'font-semibold text-slate-900 dark:text-slate-100'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {item.subject}
                        </p>
                        {item.snippet && (
                          <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                            {item.snippet}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>

                {hasMore && (
                  <div className="border-t border-slate-100 p-3 dark:border-slate-800/80">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() =>
                        void loadMessages(selectedFolder, activeSearch, nextOffset, true)
                      }
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      {loadingMore ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Loading more...
                        </>
                      ) : (
                        'Load more'
                      )}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* Right Pane: Reading Pane */}
        <main
          className={`flex flex-1 min-w-0 flex-col bg-white dark:bg-slate-950 ${
            selectedUid === null ? 'hidden md:flex' : 'flex'
          }`}
        >
          {loadingEmail ? (
            <div className="flex flex-1 items-center justify-center gap-2.5 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin text-blue-600 dark:text-blue-400" />
              Loading message...
            </div>
          ) : emailError ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <AlertCircle className="h-8 w-8 text-red-500" />
              <p className="max-w-sm text-sm text-slate-700 dark:text-slate-300">{emailError}</p>
              <button
                type="button"
                onClick={() => {
                  setSelectedUid(null);
                  setEmailError(null);
                }}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 md:hidden dark:border-slate-700 dark:text-slate-200"
              >
                Back to list
              </button>
            </div>
          ) : !activeEmail ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
              <MailOpen className="h-10 w-10 text-slate-300 dark:text-slate-700" />
              <p className="font-display text-base font-medium text-slate-700 dark:text-slate-300">
                Select an email to read
              </p>
              <p className="max-w-xs text-xs text-slate-500 dark:text-slate-400">
                HTML messages are sanitized and isolated inside a sandboxed frame with scripts
                disabled.
              </p>
            </div>
          ) : (
            <>
              {/* Action Toolbar */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUid(null);
                      setActiveEmail(null);
                      setReplyOpen(false);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 md:hidden whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleRead()}
                    disabled={busyAction}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    {activeEmail.isRead ? (
                      <>
                        <Mail className="h-3.5 w-3.5" />
                        Mark unread
                      </>
                    ) : (
                      <>
                        <MailOpen className="h-3.5 w-3.5" />
                        Mark read
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenReply}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Reply className="h-3.5 w-3.5" />
                    Reply
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    disabled={busyAction}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 ${
                      confirmDelete
                        ? 'bg-red-600 text-white hover:bg-red-700'
                        : 'border border-slate-200 bg-white text-red-700 hover:bg-red-50 dark:border-slate-700 dark:bg-slate-800 dark:text-red-400 dark:hover:bg-red-950/40'
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {confirmDelete
                      ? 'Confirm delete'
                      : isTrashFolder
                        ? 'Delete forever'
                        : 'Delete'}
                  </button>
                  {confirmDelete && (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  )}
                </div>

                {activeEmail.html && activeEmail.text && (
                  <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setViewPlainText(false)}
                      className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        !viewPlainText
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      HTML
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewPlainText(true)}
                      className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        viewPlainText
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      Plain text
                    </button>
                  </div>
                )}
              </div>

              {/* Message Header */}
              <div className="shrink-0 border-b border-slate-200 px-5 py-4 sm:px-6 dark:border-slate-800">
                <h1 className="font-display text-xl font-semibold text-slate-900 text-balance dark:text-slate-100">
                  {activeEmail.subject}
                </h1>
                <dl className="mt-3 space-y-1 text-xs text-slate-600 sm:text-sm dark:text-slate-400">
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="w-12 shrink-0 font-medium text-slate-500 dark:text-slate-500">
                      From
                    </dt>
                    <dd className="min-w-0 flex-1 text-slate-900 dark:text-slate-100">
                      {activeEmail.from
                        .map((a) => (a.name && a.name !== a.address ? `${a.name} <${a.address}>` : a.address))
                        .join(', ') || 'Unknown sender'}
                    </dd>
                  </div>
                  {activeEmail.to.length > 0 && (
                    <div className="flex flex-wrap gap-x-2">
                      <dt className="w-12 shrink-0 font-medium text-slate-500 dark:text-slate-500">
                        To
                      </dt>
                      <dd className="min-w-0 flex-1 break-words">
                        {activeEmail.to
                          .map((a) => (a.name && a.name !== a.address ? `${a.name} <${a.address}>` : a.address))
                          .join(', ')}
                      </dd>
                    </div>
                  )}
                  {activeEmail.cc.length > 0 && (
                    <div className="flex flex-wrap gap-x-2">
                      <dt className="w-12 shrink-0 font-medium text-slate-500 dark:text-slate-500">
                        Cc
                      </dt>
                      <dd className="min-w-0 flex-1 break-words">
                        {activeEmail.cc
                          .map((a) => (a.name && a.name !== a.address ? `${a.name} <${a.address}>` : a.address))
                          .join(', ')}
                      </dd>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="w-12 shrink-0 font-medium text-slate-500 dark:text-slate-500">
                      Date
                    </dt>
                    <dd className="font-mono text-xs tabular-nums pt-0.5">
                      {formatEmailDate(activeEmail.date, true)}
                    </dd>
                  </div>
                </dl>

                {/* Attachments */}
                {activeEmail.attachments.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {activeEmail.attachments.map((att) => (
                      <button
                        key={`${att.index}-${att.filename}`}
                        type="button"
                        onClick={() => void handleDownloadAttachment(att)}
                        className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span className="max-w-[200px] truncate font-medium">{att.filename}</span>
                        <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                          {formatBytes(att.size)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Sandboxed Email Content */}
              <div className="flex-1 min-h-0 bg-white dark:bg-slate-900">
                <iframe
                  title="Email message content"
                  sandbox="allow-popups allow-popups-to-escape-sandbox"
                  referrerPolicy="no-referrer"
                  srcDoc={iframeSrcDoc}
                  className="h-full w-full border-0"
                />
              </div>

              {/* Inline Reply Composer */}
              {replyOpen && (
                <form
                  onSubmit={handleSendReply}
                  className="shrink-0 border-t border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-center justify-between gap-2 pb-3">
                    <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Reply via smtp.gmail.com:465
                    </span>
                    <button
                      type="button"
                      onClick={() => setReplyOpen(false)}
                      aria-label="Close reply composer"
                      className="rounded-md p-1 text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    <input
                      type="text"
                      value={replyTo}
                      onChange={(e) => setReplyTo(e.target.value)}
                      placeholder="Recipient email"
                      aria-label="Reply recipient"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={replySubject}
                      onChange={(e) => setReplySubject(e.target.value)}
                      placeholder="Subject"
                      aria-label="Reply subject"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <textarea
                      rows={4}
                      value={replyBody}
                      onChange={(e) => setReplyBody(e.target.value)}
                      placeholder="Write your reply..."
                      aria-label="Reply message body"
                      className="w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />

                    {replyError && (
                      <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                        {replyError}
                      </p>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setReplyOpen(false)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={sendingReply}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
                      >
                        {sendingReply ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Sending...
                          </>
                        ) : (
                          <>
                            <Send className="h-3.5 w-3.5" />
                            Send Reply
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </>
          )}
        </main>
      </div>

      {/* Inline Toast */}
      {toast && (
        <div
          role="status"
          className="fixed right-5 bottom-5 z-50 rounded-lg border border-slate-800 bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:border-slate-700 dark:bg-slate-100 dark:text-slate-900"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
