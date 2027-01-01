import React, { useCallback, useEffect, useRef, useState } from 'react';
import { generateRoomSlug } from '../../game/rng';
import {
  DEFAULT_MATCH_EVENT_SOUNDS,
  SOUNDBOARD_COOLDOWN_MS,
  type EventSoundSlot,
  type MatchEventSounds,
} from '../../game/soundboardData';
import type { LocalProfile } from '../../game/types';
import { soundEngine } from '../../services/audio';
import { setRoomHash } from '../../services/profile';
import { UnoCloudClient } from '../../services/unoCloud';
import type { UnoAction, UnoClientView, UnoLogEvent } from '../../uno/types';
import { UnoLobbyModal } from './UnoLobbyModal';
import { UnoTable } from './UnoTable';
import { UnoTable3D, type UnoAnimPacket } from './UnoTable3D';

interface UnoShellProps {
  profile: LocalProfile;
  cloudServerUrl: string;
  initialRoomId?: string | null;
  onUpdateProfile?: (patch: Partial<LocalProfile>) => void;
  onExitToVibePoly: () => void;
}

function getStackAudioParams(amount: number): { volume: number; playbackRate: number } {
  const tier = Math.min(4, Math.max(0, Math.floor((amount - 2) / 2)));
  return {
    volume: Math.min(1.0, 0.65 + tier * 0.11),
    playbackRate: Math.min(1.24, 1.0 + tier * 0.065),
  };
}

function playUnoEventAudio(
  ev: UnoLogEvent,
  eventSounds?: MatchEventSounds,
  enableMemeSfx = true
): void {
  const sounds: MatchEventSounds = {
    ...DEFAULT_MATCH_EVENT_SOUNDS,
    ...(eventSounds ?? {}),
  };
  const playSlot = (slot: EventSoundSlot, stackAmount = 0) => {
    if (!enableMemeSfx) return;
    const clipId = sounds[slot];
    if (!clipId || clipId === 'none') return;
    const params = stackAmount >= 2 ? getStackAudioParams(stackAmount) : { volume: 0.68, playbackRate: 1.0 };
    soundEngine.playSoundboardClip(clipId, params);
  };

  switch (ev.kind) {
    case 'play':
      soundEngine.playCardSnap();
      break;
    case 'draw':
      if ((ev.amount ?? 1) >= 2) {
        soundEngine.playCardPenalty();
        if ((ev.amount ?? 0) >= 6) soundEngine.playStackBoom(ev.amount ?? 6);
      } else {
        soundEngine.playCardDraw();
      }
      break;
    case 'skip':
      soundEngine.playCardSkip();
      playSlot('skip');
      break;
    case 'reverse':
      soundEngine.playCardReverse();
      playSlot('reverse');
      break;
    case 'draw2': {
      const amt = ev.amount ?? 2;
      soundEngine.playCardPenalty();
      soundEngine.playStackBoom(amt);
      playSlot(amt >= 4 ? 'draw4' : 'draw2', amt);
      break;
    }
    case 'stack': {
      const amt = ev.amount ?? 4;
      soundEngine.playCardPenalty();
      soundEngine.playStackBoom(amt);
      playSlot(amt >= 4 ? 'draw4' : 'draw2', amt);
      break;
    }
    case 'wild':
      soundEngine.playWildChime();
      playSlot('wild');
      break;
    case 'wild4': {
      const amt = ev.amount ?? 4;
      soundEngine.playWildChime();
      soundEngine.playCardPenalty();
      soundEngine.playStackBoom(amt);
      playSlot('draw4', amt);
      break;
    }
    case 'uno':
      soundEngine.playUnoShout();
      break;
    case 'catch':
    case 'power_penalty':
      soundEngine.playUnoCatch();
      playSlot('unoCatch', 4);
      break;
    case 'challenge_win':
      soundEngine.playBuy();
      playSlot('unoCatch', 4);
      break;
    case 'challenge_fail':
      soundEngine.playCardPenalty();
      soundEngine.playStackBoom(6);
      playSlot('draw4', 6);
      break;
    case 'reshuffle':
      soundEngine.playCardDraw();
      soundEngine.playCardReverse();
      break;
    case 'round_over':
    case 'game_over':
      soundEngine.playVictory();
      playSlot('win');
      break;
    default:
      break;
  }
}

export const UnoShell: React.FC<UnoShellProps> = ({
  profile,
  cloudServerUrl,
  initialRoomId = null,
  onUpdateProfile,
  onExitToVibePoly,
}) => {
  const [roomState, setRoomState] = useState<UnoClientView | null>(null);
  const [latestPacket, setLatestPacket] = useState<UnoAnimPacket | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<string>('idle');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [latestToast, setLatestToast] = useState<string | null>(null);
  const [muted, setMuted] = useState(() => soundEngine.isMuted());
  const [eventMemeEnabled, setEventMemeEnabled] = useState(true);
  const [soundCooldownUntil, setSoundCooldownUntil] = useState(0);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const clientRef = useRef<UnoCloudClient | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const autoJoinedRef = useRef(false);
  const packetSeqRef = useRef(0);
  const viewModeRef = useRef(viewMode);
  const eventMemeRef = useRef(eventMemeEnabled);
  const latestEventSoundsRef = useRef<MatchEventSounds | undefined>(undefined);
  viewModeRef.current = viewMode;
  eventMemeRef.current = eventMemeEnabled;
  latestEventSoundsRef.current = roomState?.eventSounds;

  const showToast = useCallback((text: string) => {
    setLatestToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setLatestToast(null), 2800);
  }, []);

  const leaveRoom = useCallback(async () => {
    const client = clientRef.current;
    clientRef.current = null;
    if (client) await client.leave();
    setRoomState(null);
    setLatestPacket(null);
    setConnectionStatus('idle');
    setJoinError(null);
    if (typeof window !== 'undefined' && window.location.hash.includes('uno=')) {
      window.history.replaceState(null, '', `${window.location.pathname}#uno`);
    }
  }, []);

  const connectToRoom = useCallback(
    async (roomId: string, isCreator: boolean) => {
      await leaveRoom();
      setJoinError(null);
      setConnectionStatus('connecting');

      const client = new UnoCloudClient(roomId, cloudServerUrl, profile, {
        onState: (nextState, events) => {
          setRoomState(nextState);
          packetSeqRef.current += 1;
          setLatestPacket({ seq: packetSeqRef.current, view: nextState, events });
          // In 3D mode, UnoTable3D triggers toast + audio in lockstep with each queued animation
          if (viewModeRef.current !== '3d' && events.length > 0) {
            const last = events[events.length - 1];
            showToast(last.message);
            for (const ev of events) {
              playUnoEventAudio(ev, nextState.eventSounds, eventMemeRef.current);
            }
          }
        },
        onSoundboard: (msg) => {
          soundEngine.playSoundboardClip(msg.soundId);
          showToast(`${msg.senderName} played a sound`);
        },
        onStatusChange: (status) => {
          setConnectionStatus(status);
        },
        onError: (msg) => {
          showToast(msg);
          setJoinError(msg);
        },
      });
      clientRef.current = client;

      const res = await client.connect(isCreator);
      if (!res.ok) {
        clientRef.current = null;
        setJoinError(
          res.reason === 'not_found'
            ? `UNO room "${roomId}" was not found.`
            : 'Could not reach the cloud game server.'
        );
        return;
      }
      setRoomHash(roomId, 'uno');
    },
    [cloudServerUrl, leaveRoom, profile, showToast]
  );

  // Auto-join if opened via #uno=... invite link
  useEffect(() => {
    if (initialRoomId && !autoJoinedRef.current) {
      autoJoinedRef.current = true;
      void connectToRoom(initialRoomId, false);
    }
  }, [initialRoomId, connectToRoom]);

  // Cleanup socket on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      const client = clientRef.current;
      clientRef.current = null;
      if (client) void client.leave();
    };
  }, []);

  const handleAction = useCallback((action: UnoAction) => {
    clientRef.current?.sendAction(action);
  }, []);

  const handleSendSound = useCallback(
    (soundId: string) => {
      if (Date.now() < soundCooldownUntil) return;
      soundEngine.playSoundboardClip(soundId);
      setSoundCooldownUntil(Date.now() + SOUNDBOARD_COOLDOWN_MS);
      clientRef.current?.broadcastSoundboard(soundId, profile.id, profile.name);
    },
    [profile.id, profile.name, soundCooldownUntil]
  );

  const handleSetEventSound = useCallback(
    (slot: EventSoundSlot, soundId: string) => {
      handleAction({ type: 'SET_EVENT_SOUND', playerId: profile.id, slot, soundId });
    },
    [handleAction, profile.id]
  );

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      soundEngine.setMuted(next);
      return next;
    });
  }, []);

  const handleExit = useCallback(() => {
    void leaveRoom().then(() => onExitToVibePoly());
  }, [leaveRoom, onExitToVibePoly]);

  const handleStepStart = useCallback(
    (events: UnoLogEvent[]) => {
      if (events.length === 0) return;
      const last = events[events.length - 1];
      showToast(last.message);
      for (const ev of events) {
        playUnoEventAudio(ev, latestEventSoundsRef.current, eventMemeRef.current);
      }
    },
    [showToast]
  );

  const handleProfileChange = useCallback(
    (patch: Partial<LocalProfile>) => {
      onUpdateProfile?.(patch);
      clientRef.current?.updateProfile({ ...profile, ...patch });
      if (roomState?.phase === 'lobby') {
        clientRef.current?.sendAction({
          type: 'UPDATE_PROFILE',
          playerId: profile.id,
          name: patch.name,
          accentColor: patch.accentColor,
          avatarDataUrl: patch.avatarDataUrl,
        });
      }
    },
    [onUpdateProfile, profile, roomState?.phase]
  );

  if (!roomState || roomState.phase === 'lobby') {
    return (
      <UnoLobbyModal
        profile={profile}
        roomState={roomState}
        connectionStatus={connectionStatus}
        joinError={joinError}
        onCreateRoom={() => {
          const slug = generateRoomSlug();
          void connectToRoom(slug, true);
        }}
        onJoinRoom={(id) => void connectToRoom(id, false)}
        onLeaveRoom={() => void leaveRoom()}
        onAction={handleAction}
        onUpdateProfile={handleProfileChange}
        onSwitchToVibePoly={handleExit}
      />
    );
  }

  if (viewMode === '3d') {
    return (
      <UnoTable3D
        state={roomState}
        packet={latestPacket}
        viewerId={profile.id}
        onAction={handleAction}
        onLeave={handleExit}
        onSendSound={handleSendSound}
        onSetEventSound={handleSetEventSound}
        soundCooldownUntil={soundCooldownUntil}
        eventMemeEnabled={eventMemeEnabled}
        onToggleEventMemes={() => setEventMemeEnabled((v) => !v)}
        onStepStart={handleStepStart}
        muted={muted}
        onToggleMute={handleToggleMute}
        onSwitchTo2D={() => setViewMode('2d')}
        onWebGLFallback={() => {
          setViewMode('2d');
          showToast('Switched to 2D view (WebGL unavailable).');
        }}
        connectionStatus={connectionStatus}
        latestToast={latestToast}
      />
    );
  }

  return (
    <UnoTable
      state={roomState}
      viewerId={profile.id}
      onAction={handleAction}
      onLeave={handleExit}
      onSendSound={handleSendSound}
      onSetEventSound={handleSetEventSound}
      soundCooldownUntil={soundCooldownUntil}
      eventMemeEnabled={eventMemeEnabled}
      onToggleEventMemes={() => setEventMemeEnabled((v) => !v)}
      muted={muted}
      onToggleMute={handleToggleMute}
      onSwitchTo3D={() => setViewMode('3d')}
      connectionStatus={connectionStatus}
      latestToast={latestToast}
    />
  );
};
