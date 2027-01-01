import React, { useRef, useState } from 'react';
import {
  Bot,
  Camera,
  Check,
  Copy,
  Crown,
  Edit3,
  Moon,
  Plus,
  Share2,
  Sun,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { BOT_NAME_POOL } from '../../game/bot';
import { PLAYER_ACCENT_COLORS } from '../../game/boardData';
import type { LocalProfile } from '../../game/types';
import { compressAvatarFile } from '../../services/profile';
import type { CardSlopTheme } from '../../services/theme';
import type { UnoAction, UnoClientView, UnoRules } from '../../uno/types';

interface UnoLobbyModalProps {
  profile: LocalProfile;
  roomState: UnoClientView | null;
  connectionStatus: string;
  joinError: string | null;
  theme: CardSlopTheme;
  onToggleTheme: (origin?: { x: number; y: number }) => void;
  rejoinPrompt?: { roomId: string; sessionId: string } | null;
  onRejoinMatch?: () => void;
  onDismissRejoin?: () => void;
  onCreateRoom: () => void;
  onJoinRoom: (roomId: string) => void;
  onLeaveRoom: () => void;
  onAction: (action: UnoAction) => void;
  onUpdateProfile?: (patch: Partial<LocalProfile>) => void;
  onSwitchToVibePoly: () => void;
}

const POWER_FREQ_STOPS = [0.5, 0.75, 1, 1.5, 2] as const;

const ToggleSwitch: React.FC<{
  checked: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
}> = ({ checked, disabled, onChange }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={[
      'relative w-[52px] h-7 border-[2.5px] border-black shadow-[2px_2px_0_#000] transition-colors duration-150 shrink-0 active:translate-y-[1px] active:shadow-[1px_1px_0_#000] touch-manipulation',
      checked ? 'bg-[#00d26a]' : 'bg-[var(--cs-toggle-off)]',
      disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
    ].join(' ')}
    aria-pressed={checked}
  >
    <span
      className="w-5 h-5 bg-[#faf6e3] border-2 border-black block absolute top-[1.5px] left-[2px] transition-transform duration-150 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
      style={{ transform: checked ? 'translateX(22px)' : 'translateX(0px)' }}
    />
  </button>
);

export const UnoLobbyModal: React.FC<UnoLobbyModalProps> = ({
  profile,
  roomState,
  connectionStatus,
  joinError,
  theme,
  onToggleTheme,
  rejoinPrompt,
  onRejoinMatch,
  onDismissRejoin,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onAction,
  onUpdateProfile,
}) => {
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const me = roomState?.players.find((p) => p.id === profile.id) ?? null;
  const isHost = Boolean(me?.isHost);

  const handleAvatarUpload = async (file?: File | null) => {
    if (!file || !onUpdateProfile) return;
    try {
      const dataUrl = await compressAvatarFile(file);
      onUpdateProfile({ avatarDataUrl: dataUrl });
    } catch {
      // ignore invalid image
    }
  };

  const handleCopy = () => {
    if (!roomState) return;
    const url = `${window.location.origin}${window.location.pathname}#uno=${encodeURIComponent(roomState.roomId)}`;
    void navigator.clipboard?.writeText(url);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleAddBot = () => {
    if (!roomState || roomState.players.length >= roomState.rules.maxPlayers) return;
    const usedNames = new Set(roomState.players.map((p) => p.name));
    const name =
      BOT_NAME_POOL.find((n) => !usedNames.has(n)) ?? `Bot ${roomState.players.length + 1}`;
    const color = PLAYER_ACCENT_COLORS[roomState.players.length % PLAYER_ACCENT_COLORS.length];
    onAction({
      type: 'JOIN_LOBBY',
      player: {
        id: `ubot-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name,
        accentColor: color,
        avatarDataUrl: null,
        isBot: true,
        botDifficulty: 'medium',
      },
    });
  };

  const updateRule = <K extends keyof UnoRules>(key: K, value: UnoRules[K]) => {
    onAction({
      type: 'UPDATE_RULES',
      playerId: profile.id,
      rules: { [key]: value },
    });
  };

  const applyOfficialPreset = () => {
    onAction({
      type: 'UPDATE_RULES',
      playerId: profile.id,
      rules: {
        allowStacking: false,
        drawUntilPlayable: false,
        allowWild4Challenge: true,
        unoCallEnabled: true,
        disallowPowerCardFinish: false,
        powerCardFrequency: 1,
        scoreTarget: 500,
      },
    });
  };

  const freq = roomState?.rules.powerCardFrequency ?? 1;
  const freqIdx = Math.max(
    0,
    POWER_FREQ_STOPS.reduce<number>(
      (best, stop, idx) =>
        Math.abs(stop - freq) < Math.abs(POWER_FREQ_STOPS[best] - freq) ? idx : best,
      2
    )
  );

  return (
    <div className="fixed inset-0 z-50 comic-bg cs-text overflow-y-auto vp-scroll p-3 sm:p-5 flex items-start sm:items-center justify-center">
      <div className="w-full max-w-[960px] flex flex-col gap-3.5 my-auto vp-modal-in">
        {/* COMIC MASTHEAD */}
        <header className="comic-panel cs-surface px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="bg-[#c81414] text-[#ffe100] px-3.5 py-1 border-[3px] border-black shadow-[4px_4px_0_#000] -skew-x-6 flex items-center gap-1.5">
              <Zap size={20} fill="currentColor" strokeWidth={2.5} />
              <span className="font-comic text-2xl sm:text-3xl leading-none">CardSlop</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                onToggleTheme({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
              }}
              className="comic-btn p-2 cs-surface-alt flex items-center justify-center"
              title={theme === 'dark' ? 'Switch to Daylight Issue (Light)' : 'Switch to Midnight Issue (Dark)'}
              aria-label="Toggle light or dark theme"
            >
              {theme === 'dark' ? (
                <Sun size={16} className="text-[#ffe100]" strokeWidth={2.5} />
              ) : (
                <Moon size={16} className="text-[#111111]" strokeWidth={2.5} />
              )}
            </button>

            {roomState ? (
              <div className="flex items-center gap-2 bg-[#ffe100] text-[#111111] border-[3px] border-black px-2.5 py-1">
                <span className="font-mono text-[10px] font-bold uppercase hidden sm:inline">ISSUE #</span>
                <span className="font-mono text-xs sm:text-sm font-bold tabular-nums">
                  {roomState.roomId}
                </span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="bg-[#111111] text-[#ffe100] font-mono text-[11px] font-bold px-2 py-1 flex items-center gap-1 cursor-pointer"
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copied ? 'COPIED' : 'COPY'}</span>
                </button>
                <button
                  type="button"
                  onClick={onLeaveRoom}
                  className="bg-[#c81414] text-white border-2 border-black p-1 cursor-pointer"
                  title="Leave room"
                >
                  <X size={13} strokeWidth={3} />
                </button>
              </div>
            ) : (
              <span className="font-mono text-[11px] font-bold uppercase bg-[#ffe100] text-[#111111] border-[2.5px] border-black px-2.5 py-1">
                2–8 PLAYERS
              </span>
            )}
          </div>
        </header>

        {!roomState && rejoinPrompt && (
          <div className="comic-panel halftone-yellow px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="font-comic text-xl leading-none block">
                ONGOING MATCH FOUND!
              </span>
              <span className="font-mono text-[11px] font-bold uppercase opacity-85">
                Room #{rejoinPrompt.roomId} is still in progress. Rejoin your seat?
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onRejoinMatch}
                className="comic-btn px-4 py-2 bg-[#00d26a] text-[#111111] font-comic text-lg uppercase leading-none"
              >
                REJOIN!
              </button>
              <button
                type="button"
                onClick={onDismissRejoin}
                className="comic-btn px-3 py-2 cs-surface cs-text font-mono text-[11px] font-bold uppercase leading-none"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {!roomState ? (
          /* LANDING: Comic Hero Entry */
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Hero Ticket */}
            <section className="md:col-span-5 comic-panel halftone-yellow p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between">
                <span className="bg-[#111111] text-[#ffe100] font-comic text-base px-2.5 py-0.5">
                  HERO TICKET
                </span>
                <span className="bg-[#c81414] text-white font-comic text-base px-2.5 py-0.5 border-2 border-black rotate-3">
                  READY!
                </span>
              </div>

              <div className="flex items-center gap-3 cs-surface border-[3px] border-black p-3 shadow-[4px_4px_0_#000]">
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  className="relative w-14 h-14 border-[3px] border-black flex items-center justify-center font-comic text-2xl text-white shrink-0 overflow-hidden group cursor-pointer"
                  style={{ background: profile.accentColor }}
                  title="Change shared VibePoly avatar"
                >
                  {profile.avatarDataUrl ? (
                    <img src={profile.avatarDataUrl} alt="" className="w-full h-full object-cover" />
                  ) : (
                    profile.name.slice(0, 2).toUpperCase()
                  )}
                  <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                    <Camera size={16} className="text-white" />
                  </span>
                </button>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleAvatarUpload(e.target.files?.[0])}
                />
                <div className="flex-1 min-w-0">
                  <span className="block font-mono text-[10px] font-bold uppercase cs-muted">
                    Shared VibePoly Alias
                  </span>
                  <input
                    type="text"
                    maxLength={20}
                    value={profile.name}
                    onChange={(e) => onUpdateProfile?.({ name: e.target.value })}
                    className="w-full bg-transparent border-0 border-b-[3px] cs-divider focus:border-[#c81414] focus:outline-none p-0 font-comic text-2xl cs-text"
                  />
                </div>
                <Edit3 size={16} className="shrink-0 cs-text" />
              </div>

              <div className="space-y-1.5">
                <p className="font-mono text-[10px] font-bold uppercase tracking-wide bg-[#111111]/10 px-2 py-1 border-l-[3px] border-[#c81414]">
                  Tap photo to upload · Tap name to edit
                </p>
                <p className="text-xs font-bold leading-snug">
                  Synced with VibePoly! Jump in with 2–8 friends or bots on the 3D comic tabletop.
                </p>
              </div>
            </section>

            {/* Create / Join Panel */}
            <section className="md:col-span-7 comic-panel cs-surface p-5 sm:p-6 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-center gap-2 py-2">
                {['#e81123', '#ffe100', '#00a651', '#0072ce'].map((hex, i) => (
                  <div
                    key={hex}
                    className="w-11 h-16 border-[3px] border-black shadow-[3px_3px_0_#000] flex items-center justify-center"
                    style={{ background: hex, transform: `rotate(${(i - 1.5) * 9}deg)` }}
                  >
                    <span className="w-6 h-9 -rotate-[18deg] rounded-[50%] bg-[#fffdf2] border-2 border-black block" />
                  </div>
                ))}
              </div>

              {joinError && (
                <div className="bg-[#ff2e2e] text-white font-bold text-xs px-3 py-2 border-[3px] border-black shadow-[3px_3px_0_#000]">
                  {joinError}
                </div>
              )}

              <button
                type="button"
                disabled={connectionStatus === 'connecting'}
                onClick={onCreateRoom}
                className="comic-btn w-full py-3.5 bg-[#ffe100] text-[#111111] font-comic text-3xl tracking-wider uppercase"
              >
                {connectionStatus === 'connecting' ? 'SHUFFLING...' : 'CREATE ROOM!'}
              </button>

              <div className="flex items-center gap-2 font-mono text-[10px] font-bold uppercase cs-muted">
                <div className="flex-1 h-[2.5px] bg-[var(--cs-divider)]" />
                <span>OR JOIN ISSUE #</span>
                <div className="flex-1 h-[2.5px] bg-[var(--cs-divider)]" />
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={joinCode}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(e) => setJoinCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && joinCode.trim()) onJoinRoom(joinCode.trim());
                  }}
                  placeholder="delta-4821 or paste invite link"
                  className="flex-1 px-3 py-2.5 cs-surface-alt border-[3px] border-black font-mono text-sm font-bold cs-text placeholder:opacity-45 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!joinCode.trim() || connectionStatus === 'connecting'}
                  onClick={() => onJoinRoom(joinCode.trim())}
                  className="comic-btn px-5 py-2.5 bg-[#00c2ff] text-[#111111] font-comic text-xl tracking-wider uppercase"
                >
                  JOIN!
                </button>
              </div>
            </section>
          </div>
        ) : (
          /* ACTIVE ROOM LOBBY */
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
            {/* LEFT: Hero Ticket + Seat Roster */}
            <section className="md:col-span-5 flex flex-col gap-3.5">
              <div className="comic-panel halftone-yellow p-3.5 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="bg-[#111111] text-[#ffe100] font-comic text-sm px-2 py-0.5">
                    HERO TICKET
                  </span>
                  {isHost && (
                    <span className="bg-[#c81414] text-white font-comic text-sm px-2.5 py-0.5 border-2 border-black rotate-3">
                      HOST!
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2.5 cs-surface border-[3px] border-black p-2 shadow-[3px_3px_0_#000]">
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    className="relative w-12 h-12 border-[2.5px] border-black flex items-center justify-center font-comic text-lg text-white shrink-0 overflow-hidden group cursor-pointer"
                    style={{ background: profile.accentColor }}
                    title="Upload avatar photo"
                  >
                    {profile.avatarDataUrl ? (
                      <img src={profile.avatarDataUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      profile.name.slice(0, 2).toUpperCase()
                    )}
                    <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                      <Camera size={14} className="text-white" />
                    </span>
                  </button>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void handleAvatarUpload(e.target.files?.[0])}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-mono text-[9px] font-bold uppercase cs-muted">
                      {roomState.players.length} / {roomState.rules.maxPlayers} SEATS · EDIT PROFILE
                    </div>
                    <input
                      type="text"
                      maxLength={20}
                      value={profile.name}
                      onChange={(e) => onUpdateProfile?.({ name: e.target.value })}
                      className="w-full bg-transparent border-0 border-b-2 cs-divider focus:border-[#c81414] focus:outline-none p-0 font-comic text-xl leading-tight cs-text"
                    />
                  </div>
                  <Edit3 size={14} className="shrink-0 cs-text opacity-70" />
                </div>

                {/* Big, prominent Invite Friends button */}
                <button
                  type="button"
                  onClick={handleCopy}
                  className={[
                    'comic-btn w-full py-2.5 px-3 flex items-center justify-center gap-2 font-comic text-xl tracking-wide uppercase leading-none',
                    copied ? 'bg-[#00d26a] text-[#111111]' : 'bg-[#00c2ff] text-[#111111]',
                  ].join(' ')}
                >
                  {copied ? <Check size={18} strokeWidth={3} /> : <Share2 size={18} strokeWidth={2.5} />}
                  <span>{copied ? 'INVITE LINK COPIED!' : `INVITE FRIENDS (#${roomState.roomId})`}</span>
                </button>
              </div>

              <div className="comic-panel cs-surface p-3.5 flex-1 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-comic text-xl tracking-wide">SEAT ROSTER</span>
                  {isHost && roomState.players.length < roomState.rules.maxPlayers && (
                    <button
                      type="button"
                      onClick={handleAddBot}
                      className="comic-btn px-2.5 py-1 bg-[#00c2ff] text-[#111111] font-mono text-[11px] font-bold flex items-center gap-1"
                    >
                      <Plus size={13} strokeWidth={3} /> ADD BOT
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-1.5 max-h-56 overflow-y-auto vp-scroll pr-1">
                  {roomState.players.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between px-2.5 py-1.5 cs-surface-alt border-[2.5px] border-black shadow-[2px_2px_0_#000]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <div
                          className="w-7 h-7 border-2 border-black flex items-center justify-center text-[10px] font-black text-white shrink-0 overflow-hidden"
                          style={{ background: p.accentColor }}
                        >
                          {p.isBot ? (
                            <Bot size={14} />
                          ) : p.avatarDataUrl ? (
                            <img src={p.avatarDataUrl} alt="" className="w-full h-full object-cover" />
                          ) : (
                            p.name.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <span className="text-xs font-extrabold truncate">{p.name}</span>
                        {p.isBot && (
                          <span className="text-[9px] font-mono font-bold px-1 bg-[#111111] text-[#ffe100]">
                            BOT
                          </span>
                        )}
                        {p.isHost && <Crown size={13} className="text-[#ffe100] drop-shadow-[1px_1px_0_#000] shrink-0" />}
                      </div>

                      {isHost && p.isBot && (
                        <button
                          type="button"
                          onClick={() => onAction({ type: 'LEAVE_LOBBY', playerId: p.id })}
                          className="p-1 text-[#ff2e2e] hover:bg-[#ff2e2e]/20 cursor-pointer"
                          title="Remove bot"
                        >
                          <Trash2 size={13} strokeWidth={2.5} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* RIGHT: House Rules + Big Deal CTA */}
            <section className="md:col-span-7 comic-panel cs-surface p-4 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2 border-b-[3px] cs-divider pb-2">
                <span className="font-comic text-2xl tracking-wide">HOUSE RULES</span>
                {isHost && (
                  <button
                    type="button"
                    onClick={applyOfficialPreset}
                    className="comic-btn px-2.5 py-1 bg-[#ffe100] text-[#111111] font-mono text-[10px] font-bold uppercase"
                  >
                    Strict Official
                  </button>
                )}
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2 p-2 cs-surface-alt border-2 border-black">
                  <span className="font-bold">Allow stacking (+2 / +4)</span>
                  <ToggleSwitch
                    checked={roomState.rules.allowStacking}
                    disabled={!isHost}
                    onChange={(v) => updateRule('allowStacking', v)}
                  />
                </div>
                {roomState.rules.allowStacking && (
                  <div className="flex items-center justify-between gap-2 p-2 cs-surface-alt border-2 border-black">
                    <div>
                      <span className="font-bold block">Matching stacks only</span>
                      <span className="text-[10px] font-mono cs-muted">
                        +2 only on +2 · +4 only on +4
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={roomState.rules.strictMatchingStacks ?? true}
                      disabled={!isHost}
                      onChange={(v) => updateRule('strictMatchingStacks', v)}
                    />
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 p-2 cs-surface-alt border-2 border-black">
                  <span className="font-bold">Draw until playable</span>
                  <ToggleSwitch
                    checked={roomState.rules.drawUntilPlayable}
                    disabled={!isHost}
                    onChange={(v) => updateRule('drawUntilPlayable', v)}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 p-2 cs-surface-alt border-2 border-black">
                  <div>
                    <span className="font-bold block">Wild +4 Challenge rule</span>
                    <span className="text-[10px] font-mono cs-muted">
                      Off = auto-deals +4 if no counter
                    </span>
                  </div>
                  <ToggleSwitch
                    checked={roomState.rules.allowWild4Challenge}
                    disabled={!isHost}
                    onChange={(v) => updateRule('allowWild4Challenge', v)}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 p-2 cs-surface-alt border-2 border-black">
                  <span className="font-bold">UNO Call &amp; +2 penalty</span>
                  <ToggleSwitch
                    checked={roomState.rules.unoCallEnabled}
                    disabled={!isHost}
                    onChange={(v) => updateRule('unoCallEnabled', v)}
                  />
                </div>
                {roomState.rules.unoCallEnabled && (
                  <div className="flex items-center justify-between gap-2 p-2 cs-surface-alt border-2 border-black">
                    <div>
                      <span className="font-bold block">Auto UNO catch (2s grace)</span>
                      <span className="text-[10px] font-mono cs-muted">
                        Off = manual Catch! button
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={roomState.rules.autoUnoCatch ?? true}
                      disabled={!isHost}
                      onChange={(v) => updateRule('autoUnoCatch', v)}
                    />
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 p-2 cs-surface-alt border-2 border-black">
                  <span className="font-bold">No power card finish (+2 penalty)</span>
                  <ToggleSwitch
                    checked={roomState.rules.disallowPowerCardFinish}
                    disabled={!isHost}
                    onChange={(v) => updateRule('disallowPowerCardFinish', v)}
                  />
                </div>

                {/* Power Card Frequency Comic Slider (even 5-stop scale, 1× dead center!) */}
                <div className="p-2.5 halftone-yellow border-[2.5px] border-black space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-xs uppercase">Power Card Frequency</span>
                    <span className="font-mono font-bold text-xs bg-[#111111] text-[#ffe100] px-2 py-0.5 tabular-nums">
                      {POWER_FREQ_STOPS[freqIdx]}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={POWER_FREQ_STOPS.length - 1}
                    step={1}
                    disabled={!isHost}
                    value={freqIdx}
                    onChange={(e) =>
                      updateRule('powerCardFrequency', POWER_FREQ_STOPS[Number(e.target.value)] ?? 1)
                    }
                    className="comic-slider w-full disabled:opacity-50"
                    style={{ '--slider-pct': `${(freqIdx / (POWER_FREQ_STOPS.length - 1)) * 100}%` } as React.CSSProperties}
                  />
                  <div className="grid grid-cols-5 font-mono text-[9px] font-bold uppercase text-center">
                    {POWER_FREQ_STOPS.map((stop, idx) => (
                      <button
                        key={stop}
                        type="button"
                        disabled={!isHost}
                        onClick={() => updateRule('powerCardFrequency', stop)}
                        className={[
                          'cursor-pointer disabled:cursor-not-allowed transition-transform active:scale-95',
                          idx === freqIdx ? 'underline decoration-2 underline-offset-2 font-black' : 'opacity-70',
                        ].join(' ')}
                      >
                        {stop}×
                      </button>
                    ))}
                  </div>
                </div>

                {/* Win mode & Timer segmented pills */}
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <div className="space-y-1">
                    <span className="font-mono text-[10px] font-bold uppercase">Win Mode</span>
                    <div className="grid grid-cols-2 gap-1">
                      {([0, 500] as const).map((val) => (
                        <button
                          key={val}
                          type="button"
                          disabled={!isHost}
                          onClick={() => updateRule('scoreTarget', val)}
                          className={[
                            'py-1.5 border-[2.5px] border-black font-mono text-[11px] font-bold cursor-pointer',
                            roomState.rules.scoreTarget === val
                              ? 'bg-[#ffe100] text-[#111111]'
                              : 'cs-surface-alt cs-text',
                          ].join(' ')}
                        >
                          {val === 0 ? 'Quick' : '500 pts'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <span className="font-mono text-[10px] font-bold uppercase">Turn Timer</span>
                    <div className="grid grid-cols-4 gap-1">
                      {([0, 15, 30, 60] as const).map((val) => (
                        <button
                          key={val}
                          type="button"
                          disabled={!isHost}
                          onClick={() => updateRule('turnTimerSec', val)}
                          className={[
                            'py-1.5 border-[2.5px] border-black font-mono text-[10px] font-bold cursor-pointer',
                            roomState.rules.turnTimerSec === val
                              ? 'bg-[#ffe100] text-[#111111]'
                              : 'cs-surface-alt cs-text',
                          ].join(' ')}
                        >
                          {val === 0 ? 'Off' : `${val}s`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {isHost ? (
                <button
                  type="button"
                  disabled={roomState.players.length < 2}
                  onClick={() => onAction({ type: 'START_GAME', playerId: profile.id })}
                  className="comic-btn w-full py-3 bg-[#ff2e2e] text-[#ffe100] font-comic text-3xl tracking-wider uppercase"
                >
                  {roomState.players.length < 2 ? 'ADD 1+ PLAYER OR BOT!' : 'DEAL CARDS!'}
                </button>
              ) : (
                <div className="text-center font-mono text-xs font-bold uppercase py-2 bg-[#ffe100] text-[#111111] border-[2.5px] border-black">
                  Waiting for host to deal...
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
