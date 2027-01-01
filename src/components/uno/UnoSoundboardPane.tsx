import React, { useEffect, useState } from 'react';
import { Play, Volume2, VolumeX, X } from 'lucide-react';
import {
  DEFAULT_MATCH_EVENT_SOUNDS,
  EVENT_SOUND_SLOT_META,
  SOUNDBOARD_CLIPS,
  SOUNDBOARD_COOLDOWN_MS,
  type EventSoundSlot,
  type MatchEventSounds,
} from '../../game/soundboardData';

interface UnoSoundboardPaneProps {
  open: boolean;
  onClose: () => void;
  cooldownUntil: number;
  eventMemeEnabled: boolean;
  onToggleEventMemes: () => void;
  matchEventSounds?: MatchEventSounds;
  onSetEventSound: (slot: EventSoundSlot, soundId: string) => void;
  onPlaySound: (soundId: string) => void;
  onPreviewSound: (soundId: string) => void;
}

export const UnoSoundboardPane: React.FC<UnoSoundboardPaneProps> = ({
  open,
  onClose,
  cooldownUntil,
  eventMemeEnabled,
  onToggleEventMemes,
  matchEventSounds,
  onSetEventSound,
  onPlaySound,
  onPreviewSound,
}) => {
  const [now, setNow] = useState(() => Date.now());
  const [tab, setTab] = useState<'clips' | 'events'>('clips');

  // Self-contained cooldown timer (fixes the bug where cooldown froze when turn timer was off!)
  useEffect(() => {
    if (!open || cooldownUntil <= Date.now()) return;
    setNow(Date.now());
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= cooldownUntil) window.clearInterval(id);
    }, 100);
    return () => window.clearInterval(id);
  }, [open, cooldownUntil]);

  if (!open) return null;

  const remainingMs = Math.max(0, cooldownUntil - now);
  const onCooldown = remainingMs > 0;
  const cooldownPct = Math.min(100, (remainingMs / SOUNDBOARD_COOLDOWN_MS) * 100);
  const resolved: MatchEventSounds = {
    ...DEFAULT_MATCH_EVENT_SOUNDS,
    ...(matchEventSounds ?? {}),
  };

  return (
    <div className="fixed right-3 top-14 [@media(max-height:520px)]:top-2 [@media(max-height:520px)]:bottom-2 z-40 w-[330px] max-w-[92vw] flex flex-col vp-modal-in">
      <div className="rounded-2xl bg-[#181c24]/95 border border-white/15 shadow-2xl overflow-hidden backdrop-blur-md flex flex-col max-h-full">
        {/* Header */}
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/10">
          <div className="flex items-center gap-2">
            <Volume2 size={15} className="text-amber-300" />
            <span className="text-xs font-bold text-white">Soundboard</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleEventMemes}
              className={[
                'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border transition',
                eventMemeEnabled
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                  : 'bg-white/5 border-white/15 text-slate-400',
              ].join(' ')}
              title="Toggle automatic meme sounds on power cards & catches"
            >
              {eventMemeEnabled ? <Volume2 size={11} /> : <VolumeX size={11} />}
              {eventMemeEnabled ? 'Auto ON' : 'Auto OFF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-slate-400 hover:text-white transition"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Live cooldown progress bar */}
        <div className="h-1 w-full bg-white/5 overflow-hidden">
          <div
            className="h-full bg-amber-400 transition-[width] duration-100 ease-linear"
            style={{ width: `${cooldownPct}%` }}
          />
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-2 p-1.5 gap-1 border-b border-white/10 bg-black/20">
          <button
            type="button"
            onClick={() => setTab('clips')}
            className={[
              'py-1 rounded-lg text-[11px] font-bold transition',
              tab === 'clips'
                ? 'bg-amber-400 text-slate-950'
                : 'text-slate-300 hover:bg-white/5',
            ].join(' ')}
          >
            Meme Clips
          </button>
          <button
            type="button"
            onClick={() => setTab('events')}
            className={[
              'py-1 rounded-lg text-[11px] font-bold transition',
              tab === 'events'
                ? 'bg-amber-400 text-slate-950'
                : 'text-slate-300 hover:bg-white/5',
            ].join(' ')}
          >
            Power Card SFX
          </button>
        </div>

        <div className="p-2.5 max-h-80 overflow-y-auto vp-scroll">
          {tab === 'clips' ? (
            <>
              {onCooldown && (
                <div className="mb-2 text-center text-[10px] font-semibold text-amber-300 tabular-nums">
                  Cooldown: {(remainingMs / 1000).toFixed(1)}s
                </div>
              )}
              <div className="grid grid-cols-2 gap-1.5">
                {SOUNDBOARD_CLIPS.map((clip) => (
                  <button
                    key={clip.id}
                    type="button"
                    disabled={onCooldown}
                    onClick={() => onPlaySound(clip.id)}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed border border-white/10 text-[11px] font-medium text-slate-100 text-left truncate transition active:scale-95"
                  >
                    <span className="shrink-0">{clip.emoji}</span>
                    <span className="truncate">{clip.shortLabel}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <p className="text-[10px] text-slate-400 px-0.5">
                Choose meme sounds for power cards &amp; counters. Stacking +2/+4 increases volume, pitch &amp; bass!
              </p>
              {EVENT_SOUND_SLOT_META.map(({ slot, title, hint }) => (
                <div
                  key={slot}
                  className="rounded-xl bg-white/5 border border-white/10 px-2.5 py-2 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold text-white leading-tight">{title}</div>
                      <div className="text-[10px] text-slate-400">{hint}</div>
                    </div>
                    <button
                      type="button"
                      disabled={resolved[slot] === 'none'}
                      onClick={() => onPreviewSound(resolved[slot])}
                      className="p-1.5 rounded-lg bg-white/8 hover:bg-amber-400/25 disabled:opacity-35 text-amber-300 transition shrink-0"
                      title="Preview locally"
                    >
                      <Play size={11} fill="currentColor" />
                    </button>
                  </div>
                  <select
                    value={resolved[slot]}
                    onChange={(e) => onSetEventSound(slot, e.target.value)}
                    className="w-full rounded-lg bg-[#11151d] border border-white/15 px-2 py-1 text-[11px] text-slate-100 focus:outline-none focus:border-amber-300/60"
                  >
                    <option value="none">None (default synth only)</option>
                    {SOUNDBOARD_CLIPS.map((clip) => (
                      <option key={clip.id} value={clip.id}>
                        {clip.emoji} {clip.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
