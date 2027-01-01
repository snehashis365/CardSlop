import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { soundEngine } from '../services/audio';
import { canPlayCard } from '../uno/deck';
import type { UnoCard, UnoClientView, UnoLogEvent } from '../uno/types';
import { UNO_3D_COLOR_HEX, UnoTextureCache } from './unoTextures';

const CARD_W = 0.96;
const CARD_H = 1.44;
const CARD_D = 0.022;
const CARD_RADIUS = 0.11;
const TABLE_RADIUS = 6.2;
const DRAW_PILE_POS = new THREE.Vector3(-1.02, 0.02, -0.1);
const DISCARD_PILE_POS = new THREE.Vector3(1.02, 0.02, -0.1);
const VIEWER_HAND_ORIGIN = new THREE.Vector3(0, 1.35, 4.4);

export interface Uno3DCallbacks {
  onPlayCard: (card: UnoCard) => void;
  onDrawCard: () => void;
  onWebGLContextLost?: () => void;
}

export interface UnoQueuedStep {
  view: UnoClientView;
  events: UnoLogEvent[];
  onStart?: () => void;
  onComplete?: () => void;
}

const AMBIENT_TINTS: Record<string, { ground: string; rim: string; sky: string }> = {
  [UNO_3D_COLOR_HEX.red]: { ground: '#4a151c', rim: '#ff9ea6', sky: '#ffd9dc' },
  [UNO_3D_COLOR_HEX.yellow]: { ground: '#473a0a', rim: '#ffe994', sky: '#fff4d4' },
  [UNO_3D_COLOR_HEX.green]: { ground: '#0d4022', rim: '#8ff0b3', sky: '#d8fce4' },
  [UNO_3D_COLOR_HEX.blue]: { ground: '#0d2b52', rim: '#8cc7ff', sky: '#d8ebff' },
};

interface HandCardMesh {
  card: UnoCard;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  haloMesh: THREE.Mesh | null;
  basePos: THREE.Vector3;
  baseRot: THREE.Euler;
  baseAngle: number;
  baseScale: number;
  playable: boolean;
  selected: boolean;
}

interface ScheduledAction {
  delay: number;
  run: () => void;
}

interface FlyingCardAnim {
  obj: THREE.Object3D;
  start: THREE.Vector3;
  mid?: THREE.Vector3; // optional landing spot before sliding to end!
  end: THREE.Vector3;
  startRot: THREE.Euler;
  endRot: THREE.Euler;
  arcHeight: number;
  elapsed: number;
  delay: number;
  duration: number;
  slideFraction?: number; // portion of duration spent sliding flat on table after landing
  spinY: number;
  keepOnDiscard?: boolean; // park on discardPileGroup on arrival so it NEVER flickers/disappears!
}

interface SeatShakeAnim {
  playerId: string;
  elapsed: number;
  duration: number;
}

interface ShockwaveAnim {
  mesh: THREE.Mesh;
  elapsed: number;
  duration: number;
  maxScale: number;
}

interface PopSpriteAnim {
  sprite: THREE.Sprite;
  elapsed: number;
  duration: number;
  baseY: number;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

/** Creates a true rounded-rectangle THREE.Shape centered at (0, 0) in XY. */
function makeRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const hw = w / 2;
  const hh = h / 2;
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

/** Normalizes ShapeGeometry UVs from world XY into clean [0..1] card texture space. */
function normalizePlanarUVs(geo: THREE.ShapeGeometry, w: number, h: number): void {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    uv.setXY(i, x / w + 0.5, y / h + 0.5);
  }
  uv.needsUpdate = true;
}

export class Uno3DStage {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private pmrem: THREE.PMREMGenerator;
  private envTarget: THREE.WebGLRenderTarget;
  private textures = new UnoTextureCache();

  // Shared true rounded-rectangle card geometries (zero rectangular corners!)
  private cardCoreGeo: THREE.ExtrudeGeometry;
  private cardFaceGeo: THREE.ShapeGeometry;
  private cardHaloGeo: THREE.ShapeGeometry;
  private coreMat: THREE.MeshStandardMaterial;
  private backFaceMat: THREE.MeshBasicMaterial;
  private haloMat: THREE.MeshBasicMaterial;

  private drawPileGroup = new THREE.Group();
  private drawHitMesh: THREE.Mesh;
  private discardPileGroup = new THREE.Group();
  private opponentsGroup = new THREE.Group();
  private opponentSeats = new Map<string, THREE.Group>();
  private handGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private glowRingMat: THREE.MeshBasicMaterial;
  private arrowRingMesh: THREE.Mesh;
  private arrowRingMat: THREE.MeshBasicMaterial;
  private centerLight: THREE.PointLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private skyMat: THREE.MeshBasicMaterial;
  private skyMesh: THREE.Mesh;
  private currentTheme: 'light' | 'dark' = 'light';
  private targetGroundColor = new THREE.Color('#4a151c');
  private targetRimColor = new THREE.Color('#ff9ea6');
  private targetSkyTint = new THREE.Color('#ffffff');
  private motes: THREE.Points;

  private handEntries: HandCardMesh[] = [];
  private seatPositions = new Map<string, THREE.Vector3>();
  private seatPlateAnchors = new Map<string, THREE.Vector3>();
  private seatPlateEls = new Map<string, HTMLElement>();
  private projScratch = new THREE.Vector3();
  private userZoom = 1.0;
  private baseCamPos = new THREE.Vector3(0, 6.2, 9.6);
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2(-99, -99);
  private hoveredCardId: string | null = null;
  private hoveredDraw = false;
  private pointerDownPos = { x: 0, y: 0 };

  private currentDirection: 1 | -1 = 1;
  private arrowSpinBoost = 0;
  private targetGlowColor = new THREE.Color(UNO_3D_COLOR_HEX.red);
  private isMyTurn = false;
  private canDrawNow = false;
  private mustDrawNow = false;
  private drawHintRing!: THREE.Mesh;
  private drawHintMat!: THREE.MeshBasicMaterial;
  private drawHintSprite!: THREE.Sprite;
  private drawHintLabel = '';
  private activeDealCounts: Record<string, number> | null = null;
  private selectedWildCardId: string | null = null;
  private disposed = false;
  private rafId = 0;
  private lastTime = 0;
  private resizeObs: ResizeObserver;
  private elapsedTotal = 0;
  private defaultCamPos = new THREE.Vector3(0, 6.2, 9.7);
  private defaultCamTarget = new THREE.Vector3(0, 0.55, 0.2);

  private displayedView: UnoClientView | null = null;
  private viewerId = '';
  private animQueue: UnoQueuedStep[] = [];
  private activeStep: UnoQueuedStep | null = null;
  private flyingCards: FlyingCardAnim[] = [];
  private shockwaves: ShockwaveAnim[] = [];
  private popSprites: PopSpriteAnim[] = [];
  private seatShakes: SeatShakeAnim[] = [];
  private scheduledActions: ScheduledAction[] = [];
  private stepTimer = 0;
  private stepDuration = 0;
  private discardImpactBounce = 0;
  private cameraShake = 0;
  private pendingOptimisticCardId: string | null = null;

  constructor(
    private container: HTMLElement,
    private callbacks: Uno3DCallbacks
  ) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    // Render at full device Retina/OLED sharpness up to 2.5x DPR across phones & desktops
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
    this.textures.setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#1c243d');
    this.scene.fog = new THREE.Fog('#1e2236', 18, 40);

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(w < 640 ? 55 : 44, w / h, 0.2, 70);
    this.camera.position.copy(this.defaultCamPos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(this.defaultCamTarget);
    // Fixed tabletop camera — no dragging/zooming orbit in CardSlop
    this.controls.enabled = false;
    this.controls.enableRotate = false;
    this.controls.enableZoom = false;
    this.controls.enablePan = false;
    this.controls.update();

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTarget = this.pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.38;

    // Oversized Comic Halftone Sunburst Arena backdrop — zero cut-off edges on ultrawide/landscape/zoom!
    const skyGeo = new THREE.PlaneGeometry(140, 88);
    this.skyMat = new THREE.MeshBasicMaterial({
      map: this.textures.getSunburstBackdrop(this.currentTheme),
      color: '#ffffff',
      fog: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.position.set(0, 1.5, -18);
    this.skyMesh.lookAt(this.camera.position);
    this.scene.add(this.skyMesh);

    this.motes = this.createAmbientMotes();
    this.scene.add(this.motes);

    // Dynamic table lighting driven by current active color
    this.hemiLight = new THREE.HemisphereLight('#ffe9c8', '#4a151c', 0.85);
    this.scene.add(this.hemiLight);

    const key = new THREE.DirectionalLight('#fff0d6', 1.35);
    key.position.set(4, 12, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 28;
    const d = 9.5;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0006;
    this.scene.add(key);

    this.rimLight = new THREE.DirectionalLight('#ff9ea6', 0.9);
    this.rimLight.position.set(-6, 6, -8);
    this.scene.add(this.rimLight);

    this.centerLight = new THREE.PointLight(UNO_3D_COLOR_HEX.red, 2.4, 12, 1.35);
    this.centerLight.position.set(0, 2.0, 0);
    this.scene.add(this.centerLight);

    // True rounded-corner card geometries (laid flat on XZ plane: +Y is top face)
    const cardShape = makeRoundedRectShape(CARD_W, CARD_H, CARD_RADIUS);
    this.cardCoreGeo = new THREE.ExtrudeGeometry(cardShape, {
      depth: CARD_D,
      bevelEnabled: false,
      curveSegments: 10,
    });
    this.cardCoreGeo.rotateX(-Math.PI / 2);
    this.cardCoreGeo.translate(0, -CARD_D / 2, 0);

    this.cardFaceGeo = new THREE.ShapeGeometry(cardShape, 10);
    normalizePlanarUVs(this.cardFaceGeo, CARD_W, CARD_H);
    this.cardFaceGeo.rotateX(-Math.PI / 2);

    const haloShape = makeRoundedRectShape(CARD_W + 0.08, CARD_H + 0.08, CARD_RADIUS + 0.035);
    this.cardHaloGeo = new THREE.ShapeGeometry(haloShape, 10);
    this.cardHaloGeo.rotateX(-Math.PI / 2);

    this.coreMat = new THREE.MeshStandardMaterial({
      color: '#f7f8fb',
      roughness: 0.52,
      metalness: 0.0,
    });
    this.backFaceMat = new THREE.MeshBasicMaterial({
      map: this.textures.getCardBack(),
      transparent: true,
      alphaTest: 0.05,
      toneMapped: false,
    });
    this.haloMat = new THREE.MeshBasicMaterial({
      color: '#ffe04d',
      transparent: true,
      opacity: 0.92,
      toneMapped: false,
    });

    this.buildTable();

    // Glowing active-color inlaid ring (sits cleanly INSIDE the direction arrows)
    const ringGeo = new THREE.RingGeometry(1.82, 1.92, 72);
    ringGeo.rotateX(-Math.PI / 2);
    this.glowRingMat = new THREE.MeshBasicMaterial({
      color: this.targetGlowColor.clone(),
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const glowRing = new THREE.Mesh(ringGeo, this.glowRingMat);
    glowRing.position.set(0, 0.02, -0.1);
    this.scene.add(glowRing);

    // Prominent flat Y-axis rotating 2-arrow ring (clearly outside glowRing, no overlap!)
    const arrowGeo = new THREE.PlaneGeometry(6.05, 6.05);
    arrowGeo.rotateX(-Math.PI / 2);
    this.arrowRingMat = new THREE.MeshBasicMaterial({
      map: this.textures.getDirectionArrowTexture(1),
      color: this.targetGlowColor.clone(),
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      toneMapped: false,
    });
    this.arrowRingMesh = new THREE.Mesh(arrowGeo, this.arrowRingMat);
    this.arrowRingMesh.position.set(0, 0.045, -0.1);
    this.scene.add(this.arrowRingMesh);

    // Re-render opponent nameplates cleanly once any VibePoly avatar image finishes decoding
    this.textures.setAvatarLoadCallback(() => {
      if (this.displayedView && !this.disposed) {
        const activeId = this.activeStep
          ? null
          : this.displayedView.turnOrder[this.displayedView.activePlayerIndex] ?? null;
        if (this.activeDealCounts) {
          this.rebuildOpponentsWithCounts(
            this.displayedView,
            this.viewerId,
            null,
            this.activeDealCounts
          );
        } else {
          this.rebuildOpponents(this.displayedView, this.viewerId, activeId);
        }
      }
    });

    // Draw pile (no numeric counter — height naturally signals remaining reserve cards!)
    this.drawPileGroup.position.copy(DRAW_PILE_POS);
    this.scene.add(this.drawPileGroup);

    // Comic yellow pulsing halo + badge highlighting the draw pile when player must draw
    const drawRingGeo = new THREE.RingGeometry(0.76, 0.96, 48);
    drawRingGeo.rotateX(-Math.PI / 2);
    this.drawHintMat = new THREE.MeshBasicMaterial({
      color: '#ffe100',
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.drawHintRing = new THREE.Mesh(drawRingGeo, this.drawHintMat);
    this.drawHintRing.position.set(DRAW_PILE_POS.x, 0.032, DRAW_PILE_POS.z);
    this.drawHintRing.visible = false;
    this.scene.add(this.drawHintRing);

    const drawSpriteMat = new THREE.SpriteMaterial({
      map: this.textures.getVfxBadge('DRAW!', '#ffe100', '#111111', '#111111'),
      transparent: true,
      depthTest: false,
      toneMapped: false,
    });
    this.drawHintSprite = new THREE.Sprite(drawSpriteMat);
    this.drawHintSprite.scale.set(1.22, 0.61, 1);
    this.drawHintSprite.position.set(DRAW_PILE_POS.x, 1.05, DRAW_PILE_POS.z);
    this.drawHintSprite.visible = false;
    this.drawHintLabel = 'DRAW!';
    this.scene.add(this.drawHintSprite);

    const hitGeo = new THREE.BoxGeometry(CARD_W + 0.35, 0.9, CARD_H + 0.35);
    this.drawHitMesh = new THREE.Mesh(hitGeo, new THREE.MeshBasicMaterial({ visible: false }));
    this.drawHitMesh.position.set(DRAW_PILE_POS.x, 0.4, DRAW_PILE_POS.z);
    this.scene.add(this.drawHitMesh);

    // Discard pile
    this.discardPileGroup.position.copy(DISCARD_PILE_POS);
    this.scene.add(this.discardPileGroup);

    this.scene.add(this.opponentsGroup);
    this.scene.add(this.handGroup);
    this.scene.add(this.fxGroup);

    this.renderer.setSize(w, h);
    this.resizeObs = new ResizeObserver(() => this.handleResize());
    this.resizeObs.observe(container);

    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private createAmbientMotes(): THREE.Points {
    const count = 42;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      // Keep dust motes strictly BEHIND the table so none drift near the camera lens!
      const angle = Math.PI * 0.65 + Math.random() * Math.PI * 0.7;
      const r = 6.5 + Math.random() * 4.5;
      positions[i * 3] = Math.sin(angle) * r;
      positions[i * 3 + 1] = 2.0 + Math.random() * 5.2;
      positions[i * 3 + 2] = Math.cos(angle) * r - 2.5;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const size = 64;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const rg = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    rg.addColorStop(0, 'rgba(255, 232, 175, 0.9)');
    rg.addColorStop(0.45, 'rgba(255, 212, 128, 0.35)');
    rg.addColorStop(1, 'rgba(255, 200, 100, 0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, size, size);
    const moteTex = new THREE.CanvasTexture(c);
    // sizeAttenuation: false keeps motes tiny & crisp on EVERY phone DPR/camera distance
    const mat = new THREE.PointsMaterial({
      map: moteTex,
      size: 4.5,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return new THREE.Points(geo, mat);
  }

  private buildTable(): void {
    const feltGeo = new THREE.CylinderGeometry(TABLE_RADIUS, TABLE_RADIUS, 0.36, 72);
    const feltMat = new THREE.MeshStandardMaterial({
      map: this.textures.getTableFelt(),
      roughness: 0.9,
      metalness: 0.04,
      envMapIntensity: 0.15,
    });
    const felt = new THREE.Mesh(feltGeo, feltMat);
    felt.position.y = -0.18;
    felt.receiveShadow = true;
    this.scene.add(felt);

    const rimGeo = new THREE.TorusGeometry(TABLE_RADIUS + 0.28, 0.42, 24, 84);
    rimGeo.rotateX(Math.PI / 2);
    const rimMat = new THREE.MeshStandardMaterial({
      map: this.textures.getWalnutWood(),
      roughness: 0.4,
      metalness: 0.12,
      envMapIntensity: 0.4,
    });
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.y = 0.02;
    rim.castShadow = true;
    rim.receiveShadow = true;
    this.scene.add(rim);

    const brassGeo = new THREE.TorusGeometry(TABLE_RADIUS - 0.12, 0.06, 14, 84);
    brassGeo.rotateX(Math.PI / 2);
    const brassMat = new THREE.MeshStandardMaterial({
      color: '#e6b85c',
      roughness: 0.24,
      metalness: 0.88,
    });
    const brass = new THREE.Mesh(brassGeo, brassMat);
    brass.position.y = 0.04;
    this.scene.add(brass);

    const apronGeo = new THREE.CylinderGeometry(TABLE_RADIUS + 0.1, TABLE_RADIUS - 0.4, 1.2, 48);
    const apronMat = new THREE.MeshStandardMaterial({
      color: '#2c1b12',
      roughness: 0.7,
    });
    const apron = new THREE.Mesh(apronGeo, apronMat);
    apron.position.y = -0.9;
    this.scene.add(apron);
  }

  /**
   * Builds a true rounded-corner 3D card group with zero rectangular edges
   * and ultra-vibrant un-washed MeshBasicMaterial faces.
   */
  private createRoundedCard(
    card: UnoCard | null,
    faceUp: boolean,
    opts?: { dimmed?: boolean; halo?: boolean }
  ): { group: THREE.Group; hitMesh: THREE.Mesh; haloMesh: THREE.Mesh | null } {
    const group = new THREE.Group();

    const core = new THREE.Mesh(this.cardCoreGeo, this.coreMat);
    core.castShadow = true;
    core.receiveShadow = true;
    group.add(core);

    const topMat =
      faceUp && card
        ? new THREE.MeshBasicMaterial({
            map: this.textures.getCardFace(card),
            transparent: true,
            alphaTest: 0.05,
            toneMapped: false,
            color: opts?.dimmed ? '#cfd4df' : '#ffffff',
          })
        : this.backFaceMat;

    const topMesh = new THREE.Mesh(this.cardFaceGeo, topMat);
    topMesh.position.y = CARD_D / 2 + 0.0012;
    group.add(topMesh);

    const botMesh = new THREE.Mesh(this.cardFaceGeo, this.backFaceMat);
    botMesh.rotation.x = Math.PI;
    botMesh.position.y = -(CARD_D / 2 + 0.0012);
    group.add(botMesh);

    let haloMesh: THREE.Mesh | null = null;
    if (opts?.halo) {
      haloMesh = new THREE.Mesh(this.cardHaloGeo, this.haloMat);
      haloMesh.position.y = -(CARD_D / 2 + 0.004);
      group.add(haloMesh);
    }

    return { group, hitMesh: topMesh, haloMesh };
  }

  private isSharedGeo(geo: THREE.BufferGeometry): boolean {
    return geo === this.cardCoreGeo || geo === this.cardFaceGeo || geo === this.cardHaloGeo;
  }

  private isSharedMat(mat: THREE.Material): boolean {
    return mat === this.coreMat || mat === this.backFaceMat || mat === this.haloMat;
  }

  private disposeObjectTree(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        if (Array.isArray(child.material)) {
          for (const m of child.material) {
            if (!this.isSharedMat(m)) m.dispose();
          }
        } else if (!this.isSharedMat(child.material)) {
          child.material.dispose();
        }
        if (!this.isSharedGeo(child.geometry)) {
          child.geometry.dispose();
        }
      } else if (child instanceof THREE.Sprite) {
        child.material.dispose();
      }
    });
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children.pop()!;
      this.disposeObjectTree(child);
    }
  }

  setSelectedWildCard(cardId: string | null): void {
    if (this.selectedWildCardId === cardId) return;
    this.selectedWildCardId = cardId;
    // Never interrupt an active opening deal / animation by rebuilding the full hand early
    if (this.activeStep) return;
    if (this.displayedView) {
      this.rebuildHand(this.displayedView, cardId);
    }
  }

  enqueueStep(step: UnoQueuedStep, viewerId: string): void {
    this.viewerId = viewerId;

    if (!this.displayedView) {
      this.displayedView = step.view;
      step.onStart?.();
      this.adjustCameraForPlayerCount(step.view.players.length);
      if (step.events.some((e) => e.kind === 'start')) {
        // Start with EMPTY hands & discard during shuffle, then deal ONE BY ONE!
        this.activeStep = step;
        this.isMyTurn = false;
        this.canDrawNow = false;
        this.rebuildDrawPile(108);
        this.rebuildDiscardPile([]);
        this.rebuildOpponentsWithCounts(step.view, viewerId, null, {});
        this.clearGroup(this.handGroup);
        this.handEntries = [];
        const dealTotal = this.spawnOpeningDeal(step.view, 1.0);
        this.stepTimer = 0;
        this.stepDuration = dealTotal;
        return;
      }
      this.applyViewNow(step.view, viewerId);
      if (step.view.phase === 'playing') {
        this.spawnShockwave(new THREE.Vector3(0, 0.05, -0.1), UNO_3D_COLOR_HEX[step.view.activeColor], 3.4, 0.6);
      }
      step.onComplete?.();
      return;
    }

    if (
      step.view.stateVersion === this.displayedView.stateVersion &&
      this.animQueue.length === 0 &&
      !this.activeStep
    ) {
      return;
    }

    this.animQueue.push(step);
    if (!this.activeStep) {
      this.startNextQueuedStep();
    }
  }

  registerSeatPlateElement(playerId: string, el: HTMLElement | null): void {
    if (el) this.seatPlateEls.set(playerId, el);
    else this.seatPlateEls.delete(playerId);
  }

  setZoom(zoom: number): void {
    this.userZoom = Math.min(1.45, Math.max(0.75, Number.isFinite(zoom) ? zoom : 1));
    this.applyCameraFromZoom();
  }

  private applyCameraFromZoom(): void {
    const offset = this.baseCamPos.clone().sub(this.defaultCamTarget);
    offset.multiplyScalar(1 / this.userZoom);
    this.defaultCamPos.copy(this.defaultCamTarget).add(offset);
    this.camera.position.copy(this.defaultCamPos);
    this.controls.target.copy(this.defaultCamTarget);
    this.controls.update();
    this.updateSeatPlateProjections();
  }

  private updateSeatPlateProjections(): void {
    if (this.seatPlateEls.size === 0) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w < 1 || h < 1) return;
    const isPortrait = w / h < 0.85;
    if (isPortrait) return; // Portrait uses docked responsive comic top rail in UnoTable3D

    this.camera.updateMatrixWorld();
    this.seatPlateAnchors.forEach((anchor, pid) => {
      const el = this.seatPlateEls.get(pid);
      if (!el) return;
      this.projScratch.copy(anchor).project(this.camera);
      const visible = this.projScratch.z < 1 && this.projScratch.z > -1;
      if (!visible) {
        el.style.opacity = '0';
        return;
      }
      const sx = (this.projScratch.x * 0.5 + 0.5) * w;
      const sy = (-this.projScratch.y * 0.5 + 0.5) * h;
      const padX = 76;
      const clampedX = Math.max(padX, Math.min(w - padX, sx));
      const clampedY = Math.max(54, Math.min(h - 90, sy));
      el.style.opacity = '1';
      el.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, -100%)`;
    });
  }

  private adjustCameraForPlayerCount(totalPlayers: number): void {
    const aspect = this.camera.aspect || 1.4;
    const isPortrait = aspect < 0.85;
    const h = this.container.clientHeight || 800;
    const isShortLandscape = !isPortrait && h < 520;

    if (isPortrait) {
      // Opponent badges live in the sharp docked top rail in portrait, so the 3D table zooms
      // MUCH closer & steeper — filling the screen with zero wasted 45% sky gap!
      const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
      const tanHalfH = Math.tan(vFovRad / 2) * Math.max(0.35, aspect);
      const neededHalfW = totalPlayers >= 6 ? 4.4 : totalPlayers >= 4 ? 4.0 : 3.5;
      const distX = neededHalfW / tanHalfH;
      const baseDist = Math.max(10.6, Math.min(16.2, distX * 0.78));
      // Slightly steeper overhead angle so piles, cards, and hand read crisply
      this.baseCamPos.set(0, baseDist * 0.74, baseDist * 0.82);
      this.defaultCamTarget.set(0, 0.55, -0.3);
    } else if (isShortLandscape) {
      // Short mobile landscape: keep camera nicely framed between compact top HUD & hand
      const narrowExtra = aspect < 1.65 ? 0.9 : 0;
      this.baseCamPos.set(
        0,
        (totalPlayers >= 7 ? 7.0 : totalPlayers >= 5 ? 6.5 : 5.9) + narrowExtra * 0.3,
        (totalPlayers >= 7 ? 11.4 : totalPlayers >= 5 ? 10.6 : 9.6) + narrowExtra
      );
      this.defaultCamTarget.set(0, 0.65, 0.15);
    } else {
      const narrowExtra = aspect < 1.25 ? 1.5 : 0;
      if (totalPlayers >= 7) {
        this.baseCamPos.set(0, 7.2 + narrowExtra * 0.45, 11.4 + narrowExtra);
        this.defaultCamTarget.set(0, 0.55, 0.05);
      } else if (totalPlayers >= 5) {
        this.baseCamPos.set(0, 6.5 + narrowExtra * 0.38, 10.2 + narrowExtra * 0.8);
        this.defaultCamTarget.set(0, 0.55, 0.15);
      } else {
        this.baseCamPos.set(0, 6.0, 9.4);
        this.defaultCamTarget.set(0, 0.55, 0.25);
      }
    }
    this.applyCameraFromZoom();
  }

  setTheme(theme: 'light' | 'dark'): void {
    this.currentTheme = theme;
    this.skyMat.map = this.textures.getSunburstBackdrop(theme);
    this.skyMat.needsUpdate = true;
    this.scene.background = new THREE.Color(theme === 'light' ? '#fffdf2' : '#19121f');
    this.scene.fog = new THREE.FogExp2(theme === 'light' ? '#fff8df' : '#19121f', 0.016);
    this.skyMesh.lookAt(this.camera.position);
  }

  private setTargetActiveColor(hex: string): void {
    this.targetGlowColor.set(hex);
    const t = AMBIENT_TINTS[hex];
    if (t) {
      this.targetGroundColor.set(t.ground);
      this.targetRimColor.set(t.rim);
      const target = new THREE.Color(t.sky);
      this.targetSkyTint.copy(
        this.currentTheme === 'light'
          ? new THREE.Color('#ffffff').lerp(target, 0.35)
          : new THREE.Color('#ffffff').lerp(target, 0.55)
      );
    }
  }
  private getActorWorldOrigin(playerId?: string): THREE.Vector3 {
    if (!playerId || playerId === this.viewerId) {
      return VIEWER_HAND_ORIGIN.clone();
    }
    return (this.seatPositions.get(playerId) ?? new THREE.Vector3(0, 0.85, -4.4)).clone();
  }

  private spawnShockwave(
    pos: THREE.Vector3,
    colorHex: string,
    maxScale: number,
    duration = 0.55,
    delay = 0
  ): void {
    const geo = new THREE.RingGeometry(0.42, 0.56, 48);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: delay > 0 ? 0 : 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos.x, pos.y + 0.04, pos.z);
    mesh.userData = { delay };
    this.fxGroup.add(mesh);
    this.shockwaves.push({ mesh, elapsed: 0, duration, maxScale });
  }

  private spawnPopSprite(pos: THREE.Vector3, tex: THREE.CanvasTexture, scale = 1.45, duration = 0.68): void {
    const isPortrait = (this.camera.aspect || 1) < 0.85;
    const adjScale = scale * (isPortrait ? 0.68 : 1.0);
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
      toneMapped: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(pos.x, pos.y + 1.25, pos.z);
    sprite.scale.set(0.2, 0.2, 1);
    sprite.userData = { targetScale: adjScale };
    this.fxGroup.add(sprite);
    this.popSprites.push({ sprite, elapsed: 0, duration, baseY: pos.y + 1.25 });
  }

  private spawnFlyingCard(
    card: UnoCard | null,
    faceUp: boolean,
    start: THREE.Vector3,
    end: THREE.Vector3,
    delay: number,
    duration: number,
    arcHeight: number,
    spinY = 0
  ): void {
    const { group } = this.createRoundedCard(card, faceUp);
    group.position.copy(start);
    group.scale.set(0.84, 0.84, 0.84);
    group.visible = delay <= 0;
    this.fxGroup.add(group);
    this.flyingCards.push({
      obj: group,
      start,
      end,
      startRot: new THREE.Euler(faceUp ? Math.PI * 0.28 : 0, 0, 0),
      endRot: new THREE.Euler(0, spinY, 0),
      arcHeight,
      elapsed: 0,
      delay,
      duration,
      spinY,
    });
  }

  private spawnTossedCard(
    card: UnoCard | null,
    faceUp: boolean,
    start: THREE.Vector3,
    landSpot: THREE.Vector3,
    finalEnd: THREE.Vector3,
    delay: number,
    duration: number,
    arcHeight: number,
    spinY = 0
  ): void {
    const { group } = this.createRoundedCard(card, faceUp);
    group.position.copy(start);
    group.scale.set(0.86, 0.86, 0.86);
    group.visible = delay <= 0;
    this.fxGroup.add(group);
    this.flyingCards.push({
      obj: group,
      start,
      mid: landSpot,
      end: finalEnd,
      startRot: new THREE.Euler(faceUp ? Math.PI * 0.26 : 0, (Math.random() - 0.5) * 0.5, 0),
      endRot: new THREE.Euler(0, spinY, 0),
      arcHeight,
      elapsed: 0,
      delay,
      duration,
      slideFraction: 0.32,
      spinY,
      keepOnDiscard: faceUp && card !== null,
    });
  }

  /** Single source of truth for discard landing coords so tossed cards NEVER teleport/snap. */
  private getDiscardTransform(
    cardId: string,
    idx: number,
    totalShown: number
  ): { x: number; y: number; z: number; yaw: number } {
    let h = 0;
    for (let i = 0; i < cardId.length; i++) h = (h * 31 + cardId.charCodeAt(i)) | 0;
    const distFromTop = totalShown - 1 - idx;
    const messyFactor = distFromTop < 3 ? 1 : 0.18;
    return {
      x: (((h >> 4) % 100) / 100 - 0.5) * 0.14 * messyFactor,
      y: idx * (CARD_D + 0.006),
      z: (((h >> 8) % 100) / 100 - 0.5) * 0.14 * messyFactor,
      yaw: ((h % 100) / 100 - 0.5) * 0.42 * messyFactor,
    };
  }

  /** Computes card slot transform: single fan for small hands, crisp multi-row grid for high card counts! */
  private computeHandSlot(
    idx: number,
    n: number,
    playable: boolean,
    selected: boolean
  ): { x: number; y: number; z: number; angle: number; rotX: number; rotY: number; rotZ: number; scale: number } {
    const isPortrait = (this.camera.aspect || 1) < 0.85;
    const isShortLandscape = !isPortrait && (this.container.clientHeight || 800) < 520;
    const singleRowMax = isPortrait ? 7 : isShortLandscape ? 11 : 10;

    if (n <= singleRowMax) {
      const maxAngleSpan = Math.min(
        isPortrait ? 0.66 : isShortLandscape ? 1.05 : 0.96,
        Math.max(0.18, (n - 1) * (isPortrait ? 0.095 : 0.1))
      );
      const fanRadius = 5.4;
      const pivotY = isPortrait ? -3.65 : isShortLandscape ? -3.88 : -3.72;
      const t = n === 1 ? 0 : (idx / (n - 1)) * 2 - 1;
      const angle = t * (maxAngleSpan / 2);
      const lift = selected ? 0.36 : playable ? 0.2 : 0;
      return {
        x: Math.sin(angle) * fanRadius,
        y: Math.cos(angle) * fanRadius + pivotY + lift,
        z: 4.18 + idx * 0.085 + (selected ? 0.18 : 0),
        angle,
        rotX: Math.PI * 0.31,
        rotY: -angle * 0.1,
        rotZ: -angle * 0.5,
        scale: isPortrait ? 0.82 : isShortLandscape ? 0.78 : 0.86,
      };
    }

    // Multi-row grid for large hands (kept low in foreground so center draw/discard stay completely clear!)
    const cols = isPortrait
      ? Math.min(6, Math.ceil(n / (n > 12 ? 3 : 2)))
      : Math.min(10, Math.ceil(n / (n > 20 ? 3 : 2)));
    const rows = Math.ceil(n / cols);
    const row = Math.floor(idx / cols); // 0 = back/top row, rows-1 = front/bottom row
    const col = idx % cols;
    const rowCount = row === rows - 1 ? n - row * cols : cols;
    const tCol = rowCount === 1 ? 0 : col - (rowCount - 1) / 2;

    const cardScale = rows >= 3 ? (isPortrait ? 0.56 : 0.62) : isPortrait ? 0.64 : isShortLandscape ? 0.64 : 0.72;
    const colStep = isPortrait ? (cols >= 6 ? 0.58 : 0.66) : cols >= 9 ? 0.68 : 0.78;
    const rowStepY = rows >= 3 ? 0.62 : isShortLandscape ? 0.62 : 0.74;
    const rowStepZ = 0.44;

    const baseLift = selected ? 0.28 : playable ? 0.14 : 0;
    const x = tCol * colStep;
    const y = (rows - 1 - row) * rowStepY + (isPortrait ? 0.82 : isShortLandscape ? 0.62 : 0.78) + baseLift;
    const z = (isShortLandscape ? 4.25 : 3.95) + row * rowStepZ + col * 0.03 + (selected ? 0.18 : 0);

    return {
      x,
      y,
      z,
      angle: 0,
      rotX: Math.PI * 0.3,
      rotY: 0,
      rotZ: 0,
      scale: cardScale,
    };
  }

  /** Smoothly recomputes target fan/grid positions for existing handEntries without rebuilding meshes. */
  private reflowHandTargets(
    view?: UnoClientView | null,
    selectedWildCardId: string | null = null
  ): void {
    const n = this.handEntries.length;
    if (n === 0) return;

    this.handEntries.forEach((entry, idx) => {
      const selected = entry.card.id === selectedWildCardId;
      const playable = view
        ? this.isMyTurn &&
          (!view.drawnCardId ||
            view.drawnCardId === '__any__' ||
            entry.card.id === view.drawnCardId) &&
          canPlayCard(
            entry.card,
            view.topDiscard,
            view.activeColor,
            view.pendingDraw,
            view.pendingDrawSource,
            view.rules,
            n
          )
        : entry.playable;
      entry.playable = playable;
      entry.selected = selected;

      const slot = this.computeHandSlot(idx, n, playable, selected);
      entry.baseAngle = slot.angle;
      entry.baseScale = slot.scale;
      entry.basePos.set(slot.x, slot.y, slot.z);
      entry.baseRot.set(slot.rotX, slot.rotY, slot.rotZ, 'YXZ');
      entry.group.scale.set(slot.scale, slot.scale, slot.scale);
    });
  }

  /** Launches the exact source card mesh from your hand immediately (zero duplicate / zero poof!). */
  playOptimisticCard(card: UnoCard): void {
    if (this.disposed || this.pendingOptimisticCardId) return;
    const idx = this.handEntries.findIndex((e) => e.card.id === card.id);
    if (idx === -1) return;

    this.pendingOptimisticCardId = card.id;
    const [removed] = this.handEntries.splice(idx, 1);
    const origin = removed.group.position.clone();
    const startRot = removed.group.rotation.clone();

    // Remove halo if present & reparent the ACTUAL card mesh straight into fxGroup for flight
    if (removed.haloMesh) {
      removed.group.remove(removed.haloMesh);
      removed.haloMesh = null;
    }
    this.handGroup.remove(removed.group);
    this.fxGroup.add(removed.group);

    // Smoothly slide remaining hand cards together right away
    this.reflowHandTargets(null, null);

    const nextIdx = Math.min(7, this.displayedView?.recentDiscards.length ?? 0);
    const slot = this.getDiscardTransform(card.id, nextIdx, nextIdx + 1);
    const dest = new THREE.Vector3(
      DISCARD_PILE_POS.x + slot.x,
      DISCARD_PILE_POS.y + slot.y,
      DISCARD_PILE_POS.z + slot.z
    );

    const dir = new THREE.Vector3().subVectors(dest, origin);
    dir.y = 0;
    const dist = Math.max(0.1, dir.length());
    dir.normalize();
    const landOffset = Math.min(0.95, dist * 0.24);
    const landSpot = new THREE.Vector3(
      dest.x - dir.x * landOffset,
      0.08,
      dest.z - dir.z * landOffset
    );

    this.flyingCards.push({
      obj: removed.group,
      start: origin,
      mid: landSpot,
      end: dest,
      startRot,
      endRot: new THREE.Euler(0, slot.yaw, 0),
      arcHeight: 1.15,
      elapsed: 0,
      delay: 0,
      duration: 0.34,
      slideFraction: 0.28,
      spinY: (Math.random() - 0.5) * 0.28,
      keepOnDiscard: true,
    });
    this.isMyTurn = false;
    this.canDrawNow = false;
  }

  /** Plays a crisp riffle shuffle animation at the draw pile position. */
  private spawnShuffleAnimation(baseDelay: number, speedMult: number): number {
    const left = DRAW_PILE_POS.clone().add(new THREE.Vector3(-0.78, 0.24, 0));
    const right = DRAW_PILE_POS.clone().add(new THREE.Vector3(0.78, 0.24, 0));
    const center = DRAW_PILE_POS.clone().add(new THREE.Vector3(0, 0.34, 0));
    const cardCount = 6;
    const stagger = 0.036 / speedMult;
    const dur = 0.2 / speedMult;
    for (let i = 0; i < cardCount; i++) {
      const from = i % 2 === 0 ? left : right;
      this.spawnFlyingCard(
        null,
        false,
        from.clone().add(new THREE.Vector3(0, (i % 4) * 0.03, 0)),
        center.clone().add(new THREE.Vector3(0, i * 0.015, 0)),
        baseDelay + i * stagger,
        dur,
        0.5,
        (i % 2 === 0 ? -1 : 1) * 0.16
      );
    }
    this.spawnPopSprite(
      new THREE.Vector3(DRAW_PILE_POS.x, 0.3, DRAW_PILE_POS.z),
      this.textures.getVfxBadge('SHUFFLE!', '#f59e0b', '#111318', '#fff7d6'),
      1.45,
      0.56 / speedMult
    );
    return baseDelay + (cardCount - 1) * stagger + dur;
  }

  /** Plays a true one-by-one round-robin deal (hands start EMPTY during shuffle!) + starter flip! */
  private spawnOpeningDeal(view: UnoClientView, speedMult: number): number {
    const shuffleEnd = this.spawnShuffleAnimation(0, speedMult);
    const dealStart = shuffleEnd + 0.08 / speedMult;
    const seats = view.turnOrder.length > 0 ? view.turnOrder : view.players.map((p) => p.id);
    const baseStagger = seats.length >= 5 ? 0.058 : 0.085;
    const stagger = baseStagger / speedMult;
    const flyDur = 0.29 / speedMult;
    const maxHandSize = Math.max(1, ...view.players.map((p) => p.handCount));
    const dealtCounts: Record<string, number> = {};
    for (const pid of seats) dealtCounts[pid] = 0;
    this.activeDealCounts = dealtCounts;

    let idx = 0;
    let viewerDealtCount = 0;
    for (let r = 0; r < maxHandSize; r++) {
      for (const pid of seats) {
        const player = view.players.find((p) => p.id === pid);
        if (!player || r >= player.handCount) continue;
        const dest = this.getActorWorldOrigin(pid);
        const launchDelay = dealStart + idx * stagger;
        this.spawnFlyingCard(
          null,
          false,
          new THREE.Vector3(DRAW_PILE_POS.x, 0.36, DRAW_PILE_POS.z),
          dest,
          launchDelay,
          flyDur,
          1.05,
          (Math.random() - 0.5) * 0.22
        );
        // Satisfying crisp card flick SFX synced to each dealt card launch
        this.scheduledActions.push({
          delay: launchDelay,
          run: () => {
            soundEngine.playCardDeal();
          },
        });
        const arriveAt = launchDelay + flyDur;
        if (pid === this.viewerId) {
          const cardToAdd = view.myHand[viewerDealtCount];
          viewerDealtCount++;
          if (cardToAdd) {
            this.scheduledActions.push({
              delay: arriveAt,
              run: () => {
                this.insertCardIntoHand(cardToAdd);
              },
            });
          }
        } else {
          this.scheduledActions.push({
            delay: arriveAt,
            run: () => {
              dealtCounts[pid] = (dealtCounts[pid] ?? 0) + 1;
              this.rebuildOpponentsWithCounts(view, this.viewerId, null, dealtCounts);
            },
          });
        }
        idx++;
      }
    }
    const dealEnd = dealStart + Math.max(0, idx - 1) * stagger + flyDur;
    if (view.topDiscard) {
      const slot = this.getDiscardTransform(view.topDiscard.id, 0, 1);
      this.spawnTossedCard(
        view.topDiscard,
        true,
        new THREE.Vector3(DRAW_PILE_POS.x, 0.4, DRAW_PILE_POS.z),
        new THREE.Vector3(0.42, 0.22, -0.05),
        new THREE.Vector3(
          DISCARD_PILE_POS.x + slot.x,
          DISCARD_PILE_POS.y + slot.y,
          DISCARD_PILE_POS.z + slot.z
        ),
        dealEnd + 0.08 / speedMult,
        0.34 / speedMult,
        1.1,
        slot.yaw
      );
      this.spawnShockwave(
        DISCARD_PILE_POS,
        UNO_3D_COLOR_HEX[view.activeColor],
        3.6,
        0.46 / speedMult,
        dealEnd + 0.22 / speedMult
      );
      return dealEnd + 0.34 / speedMult;
    }
    return dealEnd + 0.05;
  }

  /** Smoothly inserts a newly dealt/drawn card into the persistent fan with zero pop! */
  private insertCardIntoHand(card: UnoCard): void {
    if (this.handEntries.some((e) => e.card.id === card.id)) return;
    const { group, hitMesh, haloMesh } = this.createRoundedCard(card, true, {
      dimmed: false,
      halo: false,
    });
    group.position.set(0, 0.85, 3.2);
    group.scale.set(0.65, 0.65, 0.65);
    group.rotation.set(Math.PI * 0.2, 0, 0, 'YXZ');
    this.handGroup.add(group);
    this.handEntries.push({
      card,
      group,
      hitMesh,
      haloMesh,
      basePos: group.position.clone(),
      baseRot: group.rotation.clone(),
      baseAngle: 0,
      baseScale: 0.86,
      playable: false,
      selected: false,
    });
    this.reflowHandTargets(null, null);
  }

  /** Plays a prism 4-color burst for Wild / Wild +4 cards. */
  private spawnWildPrismBurst(delay: number, speedMult: number): void {
    const colors = [
      UNO_3D_COLOR_HEX.red,
      UNO_3D_COLOR_HEX.yellow,
      UNO_3D_COLOR_HEX.green,
      UNO_3D_COLOR_HEX.blue,
    ];
    colors.forEach((hex, idx) => {
      this.spawnShockwave(
        DISCARD_PILE_POS,
        hex,
        3.2 + idx * 0.65,
        0.56 / speedMult,
        delay + idx * (0.055 / speedMult)
      );
    });
  }

  private spawnReshuffleRibbon(speedMult: number): number {
    const count = 6;
    const stagger = 0.05 / speedMult;
    const flyDur = 0.32 / speedMult;
    for (let i = 0; i < count; i++) {
      this.spawnFlyingCard(
        null,
        false,
        DISCARD_PILE_POS.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.2, 0.12, (Math.random() - 0.5) * 0.2)),
        DRAW_PILE_POS.clone().add(new THREE.Vector3(0, 0.22 + i * 0.02, 0)),
        i * stagger,
        flyDur,
        1.05,
        Math.PI * (i % 2 === 0 ? 0.5 : -0.5)
      );
    }
    return this.spawnShuffleAnimation((count - 1) * stagger + flyDur * 0.7, speedMult);
  }

  private startNextQueuedStep(): void {
    const step = this.animQueue.shift();
    if (!step || !this.displayedView) {
      this.activeStep = null;
      return;
    }

    this.activeStep = step;
    step.onStart?.();

    const prev = this.displayedView;
    const next = step.view;
    const speedMult = this.animQueue.length >= 2 ? 1.65 : 1.0;

    let maxDur = 0.08;
    const topChanged =
      next.topDiscard?.id && next.topDiscard.id !== prev.topDiscard?.id;
    const wasOptimistic =
      Boolean(this.pendingOptimisticCardId) &&
      next.topDiscard?.id === this.pendingOptimisticCardId;
    if (this.pendingOptimisticCardId) {
      this.pendingOptimisticCardId = null;
    }

    // Opening round: empty hands during shuffle, then deal ONE BY ONE!
    if (step.events.some((e) => e.kind === 'start')) {
      this.rebuildDrawPile(108);
      this.rebuildDiscardPile([]);
      this.rebuildOpponentsWithCounts(next, this.viewerId, null, {});
      this.clearGroup(this.handGroup);
      this.handEntries = [];
      const dealTotal = this.spawnOpeningDeal(next, speedMult);
      this.setTargetActiveColor(UNO_3D_COLOR_HEX[next.activeColor]);
      this.isMyTurn = false;
      this.canDrawNow = false;
      this.stepTimer = 0;
      this.stepDuration = dealTotal;
      return;
    }

    if (next.direction !== prev.direction) {
      this.currentDirection = next.direction;
      this.arrowRingMat.map = this.textures.getDirectionArrowTexture(next.direction);
      this.arrowRingMat.needsUpdate = true;
      this.arrowSpinBoost = 8.2;
      this.spawnShockwave(
        new THREE.Vector3(0, 0.05, -0.1),
        UNO_3D_COLOR_HEX[next.activeColor],
        5.2,
        0.65 / speedMult
      );
      this.spawnShockwave(
        new THREE.Vector3(0, 0.06, -0.1),
        '#ffffff',
        3.6,
        0.48 / speedMult,
        0.08 / speedMult
      );
      this.spawnPopSprite(
        new THREE.Vector3(0, 0.4, -0.1),
        this.textures.getVfxBadge('REVERSE!', UNO_3D_COLOR_HEX[next.activeColor]),
        1.75,
        0.78 / speedMult
      );
      maxDur = Math.max(maxDur, 0.34 / speedMult);
    }

    let playCardLandsAt = 0;
    let reshuffleEndAt = 0;

    for (const ev of step.events) {
      if (ev.kind === 'reshuffle') {
        reshuffleEndAt = this.spawnReshuffleRibbon(speedMult);
        maxDur = Math.max(maxDur, reshuffleEndAt + 0.12 / speedMult);
      }
    }

    for (const ev of step.events) {
      if (
        (ev.kind === 'play' ||
          ev.kind === 'skip' ||
          ev.kind === 'reverse' ||
          ev.kind === 'draw2' ||
          ev.kind === 'wild' ||
          ev.kind === 'wild4' ||
          ev.kind === 'stack') &&
        topChanged &&
        next.topDiscard
      ) {
        const origin = this.getActorWorldOrigin(ev.actorId);
        // Exact deterministic discard landing slot -> ZERO teleport/snap on landing!
        const shownCount = Math.min(8, next.recentDiscards.length);
        const slot = this.getDiscardTransform(
          next.topDiscard.id,
          Math.max(0, shownCount - 1),
          Math.max(1, shownCount)
        );
        const dest = new THREE.Vector3(
          DISCARD_PILE_POS.x + slot.x,
          DISCARD_PILE_POS.y + slot.y,
          DISCARD_PILE_POS.z + slot.z
        );
        const dir = new THREE.Vector3().subVectors(dest, origin);
        dir.y = 0;
        const dist = Math.max(0.1, dir.length());
        dir.normalize();
        const landOffset = Math.min(1.05, dist * 0.26);
        const landSpot = new THREE.Vector3(
          dest.x - dir.x * landOffset,
          0.08,
          dest.z - dir.z * landOffset
        );
        const flyDur = 0.34 / speedMult;
        if (!wasOptimistic) {
          // Immediately remove card from opponent fan OR detach actual local card mesh!
          if (ev.actorId === this.viewerId && next.topDiscard) {
            const idx = this.handEntries.findIndex((e) => e.card.id === next.topDiscard!.id);
            if (idx !== -1) {
              const [removed] = this.handEntries.splice(idx, 1);
              if (removed.haloMesh) {
                removed.group.remove(removed.haloMesh);
                removed.haloMesh = null;
              }
              this.handGroup.remove(removed.group);
              this.fxGroup.add(removed.group);
              this.reflowHandTargets(null, null);
              this.flyingCards.push({
                obj: removed.group,
                start: removed.group.position.clone(),
                mid: landSpot,
                end: dest,
                startRot: removed.group.rotation.clone(),
                endRot: new THREE.Euler(0, slot.yaw, 0),
                arcHeight: 1.15,
                elapsed: 0,
                delay: 0,
                duration: flyDur,
                slideFraction: 0.28,
                spinY: (Math.random() - 0.5) * 0.28,
              });
            } else {
              this.spawnTossedCard(next.topDiscard, true, origin, landSpot, dest, 0, flyDur, 1.15, slot.yaw);
            }
          } else {
            // Visually shrink the acting opponent's fan right as their card leaves!
            const activeId = next.turnOrder[next.activePlayerIndex] ?? null;
            this.rebuildOpponents(next, this.viewerId, activeId);
            this.spawnTossedCard(next.topDiscard, true, origin, landSpot, dest, 0, flyDur, 1.15, slot.yaw);
          }
          playCardLandsAt = flyDur * 0.85;
          maxDur = Math.max(maxDur, flyDur + 0.05 / speedMult);
        } else {
          playCardLandsAt = 0.06;
          maxDur = Math.max(maxDur, 0.12);
        }

        if (ev.kind === 'wild') {
          this.spawnWildPrismBurst(playCardLandsAt * 0.85, speedMult);
          this.spawnPopSprite(
            new THREE.Vector3(DISCARD_PILE_POS.x, 0.4, DISCARD_PILE_POS.z),
            this.textures.getVfxBadge(next.activeColor.toUpperCase(), UNO_3D_COLOR_HEX[next.activeColor]),
            1.65,
            0.78 / speedMult
          );
          this.cameraShake = 0.11;
        } else if (ev.kind === 'wild4') {
          const stackAmt = ev.amount ?? 4;
          const intensity = Math.min(2.0, 1 + Math.max(0, stackAmt - 4) * 0.14);
          this.spawnWildPrismBurst(playCardLandsAt * 0.85, speedMult);
          this.spawnPopSprite(
            new THREE.Vector3(DISCARD_PILE_POS.x, 0.45, DISCARD_PILE_POS.z),
            this.textures.getVfxBadge(`+${stackAmt}!`, '#111318', '#ffd200', '#ff3b45'),
            2.05 * intensity,
            0.85 / speedMult
          );
          this.cameraShake = Math.min(0.28, 0.16 * intensity);
        } else if (ev.kind === 'draw2' || ev.kind === 'stack') {
          const stackAmt = ev.amount ?? 2;
          const intensity = Math.min(2.0, 1 + Math.max(0, stackAmt - 2) * 0.12);
          this.spawnShockwave(DISCARD_PILE_POS, UNO_3D_COLOR_HEX[next.activeColor], 3.8 * intensity, 0.5 / speedMult, playCardLandsAt * 0.85);
          this.spawnShockwave(DISCARD_PILE_POS, '#ffffff', 2.4 * intensity, 0.38 / speedMult, playCardLandsAt * 0.95);
          this.spawnPopSprite(
            new THREE.Vector3(DISCARD_PILE_POS.x, 0.42, DISCARD_PILE_POS.z),
            this.textures.getVfxBadge(`+${stackAmt}!`, '#e81123', '#ffffff', '#ffd200'),
            1.8 * intensity,
            0.76 / speedMult
          );
          this.cameraShake = Math.min(0.26, 0.12 * intensity);
        } else if (next.activeColor !== prev.activeColor) {
          this.spawnShockwave(
            new THREE.Vector3(0, 0.05, -0.1),
            UNO_3D_COLOR_HEX[next.activeColor],
            4.2,
            0.52 / speedMult,
            playCardLandsAt * 0.85
          );
        }

        if (ev.kind === 'skip' && ev.targetId) {
          const skipPos = this.getActorWorldOrigin(ev.targetId);
          this.spawnPopSprite(skipPos, this.textures.getSkipBurstTexture(), 1.6, 0.65 / speedMult);
          this.spawnShockwave(new THREE.Vector3(skipPos.x, 0.08, skipPos.z), '#ff2d38', 2.0, 0.45 / speedMult);
          this.seatShakes.push({ playerId: ev.targetId, elapsed: 0, duration: 0.34 / speedMult });
          maxDur = Math.max(maxDur, 0.42 / speedMult);
        }
      }

      if (
        ev.kind === 'draw' ||
        ev.kind === 'catch' ||
        ev.kind === 'power_penalty' ||
        ev.kind === 'challenge_win' ||
        ev.kind === 'challenge_fail'
      ) {
        const recipientId =
          ev.kind === 'draw' || ev.kind === 'power_penalty' || ev.kind === 'challenge_fail'
            ? ev.actorId
            : ev.targetId;
        const dest = this.getActorWorldOrigin(recipientId);
        const drawCount = Math.min(8, Math.max(1, ev.amount ?? 1));
        const stagger = 0.055 / speedMult;
        const flyDur = 0.25 / speedMult;
        const baseDelay = Math.max(
          reshuffleEndAt > 0 ? reshuffleEndAt + 0.04 / speedMult : 0,
          playCardLandsAt > 0 ? playCardLandsAt + 0.05 / speedMult : 0
        );
        const prevIds = new Set(prev.myHand.map((c) => c.id));
        const newlyDrawnForViewer =
          recipientId === this.viewerId ? next.myHand.filter((c) => !prevIds.has(c.id)) : [];
        for (let i = 0; i < drawCount; i++) {
          const launchDelay = baseDelay + i * stagger;
          this.spawnFlyingCard(
            null,
            false,
            new THREE.Vector3(DRAW_PILE_POS.x, 0.38, DRAW_PILE_POS.z),
            dest,
            launchDelay,
            flyDur,
            1.2 + (i % 2) * 0.22,
            (Math.random() - 0.5) * 0.25
          );
          if (recipientId === this.viewerId && newlyDrawnForViewer[i]) {
            const cardToInsert = newlyDrawnForViewer[i];
            this.scheduledActions.push({
              delay: launchDelay + flyDur,
              run: () => this.insertCardIntoHand(cardToInsert),
            });
          }
        }
        if (ev.kind === 'catch' && recipientId) {
          this.spawnPopSprite(dest, this.textures.getVfxBadge('CAUGHT!', '#e81123'), 1.7, 0.78 / speedMult);
          this.seatShakes.push({ playerId: recipientId, elapsed: 0, duration: 0.4 / speedMult });
        } else if (ev.kind === 'power_penalty' && recipientId) {
          this.spawnPopSprite(dest, this.textures.getVfxBadge('NO POWER! +2', '#f59e0b', '#111318'), 1.85, 0.82 / speedMult);
          this.seatShakes.push({ playerId: recipientId, elapsed: 0, duration: 0.4 / speedMult });
        }
        maxDur = Math.max(
          maxDur,
          baseDelay + (drawCount - 1) * stagger + flyDur + 0.14 / speedMult
        );
        if (drawCount >= 2) {
          this.cameraShake = Math.max(this.cameraShake, 0.08);
        }
      }

      if (ev.kind === 'uno') {
        const pos = this.getActorWorldOrigin(ev.actorId);
        this.spawnShockwave(new THREE.Vector3(pos.x, 0.08, pos.z), '#ffd200', 2.4, 0.56 / speedMult);
        this.spawnPopSprite(pos, this.textures.getVfxBadge('UNO!', '#ffd200', '#111318', '#e81123'), 1.9, 0.72 / speedMult);
        maxDur = Math.max(maxDur, 0.25 / speedMult);
      }
    }

    if (topChanged && step.events.length === 0 && next.topDiscard) {
      const flyDur = 0.42 / speedMult;
      this.spawnTossedCard(
        next.topDiscard,
        true,
        new THREE.Vector3(0, 1.35, -3.5),
        new THREE.Vector3(0.55, 0.08, -0.8),
        DISCARD_PILE_POS.clone().setY(0.18),
        0,
        flyDur,
        1.25,
        0
      );
      maxDur = Math.max(maxDur, flyDur + 0.1);
    }

    this.setTargetActiveColor(UNO_3D_COLOR_HEX[next.activeColor]);
    this.isMyTurn = false;
    this.canDrawNow = false;
    this.stepTimer = 0;
    this.stepDuration = maxDur;
  }

  private finishActiveStep(): void {
    const step = this.activeStep;
    this.activeStep = null;
    this.activeDealCounts = null;
    if (!step) return;

    this.displayedView = step.view;
    this.discardImpactBounce = 1;
    this.applyViewNow(step.view, this.viewerId);
    step.onComplete?.();

    if (this.animQueue.length > 0) {
      this.startNextQueuedStep();
    }
  }

  private applyViewNow(view: UnoClientView, viewerId: string): void {
    this.currentDirection = view.direction;
    this.arrowRingMat.map = this.textures.getDirectionArrowTexture(view.direction);
    this.arrowRingMat.needsUpdate = true;
    this.setTargetActiveColor(UNO_3D_COLOR_HEX[view.activeColor]);

    const activeId = view.turnOrder[view.activePlayerIndex] ?? null;
    this.isMyTurn = view.phase === 'playing' && activeId === viewerId && !this.activeStep;
    this.canDrawNow = this.isMyTurn && !view.drawnCardId;

    const hasPlayable =
      this.canDrawNow &&
      view.myHand.some((card) =>
        canPlayCard(
          card,
          view.topDiscard,
          view.activeColor,
          view.pendingDraw,
          view.pendingDrawSource,
          view.rules,
          view.myHand.length
        )
      );
    this.mustDrawNow = this.canDrawNow && !hasPlayable;
    if (this.mustDrawNow) {
      const nextLabel = view.pendingDraw > 0 ? `TAKE +${view.pendingDraw}!` : 'DRAW!';
      if (nextLabel !== this.drawHintLabel) {
        this.drawHintLabel = nextLabel;
        (this.drawHintSprite.material as THREE.SpriteMaterial).map = this.textures.getVfxBadge(
          nextLabel,
          view.pendingDraw > 0 ? '#ff2e2e' : '#ffe100',
          view.pendingDraw > 0 ? '#ffe100' : '#111111',
          '#111111'
        );
        (this.drawHintSprite.material as THREE.SpriteMaterial).needsUpdate = true;
      }
    }

    this.rebuildDrawPile(view.drawCount);
    this.rebuildDiscardPile(view.recentDiscards);
    this.rebuildOpponents(view, viewerId, activeId);
    this.rebuildHand(view, this.selectedWildCardId);
  }

  private rebuildDrawPile(drawCount: number): void {
    this.clearGroup(this.drawPileGroup);
    const layers = Math.min(20, Math.max(0, Math.ceil(drawCount / 3)));
    for (let i = 0; i < layers; i++) {
      const { group } = this.createRoundedCard(null, false);
      group.position.set(
        Math.sin(i * 1.7) * 0.008,
        i * (CARD_D + 0.004),
        Math.cos(i * 2.3) * 0.008
      );
      group.rotation.y = Math.sin(i * 1.1) * 0.02;
      this.drawPileGroup.add(group);
    }
  }

  private rebuildDiscardPile(discards: UnoCard[]): void {
    this.clearGroup(this.discardPileGroup);
    const shown = discards.slice(-8);
    shown.forEach((card, idx) => {
      const slot = this.getDiscardTransform(card.id, idx, shown.length);
      const { group } = this.createRoundedCard(card, true);
      group.position.set(slot.x, slot.y, slot.z);
      group.rotation.y = slot.yaw;
      this.discardPileGroup.add(group);
    });
  }

  private rebuildOpponentsWithCounts(
    view: UnoClientView,
    viewerId: string,
    activePlayerId: string | null,
    overrideCounts: Record<string, number>
  ): void {
    const fakeView: UnoClientView = {
      ...view,
      players: view.players.map((p) => ({
        ...p,
        handCount: p.id in overrideCounts ? overrideCounts[p.id] : 0,
      })),
    };
    this.rebuildOpponents(fakeView, viewerId, activePlayerId);
  }

  private rebuildOpponents(
    view: UnoClientView,
    viewerId: string,
    activePlayerId: string | null
  ): void {
    this.clearGroup(this.opponentsGroup);
    this.seatPositions.clear();
    this.seatPlateAnchors.clear();
    this.opponentSeats.clear();

    const order = view.turnOrder.length > 0 ? view.turnOrder : view.players.map((p) => p.id);
    const myIdx = order.indexOf(viewerId);
    const orderedIds =
      myIdx === -1 ? order : [...order.slice(myIdx + 1), ...order.slice(0, myIdx)];
    const opponents = orderedIds
      .map((id) => view.players.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p && p.id !== viewerId));

    const n = opponents.length;
    if (n === 0) return;

    // Seat opponents CLOCKWISE around the table: You (bottom) -> Left -> Top -> Right -> You!
    // Matches direction === 1 (CW) arrows and turn order seamlessly.
    const aspect = this.camera.aspect || 1;
    const isPortrait = aspect < 0.85;

    const arcRadius = isPortrait
      ? n >= 6
        ? 4.45
        : n >= 4
          ? 4.25
          : 3.95
      : n >= 6
        ? 4.95
        : n >= 4
          ? 4.6
          : 4.0;

    // Narrower horizontal arc in portrait phones so outer seats never clip off-screen!
    const minAngle = isPortrait
      ? n === 1
        ? Math.PI
        : n === 2
          ? Math.PI * 1.16
          : n === 3
            ? Math.PI * 1.26
            : n <= 5
              ? Math.PI * 1.29
              : Math.PI * 1.31
      : n === 1
        ? Math.PI
        : n === 2
          ? Math.PI * 1.22
          : n <= 4
            ? Math.PI * 1.38
            : Math.PI * 1.5;
    const maxAngle = Math.PI * 2 - minAngle;

    const cardScale = isPortrait
      ? n >= 6
        ? 0.44
        : n >= 4
          ? 0.5
          : 0.58
      : n >= 6
        ? 0.54
        : n >= 4
          ? 0.64
          : 0.74;
    const maxVisibleCards = isPortrait
      ? n >= 5
        ? 4
        : 5
      : n >= 6
        ? 5
        : n >= 4
          ? 7
          : 9;
    const fanHalfSpan = isPortrait
      ? n >= 6
        ? 0.34
        : n >= 4
          ? 0.44
          : 0.56
      : n >= 6
        ? 0.42
        : n >= 4
          ? 0.68
          : 0.92;
    const plateScaleX = isPortrait
      ? n >= 4
        ? 1.52
        : n === 3
          ? 1.88
          : 2.15
      : n >= 6
        ? 1.88
        : n >= 4
          ? 2.22
          : 2.55;
    const plateScaleY = plateScaleX * (216 / 680);
    const plateYBase = isPortrait
      ? n >= 6
        ? 1.45
        : n >= 4
          ? 1.62
          : 1.78
      : n >= 6
        ? 1.72
        : 2.02;
    const coasterR = isPortrait ? (n >= 6 ? 0.52 : 0.66) : n >= 6 ? 0.64 : 0.84;

    opponents.forEach((opp, idx) => {
      const angle =
        n === 1 ? Math.PI : minAngle + (idx / (n - 1)) * (maxAngle - minAngle);
      const sx = Math.sin(angle) * arcRadius;
      const sz = Math.cos(angle) * arcRadius - 0.1;

      this.seatPositions.set(opp.id, new THREE.Vector3(sx, 0.72, sz));

      const seat = new THREE.Group();
      seat.position.set(sx, 0, sz);
      seat.lookAt(0, 0, -0.1);

      const isActive = opp.id === activePlayerId && view.phase === 'playing';
      const isCatchable = opp.id === view.unoCatchTargetId;
      const unoState: 'none' | 'uno' | 'catch' = isCatchable
        ? 'catch'
        : opp.handCount === 1 && opp.saidUno
          ? 'uno'
          : 'none';

      // Inlaid seat mat coaster
      const coasterGeo = new THREE.CircleGeometry(coasterR, 32);
      coasterGeo.rotateX(-Math.PI / 2);
      const coasterMat = new THREE.MeshBasicMaterial({
        color: isCatchable ? '#ff3b45' : isActive ? '#ffd200' : opp.accentColor,
        transparent: true,
        opacity: isActive || isCatchable ? 0.36 : 0.14,
        side: THREE.DoubleSide,
      });
      const coaster = new THREE.Mesh(coasterGeo, coasterMat);
      coaster.position.set(0, 0.025, 0);
      seat.add(coaster);

      const ringGeo = new THREE.RingGeometry(
        coasterR - 0.02,
        isActive || isCatchable ? coasterR + 0.14 : coasterR + 0.04,
        32
      );
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: isCatchable ? '#ff3b45' : isActive ? '#ffd200' : opp.accentColor,
        transparent: true,
        opacity: isActive || isCatchable ? 0.95 : 0.52,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(0, 0.03, 0);
      seat.add(ring);

      // Compact separated fanned hand of rounded card-backs (raised above rim + spaced so zero clipping!)
      const shownCount = Math.min(maxVisibleCards, opp.handCount);
      const cardZStep = CARD_D * cardScale + 0.036;
      for (let c = 0; c < shownCount; c++) {
        const t = shownCount === 1 ? 0 : (c / (shownCount - 1)) * 2 - 1;
        const { group: cardGroup } = this.createRoundedCard(null, false);
        cardGroup.scale.set(cardScale, cardScale, cardScale);
        cardGroup.position.set(
          t * Math.min(fanHalfSpan, shownCount * 0.115),
          0.92 * (cardScale / 0.64) + 0.1 - Math.abs(t) * 0.03,
          c * cardZStep
        );
        cardGroup.rotation.order = 'YXZ';
        cardGroup.rotation.x = Math.PI / 2 - 0.24;
        cardGroup.rotation.z = -t * 0.14;
        seat.add(cardGroup);
      }

      // Store crisp HTML nameplate 3D world anchor (projected directly to DOM in landscape/desktop — zero WebGL blur!)
      const anchorY = (n >= 6 ? 1.62 : 1.82) + (n >= 6 && idx % 2 === 1 ? 0.52 : 0);
      this.seatPlateAnchors.set(opp.id, new THREE.Vector3(sx, anchorY, sz));

      this.opponentSeats.set(opp.id, seat);
      this.opponentsGroup.add(seat);
    });
    this.updateSeatPlateProjections();
  }

  private rebuildHand(view: UnoClientView, selectedWildCardId: string | null): void {
    this.clearGroup(this.handGroup);
    this.handEntries = [];

    const cards = view.myHand;
    const n = cards.length;
    if (n === 0) return;

    cards.forEach((card, idx) => {
      const playable =
        this.isMyTurn &&
        (!view.drawnCardId ||
          view.drawnCardId === '__any__' ||
          card.id === view.drawnCardId) &&
        canPlayCard(
          card,
          view.topDiscard,
          view.activeColor,
          view.pendingDraw,
          view.pendingDrawSource,
          view.rules,
          n
        );
      const selected = card.id === selectedWildCardId;
      const slot = this.computeHandSlot(idx, n, playable, selected);

      const { group, hitMesh, haloMesh } = this.createRoundedCard(card, true, {
        dimmed: this.isMyTurn && !playable,
        halo: playable || selected,
      });
      group.scale.set(slot.scale, slot.scale, slot.scale);
      group.position.set(slot.x, slot.y, slot.z);

      group.rotation.order = 'YXZ';
      group.rotation.set(slot.rotX, slot.rotY, slot.rotZ);

      this.handGroup.add(group);
      this.handEntries.push({
        card,
        group,
        hitMesh,
        haloMesh,
        basePos: group.position.clone(),
        baseRot: group.rotation.clone(),
        baseAngle: slot.angle,
        baseScale: slot.scale,
        playable,
        selected,
      });
    });
  }

  private updateRaycast(): void {
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const hitMeshes = this.handEntries.map((e) => e.hitMesh);
    const hits = this.raycaster.intersectObjects(hitMeshes, false);
    if (hits.length > 0) {
      const entry = this.handEntries.find((e) => e.hitMesh === hits[0].object);
      this.hoveredCardId = entry ? entry.card.id : null;
      this.hoveredDraw = false;
      this.renderer.domElement.style.cursor =
        entry?.playable && !this.activeStep ? 'pointer' : 'default';
      return;
    }

    this.hoveredCardId = null;
    if (this.canDrawNow && !this.activeStep) {
      const drawHits = this.raycaster.intersectObject(this.drawHitMesh, false);
      if (drawHits.length > 0) {
        this.hoveredDraw = true;
        this.renderer.domElement.style.cursor = 'pointer';
        return;
      }
    }

    this.hoveredDraw = false;
    this.renderer.domElement.style.cursor = 'default';
  }

  private handlePointerMove = (e: PointerEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.updateRaycast();
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.activeStep) return;
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    // Generous 20px slop so mobile finger taps aren't dropped
    if (dx * dx + dy * dy > 400) return;

    this.handlePointerMove(e);
    if (this.hoveredCardId) {
      const entry = this.handEntries.find((h) => h.card.id === this.hoveredCardId);
      if (entry?.playable) {
        this.callbacks.onPlayCard(entry.card);
        return;
      }
    }
    if (this.hoveredDraw && this.canDrawNow) {
      this.callbacks.onDrawCard();
    }
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.callbacks.onWebGLContextLost?.();
  };

  private handleResize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.fov = w < 640 ? (aspect < 0.6 ? 56 : 52) : h < 520 ? 42 : 44;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
    this.renderer.setSize(w, h);
    if (this.displayedView) {
      this.adjustCameraForPlayerCount(this.displayedView.players.length);
      const activeId = this.activeStep
        ? null
        : this.displayedView.turnOrder[this.displayedView.activePlayerIndex] ?? null;
      this.rebuildOpponents(this.displayedView, this.viewerId, activeId);
    }
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.elapsedTotal += dt;

    if (this.activeStep) {
      this.stepTimer += dt;
      if (
        this.stepTimer >= this.stepDuration &&
        this.flyingCards.length === 0 &&
        this.scheduledActions.length === 0
      ) {
        this.finishActiveStep();
      }
    }

    // Fire timed card-by-card reveal callbacks (opening deal & draws)
    for (let i = this.scheduledActions.length - 1; i >= 0; i--) {
      const sa = this.scheduledActions[i];
      sa.delay -= dt;
      if (sa.delay <= 0) {
        this.scheduledActions.splice(i, 1);
        sa.run();
      }
    }

    // Dynamic ambient lighting smoothly tracks active color!
    this.glowRingMat.color.lerp(this.targetGlowColor, dt * 7);
    this.arrowRingMat.color.lerp(this.targetGlowColor, dt * 7);
    this.centerLight.color.lerp(this.targetGlowColor, dt * 5);
    this.hemiLight.groundColor.lerp(this.targetGroundColor, dt * 3.5);
    this.rimLight.color.lerp(this.targetRimColor, dt * 3.5);
    this.skyMat.color.lerp(this.targetSkyTint, dt * 2.5);

    // True flat Y-axis rotation on tabletop
    this.arrowSpinBoost = THREE.MathUtils.lerp(this.arrowSpinBoost, 0, dt * 3.5);
    this.arrowRingMesh.rotation.y -= this.currentDirection * dt * (0.42 + this.arrowSpinBoost);

    // Keep sunburst backdrop cleanly facing camera with gentle slow energy
    this.skyMesh.lookAt(this.camera.position);
    this.skyMesh.rotation.z += Math.sin(this.elapsedTotal * 0.25) * 0.00018;
    this.motes.rotation.y += dt * 0.03;

    if (this.discardImpactBounce > 0.001) {
      this.discardImpactBounce = Math.max(0, this.discardImpactBounce - dt * 5);
      const b = 1 + Math.sin(this.discardImpactBounce * Math.PI) * 0.09;
      this.discardPileGroup.scale.set(b, 1, b);
    } else {
      this.discardPileGroup.scale.set(1, 1, 1);
    }

    for (let i = this.flyingCards.length - 1; i >= 0; i--) {
      const fc = this.flyingCards[i];
      if (fc.delay > 0) {
        fc.delay -= dt;
        if (fc.delay <= 0) fc.obj.visible = true;
        continue;
      }
      fc.elapsed += dt;
      const rawT = Math.min(1, fc.elapsed / fc.duration);

      if (fc.mid && fc.slideFraction && fc.slideFraction > 0) {
        const airPortion = 1 - fc.slideFraction;
        if (rawT < airPortion) {
          const at = rawT / airPortion;
          const et = easeInOutQuad(at);
          fc.obj.position.lerpVectors(fc.start, fc.mid, et);
          fc.obj.position.y += Math.sin(at * Math.PI) * fc.arcHeight;
          fc.obj.rotation.x = THREE.MathUtils.lerp(fc.startRot.x, 0, easeOutCubic(at));
          fc.obj.rotation.y =
            THREE.MathUtils.lerp(fc.startRot.y, fc.endRot.y + 0.3, et) +
            fc.spinY * Math.sin(at * Math.PI);
          fc.obj.rotation.z = THREE.MathUtils.lerp(fc.startRot.z, 0, at);
        } else {
          // Friction slide along the felt surface toward final stack spot!
          const st = easeOutCubic((rawT - airPortion) / fc.slideFraction);
          fc.obj.position.lerpVectors(fc.mid, fc.end, st);
          fc.obj.rotation.x = 0;
          fc.obj.rotation.y = THREE.MathUtils.lerp(fc.endRot.y + 0.3, fc.endRot.y, st);
          fc.obj.rotation.z = 0;
        }
      } else {
        const t = easeInOutQuad(rawT);
        fc.obj.position.lerpVectors(fc.start, fc.end, t);
        fc.obj.position.y += Math.sin(rawT * Math.PI) * fc.arcHeight;
        fc.obj.rotation.x = THREE.MathUtils.lerp(fc.startRot.x, fc.endRot.x, easeOutCubic(rawT));
        fc.obj.rotation.y =
          THREE.MathUtils.lerp(fc.startRot.y, fc.endRot.y, t) + fc.spinY * Math.sin(rawT * Math.PI);
        fc.obj.rotation.z = THREE.MathUtils.lerp(fc.startRot.z, fc.endRot.z, t);
      }

      if (rawT >= 1) {
        this.fxGroup.remove(fc.obj);
        if (fc.keepOnDiscard) {
          // Park directly on discardPileGroup at its exact resting local offset so it NEVER disappears/flickers!
          fc.obj.position.set(
            fc.end.x - DISCARD_PILE_POS.x,
            fc.end.y - DISCARD_PILE_POS.y,
            fc.end.z - DISCARD_PILE_POS.z
          );
          fc.obj.rotation.set(0, fc.endRot.y, 0);
          this.discardPileGroup.add(fc.obj);
        } else {
          this.disposeObjectTree(fc.obj);
        }
        this.flyingCards.splice(i, 1);
      }
    }

    // Recoil shake on skipped/penalized seats
    for (let i = this.seatShakes.length - 1; i >= 0; i--) {
      const sh = this.seatShakes[i];
      sh.elapsed += dt;
      const seat = this.opponentSeats.get(sh.playerId);
      const t = Math.min(1, sh.elapsed / sh.duration);
      if (seat) {
        seat.rotation.z = Math.sin(t * Math.PI * 5) * (1 - t) * 0.14;
      }
      if (t >= 1) {
        if (seat) seat.rotation.z = 0;
        this.seatShakes.splice(i, 1);
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      const delay = (sw.mesh.userData.delay as number) || 0;
      if (delay > 0) {
        sw.mesh.userData.delay = delay - dt;
        continue;
      }
      sw.elapsed += dt;
      const t = Math.min(1, sw.elapsed / sw.duration);
      const s = 0.5 + easeOutCubic(t) * sw.maxScale;
      sw.mesh.scale.set(s, 1, s);
      (sw.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.9;
      if (t >= 1) {
        this.fxGroup.remove(sw.mesh);
        sw.mesh.geometry.dispose();
        (sw.mesh.material as THREE.MeshBasicMaterial).dispose();
        this.shockwaves.splice(i, 1);
      }
    }

    for (let i = this.popSprites.length - 1; i >= 0; i--) {
      const ps = this.popSprites[i];
      ps.elapsed += dt;
      const t = Math.min(1, ps.elapsed / ps.duration);
      const targetS = (ps.sprite.userData.targetScale as number) || 1.45;
      const s = t < 0.25 ? easeOutCubic(t / 0.25) * targetS : targetS * (1 + (t - 0.25) * 0.16);
      ps.sprite.scale.set(s, s, 1);
      ps.sprite.position.y = ps.baseY + t * 0.42;
      ps.sprite.material.opacity = t > 0.6 ? (1 - t) / 0.4 : 1;
      if (t >= 1) {
        this.fxGroup.remove(ps.sprite);
        ps.sprite.material.dispose();
        this.popSprites.splice(i, 1);
      }
    }

    const showDrawHint = this.mustDrawNow && this.canDrawNow && !this.activeStep;
    this.drawHintRing.visible = showDrawHint;
    this.drawHintSprite.visible = showDrawHint;
    if (showDrawHint) {
      const isPortraitHint = (this.camera.aspect || 1) < 0.85;
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsedTotal * 6.5);
      const rs = 1.0 + pulse * 0.16;
      this.drawHintRing.scale.set(rs, 1, rs);
      this.drawHintMat.opacity = 0.6 + pulse * 0.38;
      const hw = isPortraitHint ? 0.92 : 1.22;
      this.drawHintSprite.scale.set(hw, hw * 0.5, 1);
      this.drawHintSprite.position.y = 1.0 + pulse * 0.14;
    }

    const drawTargetY =
      this.hoveredDraw && this.canDrawNow && !this.activeStep
        ? 0.18
        : showDrawHint
          ? 0.07 + Math.sin(this.elapsedTotal * 5) * 0.04
          : 0.02;
    this.drawPileGroup.position.y = THREE.MathUtils.lerp(
      this.drawPileGroup.position.y,
      drawTargetY,
      dt * 12
    );

    // Natural radial hover pull-out along the fan angle so you can inspect overlapping cards cleanly!
    this.haloMat.opacity = 0.72 + Math.sin(this.elapsedTotal * 5) * 0.22;
    for (let i = 0; i < this.handEntries.length; i++) {
      const entry = this.handEntries[i];
      const hovered = entry.card.id === this.hoveredCardId && !this.activeStep;
      const idleBob =
        entry.playable && !this.activeStep ? Math.sin(this.elapsedTotal * 3 + i * 0.5) * 0.03 : 0;
      const pull = hovered ? (entry.playable ? 0.5 : 0.32) : 0;
      const targetX = entry.basePos.x + Math.sin(entry.baseAngle) * pull * 0.45;
      const targetY = entry.basePos.y + idleBob + Math.cos(entry.baseAngle) * pull;
      const targetZ = entry.basePos.z + (hovered ? 0.14 : 0);
      const targetScale = hovered || entry.selected ? entry.baseScale * 1.14 : entry.baseScale;
      entry.group.position.x = THREE.MathUtils.lerp(entry.group.position.x, targetX, dt * 14);
      entry.group.position.y = THREE.MathUtils.lerp(entry.group.position.y, targetY, dt * 14);
      entry.group.position.z = THREE.MathUtils.lerp(entry.group.position.z, targetZ, dt * 14);
      entry.group.rotation.x = THREE.MathUtils.lerp(entry.group.rotation.x, entry.baseRot.x, dt * 14);
      entry.group.rotation.y = THREE.MathUtils.lerp(entry.group.rotation.y, entry.baseRot.y, dt * 14);
      entry.group.rotation.z = THREE.MathUtils.lerp(entry.group.rotation.z, entry.baseRot.z, dt * 14);
      const s = THREE.MathUtils.lerp(entry.group.scale.x, targetScale, dt * 14);
      entry.group.scale.set(s, s, s);
    }

    if (this.cameraShake > 0.002) {
      this.controls.target.x = this.defaultCamTarget.x + (Math.random() - 0.5) * this.cameraShake;
      this.controls.target.y =
        this.defaultCamTarget.y + (Math.random() - 0.5) * this.cameraShake * 0.5;
      this.cameraShake = THREE.MathUtils.lerp(this.cameraShake, 0, dt * 10);
    } else {
      this.controls.target.lerp(this.defaultCamTarget, dt * 8);
    }

    this.controls.update();
    this.updateSeatPlateProjections();
    this.renderer.render(this.scene, this.camera);
  };

  resetCamera(): void {
    this.camera.position.copy(this.defaultCamPos);
    this.controls.target.copy(this.defaultCamTarget);
    this.controls.update();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObs.disconnect();
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);

    this.clearGroup(this.drawPileGroup);
    this.clearGroup(this.discardPileGroup);
    this.clearGroup(this.opponentsGroup);
    this.clearGroup(this.handGroup);
    this.clearGroup(this.fxGroup);
    this.cardCoreGeo.dispose();
    this.cardFaceGeo.dispose();
    this.cardHaloGeo.dispose();
    this.coreMat.dispose();
    this.backFaceMat.dispose();
    this.haloMat.dispose();
    this.glowRingMat.dispose();
    this.arrowRingMat.dispose();
    this.textures.dispose();
    this.controls.dispose();
    this.envTarget.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
