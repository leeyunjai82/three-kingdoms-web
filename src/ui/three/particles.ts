import * as THREE from 'three';
import type { Season } from '../labels';
import type { SurfaceClock } from './surface';

/** 알갱이 연출 — 날씨(비·눈·꽃잎·낙엽·모래바람·안개)와 흙먼지·불티·연기·물보라 */

/* ───────── 날씨 ───────── */

const BOX = new THREE.Vector3(34, 16, 34);

/** 보는 곳 둘레 상자 안을 끝없이 도는 알갱이 — 자리는 모두 셰이더가 셈한다(기기 부담이 거의 없다) */
function faller(time: SurfaceClock, n: number, line: boolean) {
  const seed = new Float32Array(n * (line ? 2 : 1) * 4);
  for (let i = 0; i < n; i++) {
    const v = [Math.random(), Math.random(), Math.random()];
    if (line) for (let e = 0; e < 2; e++) seed.set([...v, e], (i * 2 + e) * 4);
    else seed.set([...v, Math.random()], i * 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((seed.length / 4) * 3), 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const uniforms = {
    uTime: time, uAt: { value: new THREE.Vector3() }, uBox: { value: BOX }, uVel: { value: new THREE.Vector3(0, -1, 0) },
    uColor: { value: new THREE.Color('#fff') }, uColor2: { value: new THREE.Color('#fff') }, uSize: { value: 1 }, uAlpha: { value: 1 }, uSway: { value: 0 }, uFlat: { value: 1 }, uPx: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      uniform float uTime, uSize, uSway, uPx; uniform vec3 uAt, uBox, uVel; attribute vec4 aSeed; varying float vA; varying vec2 vS;
      void main() {
        vec3 v = uVel * (0.75 + aSeed.y * 0.5);
        vec3 p = aSeed.xyz * uBox + v * uTime;
        p.x += sin(uTime * 1.3 + aSeed.x * 40.0) * uSway; p.z += cos(uTime * 1.1 + aSeed.z * 40.0) * uSway;
        vec3 o = uAt - vec3(uBox.x * 0.5, 0.0, uBox.z * 0.5);
        p = o + mod(p - o, uBox);
        ${line ? 'p -= v * aSeed.w * 0.035;' : ''}
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(uSize * uPx * projectionMatrix[1][1] / max(0.5, -mv.z), 1.0, 40.0);
        vec3 e = abs(p - o - uBox * 0.5) / (uBox * 0.5);
        vA = (1.0 - smoothstep(0.75, 1.0, max(e.x, e.z))) * smoothstep(0.6, 2.5, -mv.z);
        vS = vec2(aSeed.w, aSeed.x * 40.0 + uTime * (1.0 + aSeed.y * 2.0));
      }`,
    fragmentShader: `
      uniform vec3 uColor, uColor2; uniform float uAlpha, uFlat; varying float vA; varying vec2 vS;
      void main() {
        float a = uAlpha * vA;
        ${line ? 'a *= 1.0 - vS.x * 0.8; vec3 c = uColor;' : `
        vec2 q = gl_PointCoord - 0.5; float s = sin(vS.y), k = cos(vS.y);
        q = mat2(k, s, -s, k) * q; q.y *= mix(1.0, uFlat, 0.5 + 0.5 * sin(vS.y * 1.7));
        a *= 1.0 - smoothstep(0.3, 0.5, length(q)); vec3 c = mix(uColor, uColor2, vS.x);`}
        if (a < 0.01) discard;
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }`,
  });
  const o = line ? new THREE.LineSegments(geo, mat) : new THREE.Points(geo, mat);
  o.frustumCulled = false;
  o.renderOrder = 7;
  o.visible = false;
  return { o, u: uniforms };
}

function puffTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const x = cv.getContext('2d')!;
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,0.8)'); g.addColorStop(0.5, 'rgba(255,255,255,0.3)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}

export class Weather {
  readonly group = new THREE.Group();
  private rain: ReturnType<typeof faller>;
  private flake: ReturnType<typeof faller>;
  private mist: THREE.Sprite[] = [];
  private mistTex = puffTexture();

  constructor(time: SurfaceClock, low: boolean) {
    this.rain = faller(time, low ? 500 : 1500, true);
    this.flake = faller(time, low ? 200 : 620, false);
    this.group.add(this.rain.o, this.flake.o);
    /* 땅을 기는 안개 */
    for (let i = 0; i < (low ? 6 : 16); i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.mistTex, color: '#e3e6e2', transparent: true, opacity: 0.3, depthWrite: false, fog: false }));
      sp.userData.s = [Math.random(), Math.random(), Math.random()];
      sp.scale.set(11 + Math.random() * 9, 2.6 + Math.random() * 1.8, 1);
      sp.visible = false;
      sp.renderOrder = 6;
      this.mist.push(sp);
      this.group.add(sp);
    }
  }

  set(weather: string, season: Season) {
    const r = this.rain, f = this.flake;
    r.o.visible = weather === '비';
    r.u.uVel.value.set(-2.2, -17, 0.8);
    r.u.uColor.value.set('#dce8ee'); r.u.uAlpha.value = 0.42;
    f.o.visible = true;
    f.u.uFlat.value = 1; f.u.uAlpha.value = 0.9;
    const put = (vel: [number, number, number], a: string, b: string, size: number, sway: number, share: number, flat = 1) => {
      f.u.uVel.value.set(...vel); f.u.uColor.value.set(a); f.u.uColor2.value.set(b); f.u.uSize.value = size; f.u.uSway.value = sway; f.u.uFlat.value = flat;
      f.o.geometry.setDrawRange(0, Math.round(f.o.geometry.attributes.position.count * share));
    };
    if (weather === '강풍') {
      /* 철에 맞는 부스러기가 옆으로 날린다 */
      const [a, b] = season === 'winter' ? ['#ffffff', '#e6edf2'] : season === 'autumn' ? ['#b5622a', '#d8a63c'] : ['#cdbd8c', '#8d9a4e'];
      put([-9, -1.1, 2.6], a, b, season === 'winter' ? 0.06 : 0.09, 0.5, 0.75, 2.4);
    } else if (season === 'winter' && (weather === '비' || weather === '흐림')) put([-0.5, -1.5, 0.2], '#ffffff', '#eef4f8', 0.075, 0.5, 1);
    else if (weather === '맑음' && season === 'spring') put([-0.7, -0.55, 0.3], '#f9d3dc', '#ffffff', 0.075, 0.7, 0.2, 2.2);
    else if (weather === '맑음' && season === 'autumn') put([-0.8, -0.7, 0.3], '#b5562a', '#d9a53a', 0.095, 0.8, 0.2, 2.4);
    else f.o.visible = false;
    for (const m of this.mist) m.visible = weather === '안개' || (weather === '비' && m.userData.s[2] < 0.3);
  }

  /** at: 보고 있는 자리, height: 그리기판 높이(화소) */
  update(t: number, at: THREE.Vector3, height: number) {
    for (const f of [this.rain, this.flake]) { f.u.uAt.value.set(at.x, -0.2, at.z); f.u.uPx.value = height * 0.5; }
    for (const m of this.mist) {
      if (!m.visible) continue;
      const [a, b, c] = m.userData.s as number[];
      const w = 40, k = (((a * w + t * (0.25 + c * 0.35)) % w) + w) % w;
      m.position.set(at.x + k - w / 2, 0.6 + c * 1.1, at.z + (b - 0.5) * 30);
      (m.material as THREE.SpriteMaterial).opacity = 0.3 * Math.sin((k / w) * Math.PI);
    }
  }

  dispose() { this.mistTex.dispose(); }
}

/* ───────── 먼지·불티 ───────── */

export type PuffKind = 'dust' | 'spark' | 'smoke' | 'ember' | 'splash' | 'stone';
interface PuffDef { life: number; size: [number, number]; col: string; alpha: number; glow: number; up: number; spread: number; fall: number; drag: number }
const PUFF: Record<PuffKind, PuffDef> = {
  dust: { life: 1.0, size: [0.22, 0.75], col: '#b8a47c', alpha: 0.42, glow: 0, up: 0.45, spread: 0.6, fall: 0.1, drag: 2.2 },
  smoke: { life: 2.6, size: [0.45, 1.7], col: '#3b3732', alpha: 0.42, glow: 0, up: 1.0, spread: 0.25, fall: -0.15, drag: 0.5 },
  ember: { life: 1.5, size: [0.07, 0.02], col: '#ffb04a', alpha: 1, glow: 1, up: 1.7, spread: 0.6, fall: -0.2, drag: 0.6 },
  spark: { life: 0.42, size: [0.11, 0.03], col: '#ffe9a8', alpha: 1, glow: 1, up: 1.8, spread: 2.6, fall: 5, drag: 1 },
  splash: { life: 0.6, size: [0.1, 0.2], col: '#e6f2f4', alpha: 0.75, glow: 0, up: 1.7, spread: 0.7, fall: 5, drag: 0.6 },
  stone: { life: 0.8, size: [0.12, 0.09], col: '#7d725e', alpha: 1, glow: 0, up: 2.4, spread: 1.7, fall: 6.5, drag: 0.4 },
};

export class Puffs {
  readonly points: THREE.Points;
  private n: number;
  private next = 0;
  private live: { k: PuffDef; age: number; life: number; v: THREE.Vector3; s: number }[];
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private px = { value: 1 };
  private tint = new THREE.Color();

  constructor(low: boolean) {
    this.n = low ? 160 : 520;
    this.live = Array.from({ length: this.n }, () => ({ k: PUFF.dust, age: 1, life: 0, v: new THREE.Vector3(), s: 1 }));
    this.pos = new Float32Array(this.n * 3);
    this.col = new Float32Array(this.n * 4);
    this.size = new Float32Array(this.n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 4));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    /* 미리 곱한 알파 — 연기(가림)와 불티(더함)를 한 번에 그린다 */
    const m = new THREE.ShaderMaterial({
      uniforms: { uPx: this.px }, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute vec4 aCol; attribute float aSize; uniform float uPx; varying vec4 vC;
        void main() { vC = aCol; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize <= 0.0 ? 0.0 : clamp(aSize * uPx * projectionMatrix[1][1] / max(0.4, -mv.z), 1.0, 220.0); }`,
      fragmentShader: `varying vec4 vC; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = 1.0 - smoothstep(0.1, 1.0, d); if (a < 0.01) discard; gl_FragColor = vC * a; }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
  }

  emit(kind: PuffKind, at: THREE.Vector3, count: number, spread = 0.3, power = 1, color?: string) {
    const k = color ? { ...PUFF[kind], col: color } : PUFF[kind];
    for (let c = 0; c < count; c++) {
      const i = this.next;
      this.next = (this.next + 1) % this.n;
      const p = this.live[i], a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
      p.k = k; p.age = 0; p.life = k.life * (0.7 + Math.random() * 0.6); p.s = 0.75 + Math.random() * 0.5;
      p.v.set(Math.cos(a) * k.spread * Math.random(), k.up * (0.5 + Math.random() * 0.7), Math.sin(a) * k.spread * Math.random()).multiplyScalar(power);
      this.pos[i * 3] = at.x + Math.cos(a) * r; this.pos[i * 3 + 1] = at.y + Math.random() * 0.08; this.pos[i * 3 + 2] = at.z + Math.sin(a) * r;
    }
  }

  update(dt: number, height: number) {
    this.px.value = height * 0.5;
    let any = false;
    for (let i = 0; i < this.n; i++) {
      const p = this.live[i];
      if (p.age >= p.life) { this.size[i] = 0; continue; }
      any = true;
      p.age += dt;
      const k = Math.min(1, p.age / p.life), d = p.k;
      p.v.y -= d.fall * dt;
      p.v.multiplyScalar(Math.max(0, 1 - d.drag * dt));
      this.pos[i * 3] += p.v.x * dt; this.pos[i * 3 + 1] += p.v.y * dt; this.pos[i * 3 + 2] += p.v.z * dt;
      const a = d.alpha * Math.min(1, k * 8) * (1 - k * k);
      this.size[i] = k >= 1 ? 0 : (d.size[0] + (d.size[1] - d.size[0]) * k) * p.s;
      this.tint.set(d.col).convertLinearToSRGB();
      this.col[i * 4] = this.tint.r * a; this.col[i * 4 + 1] = this.tint.g * a; this.col[i * 4 + 2] = this.tint.b * a;
      this.col[i * 4 + 3] = d.glow ? 0 : a;
    }
    this.points.visible = any;
    if (!any) return;
    for (const n of ['position', 'aCol', 'aSize']) this.points.geometry.attributes[n].needsUpdate = true;
  }
}
