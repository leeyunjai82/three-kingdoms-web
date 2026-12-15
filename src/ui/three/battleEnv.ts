import * as THREE from 'three';

/**
 * 3D 전장 바깥 세상 — 탁자 위 모형이 아니라 들판 한가운데서 싸우는 느낌을 준다.
 * 하늘(높이에 따른 빛깔 + 해 둘레 빛), 끝없이 이어지는 들판, 전장을 둘러싼 숲 띠, 먼 산 능선, 구름.
 * 날씨·철에 따라 하늘·안개·들 빛깔이 바뀐다.
 */

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

interface SkyLook { top: string; mid: string; horizon: string; fog: number; sunGlow: number; ground: string }

/** 들판 바탕색 — 전장 판 그림 가장자리도 이 빛깔로 번지게 해 이음새를 없앤다 */
export const groundColor = (season: Season) => (season === 'winter' ? '#e2e5df' : season === 'autumn' ? '#a39a52' : season === 'spring' ? '#8c9b4a' : '#84964a');

function look(weather: string, season: Season): SkyLook {
  const ground = groundColor(season);
  if (weather === '안개') return { top: '#b8bec0', mid: '#c9ceca', horizon: '#d6d8d2', fog: 0.055, sunGlow: 0.1, ground };
  if (weather === '비') return { top: '#5d6872', mid: '#7f8a93', horizon: '#a3abb0', fog: 0.022, sunGlow: 0, ground };
  if (weather === '흐림') return { top: '#7f8d99', mid: '#a6b0b7', horizon: '#c6cccd', fog: 0.016, sunGlow: 0.15, ground };
  if (season === 'winter') return { top: '#6f97bf', mid: '#a9c3d8', horizon: '#dfe6ea', fog: 0.013, sunGlow: 0.5, ground };
  if (season === 'autumn') return { top: '#4f86c0', mid: '#9cbfd8', horizon: '#ecdcc0', fog: 0.012, sunGlow: 0.8, ground };
  return { top: '#3f7fc4', mid: '#8fbadd', horizon: '#d8e7ee', fog: 0.011, sunGlow: 0.8, ground };
}

function skyTexture(l: SkyLook) {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 256;
  const x = cv.getContext('2d')!;
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, l.top);
  g.addColorStop(0.32, l.mid);
  g.addColorStop(0.5, l.horizon);
  g.addColorStop(1, l.horizon);
  x.fillStyle = g;
  x.fillRect(0, 0, 512, 256);
  if (l.sunGlow > 0) {
    /* 해(왼쪽 뒤 하늘) */
    const sx = 128, sy = 70;
    const r = x.createRadialGradient(sx, sy, 2, sx, sy, 120);
    r.addColorStop(0, `rgba(255,248,225,${l.sunGlow})`);
    r.addColorStop(0.15, `rgba(255,236,200,${l.sunGlow * 0.55})`);
    r.addColorStop(1, 'rgba(255,236,200,0)');
    x.fillStyle = r;
    x.fillRect(0, 0, 512, 256);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function grassTexture(base: string) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const x = cv.getContext('2d')!;
  x.fillStyle = base;
  x.fillRect(0, 0, 256, 256);
  let s = 11;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < 900; i++) {
    x.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,220,0.05)';
    const w = 3 + r() * 10;
    x.beginPath();
    x.ellipse(r() * 256, r() * 256, w, w * 0.6, r() * 3, 0, Math.PI * 2);
    x.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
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
  const mat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.62), mat);
  mesh.rotation.y = 0.6;
  mesh.renderOrder = -10;
  return {
    mesh,
    /** 지평선 빛깔을 돌려준다(안개·배경에 쓴다) */
    setLook(weather: string, season: Season) {
      const l = look(weather, season);
      mat.map?.dispose();
      mat.map = skyTexture(l);
      mat.needsUpdate = true;
      return l;
    },
    dispose() { mat.map?.dispose(); },
  };
}

export interface Env {
  group: THREE.Group;
  /** 날씨·철이 바뀌면 하늘·안개·들 빛깔 */
  setLook(weather: string, season: Season): void;
  update(t: number): void;
  dispose(): void;
}

/**
 * cx, cz: 전장 가운데, fw·fh: 전장 크기.
 * isBoard(x, z): 그 자리가 전장 판 안인가(숲 띠·바깥 나무를 판 위에 심지 않으려고)
 */
export function buildEnv(scene: THREE.Scene, cx: number, cz: number, fw: number, fh: number): Env {
  const group = new THREE.Group();
  const R = Math.max(fw, fh);

  /* 하늘 공 */
  const sky = makeSky(600);
  sky.mesh.position.set(cx, -40, cz);
  group.add(sky.mesh);

  /* 들판 — 전장 판 자리만 뚫어 판과 같은 높이로 이어 붙인다(턱·겹침 없이) */
  /* 넓힌 판 바닥 가장자리와 같은 빛깔·얼룩(그쪽도 groundColor로 칠한다) */
  const groundMat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, color: '#ffffff' });
  const outer = new THREE.Shape([new THREE.Vector2(-700, -700), new THREE.Vector2(700, -700), new THREE.Vector2(700, 700), new THREE.Vector2(-700, 700)]);
  outer.holes.push(new THREE.Path([new THREE.Vector2(-fw / 2, -fh / 2), new THREE.Vector2(-fw / 2, fh / 2), new THREE.Vector2(fw / 2, fh / 2), new THREE.Vector2(fw / 2, -fh / 2)]));
  const gGeo = new THREE.ShapeGeometry(outer);
  /* 무늬 반복을 위해 UV를 넓이에 맞춘다 */
  const uv = gGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 23, uv.getY(i) / 23);
  gGeo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(gGeo, groundMat);
  ground.position.set(cx, -0.01, cz);
  ground.receiveShadow = true;
  group.add(ground);

  /* 판 둘레 흙벽 — 판의 물·늪이 들판보다 낮은 곳에서 틈이 보이지 않게 */
  const curtainMat = new THREE.MeshStandardMaterial({ color: '#5d5a36', roughness: 1 });
  for (const [w, d, x, z] of [[fw, 0.04, cx, cz - fh / 2], [fw, 0.04, cx, cz + fh / 2], [0.04, fh, cx - fw / 2, cz], [0.04, fh, cx + fw / 2, cz]] as const) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.8, d), curtainMat);
    m.position.set(x, -0.41, z);
    group.add(m);
  }

  /* 판 둘레 풀포기 — 판 안 풀과 이어지게 */
  const tuft = new THREE.ConeGeometry(0.03, 0.14, 3); tuft.translate(0, 0.06, 0);
  const tuftMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true });
  const tuftList: THREE.Matrix4[] = [];

  /* 숲 띠와 바깥 나무 */
  let s = 97;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const crown = new THREE.IcosahedronGeometry(0.55, 0); crown.translate(0, 1.0, 0);
  const crown2 = new THREE.ConeGeometry(0.5, 1.4, 6); crown2.translate(0, 1.15, 0);
  const trunk = new THREE.CylinderGeometry(0.07, 0.1, 0.6, 5); trunk.translate(0, 0.3, 0);
  const leafA = new THREE.MeshStandardMaterial({ color: '#3f6a2c', flatShading: true, roughness: 0.9 });
  const leafB = new THREE.MeshStandardMaterial({ color: '#557d34', flatShading: true, roughness: 0.9 });
  const bark = new THREE.MeshStandardMaterial({ color: '#4a3220', flatShading: true });
  const a: THREE.Matrix4[] = [], b: THREE.Matrix4[] = [];
  const x0 = cx - fw / 2, x1 = cx + fw / 2, z0 = cz - fh / 2, z1 = cz + fh / 2;
  const inBoard = (x: number, z: number) => x > x0 - 0.6 && x < x1 + 0.6 && z > z0 - 0.6 && z < z1 + 0.6;
  for (let i = 0; i < 1400; i++) {
    /* 판에서 멀어질수록 드문드문 */
    const d = 1 + Math.pow(rnd(), 1.6) * 70;
    const side = rnd();
    let x: number, z: number;
    if (side < 0.5) { x = x0 + rnd() * (fw + d * 2) - d; z = rnd() < 0.5 ? z0 - d : z1 + d; }
    else { z = z0 + rnd() * (fh + d * 2) - d; x = rnd() < 0.5 ? x0 - d : x1 + d; }
    x += (rnd() - 0.5) * 3; z += (rnd() - 0.5) * 3;
    if (inBoard(x, z)) continue;
    const sc = (0.45 + rnd() * 0.45) * (d < 6 ? 0.8 : 1);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, -0.01, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), new THREE.Vector3(sc, sc * (0.8 + rnd() * 0.5), sc));
    (rnd() < 0.55 ? a : b).push(m);
  }
  const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], shadow: boolean) => {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, k) => im.setMatrixAt(k, m));
    im.castShadow = shadow;
    group.add(im);
  };
  for (let i = 0; i < 2600; i++) {
    const d = Math.pow(rnd(), 1.3) * 7;
    let x: number, z: number;
    if (rnd() < 0.5) { x = cx - fw / 2 + rnd() * (fw + d * 2) - d; z = rnd() < 0.5 ? cz - fh / 2 - d : cz + fh / 2 + d; }
    else { z = cz - fh / 2 + rnd() * (fh + d * 2) - d; x = rnd() < 0.5 ? cx - fw / 2 - d : cx + fw / 2 + d; }
    if (inBoard(x, z)) continue;
    const sc = 0.7 + rnd() * 0.9;
    tuftList.push(new THREE.Matrix4().compose(new THREE.Vector3(x, -0.01, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), new THREE.Vector3(sc, sc, sc)));
  }
  const tufts = new THREE.InstancedMesh(tuft, tuftMat, tuftList.length);
  tuftList.forEach((m, k) => tufts.setMatrixAt(k, m));
  group.add(tufts);
  inst(crown, leafA, a, false);
  inst(crown2, leafB, b, false);
  inst(trunk, bark, [...a, ...b], false);

  /* 먼 산 능선 — 둘레에 두 겹 */
  const hillMat = new THREE.MeshStandardMaterial({ color: '#6f8a7a', flatShading: true, roughness: 1 });
  const hillMat2 = new THREE.MeshStandardMaterial({ color: '#8aa0a8', flatShading: true, roughness: 1 });
  const hills: THREE.Matrix4[] = [], hills2: THREE.Matrix4[] = [];
  for (let i = 0; i < 70; i++) {
    const ang = (i / 70) * Math.PI * 2 + rnd() * 0.08;
    const far = i % 2 === 0;
    const dist = R * 0.5 + (far ? 120 : 60) + rnd() * 30;
    const h = (far ? 28 : 14) + rnd() * (far ? 30 : 14);
    const w = h * (1.2 + rnd() * 0.8);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(cx + Math.cos(ang) * dist, -0.5, cz + Math.sin(ang) * dist), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), new THREE.Vector3(w, h, w * (0.7 + rnd() * 0.5)));
    (far ? hills2 : hills).push(m);
  }
  const hillGeo = new THREE.ConeGeometry(0.5, 1, 7, 2); hillGeo.translate(0, 0.5, 0);
  inst(hillGeo, hillMat, hills, false);
  inst(hillGeo, hillMat2, hills2, false);

  /* 구름 */
  const cloudTex = cloudTexture();
  const clouds: THREE.Sprite[] = [];
  for (let i = 0; i < 14; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, transparent: true, opacity: 0.85, fog: false, depthWrite: false }));
    const ang = rnd() * Math.PI * 2, dist = 80 + rnd() * 220;
    sp.position.set(cx + Math.cos(ang) * dist, 35 + rnd() * 45, cz + Math.sin(ang) * dist);
    const sc = 40 + rnd() * 60;
    sp.scale.set(sc, sc * 0.45, 1);
    sp.userData.v = 0.4 + rnd() * 0.8;
    clouds.push(sp);
    group.add(sp);
  }

  scene.add(group);
  let grassTex: THREE.Texture | null = null;

  return {
    group,
    setLook(weather, season) {
      const l = sky.setLook(weather, season);
      scene.fog = new THREE.FogExp2(l.horizon, l.fog);
      scene.background = new THREE.Color(l.horizon);
      grassTex?.dispose();
      grassTex = grassTexture(l.ground);
      groundMat.map = grassTex;
      groundMat.needsUpdate = true;
      const tb = new THREE.Color(season === 'winter' ? '#c8cec6' : season === 'autumn' ? '#a68a3e' : '#6f8f3a');
      for (let k = 0; k < tufts.count; k++) tufts.setColorAt(k, tb.clone().multiplyScalar(0.8 + ((k * 37) % 45) / 100));
      if (tufts.instanceColor) tufts.instanceColor.needsUpdate = true;
      const winter = season === 'winter', autumn = season === 'autumn';
      leafA.color.set(winter ? '#8f9c90' : autumn ? '#a5642c' : '#3f6a2c');
      leafB.color.set(winter ? '#dfe4de' : autumn ? '#c29436' : '#557d34');
      hillMat.color.set(winter ? '#9aa7ad' : '#6f8a7a');
      const dull = weather === '비' || weather === '흐림' || weather === '안개';
      for (const c of clouds) (c.material as THREE.SpriteMaterial).color.set(dull ? '#c9ced2' : '#ffffff');
    },
    update(t) {
      for (const c of clouds) {
        c.position.x += c.userData.v * 0.02;
        if (c.position.x > cx + 320) c.position.x = cx - 320;
      }
      void t;
    },
    dispose() {
      sky.dispose();
      grassTex?.dispose();
      cloudTex.dispose();
    },
  };
}
