import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** 3D 장면(전장·천하 지도)이 함께 쓰는 도구 */

/** 씨앗 난수 — 같은 전장이면 나무·풀이 늘 같은 자리에 선다 */
export function mulberry(seed: number) {
  let s = seed | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export const smooth = (a: number, b: number, x: number) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

/** 여럿이 나눠 쓰는 것(userData.shared, 텍스처는 .shared)은 빼고 모두 푼다 */
export function disposeDeep(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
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

/** 물에 잠기지 않는 삼각형을 덜어 낸다(aDepth가 모두 0 아래) — 뭍 밑에 깔려 버려질 화소를 아낀다 */
export function cullDry(g: THREE.BufferGeometry) {
  const d = g.attributes.aDepth, idx = g.index!, keep: number[] = [];
  /* 셰이더가 물가를 잡음으로 조금 흔들므로 그만큼 여유를 둔다 */
  const wet = (i: number) => d.getX(i) > -0.03;
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
    if (wet(a) || wet(b) || wet(c)) keep.push(a, b, c);
  }
  g.setIndex(keep);
  return g;
}

/**
 * 움직이지 않는 모형 묶음을 재질마다 한 덩어리로 합친다 — 성 하나에 천 번 가까이 그리던 것을 열 번 남짓으로 줄인다.
 * 원래 묶음의 모양은 풀고, 재질은 그대로 넘겨 쓴다.
 */
export function mergeStatic(src: THREE.Object3D): THREE.Mesh[] {
  src.updateMatrixWorld(true);
  const by = new Map<THREE.Material, THREE.BufferGeometry[]>();
  src.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(m.matrixWorld);
    if (!m.geometry.userData.shared) m.geometry.dispose();
    const mat = m.material as THREE.Material;
    const list = by.get(mat);
    if (list) list.push(g); else by.set(mat, [g]);
  });
  const out: THREE.Mesh[] = [];
  for (const [mat, list] of by) {
    const geo = mergeGeometries(list);
    for (const g of list) g.dispose();
    if (geo) out.push(new THREE.Mesh(geo, mat));
  }
  return out;
}
