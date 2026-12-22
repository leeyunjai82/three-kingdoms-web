import * as THREE from 'three';
import type { Season } from '../labels';
import { GRASS, LEAVES, PINE, broadCrown, grassGeometry, pineCrown, trunkGeometry } from './flora';
import { mulberry, smooth } from './sceneUtil';
import { noiseAt, type Surface } from './surface';

/**
 * 3D 전장 바깥 세상 — 탁자 위 모형이 아니라 들판 한가운데서 싸우는 느낌을 준다.
 * 하늘(높이에 따른 빛깔 + 해 둘레 빛), 끝없이 이어지는 들판, 전장을 둘러싼 숲 띠, 먼 산 능선, 구름.
 * 날씨·철에 따라 하늘·안개·들 빛깔이 바뀐다.
 */

interface SkyLook { top: string; mid: string; horizon: string; fog: number; sunGlow: number; ground: string }

/** 들판 바탕색 — 전장 판 그림 가장자리도 이 빛깔로 번지게 해 이음새를 없앤다 */
export const groundColor = (season: Season) => (season === 'winter' ? '#e2e5df' : season === 'autumn' ? '#a39a52' : season === 'spring' ? '#8c9b4a' : '#84964a');

function look(weather: string, season: Season): SkyLook {
  const ground = groundColor(season);
  if (weather === '안개') return { top: '#b8bec0', mid: '#c9ceca', horizon: '#d6d8d2', fog: 0.03, sunGlow: 0.1, ground };
  if (weather === '비') return { top: '#5d6872', mid: '#7f8a93', horizon: '#a3abb0', fog: 0.022, sunGlow: 0, ground };
  if (weather === '흐림') return { top: '#7f8d99', mid: '#a6b0b7', horizon: '#c6cccd', fog: 0.016, sunGlow: 0.15, ground };
  if (season === 'winter') return { top: '#6f97bf', mid: '#a9c3d8', horizon: '#dfe6ea', fog: 0.013, sunGlow: 0.5, ground };
  if (season === 'autumn') return { top: '#4f86c0', mid: '#9cbfd8', horizon: '#ecdcc0', fog: 0.012, sunGlow: 0.8, ground };
  return { top: '#3f7fc4', mid: '#8fbadd', horizon: '#d8e7ee', fog: 0.011, sunGlow: 0.8, ground };
}

function skyTexture(l: SkyLook, weather: string) {
  const W = 1024, H = 256;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const x = cv.getContext('2d')!;
  /* 하늘 공은 머리 위(0)에서 지평선 조금 아래(1)까지 — 지평선은 0.8 언저리 */
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, l.top);
  g.addColorStop(0.5, l.mid);
  g.addColorStop(0.77, l.horizon);
  g.addColorStop(1, l.horizon);
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);
  if (l.sunGlow > 0) {
    /* 해(왼쪽 뒤 하늘) */
    const sx = 256, sy = 110;
    const r = x.createRadialGradient(sx, sy, 2, sx, sy, 190);
    r.addColorStop(0, `rgba(255,248,225,${l.sunGlow})`);
    r.addColorStop(0.12, `rgba(255,236,200,${l.sunGlow * 0.5})`);
    r.addColorStop(1, 'rgba(255,236,200,0)');
    x.fillStyle = r;
    x.fillRect(0, 0, W, H);
  }
  /* 구름 결 — 흐린 날은 하늘을 덮고, 맑은 날은 성기게 */
  const dull = weather === '비' || weather === '흐림';
  if (weather !== '안개') {
    const id = x.getImageData(0, 0, W, H), d = id.data;
    const lo = dull ? 0.25 : weather === '강풍' ? 0.5 : 0.56, tone = weather === '비' ? 112 : dull ? 176 : 255;
    for (let y = 0; y < H * 0.8; y++) {
      /* 지평선에 가까울수록 납작하고 옅게 */
      const v = y / H, sq = 1 / Math.max(0.12, 0.86 - v), fade = Math.min(1, Math.max(0, (0.76 - v) / 0.2));
      for (let i = 0; i < W; i++) {
        const u = i / W;
        const n = noiseAt(u * 2, sq * 0.16, 0) * 0.62 + noiseAt(u * 3, sq * 0.4, 1) * 0.38;
        const a = Math.min(1, Math.max(0, (n - lo) / 0.24)) * fade * (dull ? 0.75 : 0.85);
        const k = (y * W + i) * 4, c = tone - (dull ? n * 34 : 0);
        d[k] += (c - d[k]) * a; d[k + 1] += (c - d[k + 1]) * a; d[k + 2] += (c + 3 - d[k + 2]) * a;
      }
    }
    x.putImageData(id, 0, 0);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

function cloudTexture() {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  const x = cv.getContext('2d')!;
  let s = 5;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < 14; i++) {
    const cx = 40 + r() * 176, cy = 50 + r() * 40, rr = 20 + r() * 30;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, rr);
    g.addColorStop(0, 'rgba(255,255,255,0.85)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 256, 128);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 하늘 공 하나 — 날씨·철에 따라 빛깔을 바꾼다(전장·천하 지도 공용) */
export function makeSky(radius: number) {
  const mat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false });
  /* 안개 빛깔(톤 보정을 받지 않는다)과 지평선이 꼭 맞도록 하늘도 톤 보정에서 뺀다 */
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.62), mat);
  mesh.rotation.y = 0.6;
  mesh.renderOrder = -10;
  return {
    mesh,
    /** 지평선 빛깔을 돌려준다(안개·배경에 쓴다) */
    setLook(weather: string, season: Season) {
      const l = look(weather, season);
      mat.map?.dispose();
      mat.map = skyTexture(l, weather);
      mat.needsUpdate = true;
      return l;
    },
    dispose() { mat.map?.dispose(); },
  };
}

/** 전장 판 밖으로 이어지는 강 한 줄기 — 판 가장자리의 단면(자리·깊이)을 바깥으로 늘인다 */
export interface RiverMouth { points: { x: number; z: number; depth: number }[]; dir: [number, number]; bend: number }

export interface Env {
  group: THREE.Group;
  /** 날씨·철이 바뀌면 하늘·안개·들 빛깔 */
  setLook(weather: string, season: Season): void;
  update(t: number): void;
  dispose(): void;
}

const RIVER_LEN = 95;
/** 강이 판을 벗어나 굽이치는 폭 */
const meander = (d: number, bend: number) => bend * (Math.sin(d * 0.055) * 5 * smooth(0, 22, d) + d * d * 0.0022);

/**
 * 바깥 세상을 세운다. cx, cz: 전장 가운데, fw·fh: (넓힌) 판 크기. mouths: 판 가장자리에서 밖으로 나가는 강,
 * low: 나무·풀을 줄임, textured: 땅 무늬(판과 똑같이 켜고 꺼야 이음새가 없다)
 */
export function buildEnv(scene: THREE.Scene, sf: Surface, water: THREE.Material, cx: number, cz: number, fw: number, fh: number, mouths: RiverMouth[], low: boolean, textured = true): Env {
  const group = new THREE.Group();
  const R = Math.max(fw, fh);
  const rnd = mulberry(97);

  const sky = makeSky(600);
  sky.mesh.position.set(cx, -40, cz);
  group.add(sky.mesh);

  /* 들판 — 전장 판 자리만 뚫어 판과 같은 높이로 이어 붙인다. 무늬는 판과 같은 세계 좌표 무늬 */
  const groundMat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, color: '#ffffff' });
  if (textured) sf.ground(groundMat);
  const outer = new THREE.Shape([new THREE.Vector2(-700, -700), new THREE.Vector2(700, -700), new THREE.Vector2(700, 700), new THREE.Vector2(-700, 700)]);
  outer.holes.push(new THREE.Path([new THREE.Vector2(-fw / 2, -fh / 2), new THREE.Vector2(-fw / 2, fh / 2), new THREE.Vector2(fw / 2, fh / 2), new THREE.Vector2(fw / 2, -fh / 2)]));
  const gGeo = new THREE.ShapeGeometry(outer);
  gGeo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(gGeo, groundMat);
  ground.position.set(cx, -0.01, cz);
  ground.receiveShadow = true;
  group.add(ground);

  /* 강줄기 — 먼 산 밑까지 굽이쳐 흐른다 */
  const banks: { x: number; z: number; r: number }[] = [];
  for (const m of mouths) {
    const n = m.points.length, J = 48;
    const pos: number[] = [], dep: number[] = [], nor: number[] = [], idx: number[] = [];
    const mid = m.points[Math.floor(n / 2)], half = Math.hypot(m.points[n - 1].x - m.points[0].x, m.points[n - 1].z - m.points[0].z) / 2;
    const [dx, dz] = m.dir;
    for (let j = 0; j <= J; j++) {
      const d = (j / J) * RIVER_LEN, k = meander(d, m.bend);
      for (const p of m.points) { pos.push(p.x + dx * d - dz * k, 0.015, p.z + dz * d + dx * k); dep.push(p.depth); nor.push(0, 1, 0); }
      banks.push({ x: mid.x + dx * d - dz * k, z: mid.z + dz * d + dx * k, r: half + 0.8 });
      if (j < J) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + 1, c = a + n, e = c + 1; idx.push(a, b, c, b, e, c); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    g.setAttribute('aDepth', new THREE.Float32BufferAttribute(dep, 1));
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, water);
    mesh.renderOrder = 1;
    group.add(mesh);
  }
  const x0 = cx - fw / 2, x1 = cx + fw / 2, z0 = cz - fh / 2, z1 = cz + fh / 2;
  const blocked = (x: number, z: number) => (x > x0 - 0.6 && x < x1 + 0.6 && z > z0 - 0.6 && z < z1 + 0.6) || banks.some((b) => Math.abs(b.x - x) < b.r + 1.2 && Math.abs(b.z - z) < b.r + 1.2);

  /* 숲 띠와 바깥 나무 — 군데군데 뭉쳐 숲을 이룬다 */
  const leafA = sf.sway(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 }), 0.02);
  const leafB = sf.sway(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 }), 0.02);
  const pineM = sf.sway(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 }), 0.012);
  const bark = new THREE.MeshStandardMaterial({ color: '#4a3220', flatShading: true });
  const up = new THREE.Vector3(0, 1, 0);
  const at = (x: number, z: number, sx: number, sy: number) => new THREE.Matrix4().compose(new THREE.Vector3(x, -0.01, z), new THREE.Quaternion().setFromAxisAngle(up, rnd() * 6), new THREE.Vector3(sx, sy, sx));
  const spot = (d: number): [number, number] => (rnd() < 0.5
    ? [x0 + rnd() * (fw + d * 2) - d, rnd() < 0.5 ? z0 - d : z1 + d]
    : [rnd() < 0.5 ? x0 - d : x1 + d, z0 + rnd() * (fh + d * 2) - d]);
  const sets: THREE.Matrix4[][] = [[], [], []];
  for (let i = 0; i < (low ? 1500 : 3400); i++) {
    let [x, z] = spot(1 + Math.pow(rnd(), 1.5) * 75);
    x += (rnd() - 0.5) * 3; z += (rnd() - 0.5) * 3;
    const clump = noiseAt(x * 0.021, z * 0.021, 0);
    if (clump < 0.42 + rnd() * 0.16 || blocked(x, z)) continue;
    const sc = 1.25 + rnd() * 0.95;
    sets[rnd() < 0.3 + (clump - 0.5) ? 2 : rnd() < 0.6 ? 0 : 1].push(at(x, z, sc, sc * (0.85 + rnd() * 0.4)));
  }
  const tint = new THREE.Color();
  const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], vary = true) => {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, k) => { im.setMatrixAt(k, m); if (vary) im.setColorAt(k, tint.setScalar(0.78 + rnd() * 0.4)); });
    group.add(im);
    return im;
  };
  const far = broadCrown('far');
  inst(far, leafA, sets[0]);
  inst(far, leafB, sets[1]);
  inst(pineCrown(true), pineM, sets[2]);
  inst(trunkGeometry(), bark, [...sets[0], ...sets[1], ...sets[2]], false);

  /* 판 둘레 풀포기 — 판 안 풀과 이어지게 */
  const tuftMat = sf.sway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }), 0.12, true);
  const tl: THREE.Matrix4[] = [];
  for (let i = 0; i < (low ? 1200 : 4200); i++) {
    const [x, z] = spot(Math.pow(rnd(), 1.4) * 12);
    if (noiseAt(x * 0.06, z * 0.06, 1) < 0.35 || blocked(x, z)) continue;
    const sc = 0.9 + rnd() * 1.0;
    tl.push(at(x, z, sc, sc));
  }
  const grass = inst(grassGeometry(), tuftMat, tl);
  if (grass) { grass.userData.extra = true; grass.visible = textured; }

  /* 먼 산줄기 — 둘레를 도는 높낮이 띠. 능선은 잡음을 접어(ridged) 만든다 */
  const A = low ? 120 : 220, B = 16, r0 = R * 0.5 + 48, r1 = r0 + 190;
  const mPos: number[] = [], mIdx: number[] = [], mH: number[] = [];
  for (let j = 0; j <= B; j++) for (let i = 0; i <= A; i++) {
    const ang = ((i % A) / A) * Math.PI * 2, f = j / B, rad = r0 + (r1 - r0) * f;
    const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
    const ridge = 1 - Math.abs(noiseAt(x * 0.0042, z * 0.0042, 0) * 2 - 1), fine = 1 - Math.abs(noiseAt(x * 0.011 + 0.3, z * 0.011, 1) * 2 - 1);
    const swell = 0.35 + 0.65 * noiseAt(ang / Math.PI / 2 * 2, 0.4, 2);
    const env = Math.sin(Math.pow(f, 0.75) * Math.PI);
    const h = env * swell * (10 + f * 46) * (Math.pow(ridge, 1.7) * 0.75 + fine * 0.35) - 0.4;
    mPos.push(cx + x, h, cz + z); mH.push(h);
    if (j < B && i < A) { const a = j * (A + 1) + i, b = a + 1, c = a + A + 1, e = c + 1; mIdx.push(a, b, c, b, e, c); }
  }
  const mGeo = new THREE.BufferGeometry();
  mGeo.setAttribute('position', new THREE.Float32BufferAttribute(mPos, 3));
  mGeo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(mPos.length), 3));
  mGeo.setIndex(mIdx);
  mGeo.computeVertexNormals();
  const mountains = new THREE.Mesh(mGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  group.add(mountains);
  const paintHills = (season: Season) => {
    const [low1, low2, rock, top] = (season === 'winter' ? ['#b9c2bd', '#d6dcdb', '#8d949a', '#f4f6f8'] : season === 'autumn' ? ['#8f8446', '#8a6a36', '#7d7264', '#a89f92'] : ['#5f7a3e', '#48682f', '#6f6c5e', '#9b978c']).map((c) => new THREE.Color(c));
    const col = mGeo.attributes.color as THREE.BufferAttribute, n = mGeo.attributes.normal as THREE.BufferAttribute, c = new THREE.Color();
    for (let i = 0; i < mH.length; i++) {
      const j = noiseAt(mPos[i * 3] * 0.03, mPos[i * 3 + 2] * 0.03, 1);
      c.copy(low1).lerp(low2, j).lerp(rock, smooth(0.86, 0.6, n.getY(i))).lerp(top, smooth(20, 38, mH[i] + j * 10) * (season === 'winter' ? 1 : 0.6));
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  };

  /* 구름 */
  const cloudTex = cloudTexture();
  const clouds: THREE.Sprite[] = [];
  for (let i = 0; i < 8; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, transparent: true, opacity: 0.6, fog: false, depthWrite: false, toneMapped: false }));
    const ang = rnd() * Math.PI * 2, dist = 160 + rnd() * 160;
    sp.position.set(cx + Math.cos(ang) * dist, 55 + rnd() * 40, cz + Math.sin(ang) * dist);
    const sc = 50 + rnd() * 60;
    sp.scale.set(sc, sc * 0.36, 1);
    sp.userData.v = 0.4 + rnd() * 0.8;
    clouds.push(sp);
    group.add(sp);
  }

  scene.add(group);
  let last = -1;

  return {
    group,
    setLook(weather, season) {
      const l = sky.setLook(weather, season);
      scene.fog = new THREE.FogExp2(l.horizon, l.fog);
      scene.background = new THREE.Color(l.horizon);
      groundMat.color.set(l.ground);
      tuftMat.color.set(GRASS[season]);
      leafA.color.set(LEAVES[season][0]);
      leafB.color.set(LEAVES[season][1]);
      pineM.color.set(PINE[season]);
      paintHills(season);
      const dull = weather === '비' || weather === '흐림' || weather === '안개';
      for (const c of clouds) { (c.material as THREE.SpriteMaterial).color.set(dull ? '#b9bfc4' : '#ffffff'); c.visible = weather !== '안개'; }
    },
    update(t) {
      const dt = last < 0 ? 0 : Math.min(0.2, t - last);
      last = t;
      for (const c of clouds) {
        c.position.x += (c.userData.v as number) * dt * 1.2;
        if (c.position.x > cx + 320) c.position.x = cx - 320;
      }
    },
    dispose() {
      sky.dispose();
      cloudTex.dispose();
    },
  };
}
