import { useCallback, useEffect, useState } from 'react';
import { LocalCodeModal } from './components/LocalCodeModal';
import { LoginScreen } from './components/LoginScreen';
import { MailWorkspace } from './components/MailWorkspace';
import type { FolderSummary, SessionState } from './types';

function readInitialTheme(): boolean {
  try {
    const saved = window.localStorage.getItem('mailbridge-theme');
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
  } catch {
    // Ignore storage errors
  }
  return false;
}

export default function App() {
  // Credentials & session token live strictly in React memory (never localStorage or cookies)
  const [session, setSession] = useState<SessionState | null>(null);
  const [folders, setFolders] = useState<FolderSummary[]>([]);
  const [darkMode, setDarkMode] = useState<boolean>(readInitialTheme);
  const [localCodeOpen, setLocalCodeOpen] = useState<boolean>(false);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('mailbridge-theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);

  const handleConnected = useCallback(
    (newSession: SessionState, initialFolders: FolderSummary[]) => {
      setSession(newSession);
      setFolders(initialFolders);
    },
    []
  );

  const handleDisconnect = useCallback(async () => {
    const current = session;
    setSession(null);
    setFolders([]);
    if (current?.token) {
      try {
        await fetch('/api/disconnect', {
          method: 'POST',
          headers: { Authorization: `Bearer ${current.token}` },
        });
      } catch {
        // Server session also auto-expires after idle timeout
      }
    }
  }, [session]);

  return (
    <>
      {session ? (
        <MailWorkspace
          session={session}
          initialFolders={folders}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((prev) => !prev)}
          onOpenLocalCode={() => setLocalCodeOpen(true)}
          onDisconnect={() => void handleDisconnect()}
        />
      ) : (
        <LoginScreen
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((prev) => !prev)}
          onOpenLocalCode={() => setLocalCodeOpen(true)}
          onConnected={handleConnected}
        />
      )}

      <LocalCodeModal open={localCodeOpen} onClose={() => setLocalCodeOpen(false)} />
    </>
  );
}
