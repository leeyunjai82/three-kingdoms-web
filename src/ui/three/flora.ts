import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Season } from '../labels';
import { mulberry } from './sceneUtil';

/**
 * 나무·풀 — 잎무늬(코드로 그린 그림)를 붙인 판을 갓 둘레에 겹쳐 세운다.
 * 판의 법선은 갓 한가운데서 바깥을 보게 해 한 덩어리로 둥글게 볕을 받고, 정점 색으로 속·아래쪽을 그늘지게 한다.
 */

const join = (list: THREE.BufferGeometry[]) => {
  const flat = list.map((x) => { const g = x.index ? x.toNonIndexed() : x; if (g !== x) x.dispose(); g.deleteAttribute('uv'); return g; });
  const g = mergeGeometries(flat)!;
  flat.forEach((x) => x.dispose());
  return g;
};

/** 투명한 자리에도 잎 빛깔을 채워 둔 무늬(작게 줄어들 때 검은 테가 생기지 않게) */
function cutout(w: number, h: number, draw: (x: CanvasRenderingContext2D, r: () => number) => void) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const x = cv.getContext('2d')!;
  draw(x, mulberry(w * 31 + h));
  const d = x.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) {
    /* 텍스처는 아래 줄이 먼저 */
    const a = ((h - 1 - y) * w + i) * 4, b = (y * w + i) * 4, k = d[a + 3] / 255;
    for (let c = 0; c < 3; c++) out[b + c] = d[a + c] * k + 150 * (1 - k);
    out[b + 3] = d[a + 3];
  }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
const gray = (v: number) => { const c = Math.round(Math.min(255, v)); return `rgb(${c},${c},${Math.round(c * 0.94)})`; };

/** 활엽수 잎가지 — 잔잎 수백 장이 뭉친 다발 */
export const leafTexture = () => cutout(256, 256, (x, r) => {
  for (let i = 0; i < 640; i++) {
    const a = r() * Math.PI * 2, d = Math.pow(r(), 0.62) * 114, l = 5 + r() * 6.5;
    x.save();
    x.translate(128 + Math.cos(a) * d, 128 + Math.sin(a) * d * 0.92);
    x.rotate(r() * 6.3);
    /* 뒤에 그린 잎(위에 놓인 잎)일수록 밝게 */
    x.fillStyle = gray(96 + (i / 640) * 104 + r() * 52);
    x.beginPath(); x.moveTo(-l, 0); x.quadraticCurveTo(0, -l * 0.62, l, 0); x.quadraticCurveTo(0, l * 0.62, -l, 0); x.fill();
    x.strokeStyle = 'rgba(40,40,30,0.25)'; x.lineWidth = 0.8;
    x.beginPath(); x.moveTo(-l, 0); x.lineTo(l, 0); x.stroke();
    x.restore();
  }
});

/** 겨울 잔가지 — 잎이 진 가지가 갈라져 나가고 군데군데 눈이 앉는다 */
export const twigTexture = () => cutout(256, 256, (x, r) => {
  const grow = (px: number, py: number, a: number, l: number, w: number) => {
    const qx = px + Math.cos(a) * l, qy = py + Math.sin(a) * l;
    x.strokeStyle = gray(105 + r() * 50); x.lineWidth = w;
    x.beginPath(); x.moveTo(px, py); x.lineTo(qx, qy); x.stroke();
    if (w > 2 && r() < 0.6) { x.strokeStyle = 'rgb(250,250,250)'; x.lineWidth = w * 0.55; x.beginPath(); x.moveTo(px, py - w * 0.4); x.lineTo(qx, qy - w * 0.4); x.stroke(); }
    if (l < 9) return;
    for (let k = 0; k < (w > 3 ? 3 : 2); k++) grow(px + (qx - px) * (0.55 + r() * 0.45), py + (qy - py) * (0.55 + r() * 0.45), a + (r() - 0.5) * 1.7, l * (0.58 + r() * 0.2), Math.max(1.3, w * 0.7));
  };
  for (let i = 0; i < 6; i++) grow(128, 128, (i / 6) * 6.283 + r() * 0.5, 44 + r() * 14, 5);
});

/** 솔가지 — 가운데 줄기에서 바늘잎이 갈라진다(줄기는 아래에서 위로) */
export const needleTexture = () => cutout(128, 256, (x, r) => {
  x.strokeStyle = '#5a4a3a'; x.lineWidth = 3;
  x.beginPath(); x.moveTo(64, 256); x.lineTo(64, 14); x.stroke();
  for (let i = 0; i < 1100; i++) {
    const f = r(), y = 250 - f * 236, w = (1 - f * 0.78) * 60 * (0.55 + r() * 0.45), s = r() < 0.5 ? -1 : 1;
    x.strokeStyle = gray(92 + (i / 1100) * 90 + r() * 50);
    x.lineWidth = 1.3 + r() * 1.1;
    x.beginPath(); x.moveTo(64 + s * r() * w * 0.4, y); x.lineTo(64 + s * w, y - 10 - r() * 20); x.stroke();
  }
});

/** 풀 한 줌 — 한 뿌리에서 부챗살로 뻗는 풀잎 */
export const grassTexture = () => cutout(128, 128, (x, r) => {
  for (let i = 0; i < 46; i++) {
    const px = 64 + (r() - 0.5) * 34, h = 48 + r() * 74, lean = (px - 64) * 1.5 + (r() - 0.5) * 44, w = 1.7 + r() * 1.8;
    const g = x.createLinearGradient(0, 128, 0, 128 - h), v = 168 + r() * 70;
    g.addColorStop(0, gray(v * 0.72)); g.addColorStop(1, gray(v * 1.12));
    x.fillStyle = g;
    x.beginPath(); x.moveTo(px - w, 129);
    x.quadraticCurveTo(px + lean * 0.25, 128 - h * 0.6, px + lean, 128 - h);
    x.quadraticCurveTo(px + lean * 0.25 + w * 1.6, 128 - h * 0.55, px + w, 129);
    x.fill();
  }
});

/** 판 여러 장을 한 모양으로 — 자리·가로축·세로축(반너비)·법선·밝기를 받아 쌓는다 */
class Cards {
  private pos: number[] = [];
  private nor: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  add(c: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3, normal: (p: THREE.Vector3) => THREE.Vector3, shade: (p: THREE.Vector3) => number) {
    const q = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => ({ p: c.clone().addScaledVector(u, a).addScaledVector(v, b), a, b }));
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const { p, a, b } = q[k], n = normal(p), s = shade(p);
      this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.uv.push((a + 1) / 2, (b + 1) / 2); this.col.push(s, s, s);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

/** 자세한 정도 — near: 큰 화면, mid: 작은 화면, far: 멀리 있는 나무 */
export type Lod = 'near' | 'mid' | 'far';

/** 활엽수 갓 */
export function broadCrown(lod: Lod = 'near') {
  const r = mulberry(41), k = new Cards();
  const n = lod === 'near' ? 34 : lod === 'mid' ? 20 : 9, size = lod === 'near' ? 0.2 : lod === 'mid' ? 0.24 : 0.33;
  const mid = new THREE.Vector3(0, 0.82, 0), up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    /* 갓 겉을 고르게 돌며(황금각) 크고 작은 가지 뭉치로 울퉁불퉁하게 */
    const y = 1 - ((i + 0.5) / n) * 1.75, a = i * 2.39996, w = Math.sqrt(Math.max(0, 1 - Math.min(1, y * y)));
    const dir = new THREE.Vector3(Math.cos(a) * w, y, Math.sin(a) * w);
    const c = new THREE.Vector3(dir.x * 0.34, dir.y * 0.37, dir.z * 0.34).multiplyScalar((0.7 + r() * 0.42) * (lod === 'far' ? 0.72 : 1)).add(mid);
    const face = dir.clone().add(new THREE.Vector3(r() - 0.5, r() * 0.5, r() - 0.5)).normalize();
    const u = new THREE.Vector3().crossVectors(up, face).normalize().applyAxisAngle(face, r() * 6), v = new THREE.Vector3().crossVectors(face, u).normalize();
    const s = size * (0.8 + r() * 0.45);
    k.add(c, u.multiplyScalar(s), v.multiplyScalar(s), (p) => p.clone().sub(mid).add(new THREE.Vector3(0, 0.14, 0)).normalize(), (p) => {
      const d = p.clone().sub(mid);
      return 0.42 + Math.min(1, d.length() / 0.48) * 0.4 + Math.max(-0.4, Math.min(1, d.y / 0.42)) * 0.2;
    });
  }
  return k.build();
}

/** 침엽수 갓 — 층마다 처진 솔가지를 돌려 붙인다 */
export function pineCrown(lod: Lod = 'near') {
  const r = mulberry(23), k = new Cards();
  const tiers = lod === 'near' ? 9 : lod === 'mid' ? 6 : 4, per = lod === 'near' ? 6 : lod === 'mid' ? 5 : 4;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1), len = (0.44 * (1 - f) + 0.09) * (0.9 + r() * 0.2), y = 0.34 + f * 0.98;
    for (let i = 0; i < per; i++) {
      const a = (i / per) * Math.PI * 2 + t * 1.1 + r() * 0.5, tilt = -0.32 + f * 0.85 + (r() - 0.5) * 0.2;
      const out = new THREE.Vector3(Math.cos(a) * Math.cos(tilt), Math.sin(tilt), Math.sin(a) * Math.cos(tilt));
      const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(len * (lod === 'far' ? 0.62 : 0.48));
      k.add(new THREE.Vector3(0, y, 0).addScaledVector(out, len / 2), side, out.clone().multiplyScalar(len / 2),
        (p) => new THREE.Vector3(p.x, 0.22 + f * 0.1, p.z).normalize(), (p) => 0.4 + Math.min(1, Math.hypot(p.x, p.z) / 0.4) * 0.42 + f * 0.22);
    }
  }
  /* 우듬지 */
  for (const a of [0, Math.PI / 2]) k.add(new THREE.Vector3(0, 1.4, 0), new THREE.Vector3(Math.cos(a) * 0.09, 0, Math.sin(a) * 0.09), new THREE.Vector3(0, 0.15, 0), (p) => new THREE.Vector3(p.x, 0.3, p.z).normalize(), () => 0.95);
  return k.build();
}

/** 줄기와 굵은 가지 */
export function trunkGeometry(far = false) {
  const main = new THREE.CylinderGeometry(0.022, 0.05, 0.78, far ? 4 : 7);
  main.translate(0, 0.37, 0);
  if (far) return main;
  return join([main, ...[[0.5, 0.7, 0.46], [-0.55, 2.8, 0.5], [0.48, 4.6, 0.55]].map(([t, a, y]) => {
    const g = new THREE.CylinderGeometry(0.008, 0.02, 0.34, 5);
    g.translate(0, 0.17, 0); g.rotateZ(t); g.rotateY(a); g.translate(0, y, 0);
    return g;
  })]);
}

/** 풀 한 포기 — 풀잎 판을 바깥으로 눕혀 둘러 세운다(위에서 봐도 줄로 보이지 않게) */
export function grassGeometry(cards = 4) {
  const k = new Cards();
  for (let i = 0; i < cards; i++) {
    const a = (i / cards) * Math.PI * 2 + 0.3, tilt = 0.62 + (i % 2) * 0.28;
    const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), v = new THREE.Vector3(out.x * Math.sin(tilt), Math.cos(tilt), out.z * Math.sin(tilt)).multiplyScalar(0.056);
    k.add(v.clone().addScaledVector(out, 0.004).add(new THREE.Vector3(0, -0.006, 0)), new THREE.Vector3(-out.z * 0.06, 0, out.x * 0.06), v, () => new THREE.Vector3(0, 1, 0), () => 1);
  }
  return k.build();
}

/** 봄 들꽃 — 작은 꽃송이 셋 */
export function flowerGeometry() {
  return join([[0, 0.085, 0], [0.05, 0.07, 0.03], [-0.03, 0.06, 0.05]].map(([x, y, z]) => new THREE.OctahedronGeometry(0.011, 0).translate(x, y, z)));
}

/* 철 빛깔 — 무늬가 어두운 편이라 조금 밝게 잡는다 */
export const GRASS: Record<Season, string> = { spring: '#a9ae6c', summer: '#979f5c', autumn: '#c0a56b', winter: '#cfccbd' };
export const LEAVES: Record<Season, [string, string]> = {
  spring: ['#8ea25f', '#a5b06c'], summer: ['#758c4b', '#8a9b5a'], autumn: ['#a5714a', '#bd9a57'], winter: ['#b3a99d', '#c4bdb4'],
};
/** 침엽수는 철을 덜 탄다 */
export const PINE: Record<Season, string> = { spring: '#74895f', summer: '#6b8159', autumn: '#767d58', winter: '#aab3ae' };
