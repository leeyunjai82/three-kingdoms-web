import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { UnitKind } from '../../engine/units';
import { smooth } from './sceneUtil';
import { noiseAt, type Surface } from './surface';

/**
 * 3D 전장 모형 — 병사·장수·배·공성추와 성벽·성문 누각·망루·집·궁궐·바위산.
 * 사람과 말은 굵기가 변하는 매끈한 관(loft)으로 몸을 빚고, 찰갑은 미늘 줄을 정점 색으로 넣는다. 부대마다 InstancedMesh 하나로 세운다.
 * 세력 색은 전포·방패·말안장에 물들인 천처럼 가라앉혀 넣는다(같은 세력·병종이면 모양을 나눠 쓴다).
 * 성벽은 후한 때의 판축(다진 흙) 벽, 지붕은 처마가 휘어 오르는 회색 기와다. 무늬는 모두 캔버스로 그린다.
 */

type V3 = [number, number, number];

const C = {
  skin: '#b98a66', hair: '#1d1814', dark: '#2b2620', steel: '#8b9095', iron: '#80827f', wood: '#5d452f', leather: '#775843', cloth: '#8d8069',
  red: '#8e2f26', gold: '#b08d4a', horse: '#5f4230', horseW: '#cfc8ba', horseB: '#2c2521', sail: '#cdbf9f', hull: '#4d3827',
};

type Paint = THREE.ColorRepresentation | ((x: number, y: number, z: number) => THREE.ColorRepresentation);

/** 부품 하나 — 정점 색을 입힌 뒤 옮기고 돌리고 늘인다(합치기 좋게 인덱스 없는 꼴로). 색 함수는 부품 안 좌표를 받는다 */
function part(geo: THREE.BufferGeometry, color: Paint, pos: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], scl: V3 = [1, 1, 1], shine = 0): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const c = new THREE.Color(), pa = g.attributes.position, n = pa.count;
  const arr = new Float32Array(n * 3);
  if (typeof color !== 'function') c.set(color);
  for (let i = 0; i < n; i++) {
    if (typeof color === 'function') {
      /* 삼각형마다 한 빛깔(미늘 줄이 번지지 않게) */
      const j = i - (i % 3);
      if (i === j) c.set(color((pa.getX(j) + pa.getX(j + 1) + pa.getX(j + 2)) / 3, (pa.getY(j) + pa.getY(j + 1) + pa.getY(j + 2)) / 3, (pa.getZ(j) + pa.getZ(j + 1) + pa.getZ(j + 2)) / 3));
    }
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.setAttribute('aShine', new THREE.BufferAttribute(new Float32Array(n).fill(shine), 1));
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...scl)));
  return g;
}

/** 굵기가 변하는 매끈한 관 — 마디 [x, y, z, 좌우 반지름, 앞뒤 반지름]를 잇는다. 양 끝은 둥글게 오므린다 */
type Knot = [number, number, number, number, number];
function loft(knots: Knot[], seg = 7): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  const at = knots.map((k) => new THREE.Vector3(k[0], k[1], k[2]));
  const t = new THREE.Vector3(), side = new THREE.Vector3(), front = new THREE.Vector3();
  knots.forEach((k, i) => {
    t.subVectors(at[Math.min(at.length - 1, i + 1)], at[Math.max(0, i - 1)]).normalize();
    side.set(1, 0, 0).addScaledVector(t, -t.x);
    if (side.lengthSq() < 0.05) side.set(0, 0, 1).addScaledVector(t, -t.z);
    side.normalize();
    front.crossVectors(side, t);
    for (let s = 0; s < seg; s++) {
      const a = (s / seg) * Math.PI * 2, u = Math.cos(a) * k[3], v = Math.sin(a) * k[4];
      pos.push(k[0] + side.x * u + front.x * v, k[1] + side.y * u + front.y * v, k[2] + side.z * u + front.z * v);
    }
  });
  const n = knots.length, a0 = n * seg;
  pos.push(knots[0][0], knots[0][1], knots[0][2], knots[n - 1][0], knots[n - 1][1], knots[n - 1][2]);
  for (let i = 0; i < n - 1; i++) for (let s = 0; s < seg; s++) {
    const a = i * seg + s, b = i * seg + (s + 1) % seg;
    idx.push(a, a + seg, b, b, a + seg, b + seg);
  }
  for (let s = 0; s < seg; s++) idx.push(a0, s, (s + 1) % seg, a0 + 1, (n - 1) * seg + (s + 1) % seg, (n - 1) * seg + s);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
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
  /* 풀물·꼭두서니로 물들인 천처럼 — 세력을 알아볼 만큼만 남기고 채도를 낮춘다 */
  const main = new THREE.Color(color), l = main.r * 0.3 + main.g * 0.59 + main.b * 0.11;
  main.lerp(new THREE.Color(l, l * 0.95, l * 0.86), 0.25).multiplyScalar(1.05);
  return { main, dark: main.clone().multiplyScalar(0.5), bright: main.clone().lerp(new THREE.Color('#cfc4ae'), 0.12) };
}

/* ───────── 사람 ───────── */

/** 찰갑 — 가로로 엮은 미늘 줄 */
const lamellar = (base: string, rows: number) => {
  const a = new THREE.Color(base), b = a.clone().multiplyScalar(0.52), c = a.clone().multiplyScalar(1.22);
  return (x: number, y: number) => { const k = Math.floor(y * rows); return ((k % 2) + 2) % 2 ? b : (Math.floor(x * 90) + k) % 2 ? a : c; };
};

/** 투구 쓴 머리 — 목·얼굴·수염·투구·목가리개·술 */
function head(y: number, z: number, helm: string, shine: number, seg: number, scale = 1): THREE.BufferGeometry[] {
  const k = scale;
  return [
    part(loft([[0, y - 0.03 * k, z - 0.002, 0.014 * k, 0.015 * k], [0, y, z, 0.015 * k, 0.016 * k]], seg), C.skin),
    part(loft([[0, y - 0.008 * k, z + 0.006 * k, 0.011 * k, 0.013 * k], [0, y + 0.01 * k, z + 0.003 * k, 0.021 * k, 0.024 * k], [0, y + 0.03 * k, z, 0.024 * k, 0.027 * k], [0, y + 0.05 * k, z, 0.02 * k, 0.023 * k]], seg), (_x, yy, zz) => (yy < y + 0.012 * k && zz > z + 0.012 * k ? C.hair : C.skin)),
    part(loft([[0, y + 0.03 * k, z - 0.001, 0.0285 * k, 0.031 * k], [0, y + 0.048 * k, z - 0.001, 0.027 * k, 0.03 * k], [0, y + 0.066 * k, z - 0.001, 0.016 * k, 0.018 * k], [0, y + 0.074 * k, z - 0.001, 0.004 * k, 0.004 * k]], seg), helm, [0, 0, 0], [0, 0, 0], [1, 1, 1], shine),
    part(loft([[0, y - 0.012 * k, z - 0.016 * k, 0.034 * k, 0.022 * k], [0, y + 0.034 * k, z - 0.008 * k, 0.029 * k, 0.024 * k]], seg), lamellar(helm, 95), [0, 0, 0], [0, 0, 0], [1, 1, 1], shine * 0.7),
    part(loft([[0, y + 0.072 * k, z, 0.004 * k, 0.004 * k], [0, y + 0.094 * k, z - 0.004 * k, 0.009 * k, 0.009 * k], [0, y + 0.082 * k, z - 0.024 * k, 0.003 * k, 0.003 * k]], 5), C.red),
  ];
}

/** 서 있는 병사(앞이 +z, 키 약 0.46 — 일곱 등신) */
function footSoldier(kind: UnitKind, t: Tints, seg: number): THREE.BufferGeometry[] {
  const archer = kind === '궁병' || kind === '노병';
  const plate = archer ? C.leather : C.iron, shine = archer ? 0.12 : 0.75;
  const mail = lamellar(plate, 72);
  const leg = (sd: number, dz: number): Knot[] => [[sd * 0.024, 0.21, 0, 0.027, 0.03], [sd * 0.027, 0.125, dz * 0.5 + 0.006, 0.02, 0.022], [sd * 0.028, 0.085, dz * 0.8, 0.019, 0.022], [sd * 0.028, 0.022, dz, 0.012, 0.014]];
  const p: THREE.BufferGeometry[] = [
    /* 바지·행전·신 */
    ...([[-1, 0.02], [1, -0.02]] as const).flatMap(([sd, dz]) => [
      part(loft(leg(sd, dz), seg), (_x, y) => (y < 0.09 ? C.cloth : C.dark)),
      part(loft([[sd * 0.028, 0.01, dz - 0.018, 0.012, 0.01], [sd * 0.029, 0.011, dz + 0.012, 0.015, 0.011], [sd * 0.03, 0.007, dz + 0.036, 0.009, 0.007]], 5), C.hair),
    ]),
    /* 전포 자락 — 무릎까지 */
    part(loft([[0, 0.112, 0, 0.066, 0.056], [0, 0.17, 0, 0.055, 0.045], [0, 0.225, 0, 0.044, 0.034]], seg + 2), (x, y) => (Math.floor(Math.atan2(x, y - 0.4) * 22) % 3 ? t.main : t.dark)),
    /* 찰갑 몸통과 갑옷 자락 */
    part(loft([[0, 0.168, 0, 0.06, 0.05], [0, 0.222, 0, 0.047, 0.037], [0, 0.262, 0, 0.049, 0.037], [0, 0.31, 0.002, 0.06, 0.041], [0, 0.347, 0, 0.053, 0.034], [0, 0.366, 0, 0.022, 0.02]], seg + 2), mail, [0, 0, 0], [0, 0, 0], [1, 1, 1], shine),
    part(cyl(0.0485, 0.0495, 0.014, seg + 2), C.leather, [0, 0.226, 0], [0, 0, 0], [1, 1, 0.8]),
    ...head(0.388, 0.002, archer ? C.leather : C.iron, shine, seg),
  ];
  /* 팔 — 어깨에서 팔꿈치, 손목까지. 어깨에 미늘 덮개 */
  const arm = (sd: number, el: V3, hand: V3) => p.push(
    part(loft([[sd * 0.058, 0.343, 0, 0.022, 0.024], [el[0], el[1], el[2], 0.018, 0.019], [hand[0], hand[1], hand[2], 0.012, 0.012]], seg), t.main),
    part(loft([[sd * 0.052, 0.36, 0, 0.018, 0.022], [sd * 0.072, 0.335, 0, 0.022, 0.028], [sd * 0.08, 0.296, 0.002, 0.024, 0.028]], seg), mail, [0, 0, 0], [0, 0, 0], [1, 1, 1], shine),
    part(ball(0.0125, 5, 4), C.skin, hand),
  );
  if (kind === '창병') {
    arm(1, [0.088, 0.275, 0.012], [0.086, 0.27, 0.062]);
    arm(-1, [-0.08, 0.27, 0.01], [-0.05, 0.225, 0.05]);
    p.push(part(cyl(0.0048, 0.0055, 0.78, 5), C.wood, [0.088, 0.39, 0.068], [0.05, 0, 0]));
    p.push(part(loft([[0.088, 0.775, 0.088, 0.005, 0.005], [0.088, 0.8, 0.089, 0.012, 0.004], [0.088, 0.86, 0.092, 0.001, 0.001]], 4), C.steel, [0, 0, 0], [0, 0, 0], [1, 1, 1], 1));
    p.push(part(loft([[0.088, 0.735, 0.086, 0.01, 0.01], [0.088, 0.772, 0.088, 0.006, 0.006]], 5), C.red));
  } else if (kind === '궁병') {
    arm(-1, [-0.075, 0.29, 0.04], [-0.06, 0.3, 0.105]);
    arm(1, [0.09, 0.285, 0.01], [0.05, 0.275, 0.055]);
    p.push(part(loft([[-0.06, 0.14, 0.07, 0.003, 0.003], [-0.06, 0.2, 0.104, 0.005, 0.005], [-0.06, 0.3, 0.112, 0.006, 0.006], [-0.06, 0.4, 0.104, 0.005, 0.005], [-0.06, 0.46, 0.07, 0.003, 0.003]], 4), C.wood));
    p.push(part(cyl(0.0012, 0.0012, 0.32, 3), '#cfc6b0', [-0.06, 0.3, 0.07]));
  } else if (kind === '노병') {
    arm(-1, [-0.068, 0.272, 0.03], [-0.012, 0.284, 0.1]);
    arm(1, [0.082, 0.272, 0.01], [0.012, 0.278, 0.045]);
    p.push(part(box(0.016, 0.018, 0.17), C.wood, [0, 0.294, 0.085]));
    p.push(part(loft([[-0.09, 0.298, 0.125, 0.003, 0.003], [-0.045, 0.3, 0.15, 0.005, 0.005], [0, 0.3, 0.156, 0.006, 0.006], [0.045, 0.3, 0.15, 0.005, 0.005], [0.09, 0.298, 0.125, 0.003, 0.003]], 4), C.wood));
    p.push(part(box(0.014, 0.022, 0.018), C.gold, [0, 0.29, 0.035], [0, 0, 0], [1, 1, 1], 0.7));
  } else {
    /* 보병·수군: 환수도와 긴 방패 */
    arm(1, [0.086, 0.272, 0.01], [0.078, 0.25, 0.06]);
    arm(-1, [-0.082, 0.28, 0.02], [-0.058, 0.262, 0.07]);
    p.push(part(box(0.004, 0.2, 0.012), C.steel, [0.079, 0.335, 0.105], [0.5, 0, 0], [1, 1, 1], 1));
    p.push(part(new THREE.TorusGeometry(0.008, 0.002, 3, 6), C.gold, [0.079, 0.222, 0.044], [0, Math.PI / 2, 0], [1, 1, 1], 0.6));
    p.push(part(loft([[-0.058, 0.13, 0.082, 0.026, 0.006], [-0.058, 0.17, 0.088, 0.047, 0.009], [-0.058, 0.25, 0.092, 0.051, 0.011], [-0.058, 0.33, 0.088, 0.046, 0.009], [-0.058, 0.365, 0.082, 0.022, 0.006]], 8), (x, y) => (Math.abs(x + 0.058) > 0.036 || y < 0.15 || y > 0.348 ? C.leather : t.main)));
    p.push(part(ball(0.013, 6, 4), C.gold, [-0.058, 0.25, 0.101], [0, 0, 0], [1, 1, 0.6], 0.8));
  }
  if (archer) {
    p.push(part(cyl(0.016, 0.014, 0.13, 6), C.leather, [0.03, 0.29, -0.048], [0.12, 0, -0.35]));
    p.push(part(cyl(0.013, 0.013, 0.03, 5), '#cfc6b0', [0.056, 0.36, -0.057], [0.12, 0, -0.35]));
  }
  return p;
}

/** 말 탄 병사(기병·장수) */
function rider(t: Tints, horseColor: string, general: boolean, seg: number): THREE.BufferGeometry[] {
  const hc = new THREE.Color(horseColor), sock = hc.clone().multiplyScalar(0.55), mane = general && horseColor === C.horseW ? '#8f8778' : C.hair;
  const coat = (_x: number, y: number) => (y < 0.075 ? sock : hc);
  const legOf = (sd: number, z: number, hind: boolean, dz: number): Knot[] => (hind
    ? [[sd * 0.034, 0.25, z, 0.03, 0.048], [sd * 0.038, 0.19, z + 0.012, 0.022, 0.034], [sd * 0.038, 0.125, z - 0.024 + dz * 0.4, 0.013, 0.017], [sd * 0.038, 0.05, z - 0.006 + dz, 0.0095, 0.011], [sd * 0.038, 0.022, z + dz, 0.012, 0.014], [sd * 0.038, 0, z + 0.008 + dz, 0.015, 0.018]]
    : [[sd * 0.032, 0.25, z, 0.026, 0.038], [sd * 0.036, 0.185, z + 0.004, 0.018, 0.024], [sd * 0.036, 0.12, z + 0.008 + dz * 0.6, 0.0125, 0.015], [sd * 0.036, 0.05, z + dz, 0.0092, 0.0105], [sd * 0.036, 0.022, z + dz, 0.012, 0.013], [sd * 0.036, 0, z + 0.008 + dz, 0.015, 0.017]]);
  const plate = general ? '#7c6a45' : C.iron, helm = general ? C.gold : C.iron, shine = 0.75, mail = lamellar(plate, 72);
  const p: THREE.BufferGeometry[] = [
    /* 말 — 엉덩이·허리·배·가슴·목·머리 */
    part(loft([[0, 0.268, -0.212, 0.02, 0.026], [0, 0.272, -0.185, 0.047, 0.056], [0, 0.272, -0.13, 0.062, 0.07], [0, 0.262, -0.05, 0.06, 0.064], [0, 0.258, 0.03, 0.063, 0.068], [0, 0.268, 0.1, 0.058, 0.072], [0, 0.285, 0.15, 0.042, 0.055], [0, 0.29, 0.175, 0.02, 0.028]], seg + 2), hc),
    part(loft([[0, 0.29, 0.115, 0.04, 0.062], [0, 0.345, 0.165, 0.028, 0.046], [0, 0.4, 0.202, 0.021, 0.034], [0, 0.44, 0.222, 0.018, 0.026]], seg), hc),
    part(loft([[0, 0.452, 0.205, 0.012, 0.014], [0, 0.446, 0.226, 0.021, 0.026], [0, 0.425, 0.258, 0.02, 0.025], [0, 0.39, 0.298, 0.0125, 0.016], [0, 0.366, 0.322, 0.013, 0.015], [0, 0.358, 0.332, 0.007, 0.008]], seg), (_x, y) => (y < 0.38 ? sock : hc)),
    ...[-1, 1].map((sd) => part(loft([[sd * 0.012, 0.462, 0.212, 0.007, 0.004], [sd * 0.014, 0.494, 0.214, 0.001, 0.001]], 4), hc)),
    part(loft([[0, 0.335, 0.095, 0.007, 0.02], [0, 0.4, 0.152, 0.009, 0.024], [0, 0.452, 0.19, 0.008, 0.02], [0, 0.468, 0.222, 0.005, 0.01]], 5), mane),
    part(loft([[0, 0.3, -0.198, 0.01, 0.01], [0, 0.27, -0.232, 0.017, 0.019], [0, 0.2, -0.248, 0.02, 0.02], [0, 0.11, -0.244, 0.006, 0.007]], 6), mane),
    ...([[-1, 0.108, false, 0.028], [1, 0.108, false, -0.016], [-1, -0.142, true, -0.02], [1, -0.142, true, 0.024]] as const).map(([sd, z, hind, dz]) => part(loft(legOf(sd, z, hind, dz), seg), coat)),
    /* 안장 깔개·안장·고삐 */
    part(loft([[0, 0.268, -0.085, 0.067, 0.07], [0, 0.262, -0.02, 0.0665, 0.0705], [0, 0.262, 0.045, 0.069, 0.0735]], seg + 2), (_x, y) => (y < 0.225 ? t.dark : t.main)),
    part(loft([[0, 0.338, -0.062, 0.03, 0.012], [0, 0.332, -0.02, 0.034, 0.01], [0, 0.34, 0.024, 0.026, 0.013]], 6), C.leather),
    ...[-1, 1].map((sd) => part(loft([[sd * 0.02, 0.392, 0.292, 0.002, 0.003], [sd * 0.034, 0.36, 0.17, 0.002, 0.003], [sd * 0.02, 0.38, 0.06, 0.002, 0.003]], 3), C.leather)),
    /* 사람 — 다리는 말 옆구리로 내린다 */
    ...[-1, 1].flatMap((sd) => [
      part(loft([[sd * 0.028, 0.358, -0.022, 0.028, 0.028], [sd * 0.072, 0.318, 0.03, 0.022, 0.025], [sd * 0.08, 0.24, 0.018, 0.015, 0.018], [sd * 0.08, 0.2, 0.014, 0.011, 0.013]], seg), (_x, y) => (y < 0.275 ? C.leather : t.dark)),
      part(loft([[sd * 0.081, 0.194, -0.002, 0.011, 0.009], [sd * 0.082, 0.19, 0.045, 0.009, 0.007]], 5), C.hair),
    ]),
    part(loft([[0, 0.338, -0.02, 0.054, 0.046], [0, 0.375, -0.02, 0.046, 0.036], [0, 0.415, -0.018, 0.049, 0.037], [0, 0.462, -0.016, 0.06, 0.041], [0, 0.498, -0.018, 0.053, 0.034], [0, 0.517, -0.018, 0.022, 0.02]], seg + 2), mail, [0, 0, 0], [0, 0, 0], [1, 1, 1], shine),
    part(cyl(0.048, 0.049, 0.014, seg + 2), general ? C.gold : C.leather, [0, 0.38, -0.02], [0, 0, 0], [1, 1, 0.8], general ? 0.6 : 0),
    ...head(0.54, -0.016, helm, shine, seg),
    ...([[-1, [-0.078, 0.425, 0.012], [-0.022, 0.39, 0.056]], [1, [0.09, 0.43, -0.012], [0.092, 0.415, 0.052]]] as [number, V3, V3][]).flatMap(([sd, el, hand]) => [
      part(loft([[sd * 0.058, 0.494, -0.016, 0.022, 0.024], [el[0], el[1], el[2], 0.018, 0.019], [hand[0], hand[1], hand[2], 0.012, 0.012]], seg), t.main),
      part(loft([[sd * 0.052, 0.512, -0.016, 0.018, 0.022], [sd * 0.073, 0.486, -0.016, 0.022, 0.028], [sd * 0.081, 0.448, -0.014, 0.024, 0.028]], seg), mail, [0, 0, 0], [0, 0, 0], [1, 1, 1], shine),
      part(ball(0.0125, 5, 4), C.skin, hand),
    ]),
    /* 긴 창(삭) */
    part(cyl(0.005, 0.0055, 0.88, 5), C.wood, [0.093, 0.5, 0.115], [0.62, 0, 0]),
    part(loft([[0.093, 0.858, 0.37, 0.005, 0.005], [0.093, 0.877, 0.383, 0.012, 0.005], [0.093, 0.935, 0.424, 0.001, 0.001]], 4), C.steel, [0, 0, 0], [0, 0, 0], [1, 1, 1], 1),
    part(loft([[0.093, 0.825, 0.347, 0.011, 0.011], [0.093, 0.852, 0.366, 0.006, 0.006]], 5), C.red),
  ];
  if (general) {
    /* 등에서 말 엉덩이로 흘러내리는 전포와 투구 깃 */
    p.push(part(loft([[0, 0.51, -0.046, 0.046, 0.008], [0, 0.44, -0.074, 0.064, 0.012], [0, 0.375, -0.112, 0.078, 0.012], [0, 0.338, -0.17, 0.086, 0.009]], 9), (x) => (Math.floor(x * 70) % 2 ? t.bright : t.main)));
    p.push(part(loft([[0, 0.612, -0.02, 0.004, 0.004], [0, 0.66, -0.034, 0.008, 0.01], [0, 0.69, -0.062, 0.002, 0.003]], 5), C.red));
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
  if (MAT) return MAT;
  MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  MAT.userData.shared = true;
  /* 쇠붙이(aShine)만 매끈하게 — 천·가죽·살갗은 거칠게 둔다 */
  MAT.onBeforeCompile = (sh) => {
    sh.vertexShader = `attribute float aShine; varying float vShine;\n${sh.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvShine = aShine;');
    sh.fragmentShader = `varying float vShine;\n${sh.fragmentShader}`
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.38, vShine);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vShine * 0.35;');
  };
  MAT.customProgramCacheKey = () => 'unit-shine';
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
 * 부대 한 개의 모형. troops 비율로 병사 수를 정한다(큰 화면에서 보병 최대 30명·기병 12기, 작은 화면(lite)에서 16명·8기, 배 2척).
 * 장수가 이끌면 앞에 말 탄 장수가 선다(총대장은 백마·금투구).
 */
export function buildUnit(kind: UnitKind, color: string, troops: number, officer: boolean, commander: boolean, seed: number, lite = false): UnitModel {
  const t = tintsOf(color);
  const ck = color.toLowerCase();
  const body = new THREE.Group();
  body.scale.setScalar(1.25);
  const seg = lite ? 5 : 7;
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
    groups.push({ geo: cached(`foot:수군:${ck}`, () => footSoldier('수군', t, seg)), spots: crew, y: 0.2, scale: 0.78 });
  } else if (kind === '공성') {
    groups.push({ geo: cached('ram', ram), spots: [[0, 0.05]], scale: 1.25 });
    groups.push({ geo: cached(`foot:보병:${ck}`, () => footSoldier('보병', t, seg)), spots: [[-0.36, -0.2], [0.36, -0.2], [-0.36, 0.12], [0.36, 0.12], [-0.12, -0.6], [0.12, -0.6]], vary: true, scale: 0.88 });
  } else if (kind === '기병') {
    const n = Math.max(2, Math.min(lite ? 8 : 12, Math.round(troops / (lite ? 1000 : 700))));
    groups.push({ geo: cached(`rider:${ck}`, () => rider(t, C.horse, false, seg)), spots: formation(n, n > 4 ? 4 : n, 0.27, 0.44, jit), vary: true, scale: 0.92 });
  } else {
    const n = Math.max(3, Math.min(lite ? 16 : 30, Math.round(troops / (lite ? 500 : 350))));
    const loose = kind === '궁병' || kind === '노병';
    groups.push({ geo: cached(`foot:${kind}:${ck}`, () => footSoldier(kind, t, seg)), spots: formation(n, lite ? 4 : 6, lite ? (loose ? 0.27 : 0.23) : loose ? 0.2 : 0.175, lite ? 0.24 : loose ? 0.23 : 0.2, jit), vary: true, scale: lite ? 0.95 : 0.88 });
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
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, gr.y ?? 0, z + back), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), gr.vary ? jit() * 0.16 : 0), new THREE.Vector3(sc, sc, sc));
      im.setMatrixAt(i, m);
      list.push(m);
      if (gr.vary) im.setColorAt(i, new THREE.Color().setScalar(0.78 + rnd() * 0.3));
    });
    im.castShadow = true;
    im.receiveShadow = !lite;
    body.add(im);
    troopsMesh.push(im);
    bases.push(list);
  }
  if (officer && kind !== '수군') {
    const gen = new THREE.Mesh(cached(`gen:${ck}:${commander ? 1 : 0}`, () => rider(t, commander ? C.horseW : C.horseB, true, 8)), mat);
    gen.position.set(0, 0, 0.54);
    gen.scale.setScalar(1.12);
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

const rand = (seed: number) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };

/** 판축(다진 흙) 성벽 — 흙을 한 켜씩 다진 가로 줄, 비에 씻긴 세로 골, 밑동의 막돌. 한 장이 1 단위 */
export function stoneTex(winter: boolean) {
  return canvasTex(`stone${winter ? 'w' : ''}`, 256, 256, (x) => {
    const r = rand(7), base = winter ? [158, 148, 132] : [150, 130, 99];
    const tone = (v: number, a = 1) => `rgba(${base.map((b) => Math.round(Math.min(255, b * v))).join(',')},${a})`;
    x.fillStyle = tone(1); x.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) {
      x.fillStyle = tone(0.88 + r() * 0.2); x.fillRect(0, y, 256, 16);
      x.fillStyle = tone(0.62, 0.55); x.fillRect(0, y, 256, 1.5);
      x.fillStyle = tone(1.2, 0.35); x.fillRect(0, y + 2, 256, 2);
      /* 널판 이음 자리와 횡목 구멍 */
      if ((y / 16) % 4 === 1) for (let k = 0; k < 4; k++) { x.fillStyle = tone(0.35, 0.8); x.beginPath(); x.arc(32 + k * 64, y + 8, 2.6, 0, 7); x.fill(); }
    }
    for (let i = 0; i < 90; i++) {
      const px = r() * 256, y = r() * 256, l = 20 + r() * 70;
      for (const o of [-256, 0, 256]) { x.fillStyle = tone(r() < 0.6 ? 0.6 : 1.25, 0.1); x.fillRect(px, y + o, 1 + r() * 4, l); }
    }
    for (let i = 0; i < 2600; i++) { x.fillStyle = tone(0.5 + r() * 0.95, 0.4); x.fillRect(r() * 256, r() * 256, 1 + r() * 1.6, 1 + r()); }
  });
}

/** 기와(지붕) — 수키와 줄과 켜. 재질 색을 곱해 쓴다 */
export function tileTex() {
  return canvasTex('tile', 256, 256, (x) => {
    const r = rand(19);
    x.fillStyle = '#6a6a6a'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
      const v = 165 + r() * 75, c = (k: number) => { const n = Math.round(Math.min(255, v * k)); return `rgb(${n},${n},${n})`; };
      /* 암키와(골) */
      const g0 = x.createLinearGradient(i * 32, 0, i * 32 + 32, 0);
      g0.addColorStop(0, c(0.6)); g0.addColorStop(0.25, c(0.42)); g0.addColorStop(0.5, c(0.3)); g0.addColorStop(1, c(0.6));
      x.fillStyle = g0; x.fillRect(i * 32, j * 32, 32, 32);
      /* 수키와(등) */
      const g = x.createLinearGradient(i * 32 + 15, 0, i * 32 + 33, 0);
      g.addColorStop(0, c(0.5)); g.addColorStop(0.45, c(1.1)); g.addColorStop(1, c(0.45));
      x.fillStyle = g; x.fillRect(i * 32 + 15, j * 32, 17, 32);
      x.fillStyle = 'rgba(15,15,15,0.55)'; x.fillRect(i * 32, j * 32 + 29, 32, 3);
    }
    for (let i = 0; i < 900; i++) { x.fillStyle = r() < 0.6 ? 'rgba(30,34,26,0.16)' : 'rgba(255,255,245,0.12)'; x.fillRect(r() * 256, r() * 256, 2 + r() * 4, 2 + r() * 3); }
  });
}

/** 회벽에 나무 기둥·인방·살창 */
export function plasterTex() {
  return canvasTex('plaster', 256, 256, (x) => {
    const r = rand(31);
    x.fillStyle = '#c3b595'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1500; i++) { x.fillStyle = r() < 0.55 ? 'rgba(90,72,48,0.09)' : 'rgba(255,250,232,0.12)'; x.fillRect(r() * 256, r() * 256, 2 + r() * 9, 2 + r() * 12); }
    const wood = (a: number, b: number, w: number, h: number) => {
      x.fillStyle = '#513427'; x.fillRect(a, b, w, h);
      for (let k = 0; k < (w * h) / 60; k++) { x.fillStyle = r() < 0.5 ? 'rgba(20,10,5,0.28)' : 'rgba(180,130,95,0.14)'; if (w > h) x.fillRect(a + r() * w, b + r() * h, 10, 1); else x.fillRect(a + r() * w, b + r() * h, 1, 10); }
    };
    for (const wx of [40, 160]) {
      x.fillStyle = '#17110d'; x.fillRect(wx, 56, 56, 72);
      x.fillStyle = '#6b4a34';
      for (let i = 0; i < 7; i++) x.fillRect(wx + 3 + i * 8, 56, 3, 72);
      x.fillRect(wx, 90, 56, 3);
      x.strokeStyle = '#4a2f22'; x.lineWidth = 5; x.strokeRect(wx - 1, 55, 58, 74);
    }
    wood(0, 0, 18, 256); wood(238, 0, 18, 256); wood(118, 0, 18, 256); wood(0, 0, 256, 18); wood(0, 160, 256, 14);
    /* 밑단에 튄 흙물 */
    const g = x.createLinearGradient(0, 256, 0, 180);
    g.addColorStop(0, 'rgba(80,60,36,0.55)'); g.addColorStop(1, 'rgba(80,60,36,0)');
    x.fillStyle = g; x.fillRect(0, 180, 256, 76);
  });
}

/** 다리 널판 — 가로로 깐 낡은 널 */
function plankTex() {
  return canvasTex('plank', 256, 256, (x) => {
    const r = rand(53);
    for (let i = 0; i < 8; i++) {
      const v = 0.75 + r() * 0.4, c = (k: number) => `rgb(${[122, 103, 80].map((b) => Math.round(b * v * k)).join(',')})`;
      x.fillStyle = c(1); x.fillRect(i * 32, 0, 32, 256);
      for (let k = 0; k < 26; k++) { x.fillStyle = r() < 0.6 ? c(0.7) : c(1.2); x.fillRect(i * 32 + r() * 32, r() * 256, 1, 30 + r() * 120); }
      x.fillStyle = 'rgb(28,22,16)'; x.fillRect(i * 32, 0, 3, 256);
    }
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

/** 위로 갈수록 좁아지는 벽(흙벽은 비스듬히 쌓는다). both: 좌우도 좁힌다 */
export function taper(g: THREE.BufferGeometry, k: number, both: boolean) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setZ(i, p.getZ(i) * k); if (both) p.setX(i, p.getX(i) * k); }
  g.computeVertexNormals();
  return g;
}

/** 구르는 돌 — 잡음으로 일그러뜨린 덩이 */
export function rockGeometry(r = 0.085, seed = 0) {
  const src = new THREE.IcosahedronGeometry(r, 1);
  src.deleteAttribute('uv'); src.deleteAttribute('normal');
  const g = mergeVertices(src), p = g.attributes.position;
  src.dispose();
  for (let i = 0; i < p.count; i++) {
    const k = 0.72 + noiseAt(p.getX(i) / r * 0.21 + seed * 0.137, p.getY(i) / r * 0.21 + p.getZ(i) / r * 0.33, 1) * 0.56;
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.82, p.getZ(i) * k);
  }
  g.computeVertexNormals();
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
  plank: THREE.MeshStandardMaterial;
  earth: THREE.MeshStandardMaterial;
}

/** 성·집 재질. sf를 주면 때와 결(세계 좌표 무늬)을 더 입히고, lite면 요철 무늬를 뺀다 */
export function buildMats(season: string, sf: Surface | null = null, lite = false): BuildMats {
  const winter = season === 'winter';
  const M = (o: THREE.MeshStandardMaterialParameters, w?: Parameters<Surface['weathered']>[1]) => {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.95, ...o });
    return sf && w ? sf.weathered(m, w) : m;
  };
  const tile = tileTex(), stone = stoneTex(winter);
  const snowy = (c: string) => (winter ? new THREE.Color(c).lerp(new THREE.Color('#eceff1'), 0.55) : new THREE.Color(c));
  const old = { scale: 0.6, stain: 0.55, bump: 0.22 };
  const roofOf = (c: string) => M({ map: tile, bumpMap: lite ? null : tile, bumpScale: 1.6, color: snowy(c), roughness: 0.82, side: THREE.DoubleSide }, old);
  return {
    stone: M({ map: stone, bumpMap: lite ? null : stone, bumpScale: 1.4 }, { scale: 0.5, stain: 0.6, bump: 0.4, foot: true }),
    stoneTop: M({ color: winter ? '#dedcd6' : '#a08c69' }, { scale: 0.9, stain: 0.6, bump: 0.5 }),
    plaster: M({ map: plasterTex() }, old),
    pillar: M({ color: '#6f2a20', roughness: 0.7 }, old),
    door: M({ color: '#33241a' }, old),
    roofGray: roofOf('#c3c6c2'),
    roofRed: roofOf('#b9c4bc'),
    roofGold: roofOf('#e6c67c'),
    wood: M({ color: '#64482f' }, old),
    plank: M({ map: plankTex() }, old),
    earth: M({ color: '#857453' }, old),
  };
}

/**
 * 기와지붕 — 폭 w·깊이 d·높이 h. 용마루에서 처마로 오목하게 휘어 내리고 네 귀는 lift만큼 들린다. U·V는 처마·비탈을 나누는 수.
 */
export function eaveRoof(w: number, d: number, h: number, lift = h * 0.34, U = 8, V = 5) {
  const hw = w / 2, hd = d / 2, rx = Math.max(0.02, hw - hd * 0.85);
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  /* 네 면 — [처마 반길이, 처마까지 거리, 용마루 반길이, 용마루까지 거리, 도는 각] */
  const run = Math.hypot(hd, h);
  for (const [el, eo, rl, ro, k] of [[hw, hd, rx, 0, 0], [hd, hw, 0, rx, 1], [hw, hd, rx, 0, 2], [hd, hw, 0, rx, 3]] as const) {
    const o = pos.length / 3;
    for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) {
      const u = (i / U) * 2 - 1, v = j / V;
      const a = u * (el + (rl - el) * v), b = eo + (ro - eo) * v + (1 - v) * (1 - u * u) * -0.02;
      const y = h * (0.52 * v + 0.48 * v * v) + lift * Math.pow(Math.abs(u), 2.6) * (1 - v) * (1 - v);
      const [px, pz] = k === 0 ? [a, b] : k === 1 ? [b, -a] : k === 2 ? [-a, -b] : [-b, a];
      pos.push(px, y, pz);
      uv.push(a * 2.2, v * run * 2.2);
    }
    for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) {
      const p = o + j * (U + 1) + i, q = p + U + 1;
      idx.push(p, p + 1, q, q, p + 1, q + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function roof(w: number, d: number, h: number, mat: THREE.Material, y: number, ridgeMat?: THREE.Material) {
  const g = new THREE.Group(), rm = ridgeMat ?? mat, hw = w / 2, hd = d / 2, lift = h * 0.34;
  const rx = Math.max(0.02, hw - hd * 0.85);
  const m = new THREE.Mesh(eaveRoof(w, d, h, lift), mat);
  m.position.y = y;
  g.add(m);
  /* 용마루와 치미 */
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(rx * 2 + 0.05, 0.045, 0.04), rm);
  ridge.position.y = y + h + 0.012;
  g.add(ridge);
  for (const sd of [-1, 1]) {
    const orn = new THREE.Mesh(loft([[0, 0, 0, 0.02, 0.022], [sd * 0.012, 0.04, 0, 0.014, 0.018], [-sd * 0.004, 0.07, 0, 0.004, 0.006]], 6), rm);
    orn.position.set(sd * (rx + 0.018), y + h + 0.02, 0);
    g.add(orn);
  }
  /* 네 귀로 내려가는 추녀마루 — 처마 곡선을 따라 */
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const ks: Knot[] = [0, 0.25, 0.5, 0.75, 1].map((v) => [sx * (hw + (rx - hw) * v), y + h * (0.52 * v + 0.48 * v * v) + lift * (1 - v) * (1 - v) + 0.008, sz * hd * (1 - v), 0.014, 0.016]);
    g.add(new THREE.Mesh(loft(ks, 5), rm));
  }
  return g;
}

/** 기둥 줄 — 누각·궁궐의 붉은 기둥 */
function pillars(g: THREE.Group, w: number, d: number, h: number, y: number, n: number, mat: THREE.Material) {
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + (w / (n - 1)) * i;
    for (const z of [-d / 2, d / 2]) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.023, h, 8), mat);
      c.position.set(x, y + h / 2, z);
      g.add(c);
    }
  }
}

export function house(mats: BuildMats, red: boolean) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(boxUV(0.46, 0.26, 0.32, 0.26), mats.plaster);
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
  const wall = new THREE.Mesh(taper(boxUV(len, h, th, 1), 0.86, false), mats.stone);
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
  const base = new THREE.Mesh(taper(boxUV(0.66, 1.05, 0.66, 1), 0.86, true), mats.stone);
  base.position.y = 0.52;
  g.add(base);
  if (!damaged) {
    const plat = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.05, 0.7), mats.stoneTop);
    plat.position.y = 1.07;
    g.add(plat);
    const hut = new THREE.Mesh(boxUV(0.4, 0.26, 0.4, 0.26), mats.plaster);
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
  const base = new THREE.Mesh(taper(boxUV(1.36, 0.98, 0.84, 1), 0.92, true), mats.stone);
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
  const base = new THREE.Mesh(taper(boxUV(1.66, 0.85, 0.72, 1), 0.92, true), mats.stone);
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
    const s = new THREE.Mesh(boxUV(1.7 - i * 0.18, 0.1, 1.25 - i * 0.14, 1), mats.stone);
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
    const m = new THREE.Mesh(rockGeometry(0.1 + rnd() * 0.13, i), i % 2 ? mats.stone : mats.stoneTop);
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
 * 바위산 — 봉우리마다 둥근 높이판을 깔고, 뼈대가 되는 산줄기와 잡음으로 물에 깎인 골을 판다.
 * 빛깔은 기울기와 높이로 정한다: 가파른 데는 바위, 완만한 데는 풀, 높은 데의 완만한 곳은 눈. 모두 한 덩어리로 그린다.
 */
export function massif(list: Peak[], season: string, lite = false): THREE.Mesh | null {
  if (!list.length) return null;
  const winter = season === 'winter', autumn = season === 'autumn';
  const grass = new THREE.Color(winter ? '#b9bab0' : autumn ? '#857648' : '#66753f'), grass2 = new THREE.Color(winter ? '#9b9d95' : autumn ? '#6a5c39' : '#4b5b33');
  const rock = new THREE.Color('#8d8475'), rock2 = new THREE.Color('#5d564b'), snow = new THREE.Color('#e9edf0');
  const SEG = lite ? 26 : 44, RING = lite ? 10 : 17;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  /* 잡음의 등줄기(ridged) — 날선 능선을 만든다 */
  const ridge = (x: number, z: number, f: number, ch: 0 | 1 | 2) => 1 - Math.abs(noiseAt(x * f, z * f, ch) * 2 - 1);
  list.forEach((pk, n) => {
    const base = pos.length / 3, R = pk.w * 1.75, ph = (n * 2.399) % 6.283, arms = 3 + (n % 3), sh = n * 0.173;
    const at = (a: number, f: number) => {
      const x = Math.cos(a) * R * f, z = Math.sin(a) * R * f;
      const spine = Math.pow(Math.abs(Math.cos((a - ph + f * 0.7) * arms * 0.5)), 1.6);
      const fall = Math.pow(1 - f, 1.35 - spine * 0.5);
      const cut = ridge(x + sh, z - sh, 0.16, 0) * 0.55 + ridge(x - sh, z + sh, 0.41, 1) * 0.3 + noiseAt(x * 0.9 + sh, z * 0.9, 2) * 0.15;
      const env = Math.min(1, f * 5) * Math.min(1, (1 - f) * 3);
      return pk.h * (fall * (0.62 + cut * 0.42 + (1 - Math.min(1, f * 5)) * 0.1) + env * (cut - 0.62) * 0.34) - f * f * 0.12;
    };
    pos.push(pk.x, pk.y + at(0, 0), pk.z);
    for (let r = 1; r <= RING; r++) for (let k = 0; k < SEG; k++) {
      const a = (k / SEG) * Math.PI * 2, f = r / RING, wob = 0.86 + noiseAt(Math.cos(a) * 0.2 + sh, Math.sin(a) * 0.2, 0) * 0.28;
      pos.push(pk.x + Math.cos(a) * R * f * wob, pk.y + at(a, f), pk.z + Math.sin(a) * R * f * wob);
    }
    const id = (r: number, k: number) => base + 1 + (r - 1) * SEG + (k % SEG);
    for (let k = 0; k < SEG; k++) idx.push(base, id(1, k + 1), id(1, k));
    for (let r = 1; r < RING; r++) for (let k = 0; k < SEG; k++) idx.push(id(r, k), id(r, k + 1), id(r + 1, k), id(r, k + 1), id(r + 1, k + 1), id(r + 1, k));
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const nor = geo.attributes.normal, per = 1 + RING * SEG, c = new THREE.Color(), g2 = new THREE.Color();
  for (let i = 0; i < pos.length / 3; i++) {
    const pk = list[Math.floor(i / per)], x = pos[i * 3], z = pos[i * 3 + 2], ny = nor.getY(i);
    const fh = (pos[i * 3 + 1] - pk.y) / pk.h, j = noiseAt(x * 0.37, z * 0.37, 1), j2 = noiseAt(x * 1.1, z * 1.1, 0);
    c.copy(rock2).lerp(rock, Math.min(1, 0.2 + j * 0.5 + ny * 0.45));
    g2.copy(grass).lerp(grass2, j2);
    c.lerp(g2, smooth(0.42, 0.68, ny + (j - 0.5) * 0.3 - Math.max(0, fh - 0.35) * 0.5));
    if (pk.snow) c.lerp(snow, smooth(0.35, 0.6, ny + (j2 - 0.5) * 0.2) * smooth(winter ? 0.22 : 0.52, winter ? 0.42 : 0.7, fh + (j - 0.5) * 0.25));
    col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
