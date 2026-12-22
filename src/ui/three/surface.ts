import * as THREE from 'three';
import { grassTexture, leafTexture, needleTexture, twigTexture } from './flora';
import { mulberry } from './sceneUtil';

/**
 * 땅·물·풀잎의 겉모습 — three.js 기본 재질에 작은 셰이더 조각을 끼워 넣는다.
 * - 땅: 세계 좌표 얼룩·알갱이(판과 바깥 들판이 같은 무늬라 이음새가 없다), 비탈은 바위, 물가는 진흙, 흘러가는 구름 그림자
 * - 물: 깊이에 따른 빛깔, 일렁이는 물결, 물가 거품, 하늘 되비침
 * - 풀·나무: 바람에 흔들림
 * 무늬는 모두 코드로 만든다(그림 파일 없음).
 */

export interface SurfaceClock { value: number }

const PERIOD = 256;
let noiseData: Uint8Array | null = null;

/** 이어 붙는(타일) 잡음 — R·G·B에 굵기가 다른 세 가지 */
function noiseBytes() {
  if (noiseData) return noiseData;
  const N = PERIOD, out = new Uint8Array(N * N * 4);
  const layer = (seed: number, freq: number, oct: number) => {
    const rnd = mulberry(seed);
    const acc = new Float32Array(N * N);
    let amp = 1, f = freq;
    for (let o = 0; o < oct; o++, amp *= 0.5, f *= 2) {
      const g = new Float32Array(f * f);
      for (let i = 0; i < g.length; i++) g[i] = rnd();
      for (let y = 0; y < N; y++) {
        const v = (y / N) * f, y0 = Math.floor(v), ty = v - y0, sy = ty * ty * (3 - 2 * ty), y1 = (y0 + 1) % f;
        for (let x = 0; x < N; x++) {
          const u = (x / N) * f, x0 = Math.floor(u), tx = u - x0, sx = tx * tx * (3 - 2 * tx), x1 = (x0 + 1) % f;
          const a = g[y0 * f + x0], b = g[y0 * f + x1], c = g[y1 * f + x0], d = g[y1 * f + x1];
          acc[y * N + x] += amp * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
        }
      }
    }
    let lo = Infinity, hi = -Infinity;
    for (const v of acc) { if (v < lo) lo = v; if (v > hi) hi = v; }
    return acc.map((v) => (v - lo) / (hi - lo));
  };
  const r = layer(3, 4, 5), g = layer(17, 16, 4), b = layer(29, 5, 4);
  for (let i = 0; i < N * N; i++) { out[i * 4] = r[i] * 255; out[i * 4 + 1] = g[i] * 255; out[i * 4 + 2] = b[i] * 255; out[i * 4 + 3] = 255; }
  noiseData = out;
  return out;
}

/** 0~1 잡음 값 읽기(하늘 구름·산줄기 그릴 때) — u·v는 무늬 한 장 단위 */
export function noiseAt(u: number, v: number, ch: 0 | 1 | 2 = 0) {
  const d = noiseBytes(), N = PERIOD;
  const x = (((u % 1) + 1) % 1) * N, y = (((v % 1) + 1) % 1) * N;
  const x0 = Math.floor(x) % N, y0 = Math.floor(y) % N, x1 = (x0 + 1) % N, y1 = (y0 + 1) % N, tx = x - Math.floor(x), ty = y - Math.floor(y);
  const p = (i: number, j: number) => d[(j * N + i) * 4 + ch] / 255;
  return (p(x0, y0) * (1 - tx) + p(x1, y0) * tx) * (1 - ty) + (p(x0, y1) * (1 - tx) + p(x1, y1) * tx) * ty;
}

function dataTex(d: Uint8Array) {
  const t = new THREE.DataTexture(d, PERIOD, PERIOD, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** 장면 하나가 쓰는 무늬·시계 묶음 — 장면을 닫을 때 dispose */
export class Surface {
  readonly time: SurfaceClock = { value: 0 };
  /** 바람 세기(풀·나무 흔들림) */
  readonly wind = { value: 1 };
  /** 구름 그림자 짙기 */
  readonly cloud = { value: 0.3 };
  private noise = { value: dataTex(noiseBytes()) };
  private ripple: { value: THREE.DataTexture };

  /** lite: 작은 화면·낮은 화질 — 무늬를 덜 겹치고 잔 굴곡을 뺀다(작아서 티가 나지 않는다) */
  constructor(private lite = false) {
    /* 물결 기울기 — 잡음 G·R 을 미분해 x·z 기울기로 */
    const n = noiseBytes(), N = PERIOD, d = new Uint8Array(N * N * 4);
    const h = (x: number, y: number) => { const i = (((y + N) % N) * N + ((x + N) % N)) * 4; return n[i + 1] * 0.7 + n[i] * 0.3; };
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      d[i] = Math.max(0, Math.min(255, 127.5 + (h(x + 1, y) - h(x - 1, y)) * 4));
      d[i + 1] = Math.max(0, Math.min(255, 127.5 + (h(x, y + 1) - h(x, y - 1)) * 4));
      d[i + 2] = 255; d[i + 3] = 255;
    }
    this.ripple = { value: dataTex(d) };
  }

  /**
   * 땅 재질. scale: 무늬 크기(천하 지도는 크게), bank: 물가 진흙(전장만), mist: 정점 속성 aMist 만큼 지평선 빛깔로 사라짐(천하 지도)
   */
  ground(mat: THREE.MeshStandardMaterial, o: { scale?: number; detail?: number; bank?: THREE.Color; rock?: boolean; mist?: boolean } = {}) {
    const { time, noise, cloud, ripple, lite } = this;
    const uBank = { value: o.bank ?? new THREE.Color() };
    const sc = (o.scale ?? 1).toFixed(4), dt = (o.detail ?? 1).toFixed(3);
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uTime: time, uNoise: noise, uCloud: cloud, uBank, uRipple: ripple });
      sh.vertexShader = `varying vec3 vGp; varying vec3 vGn; ${o.mist ? 'attribute float aMist; varying float vMist;' : ''}\n${sh.vertexShader}`
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvGp = (modelMatrix * vec4(position, 1.0)).xyz; vGn = normal; ${o.mist ? 'vMist = aMist;' : ''}`);
      sh.fragmentShader = `uniform float uTime, uCloud; uniform sampler2D uNoise, uRipple; uniform vec3 uBank; varying vec3 vGp; varying vec3 vGn; ${o.mist ? 'varying float vMist;' : ''}\n${sh.fragmentShader}`
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec2 gp = vGp.xz * ${sc};
          vec3 gA = texture2D(uNoise, gp * 0.023).rgb, gB = texture2D(uNoise, gp * 0.31).rgb;
          float gFar = clamp(length(vViewPosition) * ${sc} / 45.0, 0.0, 1.0);
          diffuseColor.rgb *= 1.0 + ${dt} * ((gA.r - 0.5) * 0.42 + (gB.g - 0.5) * 0.5 * (1.0 - gFar * 0.8));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.2, 1.03, 0.72), smoothstep(0.45, 0.8, gA.b) * 0.6 * ${dt});
          ${o.mist ? '' : `
          /* 들판답게 가라앉은 빛깔, 풀밭 사이로 드러난 맨흙 */
          float gL = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
          diffuseColor.rgb = mix(vec3(gL), diffuseColor.rgb, 0.8);
          diffuseColor.rgb *= 1.0 + ((texture2D(uNoise, gp * 1.7).r - 0.5) * 0.5${lite ? '' : ' + (texture2D(uNoise, gp * 4.3).g - 0.5) * 0.45'}) * (1.0 - gFar);
          diffuseColor.rgb = mix(diffuseColor.rgb, gL * vec3(1.45, 1.05, 0.68), smoothstep(0.56, 0.74, gA.b * 0.55 + gB.g * 0.45) * 0.6);`}
          ${o.rock ? 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.26, 0.22, 0.16) * (0.7 + gB.g * 0.7), smoothstep(0.86, 0.62, vGn.y + (gB.r - 0.5) * 0.12) * 0.75);' : ''}
          ${o.bank ? 'diffuseColor.rgb = mix(diffuseColor.rgb, uBank * (0.75 + gB.g * 0.5), smoothstep(-0.015, -0.13, vGp.y + (gB.g - 0.5) * 0.09));' : ''}
          float gC = smoothstep(0.48, 0.7, texture2D(uNoise, gp * 0.0075 + uTime * vec2(0.0016, 0.0009)).r);
          diffuseColor.rgb *= 1.0 - uCloud * gC;`);
      /* 잔 굴곡 — 가까울수록 또렷하게 */
      if (!o.mist && !lite) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `
          vec2 gN = (texture2D(uRipple, gp * 0.42).xy + texture2D(uRipple, gp * 1.3).xy - 1.0) * (1.0 - gFar) * 0.75;
          normal = normalize(normal - (viewMatrix * vec4(gN.x, 0.0, gN.y, 0.0)).xyz);`);
      if (o.mist) sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', '#include <fog_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, vMist);');
    };
    mat.customProgramCacheKey = () => `ground:${lite}:${sc}:${dt}:${!!o.bank}:${!!o.rock}:${!!o.mist}`;
    return mat;
  }

  /** 물 재질 — 정점 속성 aDepth(물 깊이, 0 아래면 뭍)로 물가를 부드럽게 자른다 */
  water(o: { scale?: number; alpha?: number } = {}) {
    const { time, noise, ripple } = this;
    const u = { uShallow: { value: new THREE.Color('#5fa0a0') }, uDeep: { value: new THREE.Color('#1f5a78') }, uSky: { value: new THREE.Color('#d8e7ee') }, uChop: { value: 0.5 } };
    const sc = (o.scale ?? 1).toFixed(4), al = (o.alpha ?? 1).toFixed(3);
    const mat = new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.22, metalness: 0, depthWrite: false, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u, { uTime: time, uNoise: noise, uRipple: ripple });
      sh.vertexShader = `attribute float aDepth; varying float vDepth; varying vec2 vWp;\n${sh.vertexShader}`
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDepth = aDepth; vWp = (modelMatrix * vec4(position, 1.0)).xz;');
      sh.fragmentShader = `uniform float uTime, uChop; uniform sampler2D uNoise, uRipple; uniform vec3 uShallow, uDeep, uSky; varying float vDepth; varying vec2 vWp;\n${sh.fragmentShader}`
        .replace('#include <map_fragment>', `
          vec2 wp = vWp * ${sc};
          float wN = texture2D(uNoise, wp * 0.21).g, wM = texture2D(uNoise, wp * 0.55 + uTime * vec2(0.012, 0.009)).g;
          float wd = vDepth + (wN - 0.5) * 0.05;
          float wA = smoothstep(0.0, 0.035, wd);
          if (wA < 0.01) discard;
          diffuseColor.rgb = mix(uShallow, uDeep, smoothstep(0.02, 0.25, wd + (wM - 0.5) * 0.05));
          float wF = (1.0 - smoothstep(0.01, 0.1, wd)) * smoothstep(0.42, 0.7, wM + 0.22 * sin(wd * 70.0 - uTime * 1.5 + wN * 9.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.92, 0.92), wF * 0.75);
          diffuseColor.a = wA * mix(0.62, 0.95, smoothstep(0.0, 0.22, wd)) * ${al};`)
        .replace('#include <normal_fragment_maps>', `
          vec2 wr = (texture2D(uRipple, wp * 0.17 + uTime * vec2(0.013, 0.008)).xy + texture2D(uRipple, wp * 0.31 - uTime * vec2(0.012, -0.015)).xy - 1.0) * uChop;
          normal = normalize((viewMatrix * vec4(normalize(vec3(wr.x, 1.0, wr.y)), 0.0)).xyz);`)
        .replace('#include <opaque_fragment>', `
          float wFr = pow(1.0 - max(dot(normalize(vViewPosition), normal), 0.0), 3.0);
          outgoingLight = mix(outgoingLight, uSky, clamp(0.06 + wFr * 0.75, 0.0, 0.8) * (1.0 - wF * 0.6));
          #include <opaque_fragment>`);
    };
    mat.customProgramCacheKey = () => `water:${sc}:${al}`;
    return { mat, uniforms: u };
  }

  /** 풀·나뭇잎 — 뿌리는 두고 위쪽일수록 크게 흔들린다. power: 흔들림 폭, lift: 볕 받는 방향을 하늘 쪽으로 기울임(풀은 1에 가깝게). 판의 앞뒤를 가리지 않는다 */
  sway(mat: THREE.MeshStandardMaterial, power: number, lift = 0) {
    const { time, wind } = this;
    const p = power.toFixed(3);
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uTime: time, uWind: wind });
      sh.vertexShader = `uniform float uTime, uWind;\n${sh.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float sP = instanceMatrix[3].x * 0.55 + instanceMatrix[3].z * 0.4;
          float sW = (sin(uTime * 1.5 + sP) + 0.45 * sin(uTime * 3.7 + sP * 3.1)) * uWind * ${p} * max(0.0, position.y);
          transformed.x += sW; transformed.z += sW * 0.4;
        #endif`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        normal = normalize(mix(normalize(vNormal), (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, ${lift.toFixed(2)}));`);
    };
    mat.customProgramCacheKey = () => `sway:${p}:${lift}`;
    return mat;
  }

  private cuts = new Map<string, THREE.Texture>();

  /** 잎무늬 — 장면 안에서 나눠 쓴다 */
  cut(kind: 'leaf' | 'twig' | 'needle' | 'grass') {
    let map = this.cuts.get(kind);
    if (!map) {
      map = kind === 'leaf' ? leafTexture() : kind === 'twig' ? twigTexture() : kind === 'needle' ? needleTexture() : grassTexture();
      (map as THREE.Texture & { shared?: boolean }).shared = true;
      this.cuts.set(kind, map);
    }
    return map;
  }

  /** 잎 재질 — 잎무늬로 오려 낸 판 */
  foliage(kind: 'leaf' | 'twig' | 'needle' | 'grass', color: string, power: number) {
    const map = this.cut(kind);
    const mat = new THREE.MeshStandardMaterial({ map, color, vertexColors: true, alphaTest: kind === 'grass' ? 0.35 : kind === 'twig' ? 0.28 : 0.42, side: THREE.DoubleSide, roughness: 0.9 });
    return this.sway(mat, power, kind === 'grass' ? 0.9 : 0.15);
  }

  /**
   * 바위·흙벽·기와의 때와 결 — 세계 좌표 세 방향 무늬로 얼룩과 잔 굴곡을 입힌다. foot: 땅에 가까울수록 젖고 때 탄 빛
   */
  weathered<T extends THREE.MeshStandardMaterial>(mat: T, o: { scale: number; stain: number; bump: number; foot?: boolean }): T {
    const { noise, ripple, lite } = this;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uNoise: noise, uRipple: ripple });
      sh.vertexShader = `varying vec3 vGp; varying vec3 vGn;\n${sh.vertexShader}`
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGp = (modelMatrix * vec4(position, 1.0)).xyz; vGn = mat3(modelMatrix) * normal;');
      sh.fragmentShader = `uniform sampler2D uNoise, uRipple; varying vec3 vGp; varying vec3 vGn;\n${sh.fragmentShader}`
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec3 wW = pow(abs(normalize(vGn)), vec3(4.0)); wW /= wW.x + wW.y + wW.z;
          vec3 wQ = vGp * ${o.scale.toFixed(3)};
          ${lite ? `
          /* 가장 바로 보이는 한 면으로만 */
          vec2 wU = wW.x > 0.5 ? wQ.zy : wW.y > 0.5 ? wQ.xz : wQ.xy;
          vec3 wS = texture2D(uNoise, wU).rgb, wT = texture2D(uNoise, wU * 3.7).rgb;` : `
          vec3 wS = texture2D(uNoise, wQ.zy).rgb * wW.x + texture2D(uNoise, wQ.xz).rgb * wW.y + texture2D(uNoise, wQ.xy).rgb * wW.z;
          vec3 wT = texture2D(uNoise, wQ.zy * 3.7).rgb * wW.x + texture2D(uNoise, wQ.xz * 3.7).rgb * wW.y + texture2D(uNoise, wQ.xy * 3.7).rgb * wW.z;`}
          diffuseColor.rgb *= 1.0 + ${o.stain.toFixed(3)} * ((wS.r - 0.5) * 1.1 + (wT.g - 0.5) * 1.2);
          ${o.foot ? 'diffuseColor.rgb *= mix(vec3(0.6, 0.55, 0.48), vec3(1.0), smoothstep(0.05, 0.42, vGp.y + (wS.b - 0.5) * 0.35));' : ''}`)
        .replace('#include <normal_fragment_maps>', lite ? '#include <normal_fragment_maps>' : `#include <normal_fragment_maps>
          vec2 wA = texture2D(uRipple, wQ.zy * 2.3).xy - 0.5, wB = texture2D(uRipple, wQ.xz * 2.3).xy - 0.5, wC = texture2D(uRipple, wQ.xy * 2.3).xy - 0.5;
          vec3 wN = vec3(0.0, wA.y, wA.x) * wW.x + vec3(wB.x, 0.0, wB.y) * wW.y + vec3(wC.x, wC.y, 0.0) * wW.z;
          normal = normalize(normal - (viewMatrix * vec4(wN * ${(o.bump * 2).toFixed(3)}, 0.0)).xyz);`);
    };
    mat.customProgramCacheKey = () => `weathered:${lite}:${o.scale}:${o.stain}:${o.bump}:${!!o.foot}`;
    return mat;
  }

  dispose() { for (const t of this.cuts.values()) t.dispose(); this.noise.value.dispose(); this.ripple.value.dispose(); }
}
