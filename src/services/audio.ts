import { getSoundboardClip } from '../game/soundboardData';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private bufferCache = new Map<string, AudioBuffer>();
  private loadingBuffers = new Map<string, Promise<AudioBuffer | null>>();

  setMuted(muted: boolean) {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType = 'sine',
    vol = 0.06,
    endFreq?: number,
    delay = 0
  ) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private async loadBuffer(soundId: string, url: string): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(soundId);
    if (cached) return cached;
    const inflight = this.loadingBuffers.get(soundId);
    if (inflight) return inflight;
    const promise = (async () => {
      try {
        const ctx = this.ensureContext();
        if (!ctx) return null;
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr);
        this.bufferCache.set(soundId, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.loadingBuffers.delete(soundId);
      }
    })();
    this.loadingBuffers.set(soundId, promise);
    return promise;
  }

  playSoundboardClip(
    soundId: string,
    opts?: { volume?: number; playbackRate?: number }
  ) {
    if (this.muted || typeof window === 'undefined' || soundId === 'none') return;
    const clip = getSoundboardClip(soundId);
    if (!clip) return;
    const volume = Math.min(1, Math.max(0.1, opts?.volume ?? 0.72));
    const playbackRate = Math.min(1.35, Math.max(0.75, opts?.playbackRate ?? 1.0));
    const resolvedUrl = new URL(clip.file, document.baseURI).href;
    const ctx = this.ensureContext();
    if (ctx) {
      const cached = this.bufferCache.get(soundId);
      if (cached) {
        const src = ctx.createBufferSource();
        src.buffer = cached;
        src.playbackRate.value = playbackRate;
        const gain = ctx.createGain();
        gain.gain.value = volume;
        src.connect(gain);
        gain.connect(ctx.destination);
        src.start();
        return;
      }
      void this.loadBuffer(soundId, resolvedUrl).then((buf) => {
        if (this.muted || !buf || !this.ctx) return;
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = playbackRate;
        const gain = this.ctx.createGain();
        gain.gain.value = volume;
        src.connect(gain);
        gain.connect(this.ctx.destination);
        src.start();
      });
      return;
    }
    try {
      const audio = new Audio(resolvedUrl);
      audio.volume = volume;
      audio.playbackRate = playbackRate;
      void audio.play().catch(() => {});
    } catch {
      // ignore
    }
  }

  playStackBoom(stackAmount: number) {
    const level = Math.min(4, Math.max(1, Math.floor(stackAmount / 2)));
    const vol = Math.min(0.11, 0.045 + level * 0.016);
    this.tone(110 + level * 10, 0.14 + level * 0.04, 'sine', vol, 42);
    if (stackAmount >= 6) {
      this.tone(190, 0.18, 'sawtooth', 0.04, 65, 0.04);
    }
  }

  playBuy() {
    this.tone(523, 0.09, 'triangle', 0.065);
    this.tone(659, 0.09, 'triangle', 0.065, undefined, 0.07);
    this.tone(784, 0.18, 'triangle', 0.075, undefined, 0.14);
  }

  playVictory() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, idx) => this.tone(n, 0.28, 'triangle', 0.075, undefined, idx * 0.12));
  }

  playCardSnap() {
    this.tone(360, 0.055, 'triangle', 0.06, 620);
    this.tone(680, 0.04, 'sine', 0.03, 540, 0.025);
  }

  playCardDraw() {
    this.tone(290, 0.065, 'sine', 0.04, 410);
  }

  playCardSkip() {
    this.tone(520, 0.08, 'triangle', 0.06, 260);
    this.tone(260, 0.1, 'sawtooth', 0.035, 190, 0.07);
  }

  playCardReverse() {
    this.tone(340, 0.08, 'triangle', 0.055, 680);
    this.tone(680, 0.09, 'triangle', 0.055, 340, 0.075);
  }

  playWildChime() {
    this.tone(440, 0.1, 'sine', 0.055);
    this.tone(554, 0.1, 'sine', 0.055, undefined, 0.055);
    this.tone(659, 0.12, 'sine', 0.06, undefined, 0.11);
    this.tone(880, 0.2, 'triangle', 0.06, undefined, 0.17);
  }

  playCardPenalty() {
    this.tone(260, 0.1, 'sawtooth', 0.05, 180);
    this.tone(190, 0.14, 'sawtooth', 0.055, 120, 0.09);
  }

  playUnoShout() {
    this.tone(659, 0.08, 'triangle', 0.075);
    this.tone(880, 0.14, 'triangle', 0.08, undefined, 0.07);
    this.tone(1174, 0.22, 'triangle', 0.07, undefined, 0.14);
  }

  playUnoCatch() {
    this.tone(740, 0.07, 'square', 0.045, 980);
    this.tone(520, 0.12, 'sawtooth', 0.05, 320, 0.08);
  }
}

export const soundEngine = new SoundEngine();
