import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Home,
  Layers,
  ShieldAlert,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { EventSoundSlot } from '../../game/soundboardData';
import { triggerHaptic } from '../../services/haptics';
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
    !isAnimating && view.unoCatchTargetId
      ? view.players.find((p) => p.id === view.unoCatchTargetId && p.id !== viewerId) ?? null
      : null;

  const needsColorPicker =
    pickingWildCardId !== null || (view.phase === 'choosing_initial_color' && isMyTurn);

  const handlePickColor = (color: UnoColor) => {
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
      <div ref={mountRef} className="absolute inset-0" />

      {/* Top HUD Bar (safe-area aware) */}
      <header
        className="relative z-20 flex items-center justify-between px-3 sm:px-5 py-2 pointer-events-none"
        style={{
          paddingTop: 'max(0.5rem, env(safe-area-inset-top))',
          paddingLeft: 'max(0.75rem, env(safe-area-inset-left))',
          paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
        }}
      >
        <div className="flex items-center gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={onLeave}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141820]/85 hover:bg-[#1e2430] border border-white/12 text-xs font-medium text-slate-200 backdrop-blur-md transition"
          >
            <Home size={14} />
            <span className="hidden sm:inline">Leave</span>
          </button>
          <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#141820]/85 border border-white/12 backdrop-blur-md">
            <span className="font-display font-black italic tracking-tight text-base text-[#f6c416] drop-shadow-[0_1px_0_#e53935]">
              CardSlop
            </span>
            <button
              type="button"
              onClick={copyRoomLink}
              className="flex items-center gap-1 text-[11px] font-mono text-slate-300 hover:text-white"
              title="Copy invite link"
            >
              <span>{view.roomId}</span>
              {copiedCode ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
            </button>
          </div>
          <span
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#141820]/85 border backdrop-blur-md"
            style={{ borderColor: `${activeHex}aa`, color: activeHex }}
          >
            <span className="w-2 h-2 rounded-full" style={{ background: activeHex }} />
            {COLOR_LABELS[view.activeColor]}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={() => setShowSoundboard((v) => !v)}
            className={[
              'p-2.5 rounded-xl border backdrop-blur-md transition min-w-[40px] min-h-[40px] flex items-center justify-center',
              showSoundboard
                ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                : 'bg-[#141820]/85 hover:bg-[#1e2430] border-white/12 text-slate-200',
            ].join(' ')}
            title="Soundboard"
          >
            <Volume2 size={16} />
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            className="p-2.5 rounded-xl bg-[#141820]/85 hover:bg-[#1e2430] border border-white/12 text-slate-200 backdrop-blur-md transition min-w-[40px] min-h-[40px] flex items-center justify-center"
            title={muted ? 'Unmute audio' : 'Mute audio'}
          >
            {muted ? <VolumeX size={16} className="text-rose-400" /> : <Sparkles size={16} className="text-amber-300" />}
          </button>

          <span
            className={[
              'hidden md:inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-semibold border backdrop-blur-md',
              connectionStatus === 'connected' || view.players.some((p) => p.isBot)
                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                : 'bg-amber-500/15 border-amber-400/30 text-amber-200',
            ].join(' ')}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-current" />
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
      <div className="relative z-20 flex flex-col items-center gap-1.5 pointer-events-none mt-1">
        {view.pendingDraw > 0 && (
          <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-600/95 text-white text-xs font-black shadow-lg animate-bounce">
            <Layers size={13} />
            <span>+{view.pendingDraw} PENALTY STACK</span>
          </div>
        )}
        {latestToast && (
          <div className="px-3.5 py-1 rounded-full bg-[#141820]/90 border border-white/15 text-xs font-medium text-slate-100 shadow-lg backdrop-blur-md vp-modal-in">
            {latestToast}
          </div>
        )}
      </div>

      {/* Action Controls: centered bottom normally, bottom-right on short landscape screens */}
      <div
        className="fixed bottom-0 left-1/2 -translate-x-1/2 [@media(max-height:520px)]:left-auto [@media(max-height:520px)]:right-3 [@media(max-height:520px)]:translate-x-0 z-20 flex items-center justify-center flex-wrap gap-2.5 px-3 pointer-events-none"
        style={{
          paddingBottom: 'max(0.85rem, env(safe-area-inset-bottom))',
          paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
        }}
      >
        <div className="flex items-center gap-2.5 pointer-events-auto">
          {isMyTurn && !view.drawnCardId && view.phase === 'playing' && !canChallenge && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('tap');
                onAction({ type: 'DRAW_CARD', playerId: viewerId });
              }}
              className="min-h-[46px] px-6 py-2.5 rounded-full bg-[#181c24]/92 hover:bg-[#242b38] border-2 border-amber-300/60 text-amber-200 text-sm font-extrabold backdrop-blur-md shadow-xl transition active:scale-95"
            >
              {view.pendingDraw > 0 ? `Take +${view.pendingDraw}` : 'Draw Card'}
              {remainingSec !== null && <span className="ml-2 tabular-nums opacity-85">{remainingSec}s</span>}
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
                className="min-h-[46px] flex items-center gap-2 px-5 py-2.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-sm font-black uppercase tracking-wide shadow-xl transition active:scale-95"
              >
                <ShieldAlert size={16} /> Challenge {view.pendingChallenge.offenderName}!
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('tap');
                  onAction({ type: 'ACCEPT_WILD4', playerId: viewerId });
                }}
                className="min-h-[46px] px-5 py-2.5 rounded-full bg-[#181c24]/92 hover:bg-white/15 text-white text-sm font-bold border border-white/25 backdrop-blur-md transition active:scale-95"
              >
                Accept +4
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
              className="min-h-[46px] px-6 py-2.5 rounded-full bg-slate-700/95 hover:bg-slate-600 text-white text-sm font-extrabold border-2 border-white/25 backdrop-blur-md shadow-xl transition active:scale-95"
            >
              Keep card &amp; Pass
            </button>
          )}

          {canSayUno && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('uno');
                onAction({ type: 'SAY_UNO', playerId: viewerId });
              }}
              className="min-h-[48px] px-7 py-2.5 rounded-full bg-[#f6c416] hover:bg-yellow-300 text-slate-950 text-base font-black italic uppercase tracking-wider shadow-[0_0_24px_rgba(246,196,22,0.75)] animate-pulse transition active:scale-95"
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
              className="min-h-[48px] flex items-center gap-2 px-6 py-2.5 rounded-full bg-rose-500 hover:bg-rose-400 text-white text-sm font-black uppercase tracking-wide shadow-[0_0_22px_rgba(244,63,94,0.65)] animate-bounce transition active:scale-95"
            >
              <AlertTriangle size={16} /> Catch {catchTarget.name}! (+2)
            </button>
          )}

          {!isMyTurn && !isAnimating && activePlayerId && view.phase === 'playing' && (
            <div className="px-4 py-2 rounded-full bg-[#141820]/85 border border-white/12 text-xs sm:text-sm text-slate-300 backdrop-blur-md">
              <span className="font-semibold text-white">
                {view.players.find((p) => p.id === activePlayerId)?.name ?? 'Player'}
              </span>
              &apos;s turn
            </div>
          )}
        </div>
      </div>

      {/* Wild Color Picker (2×2 normally, horizontal 4-button row on short landscape screens!) */}
      {needsColorPicker && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-3">
          <div className="rounded-3xl bg-[#181c24]/95 border border-white/15 p-4 sm:p-5 shadow-2xl vp-modal-in">
            <div className="flex items-center justify-between mb-3 gap-6">
              <h3 className="font-display font-bold text-base text-white">Choose active color</h3>
              {pickingWildCardId && (
                <button
                  type="button"
                  onClick={() => setPickingWildCardId(null)}
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300"
                >
                  <X size={18} />
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 [@media(max-height:520px)]:grid-cols-4 gap-3 w-60 [@media(max-height:520px)]:w-[440px]">
              {UNO_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => handlePickColor(c)}
                  className="h-20 [@media(max-height:520px)]:h-16 rounded-2xl border-2 border-white/85 font-black text-white text-sm uppercase tracking-wider shadow-lg transition hover:scale-105 active:scale-95"
                  style={{ background: UNO_COLOR_HEX[c] }}
                >
                  {COLOR_LABELS[c]}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Round Over / Game Over Overlay */}
      {!isAnimating &&
        (view.phase === 'round_over' || view.phase === 'game_over') &&
        view.lastRoundSummary && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-3xl bg-[#181c24] border border-amber-300/30 p-6 shadow-2xl vp-modal-in">
            <div className="flex flex-col items-center text-center mb-5">
              <div className="w-14 h-14 rounded-2xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center mb-3">
                <Trophy size={28} className="text-amber-300" />
              </div>
              <h2 className="font-display font-black text-2xl text-white">
                {view.phase === 'game_over'
                  ? `${view.lastRoundSummary.winnerName} Wins!`
                  : `Round ${view.roundNumber} Complete`}
              </h2>
              {view.rules.scoreTarget > 0 && (
                <p className="text-xs text-amber-200 mt-1">
                  +{view.lastRoundSummary.pointsAwarded} points awarded to{' '}
                  {view.lastRoundSummary.winnerName}
                </p>
              )}
            </div>

            <div className="space-y-1.5 mb-6 max-h-56 overflow-y-auto vp-scroll">
              {[...view.players]
                .sort((a, b) => b.score - a.score)
                .map((p) => (
                  <div
                    key={p.id}
                    className={[
                      'flex items-center justify-between px-3 py-2 rounded-xl border text-xs',
                      p.id === view.lastRoundSummary?.winnerId
                        ? 'bg-amber-400/15 border-amber-300/40 text-amber-100'
                        : 'bg-white/5 border-white/10 text-slate-200',
                    ].join(' ')}
                  >
                    <span className="font-semibold flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ background: p.accentColor }}
                      />
                      {p.name}
                    </span>
                    <div className="flex items-center gap-3 tabular-nums">
                      <span className="text-slate-400">
                        {view.lastRoundSummary?.remainingCounts[p.id] ?? 0} cards left
                      </span>
                      {view.rules.scoreTarget > 0 && (
                        <span className="font-bold text-amber-300">{p.score} pts</span>
                      )}
                    </div>
                  </div>
                ))}
            </div>

            <div className="flex items-center gap-2.5">
              {isHost ? (
                view.phase === 'round_over' ? (
                  <button
                    type="button"
                    onClick={() => onAction({ type: 'START_NEXT_ROUND', playerId: viewerId })}
                    className="flex-1 py-2.5 rounded-xl bg-[#f6c416] hover:bg-yellow-300 text-slate-950 font-black text-sm transition"
                  >
                    Next Round
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onAction({ type: 'RETURN_TO_LOBBY', playerId: viewerId })}
                    className="flex-1 py-2.5 rounded-xl bg-[#f6c416] hover:bg-yellow-300 text-slate-950 font-black text-sm transition"
                  >
                    Back to Lobby
                  </button>
                )
              ) : (
                <div className="flex-1 text-center text-xs text-slate-400 py-2">
                  Waiting for host...
                </div>
              )}
              <button
                type="button"
                onClick={onLeave}
                className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-sm font-semibold text-white transition"
              >
                Exit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
