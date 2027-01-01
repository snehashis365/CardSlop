import { PLAYER_ACCENT_COLORS } from '../game/boardData';
import type { LocalProfile } from '../game/types';

// Keep the same localStorage key so profiles & avatars sync automatically
// with VibePoly on the same GitHub Pages origin (snehashis365.github.io).
const PROFILE_KEY = 'vibepoly_profile_v1';

function randomId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return 'p-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function loadLocalProfile(): LocalProfile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalProfile>;
      if (parsed.id && parsed.name) {
        return {
          id: parsed.id,
          name: parsed.name.slice(0, 20),
          accentColor: parsed.accentColor || PLAYER_ACCENT_COLORS[0],
          tokenShape: parsed.tokenShape || 'diamond',
          avatarDataUrl: parsed.avatarDataUrl ?? null,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  const fresh: LocalProfile = {
    id: randomId(),
    name: 'Player',
    accentColor: PLAYER_ACCENT_COLORS[0],
    tokenShape: 'diamond',
    avatarDataUrl: null,
  };
  saveLocalProfile(fresh);
  return fresh;
}

export function saveLocalProfile(profile: LocalProfile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage quota errors
  }
}

export async function compressAvatarFile(file: File): Promise<string> {
  const size = 256;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image.'));
      el.src = objectUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const scale = Math.max(size / img.width, size / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const offsetX = (size - drawW) / 2;
    const offsetY = (size - drawH) / 2;
    ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Extracts a normalized lowercase room slug from a bare code (`delta-4821`),
 * a URL hash (`#uno=delta-4821`), or a full invite URL.
 */
export function extractRoomId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fromParam = trimmed.match(/(?:uno|room)=([a-zA-Z0-9_-]{3,40})/i);
  if (fromParam) return fromParam[1].toLowerCase();
  const fromHash = trimmed.match(/#([a-zA-Z0-9_-]{3,40})$/);
  if (fromHash && fromHash[1].toLowerCase() !== 'uno') return fromHash[1].toLowerCase();
  const bare = trimmed.match(/^([a-zA-Z0-9_-]{3,40})$/);
  return bare ? bare[1].toLowerCase() : null;
}

export function getRoomIdFromHash(): string | null {
  if (typeof window === 'undefined') return null;
  return extractRoomId(window.location.hash);
}

export function setRoomHash(roomId: string, kind: 'room' | 'cloud' | 'uno' = 'uno'): void {
  if (typeof window === 'undefined') return;
  const normalized = roomId.trim().toLowerCase();
  const next = `#${kind}=${encodeURIComponent(normalized)}`;
  if (window.location.hash !== next) {
    window.history.replaceState(null, '', next);
  }
}

export interface ActiveMatchSession {
  roomId: string;
  sessionId: string;
  savedAt: number;
}

const SESSION_KEY = 'cardslop_active_session_v1';

export function saveActiveSession(roomId: string, sessionId: string): void {
  try {
    const payload: ActiveMatchSession = {
      roomId: roomId.trim().toLowerCase(),
      sessionId,
      savedAt: Date.now(),
    };
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

export function loadActiveSession(): ActiveMatchSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveMatchSession>;
    if (parsed.roomId && parsed.sessionId) {
      return {
        roomId: parsed.roomId.toLowerCase(),
        sessionId: parsed.sessionId,
        savedAt: parsed.savedAt ?? 0,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function clearActiveSession(): void {
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}
