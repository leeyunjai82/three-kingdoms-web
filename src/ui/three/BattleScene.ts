import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import type { BattleState, Unit } from '../../engine/battle';
import type { TileType } from '../../engine/battlemap';
import { KINDS, type UnitKind } from '../../engine/units';
import { HEX_R, HEX_W, hexCenter, paintGround } from '../art/battlefield';
import { seasonOf } from '../labels';
import { FrameWatch, keepQuality, type SceneOpt } from './gpu';
import { buildEnv, groundColor, type Env } from './battleEnv';
import { buildMats, buildUnit, disposeShared, gatehouse, house, massif, palace, passGate, rubble, tower, tuftGeometry, wallSeg, type Peak } from './battleModels';

/**
 * 3D 전장 — 2D 전장과 같은 칸·같은 규칙을 three.js로 세운다.
 * 땅은 높이를 준 판에 2D 바닥 그림을 입히고, 숲·바위산·집·성벽·성문·본진·다리·부대는 3D 모형으로 올린다(battleModels.ts).
 * 판 바깥은 하늘·들판·숲 띠·먼 산(battleEnv.ts)으로 이어 탁자 위 모형이 아니라 들판의 싸움처럼 보이게 한다.
 * 전법·일기토 때는 카메라가 낮게 내려가 맞붙는 자리를 비춘 뒤 돌아온다.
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
  private water: THREE.Mesh | null = null;
  private waterTex: THREE.Texture | null = null;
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
  private seen = new Set<number>();
  private disposed = false;
  private ready = false;
  private low: boolean;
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
    this.renderer.setPixelRatio(this.low ? 1 : Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    /* 그림자는 GPU 기기면 휴대폰에서도 켠다(작은 화면은 그림자 지도를 줄여서) */
    const small = Math.min(window.innerWidth, window.innerHeight) < 700;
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
    this.sun.shadow.bias = -0.0006;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.terrain, this.overlays, this.fires, this.labels, this.fxg);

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
    const gr = fx.createRadialGradient(32, 64, 2, 32, 56, 40);
    gr.addColorStop(0, 'rgba(255,250,200,1)');
    gr.addColorStop(0.35, 'rgba(255,170,60,0.95)');
    gr.addColorStop(0.7, 'rgba(220,70,20,0.6)');
    gr.addColorStop(1, 'rgba(120,20,0,0)');
    fx.fillStyle = gr;
    fx.beginPath();
    fx.moveTo(32, 2); fx.quadraticCurveTo(62, 50, 50, 84); fx.quadraticCurveTo(32, 96, 14, 84); fx.quadraticCurveTo(2, 50, 32, 2);
    fx.fill();
    this.flameTex = tex(fc);
    (this.flameTex as THREE.Texture & { shared?: boolean }).shared = true;

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();
    this.loop();
  }

  /* ───────── 좌표 ───────── */

  private world(q: number, r: number): THREE.Vector3 {
    const [x, y] = hexCenter(q, r);
    return new THREE.Vector3(x * S, this.heightAt(x * S, y * S), y * S);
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
    const raw = new Float32Array(this.hgW * this.hgH);
    for (let j = 0; j < this.hgH; j++) for (let i = 0; i < this.hgW; i++) {
      const px = (i / segX) * fw / S, py = (j / segZ) * fh / S;
      const h = this.toHex(px, py);
      const t = h ? bs.tiles[h[1] * bs.W + h[0]].t : 'plain';
      raw[j * this.hgW + i] = HEIGHT[t];
    }
    this.heights = blur(raw, this.hgW, this.hgH, 2, 2);
    /* 산은 더 뾰족하게: 덜 번진 높이를 섞는다 */
    const sharp = blur(raw, this.hgW, this.hgH, 1, 1);
    for (let k = 0; k < this.heights.length; k++) {
      const n = Math.sin(k * 12.9898) * 43758.5453;
      this.heights[k] = this.heights[k] * 0.55 + sharp[k] * 0.45 + ((n - Math.floor(n)) - 0.5) * 0.03;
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
      const out = Math.hypot(x - cx, z - cz);
      /* 판 밖은 가장자리 높이를 1.5단위에 걸쳐 0으로(강·산이 밖으로 뚝 끊기지 않게) */
      pos.setY(k, out > 0 ? this.heightAt(cx, cz) * Math.max(0, 1 - out / 1.5) - Math.min(0.01, out * 0.01) : this.heightAt(x, z));
    }
    geo.computeVertexNormals();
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
      /* 넓힌 바닥 그림(최대 2048px) — 바깥은 들판 빛깔에 얼룩 */
      const k = Math.min(1, 2048 / Math.max(BW * gw / fw, BH * gh / fh));
      cv = document.createElement('canvas');
      cv.width = Math.round(BW * gw / fw * k); cv.height = Math.round(BH * gh / fh * k);
      const x = cv.getContext('2d')!;
      x.fillStyle = gc;
      x.fillRect(0, 0, cv.width, cv.height);
      const rnd = mulberry(bs.W * 7 + bs.H);
      for (let i = 0; i < 700; i++) {
        x.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,220,0.05)';
        const r = 6 + rnd() * 26;
        x.beginPath();
        x.ellipse(rnd() * cv.width, rnd() * cv.height, r, r * 0.7, rnd() * 3, 0, Math.PI * 2);
        x.fill();
      }
      const ox = (cv.width - BW * k) / 2, oz = (cv.height - BH * k) / 2;
      x.drawImage(board, ox, oz, BW * k, BH * k);
    }
    const mat = new THREE.MeshStandardMaterial({ map: cv ? tex(cv) : null, roughness: 0.95, metalness: 0 });
    this.ground = new THREE.Mesh(geo, mat);
    this.ground.receiveShadow = true;
    this.terrain.add(this.ground);
    /* 넓힌 바닥에도 풀포기 */
    {
      const rnd = mulberry(bs.W * 13 + bs.H * 3);
      const list: THREE.Matrix4[] = [];
      const x0 = fw / 2 - gw / 2, z0 = fh / 2 - gh / 2;
      for (let i = 0; i < 2200; i++) {
        const x = x0 + rnd() * gw, z = z0 + rnd() * gh;
        if (x > -0.3 && x < fw + 0.3 && z > -0.3 && z < fh + 0.3) continue;
        const sc = 0.7 + rnd() * 0.9;
        list.push(new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), new THREE.Vector3(sc, sc * (0.8 + rnd() * 0.6), sc)));
      }
      const se = seasonOf(month);
      const base = new THREE.Color(se === 'winter' ? '#c8cec6' : se === 'autumn' ? '#a68a3e' : '#6f8f3a');
      const im = new THREE.InstancedMesh(tuftGeometry(), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true }), list.length);
      list.forEach((m, k) => { im.setMatrixAt(k, m); im.setColorAt(k, base.clone().multiplyScalar(0.8 + rnd() * 0.45)); });
      this.terrain.add(im);
    }

    /* 판 바깥 세상(처음 한 번) */
    if (!this.env) this.env = buildEnv(this.scene, fw / 2, fh / 2, gw, gh);

    /* 물 */
    const wc = document.createElement('canvas');
    wc.width = wc.height = 128;
    const wx = wc.getContext('2d')!;
    wx.fillStyle = '#3d7b96';
    wx.fillRect(0, 0, 128, 128);
    wx.strokeStyle = 'rgba(210,235,240,0.35)';
    wx.lineWidth = 2;
    for (let i = 0; i < 9; i++) { wx.beginPath(); const y = i * 15 + 6; wx.moveTo(0, y); for (let x = 0; x <= 128; x += 16) wx.quadraticCurveTo(x + 8, y - 4, x + 16, y); wx.stroke(); }
    this.waterTex = tex(wc);
    this.waterTex.wrapS = this.waterTex.wrapT = THREE.RepeatWrapping;
    this.waterTex.repeat.set(fw / 3, fh / 3);
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(fw, fh), new THREE.MeshStandardMaterial({ map: this.waterTex, transparent: true, opacity: 0.82, roughness: 0.25, metalness: 0.1 }));
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.set(fw / 2, -0.16, fh / 2);
    this.terrain.add(this.water);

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
    this.sun.position.set(fw / 2 - 16, 30, fh / 2 + 14);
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

  setWeather(weather: string, month: number) {
    const season = seasonOf(month);
    const key = `${weather}:${season}`;
    if (key === this.lookKey || !this.env) return;
    this.lookKey = key;
    this.env.setLook(weather, season);
    const winter = season === 'winter';
    this.hemi.color.set(weather === '비' ? '#c9d2d8' : winter ? '#eef3f6' : '#e4f1ff');
    this.sun.intensity = weather === '맑음' ? 2.6 : weather === '강풍' ? 2.3 : 1.2;
    this.sun.color.set(season === 'autumn' && weather === '맑음' ? '#ffe2b8' : '#fff0d4');
    this.hemi.intensity = weather === '맑음' ? 1.3 : 1.6;
  }

  private buildProps(bs: BattleState, month: number) {
    const winter = month >= 10;
    const autumn = month >= 7 && month <= 9;
    const rnd = mulberry(bs.W * 131 + bs.H * 7 + bs.tiles.length);
    const g = this.terrain;
    const add = (m: THREE.Object3D) => { m.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } }); g.add(m); };
    const M = (color: string, rough = 0.85) => new THREE.MeshStandardMaterial({ color, roughness: rough, flatShading: true });
    const mats = {
      leaf: M(winter ? '#9aa79a' : autumn ? '#b0662c' : '#3f6327'),
      leaf2: M(winter ? '#e9ece6' : autumn ? '#c99634' : '#56792f'),
      trunk: M('#4a3220'),
      rock: M('#8d8068'), rock2: M('#6d634f'), snow: M('#f3f2ee', 0.6),
      wall: M(winter ? '#cfcac0' : '#a99d80'), wallTop: M(winter ? '#e6e3dc' : '#c1b597'),
      roofRed: M(winter ? '#e2e2de' : '#8f2a1e'), roofGray: M(winter ? '#e2e2de' : '#3f4a4c'), roofGold: M(winter ? '#e9e7df' : '#c9a13e', 0.5),
      wood: M('#7a4a26'), door: M('#3a2210'), plaster: M('#e2d3ac'), earth: M('#8f7c52'), plank: M('#8a6239'),
    };
    /* 성·집은 벽돌·기와·회벽 무늬 재질 */
    const bm = buildMats(seasonOf(month));

    /* 숲 — 나무 인스턴스 */
    const trees: THREE.Matrix4[] = [], trees2: THREE.Matrix4[] = [];
    const peaks: Peak[] = [];
    const tufts: THREE.Matrix4[] = [];
    const houses: [THREE.Vector3, number, number][] = [];
    bs.tiles.forEach((t, i) => {
      const q = i % bs.W, r = Math.floor(i / bs.W);
      const c = this.world(q, r);
      if (t.t === 'forest') {
        for (let k = 0; k < 9; k++) {
          const a = (k / 9) * Math.PI * 2 + rnd() * 0.6, d = k === 8 ? 0 : 0.35 + rnd() * 0.45;
          const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d * 0.9;
          const s = 0.75 + rnd() * 0.45;
          const m = new THREE.Matrix4().compose(new THREE.Vector3(x, this.heightAt(x, z), z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), new THREE.Vector3(s, s * (0.9 + rnd() * 0.4), s));
          (rnd() < 0.5 ? trees : trees2).push(m);
        }
      } else if (t.t === 'mountain' || t.t === 'peak' || t.t === 'pass') {
        /* 큰 봉우리 하나와 곁가지 둘 — 겹쳐서 능선처럼 */
        const n = t.t === 'pass' ? 2 : 3;
        for (let k = 0; k < n; k++) {
          const a = rnd() * Math.PI * 2, d = t.t === 'pass' ? 0.85 : k === 0 ? rnd() * 0.2 : 0.35 + rnd() * 0.3;
          const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
          const big = k === 0 ? 1 : 0.62 + rnd() * 0.2;
          const hgt = (t.t === 'peak' ? 1.75 : 1.05) * (0.85 + rnd() * 0.3) * big;
          const w = (0.62 + rnd() * 0.25) * (k === 0 ? 1 : 0.8);
          peaks.push({ x, y: this.heightAt(x, z) - 0.08, z, w, h: hgt, snow: t.t === 'peak' || winter });
        }
      } else if (t.t === 'plain' || t.t === 'hill' || t.t === 'marsh') {
        for (let k = 0; k < 16; k++) {
          const x = c.x + (rnd() - 0.5) * 1.6, z = c.z + (rnd() - 0.5) * 1.5;
          const s = 0.7 + rnd() * 0.9;
          tufts.push(new THREE.Matrix4().compose(new THREE.Vector3(x, this.heightAt(x, z), z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), new THREE.Vector3(s, s * (0.8 + rnd() * 0.6), s)));
        }
      }
      if (t.t === 'village') {
        for (let k = 0; k < 3; k++) houses.push([new THREE.Vector3(c.x + (rnd() - 0.5) * 1.1, 0, c.z + (rnd() - 0.5) * 1), rnd() * 6, 0.9 + rnd() * 0.25]);
      } else if (t.t === 'inner') {
        for (let k = 0; k < 2; k++) houses.push([new THREE.Vector3(c.x + (rnd() - 0.5) * 1, 0, c.z + (rnd() - 0.5) * 0.9), rnd() < 0.5 ? 0 : Math.PI / 2, 0.75 + rnd() * 0.2]);
      }
    });
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[]) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((m, k) => im.setMatrixAt(k, m));
      im.castShadow = true; im.receiveShadow = true;
      g.add(im);
    };
    const crown = new THREE.ConeGeometry(0.3, 0.75, 7); crown.translate(0, 0.62, 0);
    const crownR = new THREE.IcosahedronGeometry(0.3, 0); crownR.translate(0, 0.5, 0);
    const trunk = new THREE.CylinderGeometry(0.04, 0.06, 0.3, 5); trunk.translate(0, 0.15, 0);
    inst(crown, mats.leaf, trees);
    inst(crownR, mats.leaf2, trees2);
    inst(trunk, mats.trunk, [...trees, ...trees2]);
    const mm = massif(peaks, seasonOf(month));
    if (mm) g.add(mm);
    /* 풀포기 — 철 따라 빛깔, 포기마다 조금씩 다르게 */
    if (tufts.length) {
      const im = new THREE.InstancedMesh(tuftGeometry(), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true }), tufts.length);
      const base = new THREE.Color(winter ? '#c8cec6' : autumn ? '#a68a3e' : '#6f8f3a');
      tufts.forEach((m, k) => { im.setMatrixAt(k, m); im.setColorAt(k, base.clone().multiplyScalar(0.8 + rnd() * 0.45)); });
      g.add(im);
    }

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
        const m = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.08, 0.55), mats.plank);
        m.position.set(c.x, -0.08, c.z);
        m.rotation.y = -ang;
        add(m);
        for (const sd of [-1, 1]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.1, 0.04), mats.wood);
          rail.position.set(c.x - Math.sin(ang) * 0.27 * sd, 0.0, c.z + Math.cos(ang) * 0.27 * sd);
          rail.rotation.y = -ang;
          add(rail);
        }
      }
    });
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
      const men = u.kind === '공성' ? 0 : u.kind === '수군' ? (u.troops >= 5000 ? 2 : 1) : u.kind === '기병' ? Math.round(u.troops / 1000) : Math.round(u.troops / 500);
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
      const bk = `${Math.round(ratio * 40)}:${u.morale > 30 ? 1 : 0}:${u.confused > 0 ? 1 : 0}`;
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

    /* 병사 무리(진형) — 세력 색 갑옷·등깃발, 장수가 이끌면 앞에 말 탄 장수 */
    const model = buildUnit(kind, color, u.troops, !!u.officer, u.commander, u.uid * 7919 + 13);
    const body = model.body;
    g.add(body);

    /* 바닥 진영 테(공격 붉음·수비 푸름) — 땅을 덮지 않게 얇은 고리로 */
    const disc = new THREE.Mesh(new THREE.RingGeometry(0.8, 0.9, 40), new THREE.MeshBasicMaterial({ color: u.side === 0 ? '#ff5a3c' : '#3f86ff', transparent: true, opacity: 0.75, depthWrite: false }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.04;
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
    bar.scale.set(1.3, 0.22, 1);
    bar.position.set(0, 2.15, 0);
    bar.renderOrder = 9;
    g.add(bar);

    return { g, body, face: 0, flag, bar, barKey: '', ring, key: '', at: new THREE.Vector3(), from: new THREE.Vector3(), t0: -10, lungeTo: null, lungeT0: -10 };
  }

  /* ───────── 칸 표시 ───────── */

  setOverlays(list: Overlay[]) {
    for (const c of [...this.overlays.children]) { this.overlays.remove(c); disposeDeep(c); }
    const hexG = new THREE.CircleGeometry(0.9, 6);
    hexG.rotateX(-Math.PI / 2);
    hexG.rotateY(Math.PI / 6);
    const ringG = new THREE.RingGeometry(0.78, 0.95, 6);
    ringG.rotateX(-Math.PI / 2);
    ringG.rotateY(Math.PI / 6);
    for (const o of list) {
      const p = this.world(o.q, o.r);
      const color = o.color ?? (o.kind === 'reach' ? '#7fe69a' : o.kind === 'target' ? '#ff5a45' : '#c88bff');
      const m = new THREE.Mesh(o.kind === 'reach' ? hexG : ringG, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: o.kind === 'reach' ? 0.32 : 0.9, depthWrite: false }));
      m.position.set(p.x, p.y + 0.06, p.z);
      m.renderOrder = 2;
      m.userData.pulse = o.kind !== 'reach';
      this.overlays.add(m);
      if (o.label) {
        const sp = textSprite(o.label, '#ffffff', 40);
        sp.position.set(p.x, p.y + 1.1, p.z);
        this.overlays.add(sp);
      }
    }
  }

  setHazards(bs: BattleState) {
    const key = bs.tiles.map((t) => `${t.fire > 0 ? 1 : 0}${t.flood > 0 ? 1 : 0}`).join('');
    if (this.fires.userData.key === key) return;
    this.fires.userData.key = key;
    for (const c of [...this.fires.children]) { this.fires.remove(c); disposeDeep(c); }
    bs.tiles.forEach((t, i) => {
      const q = i % bs.W, r = Math.floor(i / bs.W);
      const p = this.world(q, r);
      if (t.fire > 0) {
        for (let k = 0; k < 4; k++) {
          const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.flameTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
          sp.position.set(p.x + (k % 2 ? 0.35 : -0.35), p.y + 0.5, p.z + (k > 1 ? 0.3 : -0.3));
          sp.scale.set(0.8, 1.2, 1);
          sp.userData.flame = Math.random() * 6;
          this.fires.add(sp);
        }
        const light = new THREE.PointLight('#ff8a3a', 3, 4);
        light.position.set(p.x, p.y + 1, p.z);
        light.userData.flame = Math.random() * 6;
        this.fires.add(light);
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
            done: () => { this.fxg.remove(mesh); disposeDeep(mesh); },
          });
        }
      } else if (f.type === 'lunge') {
        const v = this.units.get(f.uid);
        if (v) { v.lungeTo = this.world(f.to[0], f.to[1]); v.lungeT0 = now; }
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

  /** 낮은 화질로 — 화소 배율 1, 그림자 끔 */
  private degrade() {
    this.low = true;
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
    if (t >= this.cineUntil) this.controls.update();
    this.env?.update(t);
    /* 지명은 가까이 갈수록 작게(근접 시점에서 화면을 가리지 않게) */
    const camD = this.camera.position.distanceTo(this.controls.target);
    const ls = Math.max(0.3, Math.min(1, camD / 20));
    if (Math.abs(ls - (this.labels.userData.ls ?? 0)) > 0.01) {
      this.labels.userData.ls = ls;
      for (const c of this.labels.children) c.scale.set(c.userData.w * ls, c.userData.h * ls, 1);
    }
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
      /* 적 쪽으로 천천히 돌아선다 */
      let dr = v.face - v.body.rotation.y;
      dr = Math.atan2(Math.sin(dr), Math.cos(dr));
      if (Math.abs(dr) > 0.002) v.body.rotation.y += dr * 0.08;
    }
    /* 불·물 */
    for (const c of this.fires.children) {
      if ((c as THREE.Sprite).isSprite) {
        const f = c.userData.flame as number;
        c.scale.set(0.75 + Math.sin(t * 9 + f) * 0.12, 1.15 + Math.sin(t * 7 + f * 2) * 0.22, 1);
      } else if ((c as THREE.PointLight).isPointLight) {
        (c as THREE.PointLight).intensity = 2.5 + Math.sin(t * 11 + c.userData.flame) * 0.8;
      }
    }
    if (this.waterTex) this.waterTex.offset.set(t * 0.02, t * 0.035);
    for (const c of this.overlays.children) if (c.userData.pulse) ((c as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.6 + Math.sin(t * 6) * 0.3;
    /* 연출 */
    this.anims = this.anims.filter((a) => {
      if (t < a.t0) return true;
      const k = Math.min(1, (t - a.t0) / a.dur);
      a.step(k);
      if (k >= 1) { a.done?.(); return false; }
      return true;
    });
    let shake = new THREE.Vector3();
    if (this.shakeT >= 0) {
      const k = (t - this.shakeT) / 0.45;
      if (k >= 1) this.shakeT = -1;
      else shake = new THREE.Vector3((Math.random() - 0.5) * 0.5 * (1 - k), (Math.random() - 0.5) * 0.3 * (1 - k), 0);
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
    disposeDeep(this.scene);
    disposeShared();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

/* ───────── 도구 ───────── */

function drawBar(sp: THREE.Sprite, ratio: number, troops: number, confused: boolean) {
  const cv = document.createElement('canvas');
  cv.width = 192; cv.height = 34;
  const x = cv.getContext('2d')!;
  x.fillStyle = 'rgba(10,6,3,0.8)';
  x.fillRect(0, 10, 192, 22);
  x.fillStyle = ratio > 0.5 ? '#8be08f' : ratio > 0.25 ? '#e8c25a' : '#ef7d6b';
  x.fillRect(3, 13, 186 * ratio, 16);
  x.font = `800 17px ${FONT}`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineWidth = 4;
  x.strokeStyle = '#000';
  const t = (confused ? '混 ' : '') + troops.toLocaleString('ko-KR');
  x.strokeText(t, 96, 22);
  x.fillStyle = '#fff';
  x.fillText(t, 96, 22);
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

function mulberry(seed: number) {
  let s = seed | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function disposeDeep(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    /* 여러 부대가 나눠 쓰는 모양·재질은 장면을 닫을 때 한꺼번에(disposeShared) */
    if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose();
    if ((c as THREE.InstancedMesh).isInstancedMesh) (c as THREE.InstancedMesh).dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    const list = Array.isArray(mat) ? mat : mat ? [mat] : [];
    for (const x of list) {
      if (x.userData.shared) continue;
      const mm = x as THREE.MeshStandardMaterial;
      if (mm.map && !(mm.map as THREE.Texture & { shared?: boolean }).shared) mm.map.dispose();
      x.dispose();
    }
  });
}
