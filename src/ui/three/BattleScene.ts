import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import type { BattleState, Unit } from '../../engine/battle';
import type { TileType } from '../../engine/battlemap';
import { KINDS, type UnitKind } from '../../engine/units';
import { HEX_R, HEX_W, hexCenter, paintGround } from '../art/battlefield';
import { seasonOf } from '../labels';
import { FrameWatch, keepQuality, type SceneOpt } from './gpu';
import { buildEnv, groundColor, type Env, type RiverMouth } from './battleEnv';
import { boxUV, buildMats, buildUnit, disposeShared, gatehouse, house, massif, palace, passGate, rockGeometry, rubble, tower, wallSeg, type Peak } from './battleModels';
import { GRASS, LEAVES, PINE, broadCrown, flowerGeometry, grassGeometry, pineCrown, trunkGeometry } from './flora';
import { Puffs, Weather } from './particles';
import { cullDry, disposeDeep, mergeStatic, mulberry, smooth } from './sceneUtil';
import { Surface } from './surface';

/**
 * 3D 전장 — 2D 전장과 같은 칸·같은 규칙을 three.js로 세운다.
 * 땅은 높이를 준 판에 2D 바닥 그림을 입히고, 숲·바위산·집·성벽·성문·본진·다리·부대는 3D 모형으로 올린다(battleModels.ts).
 * 판 바깥은 하늘·들판·숲 띠·먼 산(battleEnv.ts)으로 이어 탁자 위 모형이 아니라 들판의 싸움처럼 보이게 한다.
 * 전법·일기토 때는 카메라가 낮게 내려가 맞붙는 자리를 비춘 뒤 돌아온다.
 * 땅·물·풀잎의 겉모습은 surface.ts, 비·눈·먼지·불티는 particles.ts가 맡는다.
 * 화면(React)은 칸 누르기와 수치만 맡고, 이 클래스는 그리기와 움직임만 맡는다.
 */

const S = 1 / HEX_R;                       // 2D 픽셀 → 3D 단위(칸 반지름 = 1)
const FONT = '"Cheonha Serif", "Noto Serif KR", serif';

const HEIGHT: Record<TileType, number> = {
  plain: 0, road: 0, forest: 0.06, hill: 0.5, mountain: 1.05, peak: 1.7, marsh: -0.08, water: -0.42, ford: -0.2, bridge: -0.42,
  village: 0.02, dam: 0.3, wall: 0.14, gate: 0.14, pass: 0.7, inner: 0.14, keep: 0.2, breach: 0.12,
};
const WATERY = new Set<TileType>(['water', 'ford', 'bridge']);
/** 바닥을 판 밖으로 넓히는 폭(단위) */
const MARGIN = 6;
/** 물 높이 */
const WATER = -0.16;
const WALLISH = new Set<TileType>(['wall', 'gate', 'breach']);
const DIRS_EVEN: [number, number][] = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const DIRS_ODD: [number, number][] = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];

export interface Overlay { q: number; r: number; kind: 'reach' | 'target' | 'special'; label?: string; color?: string }
export type Fx =
  | { id: number; type: 'float'; q: number; r: number; text: string; color: string; delay: number }
  | { id: number; type: 'shot'; from: [number, number]; to: [number, number]; delay: number; volley: number; fire?: boolean; stone?: boolean }
  | { id: number; type: 'lunge'; uid: number; to: [number, number] }
  | { id: number; type: 'shake' }
  /** 낮게 내려가 비추는 연출(전법·일기토) */
  | { id: number; type: 'cine'; from: [number, number]; to: [number, number] };

interface UnitView {
  g: THREE.Group;
  body: THREE.Group;
  /** 진형이 볼 방향(라디안) */
  face: number;
  flag: THREE.Mesh;
  bar: THREE.Sprite;
  barKey: string;
  ring: THREE.Mesh;
  key: string;
  at: THREE.Vector3;
  from: THREE.Vector3;
  t0: number;
  lungeTo: THREE.Vector3 | null;
  lungeT0: number;
  /** 병사 무리와 제자리 행렬(행군 때 들썩이고 돌아온다) */
  troops: THREE.InstancedMesh[];
  base: THREE.Matrix4[][];
  /** 들썩이는 중인가 */
  stir: boolean;
  dust: number;
  hit: boolean;
}

interface Anim { t0: number; dur: number; step: (k: number) => void; done?: () => void }

const tex = (cv: HTMLCanvasElement) => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };

function textSprite(text: string, color: string, size = 64, stroke = '#120a04'): THREE.Sprite {
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d')!;
  ctx.font = `800 ${size}px ${FONT}`;
  const w = Math.ceil(ctx.measureText(text).width + size * 0.5);
  cv.width = w; cv.height = Math.ceil(size * 1.4);
  ctx.font = `800 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = size * 0.16;
  ctx.strokeStyle = stroke;
  ctx.strokeText(text, w / 2, cv.height / 2);
  ctx.fillStyle = color;
  ctx.fillText(text, w / 2, cv.height / 2);
  const m = new THREE.SpriteMaterial({ map: tex(cv), depthTest: false, transparent: true });
  const sp = new THREE.Sprite(m);
  const k = 0.0062;
  sp.scale.set(cv.width * k, cv.height * k, 1);
  sp.userData.w = sp.scale.x;
  sp.userData.h = sp.scale.y;
  sp.renderOrder = 10;
  return sp;
}

/* 매 장면 새로 만들지 않으려고 돌려 쓰는 것 */
const STEP = new THREE.Matrix4();
const TMP = new THREE.Vector3();
const SHAKE = new THREE.Vector3();

export class BattleScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: MapControls;
  private el: HTMLElement;
  private W = 0;
  private H = 0;
  private heights: Float32Array = new Float32Array(0);
  private hgW = 0;
  private hgH = 0;
  private terrain: THREE.Group = new THREE.Group();
  private ground: THREE.Mesh | null = null;
  private tiles: TileType[] = [];
  private surface: Surface;
  private water: ReturnType<Surface['water']>;
  private weather: Weather;
  private puffs: Puffs;
  /** 불타는 칸 가운데(연기·불티가 오르는 자리) */
  private burning: THREE.Vector3[] = [];
  private lastT = 0;
  /** 넓힌 판의 실제 폭(격자에 맞춰 조금 다르다) */
  private margin = new THREE.Vector2(MARGIN, MARGIN);
  private overlays = new THREE.Group();
  private fxg = new THREE.Group();
  private fires = new THREE.Group();
  private labels = new THREE.Group();
  private units = new Map<number, UnitView>();
  private anims: Anim[] = [];
  private fieldKey = '';
  private raf = 0;
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private clock = new THREE.Timer();
  private shakeT = -1;
  private ro: ResizeObserver;
  private flameTex: THREE.Texture;
  private glowTex: THREE.Texture;
  private seen = new Set<number>();
  private disposed = false;
  private ready = false;
  private low: boolean;
  /** 휴대폰처럼 작은 화면이거나 낮은 화질 — 풀·잎을 줄인다(작아서 티가 나지 않는다) */
  private lite: boolean;
  private watch: FrameWatch;
  private env: Env | null = null;
  private lookKey = '';
  /** 연출 카메라가 도는 중이면 끝나는 시각 */
  private cineUntil = -1;

  constructor(el: HTMLElement, opt: SceneOpt = {}) {
    this.el = el;
    this.low = !!opt.low;
    /* 느리면 한 번 화질을 낮춰 보고, 그래도 느리면 바깥에 알린다 */
    this.watch = new FrameWatch(() => { if (keepQuality()) return; if (!this.low) { this.degrade(); this.watch.reset(); } else opt.onSlow?.(); });
    this.renderer = new THREE.WebGLRenderer({ antialias: !this.low, alpha: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    /* 그림자는 GPU 기기면 휴대폰에서도 켠다(작은 화면은 그림자 지도를 줄여서) */
    const small = Math.min(window.innerWidth, window.innerHeight) < 700;
    this.lite = this.low || Math.min(window.innerWidth, window.innerHeight) < 500;
    this.renderer.setPixelRatio(this.low ? 1 : Math.min(this.lite ? 1.6 : 2, window.devicePixelRatio || 1));
    this.surface = new Surface(this.lite);
    this.water = this.surface.water();
    const shadows = !this.low;
    this.renderer.shadowMap.enabled = shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    el.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = 'sg-bt3d-canvas';

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 2000);
    this.scene.background = new THREE.Color('#d8e7ee');

    this.hemi = new THREE.HemisphereLight('#e4f1ff', '#6f6446', 1.35);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff0d4', 2.5);
    this.sun.position.set(-18, 30, 14);
    this.sun.castShadow = shadows;
    this.sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.025;
    this.scene.add(this.sun, this.sun.target);
    this.weather = new Weather(this.surface.time, this.low);
    this.puffs = new Puffs(this.low);
    this.scene.add(this.terrain, this.overlays, this.fires, this.labels, this.fxg, this.weather.group, this.puffs.points);

    this.controls = new MapControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false;
    /* 낮게 눕혀 병사 눈높이 가까이까지 볼 수 있다 */
    this.controls.maxPolarAngle = 1.4;
    this.controls.minPolarAngle = 0.3;
    this.controls.minDistance = 2.5;
    this.controls.maxDistance = 60;
    this.controls.zoomToCursor = true;

    const fc = document.createElement('canvas');
    fc.width = 64; fc.height = 96;
    const fx = fc.getContext('2d')!;
    /* 물방울꼴 불꽃 — 부드러운 덩이를 위로 갈수록 좁고 옅게 겹쳐 가장자리가 끊기지 않게 */
    fx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 9; k++) {
      const f = k / 8, y = 70 - f * 52, r = 24 * (1 - f * 0.72);
      const gr = fx.createRadialGradient(32, y, 0, 32, y, r);
      gr.addColorStop(0, `rgba(255,${Math.round(150 - f * 70)},${Math.round(50 - f * 40)},${0.34 - f * 0.1})`);
      gr.addColorStop(1, 'rgba(200,40,0,0)');
      fx.fillStyle = gr;
      fx.fillRect(0, 0, 64, 96);
    }
    this.flameTex = tex(fc);
    (this.flameTex as THREE.Texture & { shared?: boolean }).shared = true;

    const lc = document.createElement('canvas');
    lc.width = lc.height = 64;
    const lx = lc.getContext('2d')!;
    const lg = lx.createRadialGradient(32, 32, 0, 32, 32, 32);
    lg.addColorStop(0, 'rgba(255,255,255,0.9)'); lg.addColorStop(0.5, 'rgba(255,255,255,0.3)'); lg.addColorStop(1, 'rgba(255,255,255,0)');
    lx.fillStyle = lg; lx.fillRect(0, 0, 64, 64);
    this.glowTex = tex(lc);
    (this.glowTex as THREE.Texture & { shared?: boolean }).shared = true;

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();
    this.loop();
  }

  /* ───────── 좌표 ───────── */

  private world(q: number, r: number): THREE.Vector3 {
    const [x, y] = hexCenter(q, r);
    return new THREE.Vector3(x * S, this.standAt(x * S, y * S), y * S);
  }

  /** 딛고 설 높이 — 다리 위는 널판, 물은 수면(배가 뜨는 높이), 그 밖은 땅 */
  private standAt(x: number, z: number): number {
    const h = this.toHex(x / S, z / S);
    const g = this.heightAt(x, z);
    if (h && this.tiles[h[1] * this.W + h[0]] === 'bridge') return Math.max(g, -0.03);
    return Math.max(g, h && this.tiles[h[1] * this.W + h[0]] === 'ford' ? WATER - 0.05 : WATER - 0.02);
  }

  /** 땅 높이(높이 격자에서 겹선형으로) */
  heightAt(x: number, z: number): number {
    if (!this.hgW) return 0;
    const gx = (x / (this.W * HEX_W * S + HEX_W * S / 2)) * (this.hgW - 1);
    const gz = (z / ((this.H * 1.5 + 0.5) * HEX_R * S)) * (this.hgH - 1);
    const x0 = Math.max(0, Math.min(this.hgW - 2, Math.floor(gx))), z0 = Math.max(0, Math.min(this.hgH - 2, Math.floor(gz)));
    const fx = Math.min(1, Math.max(0, gx - x0)), fz = Math.min(1, Math.max(0, gz - z0));
    const h = (i: number, j: number) => this.heights[j * this.hgW + i];
    return (h(x0, z0) * (1 - fx) + h(x0 + 1, z0) * fx) * (1 - fz) + (h(x0, z0 + 1) * (1 - fx) + h(x0 + 1, z0 + 1) * fx) * fz;
  }

  /** 화면 점 → 칸 */
  pick(clientX: number, clientY: number): [number, number] | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    /* 부대를 먼저 */
    const bodies = [...this.units.values()].map((u) => u.g);
    const hitU = ray.intersectObjects(bodies, true)[0];
    if (hitU) {
      let o: THREE.Object3D | null = hitU.object;
      while (o && o.userData.qr === undefined) o = o.parent;
      if (o) return o.userData.qr as [number, number];
    }
    if (!this.ground) return null;
    const hit = ray.intersectObject(this.ground, false)[0];
    if (!hit) return null;
    return this.toHex(hit.point.x / S, hit.point.z / S);
  }

  private toHex(px: number, py: number): [number, number] | null {
    const X = px - HEX_W / 2, Y = py - HEX_R;
    const qa = ((Math.sqrt(3) / 3) * X - Y / 3) / HEX_R;
    const ra = ((2 / 3) * Y) / HEX_R;
    let rx = Math.round(qa), rz = Math.round(ra), ry = Math.round(-qa - ra);
    const dx = Math.abs(rx - qa), dz = Math.abs(rz - ra), dy = Math.abs(ry + qa + ra);
    if (dx > dy && dx > dz) rx = -ry - rz; else if (dy <= dz) rz = -rx - ry;
    const row = rz, col = rx + (rz - (rz & 1)) / 2;
    if (col < 0 || row < 0 || col >= this.W || row >= this.H) return null;
    return [col, row];
  }

  /* ───────── 땅 ───────── */

  setField(bs: BattleState, month: number) {
    const key = `${month}:${bs.tiles.map((t) => t.t[0] + t.t[1]).join('')}`;
    if (key === this.fieldKey) return;
    const first = !this.fieldKey;
    this.fieldKey = key;
    this.W = bs.W; this.H = bs.H;
    for (const c of [...this.terrain.children]) { this.terrain.remove(c); disposeDeep(c); }
    const fw = (bs.W * HEX_W + HEX_W / 2) * S, fh = (bs.H * 1.5 + 0.5) * HEX_R * S;

    /* 높이 격자 */
    const segX = bs.W * 9, segZ = bs.H * 8;
    this.hgW = segX + 1; this.hgH = segZ + 1;
    this.tiles = bs.tiles.map((t) => t.t);
    const n0 = this.hgW * this.hgH;
    const raw = new Float32Array(n0), wet = new Float32Array(n0), bed = new Float32Array(n0);
    for (let j = 0; j < this.hgH; j++) for (let i = 0; i < this.hgW; i++) {
      const px = (i / segX) * fw / S, py = (j / segZ) * fh / S;
      /* 판 가장자리 톱니(홀수 줄이 반 칸 밀린 틈)는 가까운 칸으로 메운다 */
      const h = this.toHex(px, py) ?? this.toHex(px - HEX_W / 2, py) ?? this.toHex(px + HEX_W / 2, py) ?? this.toHex(px, py - HEX_R / 2) ?? this.toHex(px, py + HEX_R / 2);
      const t = h ? this.tiles[h[1] * bs.W + h[0]] : 'plain';
      const k = j * this.hgW + i;
      if (WATERY.has(t)) { wet[k] = 1; bed[k] = HEIGHT[t]; } else raw[k] = HEIGHT[t];
    }
    this.heights = blur(raw, this.hgW, this.hgH, 2, 2);
    /* 산은 더 뾰족하게: 덜 번진 높이를 섞는다 */
    const sharp = blur(raw, this.hgW, this.hgH, 1, 1);
    /* 물가 — 젖은 칸을 넓게 번지게 해 육각 톱니 대신 부드러운 물굽이로 판다 */
    const wetB = blur(wet, this.hgW, this.hgH, 3, 2), bedB = blur(bed, this.hgW, this.hgH, 3, 2);
    for (let k = 0; k < n0; k++) {
      const n = Math.sin(k * 12.9898) * 43758.5453;
      const land = this.heights[k] * 0.55 + sharp[k] * 0.45 + ((n - Math.floor(n)) - 0.5) * 0.025;
      const w = smooth(0.32, 0.68, wetB[k]);
      this.heights[k] = land * (1 - w) + (wetB[k] > 0.01 ? bedB[k] / wetB[k] : 0) * w;
    }

    /* 바닥 — 판보다 사방 MARGIN만큼 넓게 같은 재질로 이어 그려, 바깥 들판과의 이음새를 숲 띠 속으로 밀어낸다 */
    const M = MARGIN;
    const mx = Math.round(M / (fw / segX)), mz = Math.round(M / (fh / segZ));
    const gw = fw + mx * 2 * (fw / segX), gh = fh + mz * 2 * (fh / segZ);
    const geo = new THREE.PlaneGeometry(gw, gh, segX + mx * 2, segZ + mz * 2);
    geo.rotateX(-Math.PI / 2);
    geo.translate(fw / 2, 0, fh / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k), z = pos.getZ(k);
      const cx = Math.min(fw, Math.max(0, x)), cz = Math.min(fh, Math.max(0, z));
      const out = Math.hypot(x - cx, z - cz), h = this.heightAt(cx, cz);
      /* 판 밖은 가장자리 높이를 0으로 — 산은 짧게, 강바닥은 넓힌 판 끝까지 천천히 올라 바깥 강줄기와 만난다 */
      pos.setY(k, out > 0 ? (h < 0 ? h * (1 - smooth(M * 0.3, M, out)) : h * Math.max(0, 1 - out / 1.5)) - Math.min(0.01, out * 0.01) : h);
    }
    geo.computeVertexNormals();

    /* 물 — 땅과 같은 격자에 깊이를 실어 물가를 셰이더가 자른다. 판 밖에서는 수면이 들판 높이까지 오른다 */
    const wgeo = geo.clone();
    {
      const wp = wgeo.attributes.position as THREE.BufferAttribute;
      const dep = new Float32Array(wp.count);
      for (let k = 0; k < wp.count; k++) {
        const x = wp.getX(k), z = wp.getZ(k);
        const cx = Math.min(fw, Math.max(0, x)), cz = Math.min(fh, Math.max(0, z));
        const ox = Math.abs(x - cx), oz = Math.abs(z - cz);
        dep[k] = WATER - this.heightAt(cx, cz) - Math.min(ox, oz) * 0.3;
        wp.setY(k, WATER + (0.015 - WATER) * smooth(M * 0.3, M, Math.hypot(ox, oz)));
        (wgeo.attributes.normal as THREE.BufferAttribute).setXYZ(k, 0, 1, 0);
      }
      wgeo.setAttribute('aDepth', new THREE.BufferAttribute(dep, 1));
    }
    const board = paintGround(bs, month);
    let cv: HTMLCanvasElement | null = null;
    if (board) {
      const gc = groundColor(seasonOf(month));
      /* 판 그림 가장자리를 들판 빛깔로 번지게 */
      const bx = board.getContext('2d')!;
      bx.setTransform(1, 0, 0, 1, 0, 0);
      const BW = board.width, BH = board.height, e = Math.round(Math.min(BW, BH) * 0.05);
      const fade = (x0: number, y0: number, x1: number, y1: number, rx: number, ry: number, rw: number, rh: number) => {
        const gr = bx.createLinearGradient(x0, y0, x1, y1);
        gr.addColorStop(0, gc); gr.addColorStop(1, gc + '00');
        bx.fillStyle = gr;
        bx.fillRect(rx, ry, rw, rh);
      };
      fade(0, 0, e, 0, 0, 0, e, BH); fade(BW, 0, BW - e, 0, BW - e, 0, e, BH);
      fade(0, 0, 0, e, 0, 0, BW, e); fade(0, BH, 0, BH - e, 0, BH - e, BW, e);
      /* 넓힌 바닥 그림(최대 2048px) — 바깥은 들판 빛깔. 얼룩은 셰이더가 안팎에 똑같이 입힌다 */
      const k = Math.min(1, 2048 / Math.max(BW * gw / fw, BH * gh / fh));
      cv = document.createElement('canvas');
      cv.width = Math.round(BW * gw / fw * k); cv.height = Math.round(BH * gh / fh * k);
      const x = cv.getContext('2d')!;
      x.fillStyle = gc;
      x.fillRect(0, 0, cv.width, cv.height);
      const ox = (cv.width - BW * k) / 2, oz = (cv.height - BH * k) / 2;
      x.drawImage(board, ox, oz, BW * k, BH * k);
    }
    const season = seasonOf(month);
    const mat = new THREE.MeshStandardMaterial({ map: cv ? tex(cv) : null, roughness: 0.95, metalness: 0 });
    if (!this.low) this.surface.ground(mat, { rock: true, bank: new THREE.Color(season === 'winter' ? '#a9a593' : '#8f7f55') });
    this.ground = new THREE.Mesh(geo, mat);
    this.ground.receiveShadow = true;
    this.terrain.add(this.ground);

    /* 판 바깥 세상(처음 한 번) */
    this.water.mat.userData.shared = true;
    this.margin.set(mx * (fw / segX), mz * (fh / segZ));
    if (!this.env) this.env = buildEnv(this.scene, this.surface, this.water.mat, fw / 2, fh / 2, gw, gh, this.mouths(fw, fh), this.lite, !this.low);

    if (bs.tiles.some((t) => WATERY.has(t.t))) {
      const w = new THREE.Mesh(cullDry(wgeo), this.water.mat);
      w.receiveShadow = true;
      w.renderOrder = 1;
      this.terrain.add(w);
    } else wgeo.dispose();

    this.buildProps(bs, month);

    const lc = this.labels;
    for (const c of [...lc.children]) { lc.remove(c); disposeDeep(c); }
    for (const l of bs.labels) {
      const sp = textSprite(l.text, '#fff1cf', 54);
      const p = this.world(l.q, l.r);
      sp.position.set(p.x, p.y + 1.5, p.z - 0.6);
      lc.add(sp);
    }

    /* 빛·그림자 범위 */
    const sh = this.sun.shadow.camera as THREE.OrthographicCamera;
    sh.left = -fw * 0.7; sh.right = fw * 0.7; sh.top = fh * 0.9; sh.bottom = -fh * 0.9; sh.near = 1; sh.far = 90;
    sh.updateProjectionMatrix();
    this.sun.target.position.set(fw / 2, 0, fh / 2);
    this.sun.position.set(fw / 2 - 24, 27, fh / 2 + 13);
    if (first) {
      /* 처음에는 전장 가운데와 사람이 지휘하는 부대 사이를 본다 */
      const side = bs.human[0] ? 0 : 1;
      const mine = bs.units.filter((u) => !u.gone && u.side === side);
      let cx = fw / 2, cz = fh / 2;
      if (mine.length) {
        const ax = mine.reduce((a, u) => a + hexCenter(u.q, u.r)[0] * S, 0) / mine.length;
        const az = mine.reduce((a, u) => a + hexCenter(u.q, u.r)[1] * S, 0) / mine.length;
        cx = cx * 0.45 + ax * 0.55; cz = cz * 0.45 + az * 0.55;
      }
      const wide = this.el.clientWidth / Math.max(1, this.el.clientHeight);
      /* 처음 판을 세울 때는 그리기판 크기가 아직 0일 수 있어 창 크기로도 본다 */
      const narrow = window.innerWidth < 640 || (this.el.clientHeight > 50 && wide < 0.9);
      if (narrow && mine.length) {
        /* 세로 화면(휴대폰)은 전장 전체 대신 내 부대 가까이에서 시작한다 */
        const ax = mine.reduce((a, u) => a + hexCenter(u.q, u.r)[0] * S, 0) / mine.length;
        const az = mine.reduce((a, u) => a + hexCenter(u.q, u.r)[1] * S, 0) / mine.length;
        this.controls.target.set(ax, 0, az);
        this.camera.position.set(ax, 9, az + 10);
      } else {
        const k = wide > 1.2 ? 0.5 : 0.6;
        /* 조금 눕혀 먼 산·하늘이 화면 위에 걸리게 */
        this.controls.target.set(cx, 0, cz + 0.6);
        this.camera.position.set(cx, Math.max(fw, fh) * k, cz + Math.max(fw, fh) * k * 1.05);
      }
      this.controls.update();
    }
  }

  /** 판 가장자리에서 밖으로 나가는 강 — 가장자리를 훑어 물에 잠긴 구간의 단면을 모은다 */
  private mouths(fw: number, fh: number): RiverMouth[] {
    const out: RiverMouth[] = [];
    const sides: { len: number; at: (s: number) => [number, number]; dir: [number, number] }[] = [
      { len: fw, at: (s) => [s, 0], dir: [0, -1] }, { len: fw, at: (s) => [s, fh], dir: [0, 1] },
      { len: fh, at: (s) => [0, s], dir: [-1, 0] }, { len: fh, at: (s) => [fw, s], dir: [1, 0] },
    ];
    for (const sd of sides) {
      const n = Math.ceil(sd.len / 0.2);
      let run: { x: number; z: number; depth: number }[] = [], wet = false;
      const close = () => { if (wet && run.length > 4) out.push({ points: run, dir: sd.dir, bend: out.length % 2 ? 1 : -1 }); run = []; wet = false; };
      for (let i = 0; i <= n; i++) {
        const [x, z] = sd.at((i / n) * sd.len), depth = WATER - this.heightAt(x, z);
        /* 물가 바깥 한 점씩도 넣어 셰이더가 물가를 자르게 한다 */
        const p = { x: x + sd.dir[0] * this.margin.x, z: z + sd.dir[1] * this.margin.y, depth };
        if (depth > 0) { run.push(p); wet = true; } else if (wet) { run.push(p); close(); run = [p]; } else run = [p];
      }
      close();
    }
    return out;
  }

  setWeather(weather: string, month: number) {
    const season = seasonOf(month);
    const key = `${weather}:${season}`;
    if (key === this.lookKey || !this.env) return;
    this.lookKey = key;
    this.env.setLook(weather, season);
    this.weather.set(weather, season);
    const winter = season === 'winter';
    const u = this.water.uniforms;
    u.uShallow.value.set(winter ? '#94a6a4' : weather === '비' ? '#7d8571' : '#8b9b80');
    u.uDeep.value.set(winter ? '#3e5560' : weather === '비' ? '#444f49' : '#3a5a58');
    u.uSky.value.set(weather === '맑음' || weather === '강풍' ? (winter ? '#c3d0d8' : '#afc3cd') : '#a9b3b6');
    u.uChop.value = weather === '강풍' ? 0.75 : weather === '비' ? 0.7 : 0.5;
    this.surface.wind.value = weather === '강풍' ? 2.6 : weather === '비' ? 1.6 : 1;
    this.surface.cloud.value = weather === '맑음' ? 0.26 : weather === '강풍' ? 0.32 : 0;
    this.hemi.color.set(weather === '비' ? '#c9d2d8' : winter ? '#eef3f6' : '#e4f1ff');
    this.sun.intensity = weather === '맑음' ? 3.1 : weather === '강풍' ? 2.3 : 1.2;
    this.sun.color.set(season === 'autumn' && weather === '맑음' ? '#ffe2b8' : '#fff0d4');
    this.hemi.intensity = weather === '맑음' ? 1.05 : 1.6;
  }

  private buildProps(bs: BattleState, month: number) {
    const winter = month >= 10;
    const rnd = mulberry(bs.W * 131 + bs.H * 7 + bs.tiles.length);
    const g = this.terrain;
    /* 성·집·다리는 한데 모아 재질마다 합친다 */
    const fixed = new THREE.Group();
    const add = (m: THREE.Object3D) => { fixed.add(m); };
    /* 성·집은 벽돌·기와·회벽 무늬 재질 */
    const season = seasonOf(month);
    const bm = buildMats(season, this.low ? null : this.surface, this.lite);
    const mats = { wood: bm.wood, earth: bm.earth, plank: bm.plank };

    /* 숲 — 나무 인스턴스 */
    const trees: THREE.Matrix4[] = [], trees2: THREE.Matrix4[] = [], pines: THREE.Matrix4[] = [], stones: THREE.Matrix4[] = [];
    const peaks: Peak[] = [];
    const tufts: THREE.Matrix4[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    const set = (x: number, z: number, sx: number, sy = sx, y = this.heightAt(x, z)) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(up, rnd() * 6), new THREE.Vector3(sx, sy, sx));
    const stone = (x: number, z: number, s: number) => new THREE.Matrix4().compose(new THREE.Vector3(x, this.heightAt(x, z) + s * 0.02, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * 3, rnd() * 6, rnd() * 3)), new THREE.Vector3(s, s * (0.6 + rnd() * 0.4), s));
    const houses: [THREE.Vector3, number, number][] = [];
    bs.tiles.forEach((t, i) => {
      const q = i % bs.W, r = Math.floor(i / bs.W);
      const c = this.world(q, r);
      if (t.t === 'forest') {
        for (let k = 0; k < 9; k++) {
          const a = (k / 9) * Math.PI * 2 + rnd() * 0.6, d = k === 8 ? 0 : 0.35 + rnd() * 0.45;
          const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d * 0.9;
          const s = 0.95 + rnd() * 0.5, kind = rnd();
          (kind < 0.4 ? trees : kind < 0.72 ? trees2 : pines).push(set(x, z, s, s * (0.9 + rnd() * 0.35)));
        }
      } else if (t.t === 'mountain' || t.t === 'peak' || t.t === 'pass') {
        /* 큰 봉우리 하나와 곁가지 둘 — 겹쳐서 능선처럼 */
        const n = t.t === 'pass' ? 2 : 3;
        for (let k = 0; k < n; k++) {
          const a = rnd() * Math.PI * 2, d = t.t === 'pass' ? 0.95 : k === 0 ? rnd() * 0.34 : 0.45 + rnd() * 0.4;
          const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
          const big = k === 0 ? 1 : 0.62 + rnd() * 0.2;
          const hgt = (t.t === 'peak' ? 1.75 : 1.05) * (0.68 + rnd() * 0.62) * big;
          const w = (0.72 + rnd() * 0.36) * (k === 0 ? 1 : 0.85);
          peaks.push({ x, y: this.heightAt(x, z) - 0.12, z, w, h: hgt, snow: t.t === 'peak' || winter });
        }
        /* 산자락 솔숲 */
        for (let k = 0; k < 3; k++) {
          const a = rnd() * Math.PI * 2, x = c.x + Math.cos(a) * 0.92, z = c.z + Math.sin(a) * 0.85, s = 0.75 + rnd() * 0.4;
          if (t.t !== 'pass' && this.heightAt(x, z) > 0) pines.push(set(x, z, s));
        }
      } else if (t.t === 'plain' || t.t === 'hill' || t.t === 'marsh') {
        const reed = t.t === 'marsh';
        for (let k = 0; k < (this.lite ? 34 : 88) * (winter ? 0.3 : 1); k++) {
          const x = c.x + (rnd() - 0.5) * 1.75, z = c.z + (rnd() - 0.5) * 1.6;
          if (this.heightAt(x, z) < WATER + 0.12 - (reed ? 0.1 : 0)) continue;
          const s = 0.75 + rnd() * 0.85;
          tufts.push(set(x, z, s, s * (0.8 + rnd() * 0.6) * (reed ? 2.1 : 1)));
        }
        if (rnd() < 0.35) stones.push(stone(c.x + (rnd() - 0.5) * 1.5, c.z + (rnd() - 0.5) * 1.4, 0.5 + rnd() * 0.9));
      } else if (t.t === 'ford') {
        /* 여울 — 물 위로 드러난 돌 */
        for (let k = 0; k < 9; k++) stones.push(stone(c.x + (rnd() - 0.5) * 1.6, c.z + (rnd() - 0.5) * 1.5, 0.8 + rnd() * 1.1));
      }
      if (t.t === 'village') {
        for (let k = 0; k < 3; k++) houses.push([new THREE.Vector3(c.x + (rnd() - 0.5) * 1.1, 0, c.z + (rnd() - 0.5) * 1), rnd() * 6, 0.9 + rnd() * 0.25]);
      } else if (t.t === 'inner') {
        for (let k = 0; k < 2; k++) houses.push([new THREE.Vector3(c.x + (rnd() - 0.5) * 1, 0, c.z + (rnd() - 0.5) * 0.9), rnd() < 0.5 ? 0 : Math.PI / 2, 0.75 + rnd() * 0.2]);
      }
    });
    /* 넓힌 판(판과 바깥 들판 사이)에도 풀을 잇는다 — 물가는 비운다 */
    const fw = (bs.W * HEX_W + HEX_W / 2) * S, fh = (bs.H * 1.5 + 0.5) * HEX_R * S;
    for (let i = 0; i < (this.lite ? 1800 : 4200); i++) {
      const x = -MARGIN + rnd() * (fw + MARGIN * 2), z = -MARGIN + rnd() * (fh + MARGIN * 2);
      const cx = Math.min(fw, Math.max(0, x)), cz = Math.min(fh, Math.max(0, z));
      if ((x === cx && z === cz) || this.heightAt(cx, cz) < WATER + 0.12) continue;
      const s = 0.75 + rnd() * 0.85;
      tufts.push(set(x, z, s, s, 0));
    }
    const sf = this.surface;
    const tint = new THREE.Color();
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], shadow = true, vary = 0.35) => {
      if (!list.length) { geo.dispose(); mat.dispose(); return null; }
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((m, k) => { im.setMatrixAt(k, m); if (vary) im.setColorAt(k, tint.setScalar(1 - vary / 2 + rnd() * vary)); });
      im.castShadow = shadow; im.receiveShadow = true;
      g.add(im);
      return im;
    };
    const lod = this.lite ? 'mid' : 'near';
    inst(broadCrown(lod), sf.foliage(winter ? 'twig' : 'leaf', LEAVES[season][0], 0.022), trees);
    inst(broadCrown(lod), sf.foliage(winter ? 'twig' : 'leaf', LEAVES[season][1], 0.022), trees2);
    inst(pineCrown(lod), sf.foliage('needle', PINE[season], 0.014), pines);
    inst(trunkGeometry(), new THREE.MeshStandardMaterial({ color: '#54463a', roughness: 1 }), [...trees, ...trees2, ...pines]);
    inst(rockGeometry(), new THREE.MeshStandardMaterial({ color: winter ? '#a9a79f' : '#8d8778', roughness: 1 }), stones);
    const mm = massif(peaks, season, this.lite);
    if (mm) { if (!this.low) sf.weathered(mm.material as THREE.MeshStandardMaterial, { scale: 0.55, stain: 0.5, bump: 0.9 }); g.add(mm); }
    /* 풀포기 — 포기마다 조금씩 다르게. 봄에는 들꽃을 섞는다 */
    if (season === 'spring') for (const [k, c] of ['#fff6e0', '#e6cc6a', '#d9a0b0'].entries()) inst(flowerGeometry(), sf.sway(new THREE.MeshStandardMaterial({ color: c, roughness: 1 }), 0.12, 0.8), tufts.filter((_, i) => i % 27 === k * 5), false, 0);
    const grass = inst(grassGeometry(this.lite ? 3 : 4), sf.foliage('grass', GRASS[season], 0.12), tufts, false, 0.45);
    if (grass) { grass.userData.extra = true; grass.visible = !this.low; }

    houses.forEach(([p, rot, sc], k) => {
      const h = house(bm, k % 3 === 0);
      h.position.set(p.x, this.heightAt(p.x, p.z), p.z);
      h.rotation.y = rot;
      h.scale.setScalar(sc);
      add(h);
    });

    /* 성벽 — 이웃 성벽·성문과 잇는다 */
    const nb = (q: number, r: number) => (r % 2 === 0 ? DIRS_EVEN : DIRS_ODD).map(([dq, dr]) => [q + dq, r + dr] as [number, number]).filter(([x, y]) => x >= 0 && y >= 0 && x < bs.W && y < bs.H);
    const tt = (q: number, r: number) => bs.tiles[r * bs.W + q].t;
    bs.tiles.forEach((t, i) => {
      const q = i % bs.W, r = Math.floor(i / bs.W);
      if (!WALLISH.has(t.t)) return;
      const a = this.world(q, r);
      for (const [nq, nr] of nb(q, r)) {
        if (!WALLISH.has(tt(nq, nr)) || nr * bs.W + nq < i) continue;
        if (t.t === 'breach' || tt(nq, nr) === 'breach') continue;
        const b = this.world(nq, nr);
        add(wallSeg(a, b, bm));
      }
      if (t.t === 'wall') add(tower(a, bm, t.max ? t.hp < t.max * 0.5 : false));
      if (t.t === 'gate') add(gatehouse(a, bm, nb(q, r).filter(([x, y]) => WALLISH.has(tt(x, y))).map(([x, y]) => this.world(x, y))));
      if (t.t === 'breach') add(rubble(a, bm, rnd));
    });
    bs.tiles.forEach((t, i) => {
      const q = i % bs.W, r = Math.floor(i / bs.W);
      const c = this.world(q, r);
      if (t.t === 'keep') add(palace(c, bm));
      if (t.t === 'pass') add(passGate(c, bm));
      if (t.t === 'dam') {
        const m = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.35, 0.6), mats.earth);
        m.position.set(c.x, c.y + 0.12, c.z);
        add(m);
      }
      if (t.t === 'bridge') {
        const link = nb(q, r).find(([x, y]) => !WATERY.has(tt(x, y)) || tt(x, y) === 'bridge');
        const ang = link ? Math.atan2(this.world(link[0], link[1]).z - c.z, this.world(link[0], link[1]).x - c.x) : 0;
        const m = new THREE.Mesh(boxUV(2.1, 0.08, 0.55, 0.55), mats.plank);
        m.position.set(c.x, -0.08, c.z);
        m.rotation.y = -ang;
        add(m);
        /* 다릿발 */
        for (const [l, w] of [[-0.6, -0.2], [-0.6, 0.2], [0.6, -0.2], [0.6, 0.2]] as const) {
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.6, 5), mats.wood);
          leg.position.set(c.x + Math.cos(ang) * l - Math.sin(ang) * w, -0.36, c.z + Math.sin(ang) * l + Math.cos(ang) * w);
          add(leg);
        }
        for (const sd of [-1, 1]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.1, 0.04), mats.wood);
          rail.position.set(c.x - Math.sin(ang) * 0.27 * sd, 0.0, c.z + Math.cos(ang) * 0.27 * sd);
          rail.rotation.y = -ang;
          add(rail);
        }
      }
    });
    for (const m of mergeStatic(fixed)) { m.castShadow = true; m.receiveShadow = true; g.add(m); }
  }

  /* ───────── 부대 ───────── */

  syncUnits(bs: BattleState, colorOf: (u: Unit) => string, labelOf: (u: Unit) => string, sel: number | null, sideToAct: number) {
    const now = this.clock.getElapsed();
    const alive = new Set<number>();
    /* 진형은 적 무리 한가운데를 바라본다 */
    const centre = ([0, 1] as const).map((sd) => {
      const list = bs.units.filter((x) => !x.gone && x.side === sd);
      if (!list.length) return null;
      const c = new THREE.Vector3();
      for (const x of list) c.add(this.world(x.q, x.r));
      return c.divideScalar(list.length);
    });
    for (const u of bs.units) {
      if (u.gone) continue;
      alive.add(u.uid);
      const col = colorOf(u);
      const men = u.kind === '공성' ? 0 : u.kind === '수군' ? (u.troops >= 5000 ? 2 : 1) : u.kind === '기병' ? Math.round(u.troops / 1000) : Math.round(u.troops / 350);
      const key = `${u.kind}:${col}:${men}:${labelOf(u)}:${u.commander}:${u.officer ? 1 : 0}`;
      let v = this.units.get(u.uid);
      const target = this.world(u.q, u.r);
      const foe = centre[u.side === 0 ? 1 : 0];
      const face = foe ? Math.atan2(foe.x - target.x, foe.z - target.z) : u.side === 0 ? Math.PI : 0;
      if (!v || v.key !== key) {
        const old = v;
        if (old) { this.scene.remove(old.g); disposeDeep(old.g); }
        v = this.makeUnit(u, col, labelOf(u));
        v.body.rotation.y = old ? old.body.rotation.y : face;
        v.key = key;
        v.at.copy(old ? old.at : target);
        v.from.copy(v.at);
        v.g.position.copy(v.at);
        this.units.set(u.uid, v);
        this.scene.add(v.g);
        if (!old && this.ready && !this.seen.has(u.uid)) {
          /* 새로 나타난 부대(원군)는 떨어지듯 내려앉는다 */
          v.g.position.y += 3;
          v.from.copy(v.g.position);
          v.t0 = now;
        }
        this.seen.add(u.uid);
      }
      v.g.userData.qr = [u.q, u.r];
      v.face = face;
      if (!v.at.equals(target)) {
        v.from.copy(v.g.position);
        v.at.copy(target);
        v.t0 = now;
      }
      /* 병력 띠 */
      const ratio = Math.max(0, Math.min(1, u.troops / Math.max(1, u.maxTroops)));
      const bk = `${Math.round(ratio * 40)}:${u.troops}:${u.morale > 30 ? 1 : 0}:${u.confused > 0 ? 1 : 0}`;
      if (bk !== v.barKey) { v.barKey = bk; drawBar(v.bar, ratio, u.troops, u.confused > 0); }
      (v.ring.material as THREE.MeshBasicMaterial).opacity = sel === u.uid ? 0.95 : 0.0;
      const dim = u.acted && sideToAct === u.side;
      v.g.scale.setScalar(dim ? 0.92 : 1);
      (v.flag.material as THREE.MeshStandardMaterial).opacity = dim ? 0.55 : 1;
    }
    this.ready = true;
    for (const [uid, v] of this.units) {
      if (alive.has(uid)) continue;
      this.units.delete(uid);
      /* 무너진 부대는 가라앉으며 사라진다 */
      const g = v.g;
      const y0 = g.position.y;
      this.puffs.emit(this.inWater(v.at) ? 'splash' : 'dust', v.at, 26, 0.8, 1.3);
      this.anims.push({ t0: now, dur: 0.7, step: (k) => { g.position.y = y0 - k * 0.8; g.rotation.z = k * 0.5; g.scale.setScalar(1 - k * 0.6); }, done: () => { this.scene.remove(g); disposeDeep(g); } });
    }
  }

  private makeUnit(u: Unit, color: string, label: string): UnitView {
    const g = new THREE.Group();
    const col = new THREE.Color(color);
    const dark = col.clone().multiplyScalar(0.45);
    const M = (c: THREE.ColorRepresentation, rough = 0.7) => new THREE.MeshStandardMaterial({ color: c, roughness: rough, flatShading: true });
    const wood = M('#5a3a1e');
    const kind: UnitKind = u.kind;

    /* 병사 무리(진형) — 세력 색 전포, 장수가 이끌면 앞에 말 탄 장수 */
    const model = buildUnit(kind, color, u.troops, !!u.officer, u.commander, u.uid * 7919 + 13, this.lite);
    const body = model.body;
    g.add(body);

    /* 바닥 진영 테(공격 붉음·수비 푸름) — 땅을 덮지 않게 얇은 고리로 */
    const disc = new THREE.Mesh(new THREE.RingGeometry(0.8, 0.9, 40), new THREE.MeshBasicMaterial({ color: u.side === 0 ? '#ff5a3c' : '#3f86ff', transparent: true, opacity: 0.75, depthWrite: false }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.08;
    disc.renderOrder = 1;
    g.add(disc);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.05, 6, 32), new THREE.MeshBasicMaterial({ color: '#ffe28a', transparent: true, opacity: 0 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.08;
    g.add(ring);

    /* 군기 */
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 1.85, 5), wood);
    pole.position.set(-0.7, 0.92, -0.25);
    pole.castShadow = true;
    g.add(pole);
    if (u.commander) {
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), M('#e7c25a', 0.3));
      knob.position.set(-0.7, 1.87, -0.25);
      g.add(knob);
    }
    const fc = document.createElement('canvas');
    fc.width = 128; fc.height = 160;
    const fx = fc.getContext('2d')!;
    fx.fillStyle = color;
    fx.fillRect(0, 0, 128, 160);
    fx.fillStyle = '#' + col.clone().lerp(new THREE.Color('#ffffff'), 0.45).getHexString();
    fx.fillRect(0, 0, 128, 18);
    fx.fillStyle = '#' + dark.getHexString();
    for (let k = 0; k < 4; k++) { fx.beginPath(); fx.moveTo(118, 30 + k * 34); fx.lineTo(128, 40 + k * 34); fx.lineTo(118, 50 + k * 34); fx.fill(); }
    fx.font = `800 ${label.length > 1 ? 50 : 78}px ${FONT}`;
    fx.textAlign = 'center';
    fx.textBaseline = 'middle';
    fx.lineWidth = 6;
    fx.strokeStyle = 'rgba(0,0,0,0.5)';
    const lines = label.length > 1 ? [label.slice(0, 1), label.slice(1)] : [label];
    lines.forEach((t, k) => { const y = lines.length > 1 ? 62 + k * 52 : 90; fx.strokeText(t, 60, y); fx.fillStyle = '#fff8e8'; fx.fillText(t, 60, y); });
    fx.fillStyle = '#f1e4c3';
    fx.beginPath(); fx.arc(100, 140, 16, 0, Math.PI * 2); fx.fill();
    fx.fillStyle = '#3a2614';
    fx.font = `800 22px ${FONT}`;
    fx.fillText(KINDS[kind].hanja, 100, 141);
    const fgeo = new THREE.PlaneGeometry(0.46, 0.58, 6, 1);
    fgeo.translate(0.23, 0, 0);
    const flag = new THREE.Mesh(fgeo, new THREE.MeshStandardMaterial({ map: tex(fc), side: THREE.DoubleSide, roughness: 0.8, transparent: true }));
    flag.position.set(-0.68, 1.5, -0.25);
    flag.castShadow = true;
    flag.userData.base = (fgeo.attributes.position as THREE.BufferAttribute).array.slice();
    g.add(flag);

    const bar = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, transparent: true }));
    bar.center.set(0.5, 0);
    bar.position.set(0, 1.92, 0);
    bar.renderOrder = 9;
    g.add(bar);

    return { g, body, face: 0, flag, bar, barKey: '', ring, key: '', at: new THREE.Vector3(), from: new THREE.Vector3(), t0: -10, lungeTo: null, lungeT0: -10, troops: model.troops, base: model.base, stir: false, dust: 0, hit: false };
  }

  /* ───────── 칸 표시 ───────── */

  setOverlays(list: Overlay[]) {
    for (const c of [...this.overlays.children]) { this.overlays.remove(c); disposeDeep(c); }
    /* 같은 빛깔·종류끼리 한 덩어리로 — 땅 굴곡을 따라 덮는다 */
    const by = new Map<string, Overlay[]>();
    for (const o of list) {
      const color = o.color ?? (o.kind === 'reach' ? '#7fe69a' : o.kind === 'target' ? '#ff5a45' : '#c88bff');
      const k = `${o.kind === 'reach' ? 0 : 1}${color}`;
      const g = by.get(k);
      if (g) g.push(o); else by.set(k, [o]);
    }
    for (const [k, group] of by) {
      const fill = k[0] === '0';
      const m = new THREE.Mesh(this.drape(group, fill), new THREE.MeshBasicMaterial({ color: k.slice(1), vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false }));
      m.renderOrder = 2;
      m.userData.pulse = !fill;
      this.overlays.add(m);
    }
    for (const o of list) {
      const p = this.world(o.q, o.r);
      if (o.label) {
        const sp = textSprite(o.label, '#ffffff', 40);
        sp.position.set(p.x, p.y + 1.1, p.z);
        this.overlays.add(sp);
      }
    }
  }

  /** 칸 덮개 모양 — 땅 높이를 따라 굽고, 안쪽은 옅게 테두리는 짙게(정점 알파) */
  private drape(list: Overlay[], fill: boolean): THREE.BufferGeometry {
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const rings: [number, number][] = fill ? [[0, 0.1], [0.45, 0.14], [0.8, 0.26], [0.88, 0.85], [0.93, 0.85], [0.95, 0]] : [[0, 0.12], [0.5, 0.16], [0.74, 0.3], [0.8, 1], [0.92, 1], [0.95, 0]];
    const E = 24;
    for (const o of list) {
      const c = this.world(o.q, o.r), v0 = pos.length / 3;
      for (const [rad, al] of rings) for (let e = 0; e < E; e++) {
        /* 육각 테를 네 토막씩 */
        const side = Math.floor(e / 4), f = (e % 4) / 4, a = (Math.PI / 3) * side - Math.PI / 6, b = a + Math.PI / 3;
        const x = c.x + rad * (Math.cos(a) * (1 - f) + Math.cos(b) * f), z = c.z + rad * (Math.sin(a) * (1 - f) + Math.sin(b) * f);
        pos.push(x, Math.max(this.heightAt(x, z), WATER, c.y - 0.12) + 0.05, z);
        col.push(1, 1, 1, al);
      }
      for (let r = 0; r + 1 < rings.length; r++) for (let e = 0; e < E; e++) {
        const a = v0 + r * E + e, b = v0 + r * E + ((e + 1) % E), d = a + E, g = b + E;
        idx.push(a, b, d, b, g, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    geo.setIndex(idx);
    return geo;
  }

  private inWater(p: THREE.Vector3) { return this.heightAt(p.x, p.z) < WATER - 0.02 && p.y < WATER + 0.06; }

  setHazards(bs: BattleState) {
    const key = bs.tiles.map((t) => `${t.fire > 0 ? 1 : 0}${t.flood > 0 ? 1 : 0}`).join('');
    if (this.fires.userData.key === key) return;
    this.fires.userData.key = key;
    for (const c of [...this.fires.children]) { this.fires.remove(c); disposeDeep(c); }
    this.burning = [];
    bs.tiles.forEach((t, i) => {
      const q = i % bs.W, r = Math.floor(i / bs.W);
      const p = this.world(q, r);
      if (t.fire > 0) {
        this.burning.push(p);
        /* 불길 — 크고 작은 불꽃을 흩어 세우고 바닥에 불빛을 깐다(점광원은 재질을 모두 다시 만들게 해 쓰지 않는다) */
        for (let k = 0; k < 8; k++) {
          const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.flameTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
          const a = k * 2.4, d = k === 0 ? 0 : 0.3 + (k % 3) * 0.17, sc = 0.55 + ((k * 7) % 5) * 0.13;
          sp.position.set(p.x + Math.cos(a) * d, p.y + sc * 0.55, p.z + Math.sin(a) * d);
          sp.userData.flame = k * 1.7 + i;
          sp.userData.sc = sc;
          this.fires.add(sp);
        }
        const glow = new THREE.Mesh(new THREE.CircleGeometry(1.7, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.glowTex, color: '#ff8a3a', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false, fog: false }));
        glow.position.set(p.x, p.y + 0.06, p.z);
        glow.renderOrder = 1;
        glow.userData.glow = i;
        this.fires.add(glow);
      }
      if (t.flood > 0) {
        const m = new THREE.Mesh(new THREE.CircleGeometry(1.0, 6).rotateX(-Math.PI / 2).rotateY(Math.PI / 6), new THREE.MeshStandardMaterial({ color: '#4c8fb8', transparent: true, opacity: 0.7, roughness: 0.2 }));
        m.position.set(p.x, p.y + 0.18, p.z);
        m.userData.flood = true;
        this.fires.add(m);
      }
    });
  }

  /* ───────── 연출 ───────── */

  play(list: Fx[]) {
    let now = this.clock.getElapsed();
    /* 연출 카메라를 먼저 — 받아들이면 나머지 연출은 카메라가 내려앉을 때까지 늦춘다 */
    const cine = list.find((f): f is Extract<Fx, { type: 'cine' }> => f.type === 'cine');
    if (cine && now >= this.cineUntil) {
      this.startCine(cine.from, cine.to, now);
      now += 0.6;
    }
    for (const f of list) {
      if (f.type === 'float') {
        const p = this.world(f.q, f.r);
        const sp = textSprite(f.text, f.color, 72);
        sp.position.set(p.x, p.y + 2.3, p.z);
        sp.visible = false;
        this.fxg.add(sp);
        const t0 = now + f.delay / 1000;
        this.anims.push({
          t0, dur: 1.3,
          step: (k) => {
            sp.visible = true;
            sp.position.y = p.y + 2.3 + k * 1.2;
            (sp.material as THREE.SpriteMaterial).opacity = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
            const sc = k < 0.12 ? 0.6 + k * 4 : 1;
            sp.scale.set(sp.userData.w * sc, sp.userData.h * sc, 1);
          },
          done: () => { this.fxg.remove(sp); disposeDeep(sp); },
        });
      } else if (f.type === 'shot') {
        const a = this.world(f.from[0], f.from[1]).add(new THREE.Vector3(0, 0.9, 0));
        const b = this.world(f.to[0], f.to[1]).add(new THREE.Vector3(0, 0.5, 0));
        for (let k = 0; k < f.volley; k++) {
          const off = new THREE.Vector3((Math.random() - 0.5) * 0.6, 0, (Math.random() - 0.5) * 0.6);
          const mesh = f.stone
            ? new THREE.Mesh(new THREE.DodecahedronGeometry(0.16, 0), new THREE.MeshStandardMaterial({ color: '#8a8070', flatShading: true }))
            : new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 4).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: f.fire ? '#ffb24a' : '#f3e6c4' }));
          mesh.visible = false;
          this.fxg.add(mesh);
          const t0 = now + f.delay / 1000 + k * 0.05;
          const top = Math.max(a.y, b.y) + a.distanceTo(b) * 0.35 + 0.6;
          const A = a.clone().add(off), B = b.clone().add(off);
          this.anims.push({
            t0, dur: f.stone ? 0.8 : 0.55,
            step: (t) => {
              mesh.visible = true;
              const x = A.x + (B.x - A.x) * t, z = A.z + (B.z - A.z) * t;
              const y = (1 - t) * (1 - t) * A.y + 2 * (1 - t) * t * top + t * t * B.y;
              const nx = A.x + (B.x - A.x) * Math.min(1, t + 0.02), nz = A.z + (B.z - A.z) * Math.min(1, t + 0.02);
              const t2 = Math.min(1, t + 0.02);
              const ny = (1 - t2) * (1 - t2) * A.y + 2 * (1 - t2) * t2 * top + t2 * t2 * B.y;
              mesh.position.set(x, y, z);
              mesh.lookAt(nx, ny, nz);
            },
            done: () => {
              this.fxg.remove(mesh); disposeDeep(mesh);
              if (f.stone) { this.puffs.emit('stone', B, 10, 0.2); this.puffs.emit('dust', B, 8, 0.4, 1.4); } else if (k % 3 === 0) this.puffs.emit(f.fire ? 'ember' : 'dust', B, 2, 0.15, 0.7);
            },
          });
        }
      } else if (f.type === 'lunge') {
        const v = this.units.get(f.uid);
        if (v) { v.lungeTo = this.world(f.to[0], f.to[1]); v.lungeT0 = now; v.hit = false; }
      } else if (f.type === 'shake') {
        this.shakeT = now;
      }
    }
  }

  /**
   * 연출 카메라 — 공격하는 부대 뒤쪽 옆에서 낮게 내려다보며 과녁을 비추고(0.6초), 조금 흘러가다(1.2초) 제자리로(0.6초)
   */
  private startCine(from: [number, number], to: [number, number], now: number) {
    const a = this.world(from[0], from[1]), b = this.world(to[0], to[1]);
    const dir = b.clone().sub(a).setY(0);
    if (dir.lengthSq() < 1e-4) dir.set(0, 0, 1);
    dir.normalize();
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const camTo = a.clone().addScaledVector(dir, -2.0).addScaledVector(side, 1.5).add(new THREE.Vector3(0, 1.15, 0));
    const lookTo = a.clone().lerp(b, 0.6).add(new THREE.Vector3(0, 0.45, 0));
    const camFrom = this.camera.position.clone(), tgtFrom = this.controls.target.clone();
    const dur = 2.4;
    this.cineUntil = now + dur;
    this.controls.enabled = false;
    const ease = (k: number) => k * k * (3 - 2 * k);
    const cam = new THREE.Vector3(), tgt = new THREE.Vector3();
    this.anims.push({
      t0: now, dur,
      step: (k) => {
        const e = k < 0.25 ? ease(k / 0.25) : k < 0.75 ? 1 : 1 - ease((k - 0.75) / 0.25);
        const drift = k < 0.25 ? 0 : k < 0.75 ? (k - 0.25) / 0.5 : 1;
        cam.copy(camTo).addScaledVector(side, -0.7 * drift).addScaledVector(dir, 0.3 * drift);
        tgt.copy(lookTo);
        this.camera.position.lerpVectors(camFrom, cam, e);
        this.controls.target.lerpVectors(tgtFrom, tgt, e);
        this.camera.lookAt(this.controls.target);
      },
      done: () => {
        this.camera.position.copy(camFrom);
        this.controls.target.copy(tgtFrom);
        this.camera.lookAt(tgtFrom);
        this.controls.enabled = true;
      },
    });
  }

  /** 카메라를 한 칸 쪽으로 부드럽게 옮긴다 */
  focus(q: number, r: number) {
    const p = this.world(q, r);
    const d = this.camera.position.clone().sub(this.controls.target);
    const from = this.controls.target.clone();
    const to = new THREE.Vector3(p.x, 0, p.z);
    this.anims.push({ t0: this.clock.getElapsed(), dur: 0.6, step: (k) => {
      const e = k * k * (3 - 2 * k);
      this.controls.target.lerpVectors(from, to, e);
      this.camera.position.copy(this.controls.target).add(d);
    } });
  }

  /* ───────── 돌리기 ───────── */

  private resize() {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** 낮은 화질로 — 화소 배율 1, 그림자·풀 끔 */
  private degrade() {
    this.low = true;
    this.scene.traverse((o) => { if (o.userData.extra) o.visible = false; });
    this.renderer.setPixelRatio(1);
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.enabled = false;
      this.sun.castShadow = false;
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (m) for (const x of Array.isArray(m) ? m : [m]) x.needsUpdate = true;
      });
    }
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.ready) this.watch.tick(performance.now());
    this.clock.update();
    const t = this.clock.getElapsed();
    const dt = Math.min(0.1, Math.max(0, t - this.lastT));
    this.lastT = t;
    if (t >= this.cineUntil) this.controls.update();
    this.surface.time.value = t;
    this.env?.update(t);
    this.weather.update(t, this.controls.target, this.renderer.domElement.height);
    this.puffs.update(dt, this.renderer.domElement.height);
    /* 지명은 가까이 갈수록 작게(근접 시점에서 화면을 가리지 않게) */
    const camD = this.camera.position.distanceTo(this.controls.target);
    const ls = Math.max(0.3, Math.min(1, camD / 20));
    if (Math.abs(ls - (this.labels.userData.ls ?? 0)) > 0.01) {
      this.labels.userData.ls = ls;
      for (const c of this.labels.children) c.scale.set(c.userData.w * ls, c.userData.h * ls, 1);
    }
    /* 거리 1에서 CSS 화소 하나가 차지하는 세계 길이 */
    const perPx = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / Math.max(1, this.renderer.domElement.clientHeight);
    /* 부대 이동(살짝 뛰듯이)·돌진 */
    for (const v of this.units.values()) {
      const k = Math.min(1, (t - v.t0) / 0.42);
      const e = k * k * (3 - 2 * k);
      const p = v.from.clone().lerp(v.at, e);
      p.y += Math.sin(k * Math.PI) * (v.from.distanceTo(v.at) > 0.1 ? 0.35 : 0);
      if (v.lungeTo) {
        const lk = (t - v.lungeT0) / 0.32;
        if (lk >= 1) v.lungeTo = null;
        else p.lerp(v.lungeTo, Math.sin(lk * Math.PI) * 0.38);
        /* 맞부딪는 순간 불꽃과 흙먼지 */
        if (v.lungeTo && lk > 0.45 && !v.hit) {
          v.hit = true;
          const c = v.at.clone().lerp(v.lungeTo, 0.6).setY(Math.max(v.at.y, v.lungeTo.y) + 0.35);
          this.puffs.emit('spark', c, 14, 0.35);
          this.puffs.emit('dust', c.setY(c.y - 0.3), 10, 0.5, 1.3);
        }
      }
      const going = k < 1 && v.from.distanceToSquared(v.at) > 0.01;
      if (going && (v.dust += dt) > 0.035) {
        v.dust = 0;
        const foot = p.clone().setY(this.standAt(p.x, p.z) + 0.05);
        this.puffs.emit(this.inWater(foot) ? 'splash' : 'dust', foot, 3, 0.55);
      }
      /* 병사들이 저마다 다른 박자로 들썩인다. 멈추면 제자리로 */
      if (going || v.lungeTo || v.stir) {
        const on = going || !!v.lungeTo;
        v.troops.forEach((im, a) => {
          v.base[a].forEach((m, i) => {
            STEP.copy(m);
            if (on) STEP.elements[13] += Math.abs(Math.sin(t * 13 + i * 1.9)) * 0.045;
            im.setMatrixAt(i, STEP);
          });
          im.instanceMatrix.needsUpdate = true;
        });
        v.stir = on;
      }
      v.g.position.copy(p);
      /* 깃발 펄럭임 */
      const pos = v.flag.geometry.attributes.position as THREE.BufferAttribute;
      const base = v.flag.userData.base as Float32Array;
      for (let i = 0; i < pos.count; i++) {
        const x = base[i * 3];
        pos.setZ(i, Math.sin(t * 4 + x * 7 + v.g.id) * 0.06 * x);
      }
      pos.needsUpdate = true;
      v.body.position.y = Math.abs(Math.sin(t * 2 + v.g.id)) * 0.015;
      /* 병력 띠 — 멀어도 숫자가 읽히고, 다가가도 화면을 덮지 않게 화면 화소로 폭을 묶는다 */
      const unit = this.camera.position.distanceTo(v.g.position) * perPx;
      const bw = Math.min(BAR_MAX, Math.max(BAR_PX[0] * unit, Math.min(BAR_PX[1] * unit, 1.35)));
      v.bar.scale.set(bw, bw * BAR_H / BAR_W, 1);
      /* 적 쪽으로 천천히 돌아선다 */
      let dr = v.face - v.body.rotation.y;
      dr = Math.atan2(Math.sin(dr), Math.cos(dr));
      if (Math.abs(dr) > 0.002) v.body.rotation.y += dr * 0.08;
    }
    /* 불·물 */
    for (const c of this.fires.children) {
      if ((c as THREE.Sprite).isSprite) {
        const f = c.userData.flame as number, sc = c.userData.sc as number;
        c.scale.set(sc * (0.8 + Math.sin(t * 9 + f) * 0.14), sc * (1.5 + Math.sin(t * 7 + f * 2) * 0.3), 1);
      } else if (c.userData.glow !== undefined) {
        ((c as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.5 + Math.sin(t * 11 + (c.userData.glow as number)) * 0.12;
      }
    }
    for (const p of this.burning) {
      if (Math.random() < dt * 4) this.puffs.emit('smoke', TMP.copy(p).setY(p.y + 0.7), 1, 0.45);
      if (Math.random() < dt * 5) this.puffs.emit('ember', TMP.copy(p).setY(p.y + 0.3), 1, 0.5);
    }
    for (const c of this.overlays.children) if (c.userData.pulse) ((c as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.6 + Math.sin(t * 6) * 0.3;
    /* 연출 */
    this.anims = this.anims.filter((a) => {
      if (t < a.t0) return true;
      const k = Math.min(1, (t - a.t0) / a.dur);
      a.step(k);
      if (k >= 1) { a.done?.(); return false; }
      return true;
    });
    const shake = SHAKE.set(0, 0, 0);
    if (this.shakeT >= 0) {
      const k = (t - this.shakeT) / 0.45;
      if (k >= 1) this.shakeT = -1;
      else shake.set((Math.random() - 0.5) * 0.5 * (1 - k), (Math.random() - 0.5) * 0.3 * (1 - k), 0);
    }
    this.camera.position.add(shake);
    this.renderer.render(this.scene, this.camera);
    this.camera.position.sub(shake);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.env?.dispose();
    this.water.mat.dispose();
    this.surface.dispose();
    this.weather.dispose();
    this.flameTex.dispose();
    this.glowTex.dispose();
    disposeDeep(this.scene);
    disposeShared();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

/* ───────── 도구 ───────── */

/** 병력 띠 그림 크기, 화면에서의 폭(CSS 화소 최소·최대), 옆 부대를 덮지 않을 폭(세계 단위) */
const BAR_W = 192, BAR_H = 68, BAR_PX = [58, 96], BAR_MAX = 2;

/** 병력 띠 — 큰 숫자 아래 얇은 막대 */
function drawBar(sp: THREE.Sprite, ratio: number, troops: number, confused: boolean) {
  const cv = document.createElement('canvas');
  cv.width = BAR_W; cv.height = BAR_H;
  const x = cv.getContext('2d')!;
  x.fillStyle = 'rgba(10,6,3,0.8)';
  x.fillRect(10, 50, 172, 16);
  x.fillStyle = ratio > 0.5 ? '#8be08f' : ratio > 0.25 ? '#e8c25a' : '#ef7d6b';
  x.fillRect(13, 53, 166 * ratio, 10);
  x.font = `800 48px ${FONT}`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineJoin = 'round';
  x.lineWidth = 9;
  x.strokeStyle = 'rgba(10,6,3,0.9)';
  const t = (confused ? '混 ' : '') + troops.toLocaleString('ko-KR');
  x.strokeText(t, 96, 27, 182);
  x.fillStyle = '#fff';
  x.fillText(t, 96, 27, 182);
  const m = sp.material as THREE.SpriteMaterial;
  m.map?.dispose();
  m.map = tex(cv);
  m.needsUpdate = true;
}

function blur(src: Float32Array, w: number, h: number, rx: number, passes: number): Float32Array {
  let a = src.slice();
  const b = new Float32Array(a.length);
  for (let p = 0; p < passes; p++) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let s = 0, n = 0;
      for (let k = -rx; k <= rx; k++) { const x = i + k; if (x >= 0 && x < w) { s += a[j * w + x]; n++; } }
      b[j * w + i] = s / n;
    }
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let s = 0, n = 0;
      for (let k = -rx; k <= rx; k++) { const y = j + k; if (y >= 0 && y < h) { s += b[y * w + i]; n++; } }
      a[j * w + i] = s / n;
    }
  }
  return a;
}
