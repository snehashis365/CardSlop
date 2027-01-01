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

  useEffect(() => {
    if (!open) return;
    const initialNow = Date.now();
    setNow(initialNow);
    if (cooldownUntil <= initialNow) return;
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
    <div className="fixed right-3 top-14 [@media(max-height:520px)]:top-2 [@media(max-height:520px)]:bottom-2 z-40 w-[336px] max-w-[92vw] flex flex-col vp-modal-in cs-text">
      <div className="comic-panel cs-surface overflow-hidden flex flex-col max-h-full">
        {/* Header */}
        <div className="flex items-center justify-between px-3 py-2 halftone-yellow border-b-[3px] border-black">
          <div className="flex items-center gap-1.5">
            <Volume2 size={16} strokeWidth={2.5} />
            <span className="font-comic text-xl leading-none">SOUNDBOARD</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleEventMemes}
              className={[
                'inline-flex items-center gap-1 px-2 py-0.5 border-2 border-black font-mono text-[10px] font-bold uppercase cursor-pointer',
                eventMemeEnabled ? 'bg-[#00d26a] text-[#111111]' : 'cs-surface cs-text',
              ].join(' ')}
            >
              {eventMemeEnabled ? <Volume2 size={11} /> : <VolumeX size={11} />}
              {eventMemeEnabled ? 'AUTO ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 bg-[#111111] text-[#ffe100] cursor-pointer"
            >
              <X size={14} strokeWidth={3} />
            </button>
          </div>
        </div>

        {/* Cooldown bar */}
        <div className="h-2 w-full bg-[var(--cs-slider-track)] border-b-[2.5px] border-black overflow-hidden">
          <div
            className="h-full bg-[#ff2e2e] transition-[width] duration-100 ease-linear"
            style={{ width: `${cooldownPct}%` }}
          />
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-2 p-2 gap-1.5 border-b-[3px] border-black cs-surface-alt">
          <button
            type="button"
            onClick={() => setTab('clips')}
            className={[
              'comic-btn py-1 font-comic text-lg leading-none',
              tab === 'clips' ? 'bg-[#ffe100] text-[#111111]' : 'cs-surface cs-text',
            ].join(' ')}
          >
            MEME CLIPS
          </button>
          <button
            type="button"
            onClick={() => setTab('events')}
            className={[
              'comic-btn py-1 font-comic text-lg leading-none',
              tab === 'events' ? 'bg-[#00c2ff] text-[#111111]' : 'cs-surface cs-text',
            ].join(' ')}
          >
            POWER SFX
          </button>
        </div>

        <div className="p-2.5 max-h-80 overflow-y-auto vp-scroll">
          {tab === 'clips' ? (
            <>
              {onCooldown && (
                <div className="mb-2 text-center font-mono text-[10px] font-bold uppercase bg-[#ff2e2e] text-white border-2 border-black py-0.5 tabular-nums">
                  Cooldown: {(remainingMs / 1000).toFixed(1)}s
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                {SOUNDBOARD_CLIPS.map((clip) => (
                  <button
                    key={clip.id}
                    type="button"
                    disabled={onCooldown}
                    onClick={() => onPlaySound(clip.id)}
                    className="comic-btn flex items-center gap-1.5 px-2 py-2 cs-surface-alt hover:bg-[#ffe100] hover:text-[#111111] text-[11px] font-extrabold cs-text text-left truncate"
                  >
                    <span className="shrink-0">{clip.emoji}</span>
                    <span className="truncate">{clip.shortLabel}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <p className="font-mono text-[10px] font-bold leading-snug bg-[#ffe100] text-[#111111] border-2 border-black px-2 py-1">
                Stacking +2/+4 pumps volume, pitch &amp; bass!
              </p>
              {EVENT_SOUND_SLOT_META.map(({ slot, title, hint }) => (
                <div
                  key={slot}
                  className="cs-surface-alt border-[2.5px] border-black shadow-[2px_2px_0_#000] px-2.5 py-2 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-extrabold leading-tight">{title}</div>
                      <div className="font-mono text-[9px] cs-muted">{hint}</div>
                    </div>
                    <button
                      type="button"
                      disabled={resolved[slot] === 'none'}
                      onClick={() => onPreviewSound(resolved[slot])}
                      className="comic-btn p-1.5 bg-[#ffe100] text-[#111111] shrink-0"
                      title="Preview locally"
                    >
                      <Play size={11} fill="currentColor" />
                    </button>
                  </div>
                  <select
                    value={resolved[slot]}
                    onChange={(e) => onSetEventSound(slot, e.target.value)}
                    className="w-full cs-surface border-2 border-black px-2 py-1 font-mono text-[10px] font-bold cs-text"
                  >
                    <option value="none">None (synth only)</option>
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
