import { useCallback, useEffect, useMemo, useState } from 'react';
import { UnoShell } from './components/uno/UnoShell';
import type { LocalProfile } from './game/types';
import { getRoomIdFromHash, loadLocalProfile, saveLocalProfile } from './services/profile';
import {
  applyTheme,
  getInitialTheme,
  runThemeIrisTransition,
  type CardSlopTheme,
} from './services/theme';

function getDefaultCloudUrl(): string {
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_CLOUD_WS_URL;
  if (envUrl && envUrl.trim()) return envUrl.trim().replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location.hostname === 'localhost') {
    return 'ws://localhost:8787';
  }
  return 'wss://cardslop.snehashis-2000.workers.dev';
}

export default function App() {
  const [profile, setProfile] = useState<LocalProfile>(() => loadLocalProfile());
  const [theme, setTheme] = useState<CardSlopTheme>(() => getInitialTheme());
  const initialRoomId = useMemo(() => getRoomIdFromHash(), []);
  const cloudServerUrl = useMemo(() => getDefaultCloudUrl(), []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const handleToggleTheme = useCallback(
    (origin?: { x: number; y: number }) => {
      const next: CardSlopTheme = theme === 'dark' ? 'light' : 'dark';
      runThemeIrisTransition(next, origin, () => setTheme(next));
    },
    [theme]
  );

  const handleUpdateProfile = useCallback((patch: Partial<LocalProfile>) => {
    setProfile((prev) => {
      const next = { ...prev, ...patch };
      saveLocalProfile(next);
      return next;
    });
  }, []);

  return (
    <div className="relative w-screen h-screen overflow-hidden comic-bg cs-text select-none">
      <UnoShell
        theme={theme}
        onToggleTheme={handleToggleTheme}
        profile={profile}
        cloudServerUrl={cloudServerUrl}
        initialRoomId={initialRoomId}
        onUpdateProfile={handleUpdateProfile}
        onExitToVibePoly={() => {
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', window.location.pathname);
          }
        }}
      />
    </div>
  );
}
