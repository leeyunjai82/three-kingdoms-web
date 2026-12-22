import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Season } from '../labels';
import { mulberry } from './sceneUtil';

/** 나무·풀 모양 — 정점 색으로 아래는 그늘, 위는 볕을 구워 넣는다(재질 색을 곱해 철 빛깔을 낸다) */

function shade(g: THREE.BufferGeometry, f: (x: number, y: number, z: number, ny: number) => number) {
  const p = g.attributes.position as THREE.BufferAttribute, n = g.attributes.normal as THREE.BufferAttribute;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const v = f(p.getX(i), p.getY(i), p.getZ(i), n.getY(i)); c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = v; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
const join = (list: THREE.BufferGeometry[]) => {
  const flat = list.map((x) => { const g = x.index ? x.toNonIndexed() : x; if (g !== x) x.dispose(); g.deleteAttribute('uv'); return g; });
  const g = mergeGeometries(flat)!;
  flat.forEach((x) => x.dispose());
  return g;
};

/** 활엽수 갓 — 잎뭉치 몇 개. mid: 작은 화면(면을 줄임), far: 멀리 있는 나무(뭉치도 줄임) */
export function broadCrown(lod: 'near' | 'mid' | 'far' = 'near') {
  const far = lod === 'far';
  const r = mulberry(41);
  const lobes: [number, number, number, number][] = [[0, 0.66, 0, 0.27], [0.17, 0.5, 0.06, 0.2], [-0.15, 0.53, 0.1, 0.2], [0.02, 0.48, -0.17, 0.2], [-0.05, 0.86, 0.03, 0.17]];
  return join((far ? lobes.slice(0, 3) : lobes).map(([x, y, z, s], i) => {
    const g = new THREE.IcosahedronGeometry(s * (far ? 1.15 : 1), lod === 'near' && i < 2 ? 1 : 0);
    const p = g.attributes.position as THREE.BufferAttribute;
    /* 같은 꼭짓점은 같은 만큼 울퉁불퉁하게 */
    const seen = new Map<string, number>();
    for (let j = 0; j < p.count; j++) {
      const k = `${p.getX(j).toFixed(3)},${p.getY(j).toFixed(3)},${p.getZ(j).toFixed(3)}`;
      let m = seen.get(k);
      if (m === undefined) { m = 0.84 + r() * 0.3; seen.set(k, m); }
      p.setXYZ(j, p.getX(j) * m + x, p.getY(j) * m * 0.88 + y, p.getZ(j) * m + z);
    }
    g.computeVertexNormals();
    return shade(g, (_x, yy, _z, ny) => 0.6 + Math.max(0, Math.min(1, (yy - 0.3) / 0.7)) * 0.42 + ny * 0.14);
  }));
}

/** 침엽수 갓 — 층층이 처진 가지 */
export function pineCrown(far = false) {
  const tiers: [number, number, number][] = far ? [[0.3, 0.55, 0.45], [0.2, 0.5, 0.85]] : [[0.31, 0.42, 0.38], [0.25, 0.4, 0.62], [0.18, 0.38, 0.86], [0.1, 0.3, 1.08]];
  return join(tiers.map(([rad, h, y], i) => {
    const g = new THREE.ConeGeometry(rad, h, far ? 6 : 9, 1, true);
    g.rotateY(i * 0.7);
    const p = g.attributes.position as THREE.BufferAttribute;
    /* 가지 끝을 들쭉날쭉하게(첫·끝 꼭짓점은 같은 값) */
    if (!far) for (let k = 0; k < p.count; k++) if (p.getY(k) < 0) { const a = Math.round((Math.atan2(p.getZ(k), p.getX(k)) + Math.PI) * 10); const m = a % 2 ? 1.1 : 0.84; p.setXYZ(k, p.getX(k) * m, p.getY(k) - (m > 1 ? 0.03 : 0), p.getZ(k) * m); }
    g.translate(0, y, 0);
    g.computeVertexNormals();
    return shade(g, (x, yy, z) => 0.62 + yy * 0.3 + Math.hypot(x, z) * 0.35);
  }));
}

export function trunkGeometry() {
  const g = new THREE.CylinderGeometry(0.03, 0.055, 0.46, 5);
  g.translate(0, 0.22, 0);
  return g;
}

/** 풀포기 — 휜 풀잎 여섯 */
export function grassGeometry() {
  const r = mulberry(9);
  const pos: number[] = [], col: number[] = [], nor: number[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + r() * 0.7, d = 0.012 + r() * 0.03, h = 0.055 + r() * 0.06, w = 0.009, lean = 0.02 + r() * 0.045;
    const cx = Math.cos(a), sz = Math.sin(a), bx = cx * d, bz = sz * d, sx = -sz * w, sy = cx * w;
    const mx = bx + cx * lean * 0.4, mz = bz + sz * lean * 0.4, tx = bx + cx * lean, tz = bz + sz * lean;
    const V = [[bx - sx, 0, bz - sy, 0.55], [bx + sx, 0, bz + sy, 0.55], [mx + sx * 0.8, h * 0.6, mz + sy * 0.8, 0.9], [mx - sx * 0.8, h * 0.6, mz - sy * 0.8, 0.9], [tx, h, tz, 1.2]];
    for (const k of [0, 1, 2, 0, 2, 3, 3, 2, 4]) { pos.push(V[k][0], V[k][1], V[k][2]); col.push(V[k][3], V[k][3], V[k][3] * 0.9); nor.push(0, 1, 0); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** 봄 들꽃 — 작은 꽃송이 셋 */
export function flowerGeometry() {
  return join([[0, 0.085, 0], [0.05, 0.07, 0.03], [-0.03, 0.06, 0.05]].map(([x, y, z]) => new THREE.OctahedronGeometry(0.016, 0).translate(x, y, z)));
}

export const GRASS: Record<Season, string> = { spring: '#7c9c42', summer: '#6b8d38', autumn: '#b1944a', winter: '#c3c9bb' };
export const LEAVES: Record<Season, [string, string]> = {
  spring: ['#567a34', '#7d9a45'], summer: ['#3f6a2c', '#577f35'], autumn: ['#a65a2a', '#cc9a38'], winter: ['#93a096', '#dfe5e2'],
};
/** 침엽수는 철을 덜 탄다 */
export const PINE: Record<Season, string> = { spring: '#40663a', summer: '#365c33', autumn: '#4c6034', winter: '#a9b8b0' };
