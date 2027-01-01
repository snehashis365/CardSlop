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
} from 'lucide-react';
import type { EventSoundSlot } from '../../game/soundboardData';
import { triggerHaptic } from '../../services/haptics';
import type { CardSlopTheme } from '../../services/theme';
import { Uno3DStage } from '../../three/Uno3DStage';
import { UnoSoundboardPane } from './UnoSoundboardPane';
import { soundEngine } from '../../services/audio';
import { isWildCard } from '../../uno/deck';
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
  const [copiedCode, setCopiedCode] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastPacketSeqRef = useRef(-1);
  const colorPickerOpenedAtRef = useRef(0);
  const wasColorPickerOpenRef = useRef(false);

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
    if (!state.turnDeadline) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [state.turnDeadline]);

  const view = displayState;
  const activePlayerId = view.turnOrder[view.activePlayerIndex] ?? null;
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
  const canSayUno = Boolean(
    !isAnimating &&
      view.phase === 'playing' &&
      view.rules.unoCallEnabled &&
      me &&
      !me.saidUno &&
      (me.handCount === 1 || (isMyTurn && me.handCount === 2))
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

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#11151d] select-none">
      {/* Fullscreen Three.js Canvas */}
      <div ref={mountRef} className="absolute inset-0 z-0" style={{ touchAction: 'none' }} />

      {/* Top HUD Bar (Comic Book / Pop-Brutalist Slam, safe-area aware, fits 360px+) */}
      <header
        className="relative z-30 flex items-center justify-between gap-1.5 px-2 sm:px-5 py-2 pointer-events-none"
        style={{
          paddingTop: 'max(0.5rem, env(safe-area-inset-top))',
          paddingLeft: 'max(0.5rem, env(safe-area-inset-left))',
          paddingRight: 'max(0.5rem, env(safe-area-inset-right))',
        }}
      >
        <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto min-w-0">
          <button
            type="button"
            onClick={onLeave}
            className="comic-btn flex items-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[40px] min-w-[40px] justify-center cs-surface cs-text font-comic text-base uppercase leading-none shrink-0"
            aria-label="Leave room"
          >
            <Home size={15} strokeWidth={2.5} />
            <span className="hidden sm:inline">Leave</span>
          </button>

          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            <span className="hidden sm:inline-block -skew-x-12 comic-panel-sm bg-[#c81414] px-2.5 py-1 shrink-0">
              <span className="block skew-x-12 font-comic text-base sm:text-xl leading-none text-[#ffe100] drop-shadow-[2px_2px_0_#111111]">
                CardSlop
              </span>
            </span>
            <button
              type="button"
              onClick={copyRoomLink}
              className="comic-btn flex items-center gap-1 px-2 sm:px-2.5 py-2 min-h-[40px] bg-[#ffe100] text-[#111111] text-[10px] sm:text-[11px] font-mono font-bold uppercase leading-none shrink-0"
              title="Copy invite link"
            >
              <span className="hidden sm:inline">#{view.roomId}</span>
              <span className="sm:hidden max-w-[78px] truncate">{view.roomId}</span>
              {copiedCode ? <Check size={12} strokeWidth={3} className="text-emerald-800 shrink-0" /> : <Copy size={12} strokeWidth={2.5} className="shrink-0" />}
            </button>
          </div>

          <span
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 comic-panel-sm cs-surface text-[11px] font-black uppercase tracking-wider cs-text leading-none shrink-0"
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
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onToggleTheme({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
            }}
            className="comic-btn p-2 min-w-[40px] min-h-[40px] flex items-center justify-center cs-surface"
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
            onClick={() => setShowSoundboard((v) => !v)}
            className={[
              'comic-btn p-2 min-w-[40px] min-h-[40px] flex items-center justify-center',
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
              'comic-btn p-2 min-w-[40px] min-h-[40px] flex items-center justify-center',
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
        className="fixed bottom-0 inset-x-0 [@media(max-height:520px)]:left-auto [@media(max-height:520px)]:right-3 z-30 flex items-center justify-center [@media(max-height:520px)]:justify-end flex-wrap gap-2.5 px-3 pointer-events-none"
        style={{
          paddingBottom: 'max(0.85rem, env(safe-area-inset-bottom))',
          paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
        }}
      >
        <div className="flex items-center justify-center flex-wrap gap-2.5 pointer-events-auto">
          {isMyTurn && !view.drawnCardId && view.phase === 'playing' && !canChallenge && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('tap');
                onAction({ type: 'DRAW_CARD', playerId: viewerId });
              }}
              className="comic-btn min-h-[46px] px-6 py-2 bg-[#ffe100] text-[#111111] font-comic text-xl uppercase leading-none"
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
            <div className="comic-panel-sm px-4 py-2 cs-surface cs-text text-xs font-extrabold uppercase tracking-wide">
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
