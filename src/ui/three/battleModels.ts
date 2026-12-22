import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { UnitKind } from '../../engine/units';

/**
 * 3D 전장 모형 — 병사·장수·배·공성추와 성벽·성문 누각·망루·집·궁궐.
 * 병사 한 명은 부품 여럿을 정점 색으로 칠해 한 덩어리로 합치고, 부대마다 InstancedMesh 하나로 수십 명을 세운다.
 * 세력 색은 갑옷·등깃발·방패에 구워 넣는다(같은 세력·병종이면 모양을 나눠 쓴다).
 * 성·집은 캔버스로 그린 벽돌·기와·회벽 무늬를 입히고, 지붕은 처마 끝이 들린 팔작지붕 꼴로 만든다.
 */

type V3 = [number, number, number];

const C = {
  skin: '#d8ae86', dark: '#2a2119', steel: '#b9c0c8', wood: '#6a4526', leather: '#5a3b22',
  red: '#b3261e', gold: '#d9b24a', horse: '#6b4529', horseW: '#d9d2c4', horseB: '#2e2620', sail: '#e9ddc2', hull: '#5a3a1f',
};

/** 부품 하나 — 옮기고 돌리고 늘인 뒤 정점 색을 입힌다(합치기 좋게 인덱스 없는 꼴로) */
function part(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, pos: V3, rot: V3 = [0, 0, 0], scl: V3 = [1, 1, 1]): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...scl)));
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  g.userData.shared = true;
  return g;
}

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, s = 6) => new THREE.CylinderGeometry(rt, rb, h, s);
const ball = (r: number, ws = 7, hs = 5) => new THREE.SphereGeometry(r, ws, hs);

export interface Tints { main: THREE.Color; dark: THREE.Color; bright: THREE.Color }
export function tintsOf(color: string): Tints {
  const main = new THREE.Color(color);
  return { main, dark: main.clone().multiplyScalar(0.5), bright: main.clone().lerp(new THREE.Color('#ffffff'), 0.18) };
}

/* ───────── 사람 ───────── */

/** 서 있는 병사(앞이 +z, 키 약 0.5) */
function footSoldier(kind: UnitKind, t: Tints): THREE.BufferGeometry[] {
  const archer = kind === '궁병' || kind === '노병';
  const p: THREE.BufferGeometry[] = [
    part(box(0.045, 0.16, 0.055), C.dark, [-0.032, 0.08, 0]),
    part(box(0.045, 0.16, 0.055), C.dark, [0.032, 0.08, 0]),
    part(cyl(0.062, 0.088, 0.085, 6), t.dark, [0, 0.18, 0]),
    part(cyl(0.066, 0.056, 0.14, 8), t.main, [0, 0.27, 0], [0, 0, 0], [1, 1, 0.72]),
    part(box(0.07, 0.075, 0.012), archer ? C.leather : C.steel, [0, 0.285, 0.045]),
    part(cyl(0.063, 0.063, 0.022, 8), C.leather, [0, 0.207, 0], [0, 0, 0], [1, 1, 0.78]),
    part(box(0.05, 0.03, 0.075), archer ? C.leather : C.steel, [-0.078, 0.335, 0]),
    part(box(0.05, 0.03, 0.075), archer ? C.leather : C.steel, [0.078, 0.335, 0]),
    part(box(0.036, 0.13, 0.042), t.dark, [-0.084, 0.265, 0.012], [0.25, 0, 0]),
    part(box(0.036, 0.13, 0.042), t.dark, [0.084, 0.265, 0.012], [0.25, 0, 0]),
    part(ball(0.043), C.skin, [0, 0.385, 0]),
    part(new THREE.SphereGeometry(0.049, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2), archer ? C.leather : C.steel, [0, 0.392, 0]),
    part(cyl(0.058, 0.058, 0.012, 8), archer ? C.leather : C.steel, [0, 0.392, 0]),
    part(ball(0.017, 5, 4), C.red, [0, 0.448, 0]),
    /* 등깃발 */
    part(cyl(0.005, 0.005, 0.36, 4), C.wood, [0, 0.45, -0.058]),
    part(box(0.08, 0.12, 0.006), t.bright, [0.045, 0.56, -0.058]),
  ];
  if (kind === '창병') {
    p.push(part(cyl(0.008, 0.008, 0.82, 4), C.wood, [0.095, 0.38, 0.05], [0.12, 0, 0]));
    p.push(part(new THREE.ConeGeometry(0.018, 0.075, 4), C.steel, [0.095, 0.82, 0.1], [0.12, 0, 0]));
    p.push(part(box(0.03, 0.03, 0.006), C.red, [0.095, 0.76, 0.093], [0.12, 0, 0]));
  } else if (kind === '궁병') {
    p.push(part(new THREE.TorusGeometry(0.14, 0.008, 3, 10, Math.PI), C.wood, [-0.1, 0.3, 0.05], [0, Math.PI / 2, Math.PI / 2]));
    p.push(part(cyl(0.022, 0.022, 0.15, 5), C.leather, [0.05, 0.3, -0.06], [0.35, 0, 0]));
  } else if (kind === '노병') {
    p.push(part(box(0.17, 0.02, 0.03), C.wood, [0, 0.29, 0.11]));
    p.push(part(box(0.022, 0.022, 0.17), C.wood, [0, 0.29, 0.07]));
  } else {
    /* 보병·수군: 환도와 둥근 방패 */
    p.push(part(box(0.012, 0.18, 0.022), C.steel, [0.1, 0.27, 0.08], [-0.6, 0, 0]));
    p.push(part(cyl(0.075, 0.075, 0.016, 10), t.bright, [-0.095, 0.27, 0.06], [Math.PI / 2, 0, 0]));
    p.push(part(ball(0.02, 5, 4), C.gold, [-0.095, 0.27, 0.07]));
  }
  return p;
}

/** 말 탄 병사(기병·장수) */
function rider(t: Tints, horseColor: string, general: boolean): THREE.BufferGeometry[] {
  const hc = horseColor, mane = general ? C.dark : C.horseB;
  const helm = general ? C.gold : C.steel;
  const p: THREE.BufferGeometry[] = [
    /* 말 — 몸통·가슴·엉덩이를 둥글게, 다리는 가늘게 */
    part(ball(0.068, 8, 6), hc, [0, 0.245, 0], [0, 0, 0], [0.86, 0.95, 2.1]),
    part(ball(0.066, 7, 5), hc, [0, 0.25, 0.095], [0, 0, 0], [0.92, 1.05, 1]),
    part(ball(0.07, 7, 5), hc, [0, 0.255, -0.1], [0, 0, 0], [0.95, 1, 1]),
    part(cyl(0.03, 0.05, 0.17, 7), hc, [0, 0.335, 0.155], [0.62, 0, 0], [0.8, 1, 1.15]),
    part(cyl(0.018, 0.034, 0.125, 7), hc, [0, 0.395, 0.24], [1.95, 0, 0], [0.85, 1, 1]),
    part(new THREE.ConeGeometry(0.01, 0.035, 4), hc, [-0.017, 0.44, 0.195]),
    part(new THREE.ConeGeometry(0.01, 0.035, 4), hc, [0.017, 0.44, 0.195]),
    part(box(0.014, 0.15, 0.04), mane, [0, 0.37, 0.13], [0.62, 0, 0]),
    ...([[-0.036, 0.11, 0.12], [0.036, 0.11, -0.1], [-0.036, -0.11, 0.1], [0.036, -0.11, -0.12]] as const).flatMap(([x, z, tilt]) => [
      part(cyl(0.024, 0.014, 0.12, 5), hc, [x, 0.16, z], [tilt, 0, 0]),
      part(cyl(0.012, 0.011, 0.1, 5), hc, [x, 0.06, z - tilt * 0.08]),
      part(cyl(0.015, 0.018, 0.022, 5), mane, [x, 0.011, z - tilt * 0.08]),
    ]),
    part(new THREE.ConeGeometry(0.024, 0.16, 5), mane, [0, 0.2, -0.19], [-0.28, 0, 0]),
    part(box(0.12, 0.022, 0.14), t.main, [0, 0.31, -0.01]),
    /* 사람 */
    part(cyl(0.056, 0.046, 0.13, 8), t.main, [0, 0.39, -0.01], [0, 0, 0], [1, 1, 0.76]),
    part(box(0.06, 0.07, 0.012), general ? C.gold : C.steel, [0, 0.4, 0.032]),
    part(box(0.12, 0.03, 0.08), C.steel, [0, 0.45, -0.01]),
    part(box(0.032, 0.11, 0.04), t.dark, [-0.07, 0.385, 0.02], [0.5, 0, 0]),
    part(box(0.032, 0.11, 0.04), t.dark, [0.07, 0.385, 0.02], [0.5, 0, 0]),
    part(box(0.035, 0.1, 0.05), C.dark, [-0.06, 0.3, 0.01], [0.9, 0, 0]),
    part(box(0.035, 0.1, 0.05), C.dark, [0.06, 0.3, 0.01], [0.9, 0, 0]),
    part(ball(0.04), C.skin, [0, 0.5, -0.01]),
    part(new THREE.SphereGeometry(0.046, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2), helm, [0, 0.507, -0.01]),
    part(ball(0.016, 5, 4), C.red, [0, 0.56, -0.01]),
    /* 창 */
    part(cyl(0.007, 0.007, 0.7, 4), C.wood, [0.085, 0.52, 0.12], [0.75, 0, 0]),
    part(new THREE.ConeGeometry(0.016, 0.07, 4), C.steel, [0.085, 0.79, 0.34], [0.75, 0, 0]),
  ];
  if (general) {
    /* 망토와 큰 깃털 */
    p.push(part(cyl(0.045, 0.085, 0.24, 7), t.bright, [0, 0.375, -0.075], [0.32, 0, 0], [1, 1, 0.22]));
    p.push(part(cyl(0.006, 0.02, 0.12, 4), C.red, [0, 0.6, -0.03], [-0.5, 0, 0]));
  } else {
    p.push(part(cyl(0.005, 0.005, 0.3, 4), C.wood, [0, 0.57, -0.06]));
    p.push(part(box(0.075, 0.1, 0.006), t.bright, [0.042, 0.66, -0.06]));
  }
  return p;
}

/** 배(누선) — 앞이 +z */
function ship(t: Tints): THREE.BufferGeometry[] {
  const p: THREE.BufferGeometry[] = [
    part(box(0.36, 0.14, 0.95), C.hull, [0, 0.1, 0]),
    part(new THREE.ConeGeometry(0.19, 0.32, 4), C.hull, [0, 0.1, 0.62], [Math.PI / 2, Math.PI / 4, 0], [1, 1, 0.75]),
    part(box(0.38, 0.05, 1.0), '#4a2f18', [0, 0.18, 0]),
    part(box(0.26, 0.16, 0.34), t.dark, [0, 0.27, -0.2]),
    part(box(0.3, 0.03, 0.4), '#3d3a36', [0, 0.37, -0.2]),
    part(cyl(0.014, 0.014, 0.9, 5), C.wood, [0, 0.62, 0.1]),
    part(box(0.42, 0.42, 0.01), C.sail, [0, 0.72, 0.1]),
    part(box(0.12, 0.1, 0.012), t.bright, [0, 0.98, 0.1]),
  ];
  for (let i = 0; i < 4; i++) {
    for (const sd of [-1, 1]) p.push(part(box(0.25, 0.012, 0.02), C.wood, [sd * 0.25, 0.1, -0.3 + i * 0.2], [0, 0, sd * 0.4]));
  }
  return p;
}

/** 공성추(지붕 씌운 충차) — 앞이 +z */
function ram(): THREE.BufferGeometry[] {
  const p: THREE.BufferGeometry[] = [
    part(box(0.46, 0.06, 0.72), C.wood, [0, 0.13, 0]),
    part(cyl(0.012, 0.34, 0.3, 4), '#4a3424', [0, 0.38, 0], [0, Math.PI / 4, 0], [1, 1, 1.5]),
    part(cyl(0.05, 0.05, 0.95, 6), '#3a2a1a', [0, 0.25, 0.12], [Math.PI / 2, 0, 0]),
    part(new THREE.ConeGeometry(0.075, 0.13, 6), C.steel, [0, 0.25, 0.66], [Math.PI / 2, 0, 0]),
  ];
  for (const [x, z] of [[-0.25, -0.22], [0.25, -0.22], [-0.25, 0.22], [0.25, 0.22]] as const) {
    p.push(part(cyl(0.09, 0.09, 0.05, 10), '#2a1a0e', [x, 0.09, z], [0, 0, Math.PI / 2]));
  }
  return p;
}

/* 같은 꼴은 나눠 쓴다 */
const GEO = new Map<string, THREE.BufferGeometry>();
function cached(key: string, make: () => THREE.BufferGeometry[]) {
  let g = GEO.get(key);
  if (!g) { g = merge(make()); GEO.set(key, g); }
  return g;
}
let MAT: THREE.MeshStandardMaterial | null = null;
export function unitMaterial() {
  if (!MAT) { MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.05, flatShading: true }); MAT.userData.shared = true; }
  return MAT;
}

/** 진형 자리 — 앞 열부터, 가운데 정렬. 앞이 +z */
function formation(n: number, cols: number, dx: number, dz: number, jitter: (k: number) => number): [number, number][] {
  const out: [number, number][] = [];
  const rows = Math.ceil(n / cols);
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols), c = i % cols;
    const inRow = r === rows - 1 ? n - r * cols : cols;
    const x = (c - (inRow - 1) / 2) * dx + jitter(i * 2) * dx * 0.18;
    const z = ((rows - 1) / 2 - r) * dz + jitter(i * 2 + 1) * dz * 0.15;
    out.push([x, z]);
  }
  return out;
}

export interface UnitModel {
  /** 진형 전체(이 그룹을 돌려 적 쪽을 보게 한다) */
  body: THREE.Group;
  /** 병사 무리(인스턴스) — 행군할 때 저마다 들썩이게 한다 */
  troops: THREE.InstancedMesh[];
  base: THREE.Matrix4[][];
}

/**
 * 부대 한 개의 모형. troops 비율로 병사 수를 정한다(보병 최대 16명, 기병 8기, 배 2척).
 * 장수가 이끌면 앞에 말 탄 장수가 선다(총대장은 백마·금투구).
 */
export function buildUnit(kind: UnitKind, color: string, troops: number, officer: boolean, commander: boolean, seed: number): UnitModel {
  const t = tintsOf(color);
  const ck = color.toLowerCase();
  const body = new THREE.Group();
  body.scale.setScalar(1.25);
  const mat = unitMaterial();
  let s = seed | 0;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const jit = () => rnd() * 2 - 1;
  const groups: { geo: THREE.BufferGeometry; spots: [number, number][]; y?: number; scale?: number; vary?: boolean }[] = [];

  if (kind === '수군') {
    const ships = troops >= 5000 ? 2 : 1;
    const shipSpots: [number, number][] = ships === 2 ? [[-0.34, 0.05], [0.34, -0.05]] : [[0, 0]];
    groups.push({ geo: cached(`ship:${ck}`, () => ship(t)), spots: shipSpots, scale: ships === 2 ? 0.9 : 1.15 });
    const crew: [number, number][] = [];
    for (const [sx, sz] of shipSpots) for (const dz of [0.25, 0.05]) crew.push([sx + (dz > 0.1 ? 0.06 : -0.06), sz + dz]);
    groups.push({ geo: cached(`foot:수군:${ck}`, () => footSoldier('수군', t)), spots: crew, y: 0.2, scale: 0.85 });
  } else if (kind === '공성') {
    groups.push({ geo: cached('ram', ram), spots: [[0, 0.05]], scale: 1.25 });
    groups.push({ geo: cached(`foot:보병:${ck}`, () => footSoldier('보병', t)), spots: [[-0.42, -0.25], [0.42, -0.25], [0, -0.62]], vary: true });
  } else if (kind === '기병') {
    const n = Math.max(2, Math.min(8, Math.round(troops / 1000)));
    groups.push({ geo: cached(`rider:${ck}`, () => rider(t, C.horse, false)), spots: formation(n, n > 4 ? 4 : n, 0.3, 0.42, jit), vary: true });
  } else {
    const n = Math.max(3, Math.min(16, Math.round(troops / 500)));
    const loose = kind === '궁병' || kind === '노병';
    groups.push({ geo: cached(`foot:${kind}:${ck}`, () => footSoldier(kind, t)), spots: formation(n, 4, loose ? 0.3 : 0.25, loose ? 0.29 : 0.24, jit), vary: true });
  }

  const troopsMesh: THREE.InstancedMesh[] = [];
  const bases: THREE.Matrix4[][] = [];
  /* 장수가 이끌면 진형을 조금 뒤로 물리고 장수를 앞에 세운다 */
  const back = officer && kind !== '수군' ? -0.12 : 0;
  for (const gr of groups) {
    const im = new THREE.InstancedMesh(gr.geo, mat, gr.spots.length);
    const list: THREE.Matrix4[] = [];
    gr.spots.forEach(([x, z], i) => {
      const sc = (gr.scale ?? 1) * (gr.vary ? 0.94 + rnd() * 0.12 : 1);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, gr.y ?? 0, z + back), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), gr.vary ? jit() * 0.12 : 0), new THREE.Vector3(sc, sc, sc));
      im.setMatrixAt(i, m);
      list.push(m);
      if (gr.vary) im.setColorAt(i, new THREE.Color().setScalar(0.88 + rnd() * 0.18));
    });
    im.castShadow = true;
    im.receiveShadow = false;
    body.add(im);
    troopsMesh.push(im);
    bases.push(list);
  }
  if (officer && kind !== '수군') {
    const gen = new THREE.Mesh(cached(`gen:${ck}:${commander ? 1 : 0}`, () => rider(t, commander ? C.horseW : C.horseB, true)), mat);
    gen.position.set(0, 0, 0.5);
    gen.scale.setScalar(1.32);
    gen.castShadow = true;
    body.add(gen);
  }
  return { body, troops: troopsMesh, base: bases };
}

/* ───────── 무늬 ───────── */

const TEX = new Map<string, THREE.Texture>();
function canvasTex(key: string, w: number, h: number, draw: (x: CanvasRenderingContext2D) => void) {
  let t = TEX.get(key);
  if (t) return t;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  (t as THREE.Texture & { shared?: boolean }).shared = true;
  TEX.set(key, t);
  return t;
}

/** 벽돌(성벽) — 한 장이 0.5 단위 */
export function stoneTex(winter: boolean) {
  return canvasTex(`stone${winter ? 'w' : ''}`, 128, 128, (x) => {
    x.fillStyle = winter ? '#bdb7ab' : '#9c8f74';
    x.fillRect(0, 0, 128, 128);
    let s = 7;
    const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let row = 0; row < 8; row++) {
      const off = row % 2 ? 16 : 0;
      for (let c = -1; c < 5; c++) {
        const v = 0.86 + r() * 0.24;
        const base = winter ? [189, 183, 171] : [156, 143, 116];
        x.fillStyle = `rgb(${base.map((b) => Math.round(b * v)).join(',')})`;
        x.fillRect(c * 32 + off + 1.5, row * 16 + 1.5, 29, 13);
      }
    }
    x.globalAlpha = 0.18;
    for (let i = 0; i < 260; i++) { x.fillStyle = r() < 0.5 ? '#000' : '#fff'; x.fillRect(r() * 128, r() * 128, 2, 2); }
  });
}

/** 기와(지붕) — 흰빛 무늬에 재질 색을 곱해 회색·붉은·금빛 기와로 */
export function tileTex() {
  return canvasTex('tile', 64, 64, (x) => {
    x.fillStyle = '#d8d8d8';
    x.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 8; i++) {
      const g = x.createLinearGradient(i * 8, 0, i * 8 + 8, 0);
      g.addColorStop(0, '#9a9a9a'); g.addColorStop(0.5, '#f2f2f2'); g.addColorStop(1, '#8a8a8a');
      x.fillStyle = g;
      x.fillRect(i * 8, 0, 8, 64);
    }
    x.fillStyle = 'rgba(40,40,40,0.35)';
    for (let j = 0; j < 4; j++) x.fillRect(0, j * 16 + 14, 64, 2);
  });
}

/** 회벽에 나무 기둥·인방 */
export function plasterTex() {
  return canvasTex('plaster', 64, 64, (x) => {
    x.fillStyle = '#e8dcbc';
    x.fillRect(0, 0, 64, 64);
    x.fillStyle = '#6e3a22';
    x.fillRect(0, 0, 6, 64); x.fillRect(58, 0, 6, 64); x.fillRect(29, 0, 5, 64);
    x.fillRect(0, 0, 64, 5); x.fillRect(0, 40, 64, 4);
    x.fillStyle = '#3b2a20';
    x.fillRect(10, 14, 14, 18); x.fillRect(40, 14, 14, 18);
    x.fillStyle = '#c9b58a';
    for (let i = 0; i < 4; i++) { x.fillRect(12 + i * 3.4, 14, 1.2, 18); x.fillRect(42 + i * 3.4, 14, 1.2, 18); }
  });
}

/** 네모난 상자 — 무늬가 크기에 맞게 반복되도록 면마다 UV를 늘인다(tile 단위 = 무늬 한 장) */
export function boxUV(w: number, h: number, d: number, tile: number) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  /* 면 순서: +x −x +y −y +z −z, 면마다 정점 4개 */
  const size: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    uv.setXY(i, uv.getX(i) * size[f][0] / tile, uv.getY(i) * size[f][1] / tile);
  }
  return g;
}

/* ───────── 건물 ───────── */

export interface BuildMats {
  stone: THREE.MeshStandardMaterial;
  stoneTop: THREE.MeshStandardMaterial;
  plaster: THREE.MeshStandardMaterial;
  pillar: THREE.MeshStandardMaterial;
  door: THREE.MeshStandardMaterial;
  roofGray: THREE.MeshStandardMaterial;
  roofRed: THREE.MeshStandardMaterial;
  roofGold: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  earth: THREE.MeshStandardMaterial;
}

export function buildMats(season: string): BuildMats {
  const winter = season === 'winter';
  const M = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true, ...o });
  const tile = tileTex();
  const snowy = (c: string) => (winter ? new THREE.Color(c).lerp(new THREE.Color('#f2f4f6'), 0.55) : new THREE.Color(c));
  return {
    stone: M({ map: stoneTex(winter), color: '#ffffff' }),
    stoneTop: M({ color: winter ? '#e9e7e2' : '#b9ad92' }),
    plaster: M({ map: plasterTex(), color: '#ffffff' }),
    pillar: M({ color: '#a3291c', roughness: 0.6 }),
    door: M({ color: '#3a2210' }),
    roofGray: M({ map: tile, color: snowy('#8a969a'), side: THREE.DoubleSide }),
    roofRed: M({ map: tile, color: snowy('#6f8a80'), side: THREE.DoubleSide }),
    roofGold: M({ map: tile, color: snowy('#c9a13e'), roughness: 0.45, side: THREE.DoubleSide }),
    wood: M({ color: '#7a4a26' }),
    earth: M({ color: '#8f7c52' }),
  };
}

/**
 * 팔작지붕(처마 끝이 들림) — 폭 w(x)·깊이 d(z)·높이 h. 바닥 네 모서리는 lift만큼 들리고 변 가운데는 처진다.
 */
export function eaveRoof(w: number, d: number, h: number, lift = h * 0.32) {
  const hw = w / 2, hd = d / 2;
  const rx = Math.max(0.02, hw - hd * 0.85);
  const P = {
    a: [-hw, lift, hd], b: [hw, lift, hd], c: [hw, lift, -hd], e: [-hw, lift, -hd],
    mf: [0, 0, hd * 1.02], mb: [0, 0, -hd * 1.02], ml: [-hw * 1.02, 0, 0], mr: [hw * 1.02, 0, 0],
    rl: [-rx, h, 0], rr: [rx, h, 0],
  } as const;
  const tris: (readonly number[])[][] = [
    /* 앞 */ [P.a, P.mf, P.rl], [P.mf, P.rr, P.rl], [P.mf, P.b, P.rr],
    /* 뒤 */ [P.c, P.mb, P.rr], [P.mb, P.rl, P.rr], [P.mb, P.e, P.rl],
    /* 오른쪽 */ [P.b, P.mr, P.rr], [P.mr, P.c, P.rr],
    /* 왼쪽 */ [P.e, P.ml, P.rl], [P.ml, P.a, P.rl],
  ];
  const pos: number[] = [], uv: number[] = [];
  for (const t of tris) for (const v of t) { pos.push(v[0], v[1], v[2]); uv.push((v[0] + v[2] * 0.3) * 3, (v[1] + Math.abs(v[2])) * 3); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function roof(w: number, d: number, h: number, mat: THREE.Material, y: number, ridgeMat?: THREE.Material) {
  const g = new THREE.Group();
  const m = new THREE.Mesh(eaveRoof(w, d, h), mat);
  m.position.y = y;
  g.add(m);
  const rx = Math.max(0.02, w / 2 - (d / 2) * 0.85);
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(rx * 2 + 0.06, 0.035, 0.05), ridgeMat ?? mat);
  ridge.position.y = y + h + 0.01;
  g.add(ridge);
  for (const sd of [-1, 1]) {
    const orn = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.09, 4), ridgeMat ?? mat);
    orn.position.set(sd * (rx + 0.03), y + h + 0.05, 0);
    orn.rotation.z = -sd * 0.5;
    g.add(orn);
  }
  return g;
}

/** 기둥 줄 — 누각·궁궐의 붉은 기둥 */
function pillars(g: THREE.Group, w: number, d: number, h: number, y: number, n: number, mat: THREE.Material) {
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + (w / (n - 1)) * i;
    for (const z of [-d / 2, d / 2]) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.03, h, 6), mat);
      c.position.set(x, y + h / 2, z);
      g.add(c);
    }
  }
}

export function house(mats: BuildMats, red: boolean) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(boxUV(0.46, 0.26, 0.32, 0.32), mats.plaster);
  body.position.y = 0.13;
  g.add(body);
  g.add(roof(0.66, 0.5, 0.2, red ? mats.roofRed : mats.roofGray, 0.25));
  return g;
}

export function wallSeg(a: THREE.Vector3, b: THREE.Vector3, mats: BuildMats) {
  const g = new THREE.Group();
  const len = a.distanceTo(b);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const h = 0.86, th = 0.46;
  const wall = new THREE.Mesh(boxUV(len, h, th, 0.5), mats.stone);
  wall.position.y = h / 2;
  g.add(wall);
  const walk = new THREE.Mesh(new THREE.BoxGeometry(len, 0.04, th + 0.04), mats.stoneTop);
  walk.position.y = h + 0.02;
  g.add(walk);
  /* 바깥쪽 여장(성가퀴) */
  const n = Math.max(2, Math.floor(len / 0.2));
  for (const sd of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      if (sd < 0 && i % 2) continue;
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.11, sd > 0 ? 0.14 : 0.08, 0.07), mats.stoneTop);
      c.position.set(-len / 2 + 0.1 + i * ((len - 0.2) / Math.max(1, n - 1)), h + (sd > 0 ? 0.11 : 0.08), sd * (th / 2 - 0.02));
      g.add(c);
    }
  }
  g.position.set(mid.x, Math.min(a.y, b.y) - 0.05, mid.z);
  g.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
  return g;
}

export function tower(p: THREE.Vector3, mats: BuildMats, damaged: boolean) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(boxUV(0.62, 1.05, 0.62, 0.5), mats.stone);
  base.position.y = 0.52;
  g.add(base);
  if (!damaged) {
    const plat = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.05, 0.7), mats.stoneTop);
    plat.position.y = 1.07;
    g.add(plat);
    const hut = new THREE.Mesh(boxUV(0.4, 0.26, 0.4, 0.32), mats.plaster);
    hut.position.y = 1.22;
    g.add(hut);
    pillars(g, 0.44, 0.44, 0.26, 1.09, 2, mats.pillar);
    g.add(roof(0.74, 0.74, 0.26, mats.roofGray, 1.33));
  } else {
    base.scale.y = 0.72;
    base.position.y = 0.38;
    base.rotation.z = 0.08;
  }
  g.position.set(p.x, p.y - 0.05, p.z);
  return g;
}

/** 성문 — 돌 문루 위에 두 층 누각 */
export function gatehouse(p: THREE.Vector3, mats: BuildMats, links: THREE.Vector3[]) {
  const g = new THREE.Group();
  let ang = 0;
  if (links.length >= 2) ang = -Math.atan2(links[1].z - links[0].z, links[1].x - links[0].x);
  else if (links.length === 1) ang = -Math.atan2(links[0].z - p.z, links[0].x - p.x);
  const base = new THREE.Mesh(boxUV(1.3, 0.98, 0.78, 0.5), mats.stone);
  base.position.y = 0.49;
  g.add(base);
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.6, 0.82), mats.door);
  door.position.y = 0.3;
  g.add(door);
  const arch = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.82, 10, 1, false, 0, Math.PI), mats.door);
  arch.rotation.set(Math.PI / 2, 0, Math.PI / 2);
  arch.position.y = 0.6;
  g.add(arch);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.05, 0.8), mats.stoneTop);
  deck.position.y = 1.0;
  g.add(deck);
  const hall = new THREE.Mesh(boxUV(0.96, 0.34, 0.5, 0.34), mats.plaster);
  hall.position.y = 1.2;
  g.add(hall);
  pillars(g, 1.04, 0.6, 0.34, 1.02, 5, mats.pillar);
  g.add(roof(1.42, 0.94, 0.26, mats.roofRed, 1.36));
  const hall2 = new THREE.Mesh(boxUV(0.62, 0.24, 0.36, 0.34), mats.plaster);
  hall2.position.y = 1.72;
  g.add(hall2);
  g.add(roof(0.98, 0.66, 0.28, mats.roofRed, 1.83));
  g.position.set(p.x, p.y - 0.05, p.z);
  g.rotation.y = ang;
  return g;
}

export function passGate(p: THREE.Vector3, mats: BuildMats) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(boxUV(1.6, 0.85, 0.66, 0.5), mats.stone);
  base.position.y = 0.42;
  g.add(base);
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.7), mats.door);
  door.position.y = 0.25;
  g.add(door);
  const hall = new THREE.Mesh(boxUV(0.86, 0.3, 0.46, 0.34), mats.plaster);
  hall.position.y = 1.0;
  g.add(hall);
  pillars(g, 0.94, 0.54, 0.3, 0.86, 4, mats.pillar);
  g.add(roof(1.3, 0.86, 0.28, mats.roofRed, 1.15));
  g.position.set(p.x, p.y - 0.1, p.z);
  return g;
}

/** 본진(궁궐) — 세 단 기단 위 겹처마 전각 */
export function palace(p: THREE.Vector3, mats: BuildMats) {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Mesh(boxUV(1.7 - i * 0.18, 0.1, 1.25 - i * 0.14, 0.5), mats.stone);
    s.position.y = 0.05 + i * 0.1;
    g.add(s);
  }
  const hall = new THREE.Mesh(boxUV(1.05, 0.42, 0.66, 0.34), mats.plaster);
  hall.position.y = 0.51;
  g.add(hall);
  pillars(g, 1.16, 0.78, 0.42, 0.3, 6, mats.pillar);
  g.add(roof(1.62, 1.14, 0.28, mats.roofGold, 0.72));
  const hall2 = new THREE.Mesh(boxUV(0.66, 0.26, 0.42, 0.34), mats.plaster);
  hall2.position.y = 1.08;
  g.add(hall2);
  g.add(roof(1.08, 0.78, 0.34, mats.roofGold, 1.21));
  g.position.set(p.x, p.y - 0.02, p.z);
  return g;
}

export function rubble(p: THREE.Vector3, mats: BuildMats, rnd: () => number) {
  const g = new THREE.Group();
  for (let i = 0; i < 11; i++) {
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.1 + rnd() * 0.13, 0), i % 2 ? mats.stone : mats.stoneTop);
    m.position.set((rnd() - 0.5) * 1.1, 0.08, (rnd() - 0.5) * 0.8);
    m.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    g.add(m);
  }
  g.position.set(p.x, p.y - 0.02, p.z);
  return g;
}

/** 모양 캐시 비우기(장면을 닫을 때) */
export function disposeShared() {
  for (const g of GEO.values()) g.dispose();
  GEO.clear();
  for (const t of TEX.values()) t.dispose();
  TEX.clear();
  MAT?.dispose();
  MAT = null;
}

/* ───────── 산 ───────── */

export interface Peak { x: number; y: number; z: number; w: number; h: number; snow: boolean }

/**
 * 바위산 — 봉우리에서 갈라져 내려오는 능선을 고리(높이 단)로 쌓아 만든다.
 * 단마다 반지름을 능선·골짜기로 흔들고, 면마다 높이·기울기에 따라 풀·바위·눈 빛깔을 칠한다. 모두 한 덩어리로 합쳐 한 번에 그린다.
 */
export function massif(list: Peak[], season: string): THREE.Mesh | null {
  if (!list.length) return null;
  const winter = season === 'winter', autumn = season === 'autumn';
  const grass = new THREE.Color(winter ? '#c9cfc6' : autumn ? '#94833f' : '#5f7d36'), grass2 = new THREE.Color(winter ? '#b3bbb4' : autumn ? '#7a6a34' : '#4a662c');
  const rock = new THREE.Color('#8f8470'), rock2 = new THREE.Color('#665d50'), snow = new THREE.Color('#f2f4f5');
  const SEG = 14, RING = 7;
  const pos: number[] = [], col: number[] = [];
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), c = new THREE.Color();
  list.forEach((pk, idx) => {
    let s = (idx * 7919 + 17) | 0;
    const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    const n = 3 + (idx % 3), ph = rnd() * 6, tw = (rnd() - 0.5) * 0.9, lx = (rnd() - 0.5) * 0.3, lz = (rnd() - 0.5) * 0.3;
    const ring: THREE.Vector3[][] = [];
    for (let r = 0; r <= RING; r++) {
      const f = r / RING, row: THREE.Vector3[] = [];
      for (let k = 0; k < SEG; k++) {
        const a = (k / SEG) * Math.PI * 2;
        /* 능선(솟은 줄)과 골 — 위로 갈수록 뚜렷하게 */
        const rib = Math.abs(Math.sin((a + ph) * n * 0.5 + f * tw * 3));
        const rad = pk.w * 1.35 * Math.pow(1 - f, 0.82) * (0.72 + rib * 0.42) * (0.88 + rnd() * 0.24) + 0.015;
        const y = pk.h * (f + (r > 0 && r < RING ? (rnd() - 0.5) * 0.09 + (rib - 0.6) * 0.1 : 0));
        row.push(new THREE.Vector3(pk.x + Math.cos(a) * rad + lx * f * pk.w, pk.y + y, pk.z + Math.sin(a) * rad + lz * f * pk.w));
      }
      ring.push(row);
    }
    const tri = (p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3) => {
      va.subVectors(q, p); vb.subVectors(r, p); va.cross(vb).normalize();
      const fh = ((p.y + q.y + r.y) / 3 - pk.y) / pk.h, j = rnd();
      const snowAt = (winter ? 0.5 : 0.7) + (j - 0.5) * 0.16;
      if (pk.snow && fh > snowAt && va.y > 0.3) c.copy(snow);
      else if (fh < 0.2 + j * 0.16 || va.y > 0.78) c.copy(grass).lerp(grass2, j);
      else c.copy(rock2).lerp(rock, Math.min(1, Math.max(0, va.y * 1.1 + (j - 0.5) * 0.5)));
      for (const v of [p, q, r]) { pos.push(v.x, v.y, v.z); col.push(c.r, c.g, c.b); }
    };
    for (let r = 0; r < RING; r++) for (let k = 0; k < SEG; k++) {
      const k2 = (k + 1) % SEG;
      tri(ring[r][k], ring[r + 1][k], ring[r][k2]);
      tri(ring[r][k2], ring[r + 1][k], ring[r + 1][k2]);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
