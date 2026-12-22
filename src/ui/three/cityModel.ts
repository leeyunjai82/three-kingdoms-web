import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { boxUV, eaveRoof, plasterTex, stoneTex, taper, tileTex } from './battleModels';
import { mulberry } from './sceneUtil';

/**
 * 천하 지도의 도시 — 판축 성벽을 두른 네모난 성 안에 관아와 기와집 마을이 들어선다.
 * 전장과 같은 무늬(흙벽·기와·회벽)를 한 장에 모아 붙여, 도시 하나를 한 번에 그린다.
 */

/** 모음 무늬의 네 칸 — 흙벽·기와·회벽·민무늬 */
const enum Cell { Earth, Tile, Plaster, Plain }

/** 성 재질. snow를 올리면 위를 보는 면에 눈이 앉는다 */
export function castleMaterial() {
  const N = 256, cv = document.createElement('canvas');
  cv.width = cv.height = N * 2;
  const x = cv.getContext('2d')!;
  [stoneTex(false), tileTex(), plasterTex()].forEach((t, i) => x.drawImage(t.image as HTMLCanvasElement, (i % 2) * N, (i >> 1) * N));
  /* 지도에서는 작게 보이므로 무늬의 짙고 옅은 차이를 누그러뜨린다(멀리서 얼룩지지 않게) */
  for (const [i, c, a] of [[0, '#a39577', 0.42], [1, '#8c8f90', 0.45], [2, '#c9bfa8', 0.15]] as const) {
    x.globalAlpha = a; x.fillStyle = c; x.fillRect((i % 2) * N, (i >> 1) * N, N, N);
  }
  x.globalAlpha = 1;
  const r = mulberry(5);
  x.fillStyle = '#e6e6e6';
  x.fillRect(N, N, N, N);
  for (let i = 0; i < 1600; i++) { x.fillStyle = r() < 0.5 ? 'rgba(60,50,38,0.12)' : 'rgba(255,255,255,0.2)'; x.fillRect(N + r() * (N - 8), N + r() * (N - 8), 2 + r() * 6, 2 + r() * 4); }
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const snow = { value: 0 };
  const mat = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.94 });
  mat.userData.shared = true;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSnow = snow;
    sh.vertexShader = `attribute float aCell; varying float vCell; varying float vUp;\n${sh.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCell = aCell; vUp = normalize(mat3(modelMatrix) * normal).y;');
    /* 칸 안에서 되풀이한다. 이음새에서 흐린 단계로 튀지 않게 기울기는 되풀이 전 좌표로 준다 */
    sh.fragmentShader = `uniform float uSnow; varying float vCell; varying float vUp;\n${sh.fragmentShader}`
      .replace('#include <map_fragment>', `
        float cI = floor(vCell + 0.5);
        vec2 cO = vec2(mod(cI, 2.0), 1.0 - floor(cI * 0.5)) * 0.5;
        vec4 sampledDiffuseColor = textureGrad(map, cO + 0.008 + fract(vMapUv) * 0.484, dFdx(vMapUv) * 0.484, dFdy(vMapUv) * 0.484);
        diffuseColor *= sampledDiffuseColor;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.87, 0.9), uSnow * smoothstep(0.3, 0.75, vUp));`);
  };
  mat.customProgramCacheKey = () => 'castle-atlas';
  return { mat, snow, dispose() { map.dispose(); mat.dispose(); } };
}

/** 도시 모형 — size 0 소성, 1 성, 2 대성. 한 덩어리(정점 색 + 무늬 칸)로 돌려준다 */
export function castleGeometry(size: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  /** 무늬가 어두운 만큼 밝혀 주는 배율 */
  const GAIN = [1.55, 1.5, 1.2, 1];
  const add = (src: THREE.BufferGeometry, cell: Cell, color: string, x: number, y: number, z: number, rot = 0) => {
    const g = src.index ? src.toNonIndexed() : src;
    if (g !== src) src.dispose();
    if (rot) g.rotateY(rot);
    g.translate(x, y, z);
    if (src.userData.fine) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2.4, uv.getY(i) * 2.4); }
    const c = new THREE.Color(color).multiplyScalar(GAIN[cell]), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    g.setAttribute('aCell', new THREE.BufferAttribute(new Float32Array(n).fill(cell), 1));
    parts.push(g);
  };
  const r = mulberry(size * 97 + 11);
  const WALL = '#f3ead8', CAP = '#c2ae88', DIRT = '#b7a37e', WOOD = '#6d3327', DOOR = '#2c2018', LIME = '#efe6d2';
  const GRAY = '#c6cdd2', HALL = size === 2 ? '#e2c78e' : '#b4c0c2';
  /** 기와 — 지도 크기에 맞게 잘게 */
  const tiled = (g: THREE.BufferGeometry) => { g.userData.fine = true; return g; };
  const box = (w: number, h: number, d: number, tile = 0.8) => boxUV(w, h, d, tile);
  /** 벽체 위에 기와지붕을 얹은 집 */
  const hall = (w: number, h: number, d: number, x: number, y: number, z: number, roof: string, rise: number, over = 0.13, U = 6, V = 3) => {
    add(box(w, h, d, h), Cell.Plaster, LIME, x, y + h / 2, z);
    add(tiled(eaveRoof(w + over * 2, d + over * 2, rise, rise * 0.34, U, V)), Cell.Tile, roof, x, y + h - 0.01, z);
    const rx = Math.max(0.02, (w - d * 0.85) / 2 + over * 0.15);
    add(box(rx * 2 + 0.04, 0.028, 0.026), Cell.Tile, roof, x, y + h + rise, z);
  };
  /** 붉은 기둥 줄(앞면) */
  const posts = (w: number, h: number, n: number, x: number, y: number, z: number) => {
    for (let i = 0; i < n; i++) add(box(0.022, h, 0.022), Cell.Plain, WOOD, x - w / 2 + (w / (n - 1)) * i, y + h / 2, z);
  };

  const hx = 0.92, hz = 0.8, wh = 0.32, th = 0.15;
  /* 터 — 비탈에 서도 뜨지 않게 밑으로 넓게 퍼지는 흙단 */
  add(taper(box((hx + 0.12) * 2.5, 0.9, (hz + 0.12) * 2.5), 0.8, true), Cell.Earth, '#b9ab8c', 0, -0.44, 0);
  add(box(hx * 2, 0.02, hz * 2), Cell.Plain, DIRT, 0, 0.015, 0);
  /* 남북 큰길과 동서 길 */
  add(box(0.13, 0.012, hz * 2 + 0.5), Cell.Plain, '#c4b08a', 0, 0.026, 0.1);
  add(box(hx * 2, 0.012, 0.08), Cell.Plain, '#bba781', 0, 0.026, 0.2);

  /* 성벽 — 위로 갈수록 좁아지는 판축 벽, 여장 */
  const gates: [number, number, number][] = [[0, hz, 0]];
  if (size >= 1) gates.push([0, -hz, 0]);
  if (size === 2) gates.push([hx, 0.2, Math.PI / 2], [-hx, 0.2, Math.PI / 2]);
  const run = (x: number, z: number, len: number, rot: number) => {
    add(taper(box(len, wh, th), 0.78, false), Cell.Earth, WALL, x, wh / 2, z, rot);
    add(box(len, 0.02, th * 0.86), Cell.Plain, CAP, x, wh + 0.01, z, rot);
    const n = Math.round(len / 0.125), c = Math.cos(rot), s = Math.sin(rot);
    /* 바깥쪽에만 여장을 세운다 */
    const out = th * 0.36 * (rot ? Math.sign(x) : Math.sign(z));
    for (let i = 0; i < n; i++) {
      const o = -len / 2 + (i + 0.5) * (len / n);
      add(box(0.075, 0.055, 0.028), Cell.Earth, WALL, x + o * c + (rot ? out : 0), wh + 0.045, z - o * s + (rot ? 0 : out), rot);
    }
  };
  for (const s of [-1, 1]) { run(0, s * hz, hx * 2, 0); run(s * hx, 0, hz * 2, Math.PI / 2); }
  /* 치 — 벽 밖으로 내민 돈대 */
  if (size >= 1) for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(taper(box(0.15, wh + 0.02, 0.1), 0.8, true), Cell.Earth, WALL, sx * hx * 0.5, wh / 2, sz * (hz + 0.09));
  /* 귀퉁이 망루 */
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const h = 0.46;
    add(taper(box(0.3, h, 0.3), 0.84, true), Cell.Earth, WALL, sx * hx, h / 2, sz * hz);
    add(box(0.28, 0.02, 0.28), Cell.Plain, CAP, sx * hx, h + 0.01, sz * hz);
    if (size >= 1) hall(0.17, 0.12, 0.17, sx * hx, h + 0.02, sz * hz, GRAY, 0.13, 0.075, 4, 3);
  }
  /* 문루 — 남문이 가장 크다 */
  gates.forEach(([x, z, rot], i) => {
    const k = i ? 0.8 : 1, w = 0.44 * k, h = 0.44 * k + 0.02, turn = rot !== 0;
    add(taper(box(w, h, 0.24), 0.9, true), Cell.Earth, WALL, x, h / 2, z, rot);
    add(box(0.12 * k, 0.2 * k, 0.25), Cell.Plain, DOOR, x, 0.1 * k, z, rot);
    add(box(w * 0.94, 0.02, 0.23), Cell.Plain, CAP, x, h + 0.01, z, rot);
    const a = turn ? 0.15 : 0.32 * k, b = turn ? 0.32 * k : 0.15;
    hall(a, 0.13 * k, b, x, h + 0.02, z, GRAY, 0.13 * k, 0.085, 6, 3);
    if (!i && size >= 1) hall(a * 0.66, 0.09, b * 0.72, x, h + 0.2, z, GRAY, 0.12, 0.075, 6, 3);
  });

  /* 관아 — 성 북쪽, 낮은 담 안에 단을 쌓고 겹처마 전각 */
  const pz = -0.3, pw = [0.52, 0.62, 0.72][size];
  for (const s of [-1, 1]) add(box(0.025, 0.09, 0.62), Cell.Plaster, '#d8cdb4', s * (pw / 2 + 0.14), 0.065, pz + 0.04);
  for (const s of [-1, 1]) add(box(pw / 2 + 0.04, 0.09, 0.025), Cell.Plaster, '#d8cdb4', s * (pw / 4 + 0.12), 0.065, pz + 0.35);
  add(taper(box(pw + 0.16, 0.08, 0.5), 0.95, true), Cell.Earth, WALL, 0, 0.06, pz);
  add(box(0.14, 0.05, 0.12), Cell.Plain, '#b7a684', 0, 0.045, pz + 0.29);
  hall(pw, 0.19, 0.32, 0, 0.1, pz, HALL, 0.17, 0.13, 8, 4);
  posts(pw + 0.12, 0.19, 6, 0, 0.1, pz + 0.21);
  if (size >= 1) hall(pw * 0.6, 0.13, 0.2, 0, 0.37, pz, HALL, 0.16, 0.11, 8, 4);
  if (size === 2) hall(pw * 0.36, 0.11, 0.13, 0, 0.61, pz, HALL, 0.15, 0.09, 6, 4);
  if (size >= 1) for (const s of [-1, 1]) hall(0.09, 0.09, 0.26, s * (pw / 2 + 0.05), 0.03, pz + 0.2, GRAY, 0.07, 0.035, 4, 2);

  /* 마을 — 길 사이 구획마다 기와집과 초가를 줄지어 */
  const home = (x: number, z: number, y = 0.03) => {
    const turn = r() < 0.3, w = 0.1 + r() * 0.05, d = 0.075 + r() * 0.02, h = 0.055 + r() * 0.015;
    const [a, b] = turn ? [d, w] : [w, d];
    const straw = r() < (size === 0 ? 0.6 : 0.35);
    add(box(a, h, b, 0.075), Cell.Plaster, straw ? '#cdbb97' : '#e2d8c2', x, y + h / 2, z);
    add(tiled(eaveRoof(w + 0.05, d + 0.05, 0.058, straw ? 0 : 0.012, 2, 2)), straw ? Cell.Plain : Cell.Tile, straw ? (r() < 0.5 ? '#a08a5c' : '#8d7850') : GRAY, x, y + h - 0.006, z, turn ? Math.PI / 2 : 0);
  };
  const wards: number[][] = [];
  for (const sx of [-1, 1]) {
    for (const zz of [0.34, 0.47, 0.6]) for (const xx of [0.18, 0.35, 0.52, 0.7]) wards.push([sx * xx, zz]);
    for (const zz of [0.08, -0.06, -0.2, -0.34, -0.48, -0.62]) for (const xx of [0.62, 0.76]) if (xx > pw / 2 + 0.22) wards.push([sx * xx, zz]);
  }
  const full = [0.68, 0.8, 0.95][size];
  for (const [x, z] of wards) if (r() < full) home(x + (r() - 0.5) * 0.04, z + (r() - 0.5) * 0.03);
  /* 성 밖 마을 — 남문 길가 */
  if (size >= 1) for (let i = 0; i < (size === 2 ? 14 : 7); i++) home((i % 2 ? 1 : -1) * (0.17 + r() * 0.62), hz + 0.2 + r() * 0.12, 0.005);

  const out = mergeGeometries(parts)!;
  parts.forEach((g) => g.dispose());
  out.userData.shared = true;
  return out;
}
