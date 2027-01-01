import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Home,
  Layers,
  Moon,
  ShieldAlert,
  Sparkles,
  Sun,
  Trophy,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from 'lucide-react';
import type { EventSoundSlot } from '../../game/soundboardData';
import { triggerHaptic } from '../../services/haptics';
import type { CardSlopTheme } from '../../services/theme';
import { Uno3DStage } from '../../three/Uno3DStage';
import { UnoSoundboardPane } from './UnoSoundboardPane';
import { soundEngine } from '../../services/audio';
import { canPlayCard, isWildCard } from '../../uno/deck';
import {
  UNO_COLORS,
  type UnoAction,
  type UnoCard as UnoCardType,
  type UnoClientView,
  type UnoColor,
  type UnoLogEvent,
} from '../../uno/types';
import { UNO_COLOR_HEX } from './UnoCard';

export interface UnoAnimPacket {
  seq: number;
  view: UnoClientView;
  events: UnoLogEvent[];
}

interface UnoTable3DProps {
  state: UnoClientView;
  packet: UnoAnimPacket | null;
  viewerId: string;
  onAction: (action: UnoAction) => void;
  onLeave: () => void;
  onSendSound: (soundId: string) => void;
  onSetEventSound: (slot: EventSoundSlot, soundId: string) => void;
  soundCooldownUntil: number;
  eventMemeEnabled: boolean;
  onToggleEventMemes: () => void;
  onStepStart: (events: UnoLogEvent[]) => void;
  muted: boolean;
  onToggleMute: () => void;
  onWebGLFallback: () => void;
  connectionStatus: string;
  latestToast: string | null;
  theme: CardSlopTheme;
  onToggleTheme: (origin?: { x: number; y: number }) => void;
}

const COLOR_LABELS: Record<UnoColor, string> = {
  red: 'Red',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
};

export const UnoTable3D: React.FC<UnoTable3DProps> = ({
  state,
  packet,
  viewerId,
  onAction,
  onLeave,
  onSendSound,
  onSetEventSound,
  soundCooldownUntil,
  eventMemeEnabled,
  onToggleEventMemes,
  onStepStart,
  muted,
  onToggleMute,
  onWebGLFallback,
  connectionStatus,
  latestToast,
  theme,
  onToggleTheme,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<Uno3DStage | null>(null);
  const [displayState, setDisplayState] = useState<UnoClientView>(state);
  const [isAnimating, setIsAnimating] = useState(false);
  const [pickingWildCardId, setPickingWildCardId] = useState<string | null>(null);
  const [showSoundboard, setShowSoundboard] = useState(false);
  const [showZoom, setShowZoom] = useState(false);
  const [zoom, setZoom] = useState(() => {
    try {
      const saved = Number(window.localStorage.getItem('cardslop_zoom_v1'));
      if (Number.isFinite(saved) && saved >= 0.75 && saved <= 1.45) return saved;
    } catch {
      // ignore storage errors
    }
    return 1.0;
  });
  const [isPortrait, setIsPortrait] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth / Math.max(1, window.innerHeight) < 0.85 : false
  );
  const [copiedCode, setCopiedCode] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastPacketSeqRef = useRef(-1);
  const plateRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const colorPickerOpenedAtRef = useRef(0);
  const wasColorPickerOpenRef = useRef(false);
  const drawInFlightRef = useRef(false);
  const drawUnlockTimerRef = useRef<number | null>(null);

  const callbacksRef = useRef({ onAction, viewerId, onWebGLFallback, onStepStart });
  callbacksRef.current = { onAction, viewerId, onWebGLFallback, onStepStart };

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    let stage: Uno3DStage | null = null;
    try {
      stage = new Uno3DStage(el, {
        onPlayCard: (card: UnoCardType) => {
          if (isWildCard(card)) {
            setPickingWildCardId(card.id);
            return;
          }
          // Launch immediately in 3D before server round-trip for instant tactile feel!
          triggerHaptic('tap');
          stageRef.current?.playOptimisticCard(card);
          callbacksRef.current.onAction({
            type: 'PLAY_CARD',
            playerId: callbacksRef.current.viewerId,
            cardId: card.id,
          });
        },
        onDrawCard: () => {
          if (drawInFlightRef.current) return;
          drawInFlightRef.current = true;
          if (drawUnlockTimerRef.current) window.clearTimeout(drawUnlockTimerRef.current);
          drawUnlockTimerRef.current = window.setTimeout(() => {
            drawInFlightRef.current = false;
          }, 1500);
          triggerHaptic('tap');
          callbacksRef.current.onAction({
            type: 'DRAW_CARD',
            playerId: callbacksRef.current.viewerId,
          });
        },
        onWebGLContextLost: () => {
          callbacksRef.current.onWebGLFallback();
        },
      });
      stageRef.current = stage;
      stage.setTheme(theme);
      const initialView = packet?.view ?? state;
      const initialEvents = packet?.events ?? [];
      lastPacketSeqRef.current = packet?.seq ?? -1;
      stage.enqueueStep(
        {
          view: initialView,
          events: initialEvents,
          onStart: () => {
            if (initialEvents.length > 0) callbacksRef.current.onStepStart(initialEvents);
          },
          onComplete: () => {
            setDisplayState(initialView);
            setIsAnimating(false);
          },
        },
        viewerId
      );
    } catch {
      onWebGLFallback();
    }

    return () => {
      stage?.dispose();
      stageRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (packet && packet.seq !== lastPacketSeqRef.current) {
      lastPacketSeqRef.current = packet.seq;
      const stepView = packet.view;
      const stepEvents = packet.events;
      stage.enqueueStep(
        {
          view: stepView,
          events: stepEvents,
          onStart: () => {
            setIsAnimating(true);
            if (stepEvents.length > 0) callbacksRef.current.onStepStart(stepEvents);
          },
          onComplete: () => {
            setDisplayState(stepView);
            setIsAnimating(false);
          },
        },
        viewerId
      );
    } else if (!packet) {
      stage.enqueueStep(
        {
          view: state,
          events: [],
          onComplete: () => {
            setDisplayState(state);
            setIsAnimating(false);
          },
        },
        viewerId
      );
    }
  }, [packet, state, viewerId]);

  useEffect(() => {
    stageRef.current?.setSelectedWildCard(pickingWildCardId);
  }, [pickingWildCardId]);

  useEffect(() => {
    stageRef.current?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    stageRef.current?.setZoom(zoom);
    try {
      window.localStorage.setItem('cardslop_zoom_v1', String(zoom));
    } catch {
      // ignore storage errors
    }
  }, [zoom]);

  useEffect(() => {
    const onResize = () => {
      setIsPortrait(window.innerWidth / Math.max(1, window.innerHeight) < 0.85);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  useEffect(() => {
    if (!state.turnDeadline) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [state.turnDeadline]);

  useEffect(() => {
    drawInFlightRef.current = false;
    if (drawUnlockTimerRef.current) {
      window.clearTimeout(drawUnlockTimerRef.current);
      drawUnlockTimerRef.current = null;
    }
  }, [state.stateVersion]);

  useEffect(() => {
    return () => {
      if (drawUnlockTimerRef.current) window.clearTimeout(drawUnlockTimerRef.current);
    };
  }, []);

  const view = displayState;
  const activePlayerId = view.turnOrder[view.activePlayerIndex] ?? null;
  const nextPlayerId =
    view.turnOrder.length > 1
      ? view.turnOrder[
          (view.activePlayerIndex + view.direction + view.turnOrder.length) % view.turnOrder.length
        ]
      : null;
  const isMyTurn =
    !isAnimating &&
    (view.phase === 'playing' || view.phase === 'choosing_initial_color') &&
    activePlayerId === viewerId;
  const me = view.players.find((p) => p.id === viewerId) ?? null;
  const isHost = Boolean(me?.isHost);
  const remainingSec = view.turnDeadline
    ? Math.max(0, Math.ceil((view.turnDeadline - nowMs) / 1000))
    : null;

  const canChallenge = Boolean(
    isMyTurn && view.pendingChallenge && view.pendingChallenge.victimId === viewerId
  );
  const hasPlayableInHand = Boolean(
    isMyTurn &&
      view.myHand.some(
        (c) =>
          (!view.drawnCardId || view.drawnCardId === '__any__' || c.id === view.drawnCardId) &&
          canPlayCard(
            c,
            view.topDiscard,
            view.activeColor,
            view.pendingDraw,
            view.pendingDrawSource,
            view.rules,
            view.myHand.length
          )
      )
  );
  const canSayUno = Boolean(
    !isAnimating &&
      view.phase === 'playing' &&
      view.rules.unoCallEnabled &&
      me &&
      !me.saidUno &&
      (me.handCount === 1 || (isMyTurn && me.handCount === 2 && hasPlayableInHand))
  );
  const catchTarget =
    !isAnimating &&
    !view.rules.autoUnoCatch &&
    view.unoCatchTargetId &&
    (!view.unoGraceUntil || nowMs >= view.unoGraceUntil)
      ? view.players.find((p) => p.id === view.unoCatchTargetId && p.id !== viewerId) ?? null
      : null;

  const needsColorPicker =
    pickingWildCardId !== null || (view.phase === 'choosing_initial_color' && isMyTurn);

  useEffect(() => {
    if (needsColorPicker && !wasColorPickerOpenRef.current) {
      colorPickerOpenedAtRef.current = performance.now();
    }
    wasColorPickerOpenRef.current = needsColorPicker;
  }, [needsColorPicker]);

  const handlePickColor = (color: UnoColor) => {
    // Ignore delayed synthetic ghost-click from the touch that opened the picker on mobile
    if (performance.now() - colorPickerOpenedAtRef.current < 380) return;
    if (view.phase === 'choosing_initial_color' && isMyTurn) {
      onAction({ type: 'CHOOSE_INITIAL_COLOR', playerId: viewerId, color });
      return;
    }
    if (pickingWildCardId) {
      const card = view.myHand.find((c) => c.id === pickingWildCardId);
      triggerHaptic('tap');
      if (card) stageRef.current?.playOptimisticCard(card);
      onAction({
        type: 'PLAY_CARD',
        playerId: viewerId,
        cardId: pickingWildCardId,
        chosenColor: color,
      });
      setPickingWildCardId(null);
    }
  };

  const copyRoomLink = () => {
    const url = `${window.location.origin}${window.location.pathname}#uno=${encodeURIComponent(view.roomId)}`;
    void navigator.clipboard?.writeText(url);
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const activeHex = UNO_COLOR_HEX[view.activeColor];

  // Ordered opponents matching clockwise table seating
  const orderedIds = (() => {
    const order = view.turnOrder.length > 0 ? view.turnOrder : view.players.map((p) => p.id);
    const myIdx = order.indexOf(viewerId);
    return myIdx === -1 ? order : [...order.slice(myIdx + 1), ...order.slice(0, myIdx)];
  })();
  const opponents = orderedIds
    .map((id) => view.players.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p && p.id !== viewerId));

  const renderOpponentBadge = (opp: UnoClientView['players'][number], compact: boolean) => {
    const isActive = opp.id === activePlayerId && view.phase === 'playing';
    const isNext = !isActive && opp.id === nextPlayerId && view.phase === 'playing';
    const isCatchable = !view.rules.autoUnoCatch && opp.id === view.unoCatchTargetId;
    const isUno = opp.handCount === 1 && opp.saidUno;
    const isSleeping = !opp.isBot && opp.connectionStatus !== 'connected';
    const displayName = opp.isBot ? opp.name.replace(/\s*bot$/i, '') : opp.name;

    return (
      <div
        key={opp.id}
        ref={
          !compact
            ? (el) => {
                plateRefs.current[opp.id] = el;
                stageRef.current?.registerSeatPlateElement(opp.id, el);
              }
            : undefined
        }
        className={[
          'border-[2.5px] border-black shadow-[3px_3px_0_#000] select-none transition-colors',
          isCatchable
            ? 'bg-[#ff2e2e] text-white'
            : isSleeping
              ? 'bg-[#d8d5e3] text-[#111111]'
              : isActive
                ? 'bg-[#ffe100] text-[#111111] ring-2 ring-[#111111]'
                : isNext
                  ? 'bg-[#e3f7ff] text-[#111111]'
                  : 'bg-[#fffdf2] text-[#111111]',
          compact
            ? 'relative flex items-center gap-1.5 px-1.5 py-1 min-w-0'
            : 'fixed top-0 left-0 z-20 flex items-center gap-2 px-2 py-1.5 pointer-events-none will-change-transform whitespace-nowrap',
        ].join(' ')}
        style={
          compact
            ? undefined
            : {
                maxWidth: '210px',
                opacity: 0,
              }
        }
      >
        {/* Crisp real <img> avatar (full native Retina sharpness!) */}
        <div
          className={[
            'shrink-0 border-2 border-black shadow-[1.5px_1.5px_0_#000] flex items-center justify-center font-comic text-white overflow-hidden',
            compact ? 'w-7 h-7 text-sm' : 'w-9 h-9 text-base',
          ].join(' ')}
          style={{ background: opp.accentColor }}
        >
          {opp.avatarDataUrl ? (
            <img
              src={opp.avatarDataUrl}
              alt=""
              className="w-full h-full object-cover"
              draggable={false}
            />
          ) : (
            opp.name.slice(0, 2).toUpperCase()
          )}
        </div>

        <div className="min-w-0 flex-1 leading-none">
          <div className="flex items-center gap-1 min-w-0">
            <span
              className={[
                'font-comic uppercase truncate',
                compact ? 'text-[13px]' : 'text-base',
              ].join(' ')}
              title={opp.name}
            >
              {displayName}
            </span>
            {opp.isBot && (
              <span className="font-mono text-[8px] font-bold bg-[#111111] text-[#ffe100] px-1 py-0.5 shrink-0">
                BOT
              </span>
            )}
          </div>
          <div
            className={[
              'font-mono font-bold tabular-nums mt-0.5',
              compact ? 'text-[9px]' : 'text-[10px]',
              isCatchable ? 'text-[#ffe100]' : 'text-[#111111]/80',
            ].join(' ')}
          >
            {opp.handCount} {opp.handCount === 1 ? 'CARD' : 'CARDS'}
            {view.rules.scoreTarget > 0 ? ` · ${opp.score}P` : ''}
          </div>
        </div>

        {/* Tilted TURN / NEXT / UNO! / CATCH! / ZZZ... comic stamps */}
        {isCatchable && (
          <span className="absolute -top-2.5 -right-1.5 rotate-6 bg-[#ffe100] text-[#c81414] border-2 border-black shadow-[2px_2px_0_#000] font-comic text-[11px] px-1.5 leading-tight">
            CATCH!
          </span>
        )}
        {!isCatchable && isSleeping && (
          <span className="absolute -top-2.5 -right-1.5 rotate-6 bg-[#00c2ff] text-[#111111] border-2 border-black shadow-[2px_2px_0_#000] font-comic text-[11px] px-1.5 leading-tight animate-pulse">
            ZZZ...
          </span>
        )}
        {!isCatchable && !isSleeping && isUno && (
          <span className="absolute -top-2.5 -right-1.5 -rotate-6 bg-[#ffe100] text-[#c81414] border-2 border-black shadow-[2px_2px_0_#000] font-comic text-[11px] px-1.5 leading-tight">
            UNO!
          </span>
        )}
        {!isCatchable && !isSleeping && !isUno && isActive && (
          <span className="absolute -top-2.5 -right-1.5 -rotate-3 bg-[#c81414] text-[#ffe100] border-2 border-black shadow-[2px_2px_0_#000] font-comic text-[10px] px-1.5 leading-tight">
            TURN
          </span>
        )}
        {!isCatchable && !isSleeping && !isUno && !isActive && isNext && (
          <span className="absolute -top-2.5 -right-1.5 rotate-3 bg-[#00c2ff] text-[#111111] border-2 border-black shadow-[2px_2px_0_#000] font-mono text-[8px] font-black px-1 py-0.5 leading-none">
            NEXT
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="relative w-full h-full overflow-hidden comic-bg select-none">
      {/* Fullscreen Three.js Canvas */}
      <div ref={mountRef} className="absolute inset-0 z-0" style={{ touchAction: 'none' }} />

      {/* Landscape / Desktop: live 3D-projected crisp HTML comic nameplates */}
      {!isPortrait && (
        <div className="absolute inset-0 z-10 pointer-events-none overflow-hidden">
          {opponents.map((opp) => renderOpponentBadge(opp, false))}
        </div>
      )}

      {/* Top HUD Bar (compact on short landscape so table has maximum room!) */}
      <header
        className="relative z-30 flex items-center justify-between gap-1.5 px-2 sm:px-5 py-1.5 [@media(max-height:520px)]:py-1 pointer-events-none"
        style={{
          paddingTop: 'max(0.4rem, env(safe-area-inset-top))',
          paddingLeft: 'max(0.5rem, env(safe-area-inset-left))',
          paddingRight: 'max(0.5rem, env(safe-area-inset-right))',
        }}
      >
        <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto min-w-0">
          <button
            type="button"
            onClick={onLeave}
            className="comic-btn flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 min-h-[38px] min-w-[38px] [@media(max-height:520px)]:min-h-[34px] [@media(max-height:520px)]:min-w-[34px] [@media(max-height:520px)]:p-1.5 justify-center cs-surface cs-text font-comic text-base uppercase leading-none shrink-0"
            aria-label="Leave room"
          >
            <Home size={15} strokeWidth={2.5} />
            <span className="hidden sm:inline [@media(max-height:520px)]:hidden">Leave</span>
          </button>

          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            <span className="hidden sm:inline-block [@media(max-height:520px)]:hidden -skew-x-12 comic-panel-sm bg-[#c81414] px-2.5 py-1 shrink-0">
              <span className="block skew-x-12 font-comic text-base sm:text-xl leading-none text-[#ffe100] drop-shadow-[2px_2px_0_#111111]">
                CardSlop
              </span>
            </span>
            <button
              type="button"
              onClick={copyRoomLink}
              className="comic-btn flex items-center gap-1 px-2 sm:px-2.5 py-1.5 min-h-[38px] [@media(max-height:520px)]:min-h-[34px] [@media(max-height:520px)]:py-1 bg-[#ffe100] text-[#111111] text-[10px] sm:text-[11px] font-mono font-bold uppercase leading-none shrink-0"
              title="Copy invite link"
            >
              <span className="hidden sm:inline">#{view.roomId}</span>
              <span className="sm:hidden max-w-[82px] truncate">{view.roomId}</span>
              {copiedCode ? <Check size={12} strokeWidth={3} className="text-emerald-800 shrink-0" /> : <Copy size={12} strokeWidth={2.5} className="shrink-0" />}
            </button>
          </div>

          <span
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 [@media(max-height:520px)]:py-1 comic-panel-sm cs-surface text-[11px] font-black uppercase tracking-wider cs-text leading-none shrink-0"
          >
            <span
              className="w-3 h-3 border-2 border-black"
              style={{ background: activeHex }}
            />
            {COLOR_LABELS[view.activeColor]}
          </span>
        </div>

        <div className="flex items-center gap-1 sm:gap-2 pointer-events-auto shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowZoom((v) => !v);
              setShowSoundboard(false);
            }}
            className={[
              'comic-btn p-2 min-w-[38px] min-h-[38px] [@media(max-height:520px)]:min-w-[34px] [@media(max-height:520px)]:min-h-[34px] [@media(max-height:520px)]:p-1.5 flex items-center justify-center',
              showZoom ? 'bg-[#ffe100] text-[#111111]' : 'cs-surface cs-text',
            ].join(' ')}
            title="Zoom camera"
            aria-label="Zoom camera"
          >
            <ZoomIn size={16} strokeWidth={2.5} />
          </button>

          <button
            type="button"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onToggleTheme({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
            }}
            className="comic-btn p-2 min-w-[38px] min-h-[38px] [@media(max-height:520px)]:min-w-[34px] [@media(max-height:520px)]:min-h-[34px] [@media(max-height:520px)]:p-1.5 flex items-center justify-center cs-surface"
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            aria-label="Toggle light or dark theme"
          >
            {theme === 'dark' ? (
              <Sun size={16} strokeWidth={2.5} className="text-[#ffe100]" />
            ) : (
              <Moon size={16} strokeWidth={2.5} className="text-[#111111]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setShowSoundboard((v) => !v);
              setShowZoom(false);
            }}
            className={[
              'comic-btn p-2 min-w-[38px] min-h-[38px] [@media(max-height:520px)]:min-w-[34px] [@media(max-height:520px)]:min-h-[34px] [@media(max-height:520px)]:p-1.5 flex items-center justify-center',
              showSoundboard ? 'bg-[#ffe100] text-[#111111]' : 'cs-surface cs-text',
            ].join(' ')}
            title="Soundboard"
            aria-label="Soundboard"
          >
            <Volume2 size={16} strokeWidth={2.5} />
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            className={[
              'comic-btn p-2 min-w-[38px] min-h-[38px] [@media(max-height:520px)]:min-w-[34px] [@media(max-height:520px)]:min-h-[34px] [@media(max-height:520px)]:p-1.5 flex items-center justify-center',
              muted ? 'bg-[#ff2e2e] text-white' : 'cs-surface cs-text',
            ].join(' ')}
            title={muted ? 'Unmute audio' : 'Mute audio'}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          >
            {muted ? <VolumeX size={16} strokeWidth={2.5} /> : <Sparkles size={16} strokeWidth={2.5} />}
          </button>

          <span
            className={[
              'hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 comic-panel-sm text-[11px] font-mono font-bold uppercase text-[#111111] leading-none',
              connectionStatus === 'connected' || view.players.some((p) => p.isBot)
                ? 'bg-[#00d26a]'
                : 'bg-[#ffe100]',
            ].join(' ')}
          >
            <span className="w-2 h-2 bg-[#111111]" />
            {connectionStatus === 'connected'
              ? 'Live'
              : view.players.every((p) => p.isBot || p.id === viewerId)
                ? 'Solo'
                : connectionStatus}
          </span>
        </div>
      </header>

      {/* Portrait phone: crisp docked comic opponent rail directly under top HUD */}
      {isPortrait && opponents.length > 0 && (
        <div
          className="relative z-20 px-2 pt-2.5 pointer-events-none"
          style={{
            paddingLeft: 'max(0.5rem, env(safe-area-inset-left))',
            paddingRight: 'max(0.5rem, env(safe-area-inset-right))',
          }}
        >
          <div
            className={[
              'grid gap-1.5',
              opponents.length <= 2
                ? 'grid-cols-2'
                : opponents.length === 3
                  ? 'grid-cols-3'
                  : opponents.length === 4
                    ? 'grid-cols-2'
                    : 'grid-cols-3',
            ].join(' ')}
          >
            {opponents.map((opp) => renderOpponentBadge(opp, true))}
          </div>
        </div>
      )}

      {/* Zoom Slider Popover */}
      {showZoom && (
        <div className="fixed right-3 top-14 [@media(max-height:520px)]:top-12 z-40 w-64 comic-panel cs-surface p-3 space-y-2 vp-modal-in">
          <div className="flex items-center justify-between">
            <span className="font-comic text-lg leading-none cs-text">CAMERA ZOOM</span>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[11px] font-bold bg-[#ffe100] text-[#111111] border-2 border-black px-1.5 py-0.5 tabular-nums">
                {zoom.toFixed(2)}×
              </span>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="comic-btn px-2 py-0.5 cs-surface-alt cs-text font-mono text-[10px] font-bold uppercase"
              >
                Reset
              </button>
            </div>
          </div>
          <input
            type="range"
            min={0.75}
            max={1.45}
            step={0.05}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="comic-slider w-full"
            style={{ '--slider-pct': `${((zoom - 0.75) / 0.7) * 100}%` } as React.CSSProperties}
          />
          <div className="flex justify-between font-mono text-[9px] font-bold uppercase cs-muted">
            <span>0.75× Wide</span>
            <span>1.0×</span>
            <span>1.45× Close</span>
          </div>
        </div>
      )}

      {/* Soundboard popover */}
      <UnoSoundboardPane
        open={showSoundboard}
        onClose={() => setShowSoundboard(false)}
        cooldownUntil={soundCooldownUntil}
        eventMemeEnabled={eventMemeEnabled}
        onToggleEventMemes={onToggleEventMemes}
        matchEventSounds={view.eventSounds}
        onSetEventSound={onSetEventSound}
        onPlaySound={onSendSound}
        onPreviewSound={(id) => soundEngine.playSoundboardClip(id)}
      />

      {/* Pending draw stack + Toast floating just below top bar */}
      <div className="relative z-20 flex flex-col items-center gap-2 pointer-events-none mt-1">
        {view.pendingDraw > 0 && (
          <div className="comic-panel-sm -rotate-2 flex items-center gap-1.5 px-3.5 py-1.5 bg-[#ff2e2e] text-[#ffe100] font-comic text-base sm:text-lg tracking-wider animate-bounce">
            <Layers size={15} strokeWidth={2.8} />
            <span>+{view.pendingDraw} PENALTY STACK!</span>
          </div>
        )}
        {latestToast && (
          <div className="comic-panel-sm px-4 py-1.5 cs-surface cs-text text-xs font-extrabold uppercase tracking-wide vp-modal-in">
            {latestToast}
          </div>
        )}
      </div>

      {/* Action Controls: centered bottom normally, bottom-right on short landscape screens */}
      <div
        className="fixed bottom-0 inset-x-0 [@media(max-height:520px)]:left-auto [@media(max-height:520px)]:right-3 z-30 flex items-center justify-center [@media(max-height:520px)]:justify-end flex-wrap gap-2 px-3 pointer-events-none"
        style={{
          paddingBottom: 'max(0.85rem, env(safe-area-inset-bottom))',
          paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
        }}
      >
        <div className="flex items-center justify-center flex-wrap gap-2 pointer-events-auto">
          {/* Player's own card count badge + NEXT indicator */}
          {me && view.phase === 'playing' && (
            <div
              className={[
                'comic-panel-sm px-2.5 py-1.5 [@media(max-height:520px)]:px-2 [@media(max-height:520px)]:py-1 font-mono text-[11px] [@media(max-height:520px)]:text-[10px] font-bold uppercase tabular-nums flex items-center gap-1.5 leading-none',
                me.handCount === 1 && !me.saidUno
                  ? 'bg-[#ff2e2e] text-[#ffe100] animate-pulse'
                  : isMyTurn
                    ? 'bg-[#ffe100] text-[#111111]'
                    : 'cs-surface cs-text',
              ].join(' ')}
            >
              <span>YOU: {me.handCount}</span>
              {nextPlayerId === viewerId && !isMyTurn && (
                <span className="bg-[#00c2ff] text-[#111111] border border-black px-1 py-0.5 text-[8px]">
                  NEXT
                </span>
              )}
            </div>
          )}

          {isMyTurn && !view.drawnCardId && view.phase === 'playing' && !canChallenge && (
            <button
              type="button"
              onClick={() => {
                if (drawInFlightRef.current) return;
                drawInFlightRef.current = true;
                if (drawUnlockTimerRef.current) window.clearTimeout(drawUnlockTimerRef.current);
                drawUnlockTimerRef.current = window.setTimeout(() => {
                  drawInFlightRef.current = false;
                }, 1500);
                triggerHaptic('tap');
                onAction({ type: 'DRAW_CARD', playerId: viewerId });
              }}
              className="comic-btn min-h-[46px] [@media(max-height:520px)]:min-h-[38px] px-6 [@media(max-height:520px)]:px-4 py-2 [@media(max-height:520px)]:py-1.5 bg-[#ffe100] text-[#111111] font-comic text-xl [@media(max-height:520px)]:text-lg uppercase leading-none"
            >
              {view.pendingDraw > 0 ? `TAKE +${view.pendingDraw}!` : 'DRAW CARD'}
              {remainingSec !== null && (
                <span className="ml-2 font-mono text-xs font-bold bg-[#111111] text-[#ffe100] px-1.5 py-0.5 tabular-nums align-middle">
                  {remainingSec}s
                </span>
              )}
            </button>
          )}

          {canChallenge && view.pendingChallenge && (
            <>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('heavy');
                  onAction({ type: 'CHALLENGE_WILD4', playerId: viewerId });
                }}
                className="comic-btn min-h-[46px] flex items-center gap-2 px-5 py-2 bg-[#ff2e2e] text-white font-comic text-xl uppercase leading-none -rotate-1"
              >
                <ShieldAlert size={18} strokeWidth={2.5} /> CHALLENGE {view.pendingChallenge.offenderName}!
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('tap');
                  onAction({ type: 'ACCEPT_WILD4', playerId: viewerId });
                }}
                className="comic-btn min-h-[46px] px-5 py-2 bg-[#fffdf2] text-[#111111] font-comic text-lg uppercase leading-none"
              >
                ACCEPT +4
              </button>
            </>
          )}

          {isMyTurn && view.drawnCardId && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('tap');
                onAction({ type: 'PASS_TURN', playerId: viewerId });
              }}
              className="comic-btn min-h-[46px] px-6 py-2 bg-[#00c2ff] text-[#111111] font-comic text-xl uppercase leading-none"
            >
              KEEP &amp; PASS
            </button>
          )}

          {canSayUno && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('uno');
                onAction({ type: 'SAY_UNO', playerId: viewerId });
              }}
              className="comic-btn min-h-[48px] px-7 py-2 bg-[#ffe100] text-[#c81414] font-comic text-2xl uppercase tracking-wider leading-none -rotate-3 animate-pulse"
            >
              UNO!
            </button>
          )}

          {catchTarget && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('catch');
                onAction({ type: 'CATCH_UNO', playerId: viewerId, targetId: catchTarget.id });
              }}
              className="comic-btn min-h-[48px] flex items-center gap-2 px-6 py-2 bg-[#ff2e2e] text-[#ffe100] font-comic text-xl uppercase leading-none rotate-2 animate-bounce"
            >
              <AlertTriangle size={18} strokeWidth={2.8} /> CATCH {catchTarget.name}! (+2)
            </button>
          )}

          {!isMyTurn && !isAnimating && activePlayerId && view.phase === 'playing' && (
            <div className="comic-panel-sm px-3 py-1.5 [@media(max-height:520px)]:px-2.5 [@media(max-height:520px)]:py-1 cs-surface cs-text text-xs [@media(max-height:520px)]:text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap">
              <span className="bg-[#ffe100] text-[#111111] px-1.5 py-0.5 border-2 border-black mr-1.5">
                {view.players.find((p) => p.id === activePlayerId)?.name ?? 'Player'}
              </span>
              &apos;S TURN
            </div>
          )}
        </div>
      </div>

      {/* Wild Color Picker: fanned 4-card comic burst (stays horizontal on short landscape) */}
      {needsColorPicker && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 p-3">
          <div className="comic-panel halftone-yellow p-4 sm:p-6 vp-modal-in max-w-lg w-full">
            <div className="flex items-center justify-between mb-4 gap-4">
              <div className="inline-block -skew-x-6 comic-panel-sm bg-[#111111] px-3 py-1">
                <h3 className="skew-x-6 font-comic text-xl sm:text-2xl text-[#ffe100] leading-none uppercase">
                  PICK A COLOR!
                </h3>
              </div>
              {pickingWildCardId && (
                <button
                  type="button"
                  onClick={() => setPickingWildCardId(null)}
                  className="comic-btn p-1.5 bg-[#fffdf2] text-[#111111]"
                  aria-label="Cancel color picker"
                >
                  <X size={18} strokeWidth={3} />
                </button>
              )}
            </div>
            <div className="flex flex-wrap [@media(max-height:520px)]:flex-nowrap items-center justify-center gap-3 [@media(max-height:520px)]:gap-2 py-2">
              {UNO_COLORS.map((c, idx) => {
                const fanAngle = [-8, -3, 3, 8][idx] ?? 0;
                const offsetY = [6, 0, 0, 6][idx] ?? 0;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => handlePickColor(c)}
                    className="comic-btn relative w-24 h-32 [@media(max-height:520px)]:w-24 [@media(max-height:520px)]:h-24 flex items-center justify-center overflow-hidden transition-transform hover:-translate-y-2 hover:scale-105"
                    style={{
                      background: UNO_COLOR_HEX[c],
                      transform: `rotate(${fanAngle}deg) translateY(${offsetY}px)`,
                    }}
                  >
                    <span
                      className="w-[82%] h-[72%] bg-[#fffdf2] border-[3px] border-[#111111] -rotate-12 flex items-center justify-center shadow-[2px_2px_0_#111111]"
                      style={{ borderRadius: '9999px' }}
                    >
                      <span
                        className="rotate-12 font-comic text-xl uppercase leading-none"
                        style={{ color: c === 'yellow' ? '#111111' : UNO_COLOR_HEX[c] }}
                      >
                        {COLOR_LABELS[c]}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Round Over / Game Over Comic Podium */}
      {!isAnimating &&
        (view.phase === 'round_over' || view.phase === 'game_over') &&
        view.lastRoundSummary && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/65 p-4">
          <div className="w-full max-w-md comic-panel comic-bg overflow-hidden vp-modal-in">
            <div className="halftone-yellow border-b-[3.5px] border-[#111111] p-5 flex flex-col items-center text-center">
              <div className="comic-panel-sm w-14 h-14 bg-[#c81414] flex items-center justify-center mb-3 -rotate-3">
                <Trophy size={28} strokeWidth={2.5} className="text-[#ffe100]" />
              </div>
              <h2 className="font-comic text-3xl uppercase leading-none">
                {view.phase === 'game_over'
                  ? `${view.lastRoundSummary.winnerName} WINS!`
                  : `ROUND ${view.roundNumber} OVER!`}
              </h2>
              {view.rules.scoreTarget > 0 && (
                <p className="mt-2 inline-block px-2.5 py-0.5 bg-[#111111] text-[#ffe100] font-mono text-[11px] font-bold uppercase">
                  +{view.lastRoundSummary.pointsAwarded} PTS TO {view.lastRoundSummary.winnerName}
                </p>
              )}
            </div>

            <div className="p-5 space-y-4">
              <div className="space-y-2 max-h-56 overflow-y-auto vp-scroll pr-1">
                {[...view.players]
                  .sort((a, b) => b.score - a.score)
                  .map((p, idx) => {
                    const isWinner = p.id === view.lastRoundSummary?.winnerId;
                    const rankLabel = idx === 0 ? '1ST' : idx === 1 ? '2ND' : idx === 2 ? '3RD' : `${idx + 1}TH`;
                    return (
                      <div
                        key={p.id}
                        className={[
                          'comic-panel-sm flex items-center justify-between px-3 py-2 text-xs',
                          isWinner ? 'bg-[#ffe100] text-[#111111]' : 'cs-surface-alt cs-text',
                        ].join(' ')}
                      >
                        <span className="font-extrabold uppercase flex items-center gap-2">
                          <span className="font-comic text-base leading-none cs-badge px-1.5 py-0.5">
                            {rankLabel}
                          </span>
                          <span
                            className="w-3 h-3 border-2 border-black"
                            style={{ background: p.accentColor }}
                          />
                          {p.name}
                        </span>
                        <div className="flex items-center gap-2.5 font-mono text-[11px] font-bold tabular-nums">
                          <span className={isWinner ? 'text-[#111111]/75' : 'cs-muted'}>
                            {view.lastRoundSummary?.remainingCounts[p.id] ?? 0} LEFT
                          </span>
                          {view.rules.scoreTarget > 0 && (
                            <span className="px-1.5 py-0.5 bg-[#111111] text-[#ffe100]">
                              {p.score} PTS
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>

              <div className="flex items-center gap-3">
                {isHost ? (
                  view.phase === 'round_over' ? (
                    <button
                      type="button"
                      onClick={() => onAction({ type: 'START_NEXT_ROUND', playerId: viewerId })}
                      className="comic-btn flex-1 py-3 bg-[#00d26a] text-[#111111] font-comic text-xl uppercase leading-none"
                    >
                      NEXT ROUND!
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onAction({ type: 'RETURN_TO_LOBBY', playerId: viewerId })}
                      className="comic-btn flex-1 py-3 bg-[#00d26a] text-[#111111] font-comic text-xl uppercase leading-none"
                    >
                      BACK TO LOBBY!
                    </button>
                  )
                ) : (
                  <div className="flex-1 text-center font-mono text-xs font-bold uppercase cs-muted py-2">
                    WAITING FOR HOST...
                  </div>
                )}
                <button
                  type="button"
                  onClick={onLeave}
                  className="comic-btn px-5 py-3 cs-surface-alt cs-text font-comic text-xl uppercase leading-none"
                >
                  EXIT
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
