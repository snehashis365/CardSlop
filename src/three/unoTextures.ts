import * as THREE from 'three';
import type { UnoCard, UnoColor } from '../uno/types';

// Ultra-vibrant official UNO cardstock pigments (unlit MeshBasicMaterial renders exact RGB)
export const UNO_3D_COLOR_HEX: Record<UnoColor, string> = {
  red: '#e81123',
  yellow: '#ffcb05',
  green: '#00a651',
  blue: '#0072ce',
};

export const UNO_3D_COLOR_DEEP: Record<UnoColor, string> = {
  red: '#c20a19',
  yellow: '#e6a800',
  green: '#00823f',
  blue: '#00529b',
};

const CARD_W = 256;
const CARD_H = 384;
const CARD_TEX_SCALE = 2; // 512x768 razor-sharp card textures on HiDPI phones & desktops

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawSkipSymbol(ctx: CanvasRenderingContext2D, r: number, color: string): void {
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.lineWidth = r * 0.3;
  ctx.beginPath();
  ctx.arc(4, 7, r * 0.72, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = r * 0.28;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  const d = r * 0.51;
  ctx.moveTo(-d, d);
  ctx.lineTo(d, -d);
  ctx.stroke();
}

function drawReverseSymbol(ctx: CanvasRenderingContext2D, r: number, color: string): void {
  const drawArrows = (ox: number, oy: number, col: string) => {
    ctx.fillStyle = col;
    ctx.strokeStyle = col;
    ctx.lineWidth = r * 0.17;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.moveTo(-r * 0.58 + ox, -r * 0.24 + oy);
    ctx.lineTo(r * 0.3 + ox, -r * 0.24 + oy);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(r * 0.14 + ox, -r * 0.54 + oy);
    ctx.lineTo(r * 0.62 + ox, -r * 0.24 + oy);
    ctx.lineTo(r * 0.14 + ox, r * 0.06 + oy);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(r * 0.58 + ox, r * 0.24 + oy);
    ctx.lineTo(-r * 0.3 + ox, r * 0.24 + oy);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.14 + ox, r * 0.54 + oy);
    ctx.lineTo(-r * 0.62 + ox, r * 0.24 + oy);
    ctx.lineTo(-r * 0.14 + ox, -r * 0.06 + oy);
    ctx.closePath();
    ctx.fill();
  };

  drawArrows(4, 7, 'rgba(0,0,0,0.18)');
  drawArrows(0, 0, color);
}

function getCornerLabel(card: UnoCard): string {
  if (card.kind === 'number') return String(card.value ?? 0);
  if (card.kind === 'skip') return '⊘';
  if (card.kind === 'reverse') return '⇄';
  if (card.kind === 'draw2') return '+2';
  if (card.kind === 'wild') return 'W';
  return '+4';
}

function getCardKey(card: UnoCard): string {
  return card.kind === 'number' ? `n-${card.color}-${card.value ?? 0}` : `${card.color}-${card.kind}`;
}

let maxGlobalAnisotropy = 8;

function configureColorTex(canvas: HTMLCanvasElement, anisotropy = 8): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(maxGlobalAnisotropy, anisotropy);
  return tex;
}

export class UnoTextureCache {
  private faceCache = new Map<string, THREE.CanvasTexture>();
  private backTex: THREE.CanvasTexture | null = null;
  private feltTex: THREE.CanvasTexture | null = null;
  private woodTex: THREE.CanvasTexture | null = null;
  private roomBackdropTex: THREE.CanvasTexture | null = null;
  private sunburstLightTex: THREE.CanvasTexture | null = null;
  private sunburstDarkTex: THREE.CanvasTexture | null = null;
  private arrowCwTex: THREE.CanvasTexture | null = null;
  private arrowCcwTex: THREE.CanvasTexture | null = null;
  private skipBurstTex: THREE.CanvasTexture | null = null;
  private vfxBadgeCache = new Map<string, THREE.CanvasTexture>();
  private avatarImages = new Map<string, HTMLImageElement | 'loading' | 'error'>();
  private nameplates = new Map<string, THREE.CanvasTexture>();
  private onAvatarLoaded?: () => void;

  setMaxAnisotropy(value: number): void {
    maxGlobalAnisotropy = Math.max(1, value);
  }

  setAvatarLoadCallback(cb: () => void): void {
    this.onAvatarLoaded = cb;
  }

  getCardFace(card: UnoCard): THREE.CanvasTexture {
    const key = getCardKey(card);
    const existing = this.faceCache.get(key);
    if (existing) return existing;

    const canvas = document.createElement('canvas');
    canvas.width = CARD_W * CARD_TEX_SCALE;
    canvas.height = CARD_H * CARD_TEX_SCALE;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(CARD_TEX_SCALE, CARD_TEX_SCALE);

    // Transparent canvas so rounded corners are crisp with ZERO rectangular bleed
    ctx.clearRect(0, 0, CARD_W, CARD_H);

    // Crisp white outer border with bold comic ink outline (zero rectangular bleed)
    drawRoundedRect(ctx, 4, 4, CARD_W - 8, CARD_H - 8, 30);
    ctx.fillStyle = '#fffdf2';
    ctx.fill();

    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 8;
    ctx.stroke();

    // Inner richly saturated panel
    const pad = 18;
    const isWild = card.color === 'wild';
    const bgHex = isWild ? '#14171f' : UNO_3D_COLOR_HEX[card.color as UnoColor];
    const deepHex = isWild ? '#08090d' : UNO_3D_COLOR_DEEP[card.color as UnoColor];

    ctx.save();
    drawRoundedRect(ctx, pad, pad, CARD_W - pad * 2, CARD_H - pad * 2, 18);
    ctx.clip();

    const grad = ctx.createRadialGradient(
      CARD_W * 0.42,
      CARD_H * 0.34,
      10,
      CARD_W * 0.5,
      CARD_H * 0.52,
      CARD_H * 0.65
    );
    grad.addColorStop(0, bgHex);
    grad.addColorStop(1, deepHex);
    ctx.fillStyle = grad;
    ctx.fillRect(pad, pad, CARD_W - pad * 2, CARD_H - pad * 2);

    // Subtle Ben-Day comic halftone dots along lower half
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    for (let hy = CARD_H * 0.55; hy < CARD_H - pad; hy += 18) {
      for (let hx = pad; hx < CARD_W - pad; hx += 18) {
        ctx.beginPath();
        ctx.arc(hx + ((Math.floor(hy / 18) % 2) * 9), hy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.fillStyle = 'rgba(255,255,255,0.11)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(CARD_W * 0.8, 0);
    ctx.lineTo(CARD_W * 0.2, CARD_H * 0.65);
    ctx.lineTo(0, CARD_H * 0.45);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.translate(CARD_W / 2, CARD_H / 2);
    ctx.rotate(-0.36);

    if (isWild) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 94, 138, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      ctx.save();
      ctx.beginPath();
      ctx.ellipse(0, 0, 85, 129, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = UNO_3D_COLOR_HEX.red;
      ctx.fillRect(-105, -145, 105, 145);
      ctx.fillStyle = UNO_3D_COLOR_HEX.blue;
      ctx.fillRect(0, -145, 105, 145);
      ctx.fillStyle = UNO_3D_COLOR_HEX.yellow;
      ctx.fillRect(-105, 0, 105, 145);
      ctx.fillStyle = UNO_3D_COLOR_HEX.green;
      ctx.fillRect(0, 0, 105, 145);
      ctx.restore();

      if (card.kind === 'wild4') {
        ctx.rotate(0.36);
        ctx.font = '900 108px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 12;
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.strokeText('+4', 0, 5);
        ctx.fillStyle = '#ffffff';
        ctx.fillText('+4', 0, 5);
      }
    } else {
      ctx.beginPath();
      ctx.ellipse(0, 0, 92, 136, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.14)';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.rotate(0.36);
      const glyphColor = card.color === 'yellow' ? '#d99a00' : bgHex;
      if (card.kind === 'number') {
        ctx.font = '900 148px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 6;
        ctx.strokeStyle = 'rgba(0,0,0,0.16)';
        ctx.strokeText(String(card.value ?? 0), 4, 8);
        ctx.fillStyle = glyphColor;
        ctx.fillText(String(card.value ?? 0), 0, 4);
      } else if (card.kind === 'skip') {
        drawSkipSymbol(ctx, 64, glyphColor);
      } else if (card.kind === 'reverse') {
        drawReverseSymbol(ctx, 62, glyphColor);
      } else if (card.kind === 'draw2') {
        ctx.font = '900 112px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 5;
        ctx.strokeStyle = 'rgba(0,0,0,0.18)';
        ctx.strokeText('+2', 4, 7);
        ctx.fillStyle = glyphColor;
        ctx.fillText('+2', 0, 2);
      }
    }
    ctx.restore();

    const corner = getCornerLabel(card);
    const drawCorner = () => {
      ctx.font = '900 42px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(0,0,0,0.52)';
      ctx.strokeText(corner, 26, 24);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(corner, 26, 24);
    };
    drawCorner();
    ctx.save();
    ctx.translate(CARD_W, CARD_H);
    ctx.rotate(Math.PI);
    drawCorner();
    ctx.restore();

    ctx.restore();

    const tex = configureColorTex(canvas, 16);
    this.faceCache.set(key, tex);
    return tex;
  }

  getCardBack(): THREE.CanvasTexture {
    if (this.backTex) return this.backTex;

    const canvas = document.createElement('canvas');
    canvas.width = CARD_W * CARD_TEX_SCALE;
    canvas.height = CARD_H * CARD_TEX_SCALE;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(CARD_TEX_SCALE, CARD_TEX_SCALE);

    ctx.clearRect(0, 0, CARD_W, CARD_H);

    drawRoundedRect(ctx, 4, 4, CARD_W - 8, CARD_H - 8, 30);
    ctx.fillStyle = '#fffdf2';
    ctx.fill();

    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 8;
    ctx.stroke();

    const pad = 18;
    ctx.save();
    drawRoundedRect(ctx, pad, pad, CARD_W - pad * 2, CARD_H - pad * 2, 18);
    ctx.clip();
    const bgGrad = ctx.createRadialGradient(
      CARD_W / 2,
      CARD_H / 2,
      15,
      CARD_W / 2,
      CARD_H / 2,
      CARD_H * 0.65
    );
    bgGrad.addColorStop(0, '#2b2038');
    bgGrad.addColorStop(1, '#110d17');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(pad, pad, CARD_W - pad * 2, CARD_H - pad * 2);

    // Comic halftone dots on card back
    ctx.fillStyle = 'rgba(255, 225, 0, 0.14)';
    for (let hy = pad; hy < CARD_H - pad; hy += 20) {
      for (let hx = pad; hx < CARD_W - pad; hx += 20) {
        ctx.beginPath();
        ctx.arc(hx + ((Math.floor(hy / 20) % 2) * 10), hy, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    ctx.save();
    ctx.translate(CARD_W / 2, CARD_H / 2);
    ctx.rotate(-0.36);
    ctx.beginPath();
    ctx.ellipse(0, 0, 94, 138, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#c81414';
    ctx.fill();
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = '#ffe100';
    ctx.lineWidth = 6;
    ctx.stroke();

    ctx.rotate(0.2);
    ctx.font = 'italic 900 88px "Bangers", "Archivo", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 14;
    ctx.strokeStyle = '#111111';
    ctx.strokeText('UNO', 5, 7);
    ctx.fillStyle = '#ffe100';
    ctx.fillText('UNO', 0, 2);
    ctx.restore();

    this.backTex = configureColorTex(canvas, 8);
    return this.backTex;
  }

  getTableFelt(): THREE.CanvasTexture {
    if (this.feltTex) return this.feltTex;

    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createRadialGradient(size / 2, size / 2, 40, size / 2, size / 2, size / 2);
    grad.addColorStop(0, '#247380');
    grad.addColorStop(0.45, '#174f5e');
    grad.addColorStop(0.82, '#102e40');
    grad.addColorStop(1, '#0a1c28');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Subtle comic halftone Ben-Day dot pattern across felt
    ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
    const step = 28;
    for (let y = 0; y < size; y += step) {
      for (let x = 0; x < size; x += step) {
        const dx = x - size / 2;
        const dy = y - size / 2;
        const dist = Math.hypot(dx, dy) / (size / 2);
        const dotR = 1.6 + dist * 2.2;
        ctx.beginPath();
        ctx.arc(x + ((Math.floor(y / step) % 2) * step) / 2, y, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Crisp comic ink + yellow outer & inner ring trim
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.45, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 225, 0, 0.55)';
    ctx.lineWidth = 4;
    ctx.setLineDash([20, 14]);
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.45, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = 'rgba(17, 17, 17, 0.45)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.29, 0, Math.PI * 2);
    ctx.stroke();

    for (let i = 0; i < 9000; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const alpha = Math.random() * 0.045;
      ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
      ctx.fillRect(x, y, 2, 2);
    }

    this.feltTex = configureColorTex(canvas, 8);
    return this.feltTex;
  }

  getWalnutWood(): THREE.CanvasTexture {
    if (this.woodTex) return this.woodTex;

    const w = 512;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#5a351e';
    ctx.fillRect(0, 0, w, h);

    for (let i = 0; i < 160; i++) {
      const y = (i / 160) * h;
      const shade = i % 3 === 0 ? 'rgba(32,16,8,0.36)' : 'rgba(130,82,46,0.22)';
      ctx.strokeStyle = shade;
      ctx.lineWidth = 1 + Math.random() * 2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= w; x += 32) {
        ctx.lineTo(x, y + Math.sin(x * 0.02 + i * 0.4) * 3.5);
      }
      ctx.stroke();
    }

    const tex = configureColorTex(canvas, 4);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 1);
    this.woodTex = tex;
    return tex;
  }

  getRoomBackdrop(): THREE.CanvasTexture {
    if (this.roomBackdropTex) return this.roomBackdropTex;

    const w = 512;
    const h = 512;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#1e2c4a');
    grad.addColorStop(0.36, '#2b3358');
    grad.addColorStop(0.54, '#5a374c');
    grad.addColorStop(0.7, '#302537');
    grad.addColorStop(1, '#12131a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const glows = [
      { x: 90, y: 262, r: 95, c: 'rgba(255, 198, 112, 0.28)' },
      { x: 256, y: 240, r: 130, c: 'rgba(255, 150, 95, 0.24)' },
      { x: 422, y: 268, r: 95, c: 'rgba(110, 205, 255, 0.22)' },
    ];
    for (const g of glows) {
      const rg = ctx.createRadialGradient(g.x, g.y, 4, g.x, g.y, g.r);
      rg.addColorStop(0, g.c);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);
    }

    this.roomBackdropTex = configureColorTex(canvas, 2);
    return this.roomBackdropTex;
  }

  /** Crisp flat-mapped comic halftone sunburst arena backdrop for Light & Deep Plum Dark themes. */
  getSunburstBackdrop(theme: 'light' | 'dark'): THREE.CanvasTexture {
    if (theme === 'light' && this.sunburstLightTex) return this.sunburstLightTex;
    if (theme === 'dark' && this.sunburstDarkTex) return this.sunburstDarkTex;

    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const cx = size / 2;
    const cy = size * 0.48;
    const maxR = size * 0.85;

    const rayA = theme === 'light' ? '#fffdf2' : '#19121f';
    const rayB = theme === 'light' ? '#ffe885' : '#2e1d3d';

    ctx.fillStyle = rayA;
    ctx.fillRect(0, 0, size, size);

    // 24 sharp comic sunburst speed-line rays
    const rayCount = 24;
    const stepAngle = (Math.PI * 2) / rayCount;
    ctx.fillStyle = rayB;
    for (let i = 0; i < rayCount; i += 2) {
      const a0 = i * stepAngle;
      const a1 = a0 + stepAngle;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a0) * maxR, cy + Math.sin(a0) * maxR);
      ctx.lineTo(cx + Math.cos(a1) * maxR, cy + Math.sin(a1) * maxR);
      ctx.closePath();
      ctx.fill();
    }

    // Ben-Day halftone dots denser toward edges for authentic comic-page depth
    const dotStep = 26;
    ctx.fillStyle = theme === 'light' ? 'rgba(17, 17, 17, 0.11)' : 'rgba(255, 225, 0, 0.08)';
    for (let y = 0; y < size; y += dotStep) {
      for (let x = 0; x < size; x += dotStep) {
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.min(1, Math.hypot(dx, dy) / (size * 0.62));
        const r = 1.4 + dist * 3.1;
        ctx.beginPath();
        ctx.arc(x + ((Math.floor(y / dotStep) % 2) * dotStep) / 2, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Soft center comic glow behind the tabletop
    const rg = ctx.createRadialGradient(cx, cy, 40, cx, cy, size * 0.42);
    if (theme === 'light') {
      rg.addColorStop(0, 'rgba(255, 255, 255, 0.42)');
      rg.addColorStop(1, 'rgba(255, 255, 255, 0)');
    } else {
      rg.addColorStop(0, 'rgba(255, 46, 46, 0.12)');
      rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    }
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, size, size);

    const tex = configureColorTex(canvas, 4);
    if (theme === 'light') this.sunburstLightTex = tex;
    else this.sunburstDarkTex = tex;
    return tex;
  }

  getDirectionArrowTexture(direction: 1 | -1): THREE.CanvasTexture {
    if (direction === 1 && this.arrowCwTex) return this.arrowCwTex;
    if (direction === -1 && this.arrowCcwTex) return this.arrowCcwTex;

    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);

    const cx = size / 2;
    const cy = size / 2;
    const r = 420;
    ctx.strokeStyle = 'rgba(255,255,255,0.98)';
    ctx.fillStyle = '#ffffff';
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 12;

    // Two bold, widely separated curved arrows (115° each with generous 65° gaps)
    const arcCount = 2;
    const arcSpan = (115 * Math.PI) / 180;
    for (let i = 0; i < arcCount; i++) {
      const mid = i * Math.PI;
      const start = mid - arcSpan / 2;
      const end = mid + arcSpan / 2;

      // Dark comic outline pass for crisp contrast against felt & ambient glow
      ctx.save();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#111111';
      ctx.lineWidth = 40;
      ctx.beginPath();
      ctx.arc(cx, cy, r, start, end);
      ctx.stroke();
      ctx.restore();

      ctx.lineWidth = 26;
      ctx.strokeStyle = 'rgba(255,255,255,0.98)';
      ctx.beginPath();
      ctx.arc(cx, cy, r, start, end);
      ctx.stroke();

      const headAngle = direction === 1 ? end : start;
      const ax = cx + Math.cos(headAngle) * r;
      const ay = cy + Math.sin(headAngle) * r;
      const tangent = headAngle + (direction === 1 ? Math.PI / 2 : -Math.PI / 2);

      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(tangent);
      ctx.beginPath();
      ctx.moveTo(64, 0);
      ctx.lineTo(-24, -44);
      ctx.lineTo(-6, 0);
      ctx.lineTo(-24, 44);
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 8;
      ctx.strokeStyle = '#111111';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    const tex = configureColorTex(canvas, 4);
    if (direction === 1) this.arrowCwTex = tex;
    else this.arrowCcwTex = tex;
    return tex;
  }

  getSkipBurstTexture(): THREE.CanvasTexture {
    if (this.skipBurstTex) return this.skipBurstTex;
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    ctx.strokeStyle = '#ff3b45';
    ctx.lineWidth = 28;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 92, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(size / 2 - 64, size / 2 + 64);
    ctx.lineTo(size / 2 + 64, size / 2 - 64);
    ctx.stroke();

    this.skipBurstTex = configureColorTex(canvas, 4);
    return this.skipBurstTex;
  }

  getVfxBadge(
    label: string,
    bgHex: string,
    textHex = '#ffffff',
    borderHex = '#ffffff'
  ): THREE.CanvasTexture {
    const key = `${label}|${bgHex}|${textHex}|${borderHex}`;
    const cached = this.vfxBadgeCache.get(key);
    if (cached) return cached;

    const w = 256;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    ctx.shadowColor = bgHex;
    ctx.shadowBlur = 20;
    drawRoundedRect(ctx, 20, 22, w - 40, h - 44, 42);
    ctx.fillStyle = bgHex;
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.lineWidth = 8;
    ctx.strokeStyle = borderHex;
    ctx.stroke();

    ctx.font = 'italic 900 54px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.strokeText(label, w / 2, h / 2 + 2);
    ctx.fillStyle = textHex;
    ctx.fillText(label, w / 2, h / 2 + 2);

    const tex = configureColorTex(canvas, 4);
    this.vfxBadgeCache.set(key, tex);
    return tex;
  }

  getNameplate(
    name: string,
    handCount: number,
    accentHex: string,
    isActive: boolean,
    unoState: 'none' | 'uno' | 'catch',
    scoreText: string,
    isBot: boolean,
    avatarDataUrl?: string | null,
    isSleeping = false
  ): THREE.CanvasTexture {
    const avatarReady =
      avatarDataUrl && this.avatarImages.get(avatarDataUrl) instanceof HTMLImageElement;
    const key = `${name}|${handCount}|${accentHex}|${isActive}|${unoState}|${scoreText}|${isBot}|${isSleeping}|${avatarReady ? avatarDataUrl!.slice(-18) : 'no'}`;
    const cached = this.nameplates.get(key);
    if (cached) return cached;

    if (avatarDataUrl && !this.avatarImages.has(avatarDataUrl)) {
      this.avatarImages.set(avatarDataUrl, 'loading');
      const img = new Image();
      img.onload = () => {
        this.avatarImages.set(avatarDataUrl, img);
        this.onAvatarLoaded?.();
      };
      img.onerror = () => {
        this.avatarImages.set(avatarDataUrl, 'error');
      };
      img.src = avatarDataUrl;
    }

    if (this.nameplates.size > 48) {
      for (const t of this.nameplates.values()) t.dispose();
      this.nameplates.clear();
    }

    // High-DPI (2x) Comic Book / Pop-Brutalist Slam nameplate — razor sharp on phones!
    const w = 680;
    const h = 216;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    // Hard black offset comic shadow
    ctx.fillStyle = '#000000';
    ctx.fillRect(24, 54, w - 42, h - 70);

    // Main sharp comic panel fill (muted slate tint when disconnected/sleeping)
    ctx.fillStyle =
      unoState === 'catch'
        ? '#ff2e2e'
        : isSleeping
          ? '#d8d5e3'
          : isActive
            ? '#ffe100'
            : '#fffdf2';
    ctx.fillRect(10, 40, w - 42, h - 70);

    // Subtle halftone corner strip
    ctx.fillStyle = isActive ? 'rgba(200,20,20,0.16)' : 'rgba(17,17,17,0.08)';
    for (let hy = 52; hy < h - 38; hy += 18) {
      for (let hx = 18; hx < w - 44; hx += 18) {
        ctx.beginPath();
        ctx.arc(hx, hy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Thick comic ink border
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#111111';
    ctx.strokeRect(10, 40, w - 42, h - 70);

    // Square comic-framed avatar with offset shadow
    const ax = 36;
    const ay = 62;
    const aSize = 102;
    ctx.fillStyle = '#111111';
    ctx.fillRect(ax + 7, ay + 7, aSize, aSize);

    ctx.save();
    ctx.beginPath();
    ctx.rect(ax, ay, aSize, aSize);
    ctx.clip();
    ctx.fillStyle = accentHex;
    ctx.fillRect(ax, ay, aSize, aSize);
    const imgEntry = avatarDataUrl ? this.avatarImages.get(avatarDataUrl) : undefined;
    if (imgEntry instanceof HTMLImageElement) {
      ctx.drawImage(imgEntry, ax, ay, aSize, aSize);
    } else {
      ctx.font = '900 44px "Bangers", "Archivo", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#111111';
      ctx.fillText(name.slice(0, 2).toUpperCase(), ax + aSize / 2 + 2, ay + aSize / 2 + 4);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(name.slice(0, 2).toUpperCase(), ax + aSize / 2, ay + aSize / 2 + 2);
    }
    ctx.restore();

    ctx.lineWidth = 7;
    ctx.strokeStyle = '#111111';
    ctx.strokeRect(ax, ay, aSize, aSize);

    // Bold comic name
    const textInk = unoState === 'catch' ? '#ffffff' : '#111111';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '900 56px "Bangers", "Archivo", system-ui, sans-serif';
    ctx.fillStyle = textInk;
    const display = (isBot ? name.replace(/\s*bot$/i, '') : name).slice(0, 13).toUpperCase();
    ctx.fillText(display, 162, 58);

    // Crisp card count pill + optional score
    const sub = `${handCount} CARD${handCount === 1 ? '' : 'S'}${scoreText ? ` · ${scoreText.toUpperCase()}` : ''}`;
    ctx.font = '700 32px "Space Mono", ui-monospace, monospace';
    ctx.fillStyle = unoState === 'catch' ? '#ffe100' : '#111111';
    ctx.fillText(sub, 162, 126);

    // Chunky BOT stamp
    if (isBot) {
      const bw = 96;
      const bh = 40;
      const bx = w - bw - 50;
      const by = 122;
      ctx.fillStyle = '#111111';
      ctx.fillRect(bx, by, bw, bh);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 22px "Space Mono", ui-monospace, monospace';
      ctx.fillStyle = '#ffe100';
      ctx.fillText('BOT', bx + bw / 2, by + bh / 2 + 1);
    }

    // Tilted UNO! / CATCH! comic burst stamp
    if (unoState !== 'none') {
      ctx.save();
      ctx.translate(w - 132, 38);
      ctx.rotate(-0.08);
      ctx.fillStyle = '#111111';
      ctx.fillRect(-94 + 6, -28 + 6, 188, 56);
      ctx.fillStyle = unoState === 'catch' ? '#ff2e2e' : '#ffe100';
      ctx.fillRect(-94, -28, 188, 56);
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#111111';
      ctx.strokeRect(-94, -28, 188, 56);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 36px "Bangers", "Archivo", system-ui, sans-serif';
      ctx.fillStyle = unoState === 'catch' ? '#ffe100' : '#c81414';
      ctx.fillText(unoState === 'catch' ? 'CATCH! +2' : 'UNO!', 0, 2);
      ctx.restore();
    }

    // Comic ZZZ sleeping bubble when a player disconnects / leaves mid-game
    if (isSleeping) {
      ctx.save();
      ctx.translate(w - 122, 42);
      ctx.rotate(0.08);
      ctx.fillStyle = '#111111';
      ctx.fillRect(-76 + 5, -28 + 5, 152, 56);
      ctx.fillStyle = '#00c2ff';
      ctx.fillRect(-76, -28, 152, 56);
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#111111';
      ctx.strokeRect(-76, -28, 152, 56);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 38px "Bangers", "Archivo", system-ui, sans-serif';
      ctx.fillStyle = '#111111';
      ctx.fillText('Z Z Z ...', 0, 2);
      ctx.restore();
    }

    const tex = configureColorTex(canvas, 8);
    this.nameplates.set(key, tex);
    return tex;
  }

  dispose(): void {
    for (const t of this.faceCache.values()) t.dispose();
    this.faceCache.clear();
    this.backTex?.dispose();
    this.feltTex?.dispose();
    this.woodTex?.dispose();
    this.roomBackdropTex?.dispose();
    this.arrowCwTex?.dispose();
    this.arrowCcwTex?.dispose();
    this.skipBurstTex?.dispose();
    for (const t of this.vfxBadgeCache.values()) t.dispose();
    this.vfxBadgeCache.clear();
    this.avatarImages.clear();
    for (const t of this.nameplates.values()) t.dispose();
    this.nameplates.clear();
  }
}
