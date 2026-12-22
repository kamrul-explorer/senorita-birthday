/* =====================================================================
   Senorita — A Birthday Surprise
   ---------------------------------------------------------------------
   1. CONFIG            – swap the photo / music here (no animation code to touch)
   2. Helpers           – math, easing, DOM, letter splitter
   3. Shaders           – background, photo particles, dust, photo plane, frame
   4. Stage (Three.js)  – builds particles FROM THE PHOTO'S PIXELS, renders
   5. FX (Canvas 2D)    – confetti + sparks
   6. Timeline engine   – tiny promise-based tween system on one clock
   7. Scenes            – intro → reconstruction → greeting → story → cake → finale
   8. Boot
   ===================================================================== */

import * as THREE from './vendor/three.module.js';

/* ============================== 1. CONFIG ============================== */

const CONFIG = {
  photo: './assets/birthday-photo.jpg',          // replace this file to change the picture
  music: './assets/background-music.mp3',        // optional – the sound button only appears if this file exists
  musicVolume: 0.55,
  timing: {                                    // seconds
    dustIn: 2.2,
    scatterIn: 2.2,
    hold: 0.9,
    assemble: 7.4,
    reveal: 2.5,
    pause: 1.1,
    toGreeting: 1.9,
  },
};

const PALETTE = {
  gold:     [0.914, 0.824, 0.627],   // #E9D2A0
  lavender: [0.788, 0.710, 0.957],   // #C9B5F4
  pink:     [0.949, 0.722, 0.812],   // #F2B8CF
};
const CSS_COLORS = ['#E9D2A0', '#F2B8CF', '#C9B5F4', '#ffffff', '#f6e6c2'];

const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const reduced = () => mqReduce.matches;

/* ============================== 2. HELPERS ============================== */

const $ = (s, r = document) => r.querySelector(s);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

const ease = {
  linear: (t) => t,
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  outQuart: (t) => 1 - Math.pow(1 - t, 4),
};

const loadImage = (src) => new Promise((res, rej) => {
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => res(img);
  img.onerror = () => rej(new Error(`Could not load ${src}`));
  img.src = src;
});

/** Copy the photo into a canvas capped at `maxSide` (keeps memory + texture size sane). */
function prepareSource(img, maxSide = 2048) {
  const w = img.naturalWidth, h = img.naturalHeight;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** Area-averaged downsample (repeated halving avoids aliasing) → RGBA bytes. */
function downsample(src, w, h) {
  let cur = src, cw = src.width, ch = src.height;
  while (cw / 2 >= w && ch / 2 >= h) {
    const nw = Math.max(w, Math.floor(cw / 2)), nh = Math.max(h, Math.floor(ch / 2));
    const c = document.createElement('canvas'); c.width = nw; c.height = nh;
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, nw, nh);
    cur = c; cw = nw; ch = nh;
  }
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const ox = out.getContext('2d', { willReadFrequently: true });
  ox.imageSmoothingQuality = 'high';
  ox.drawImage(cur, 0, 0, w, h);
  return ox.getImageData(0, 0, w, h).data;
}

function detectQuality() {
  const small = Math.min(innerWidth, innerHeight) < 700 || matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  let tier = small ? 1 : 2;
  if (cores <= 4 || mem <= 2) tier = Math.max(0, tier - 1);
  if (cores >= 8 && mem >= 8 && !small) tier = 3;
  return [
    { grid: 90,  dust: 350,  dpr: 1.25 },
    { grid: 120, dust: 550,  dpr: 1.5 },
    { grid: 150, dust: 800,  dpr: 2 },
    { grid: 180, dust: 1100, dpr: 2 },
  ][tier];
}

/* ---- letter-by-letter reveal (grapheme-safe so ❤️ stays one glyph) ---- */
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
function graphemes(str) {
  if (segmenter) return Array.from(segmenter.segment(str), (s) => s.segment);
  const out = [];
  for (const ch of Array.from(str)) {
    if ((ch === '\uFE0F' || ch === '\u200D') && out.length) out[out.length - 1] += ch; else out.push(ch);
  }
  return out;
}

/**
 * Wraps every character of `root` in <span class="ch" style="--i:n">.
 * Add the class `play` to the root to start the CSS animation. Re-callable (restores original markup).
 * Returns the total duration in ms.
 */
function splitLetters(root, step = 55, base = 0) {
  if (root.dataset.orig === undefined) root.dataset.orig = root.innerHTML;
  else root.innerHTML = root.dataset.orig;
  root.classList.remove('play');
  const label = root.textContent.replace(/\s+/g, ' ').trim();
  let i = 0;
  const walk = (node) => {
    [...node.childNodes].forEach((n) => {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach((part) => {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.append(document.createTextNode(' ')); return; }
          const w = document.createElement('span');
          w.className = 'word'; w.setAttribute('aria-hidden', 'true');
          graphemes(part).forEach((g) => {
            const c = document.createElement('span');
            c.className = 'ch'; c.textContent = g; c.style.setProperty('--i', i++);
            w.append(c);
          });
          frag.append(w);
        });
        n.replaceWith(frag);
      } else if (n.nodeType === 1) walk(n);
    });
  };
  walk(root);
  const sr = document.createElement('span'); sr.className = 'sr-only'; sr.textContent = label;
  root.prepend(sr);
  const rm = reduced();
  root.style.setProperty('--step', (rm ? 0 : step) + 'ms');
  root.style.setProperty('--base', (rm ? 0 : base) + 'ms');
  return rm ? 700 : base + i * step + 950;
}

/* ============================== 3. SHADERS ============================== */

const BG_VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const BG_FRAG = /* glsl */`
  varying vec2 vUv;
  uniform float uTime, uGlow, uGold, uAspect, uFlash;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void main() {
    vec2 c = (vUv - 0.5) * vec2(uAspect, 1.0);
    vec3 midnight = vec3(0.0627, 0.0510, 0.0980);   // #100D19
    vec3 purple   = vec3(0.1294, 0.0824, 0.1765);   // #21152D
    vec3 lav  = vec3(0.788, 0.710, 0.957);
    vec3 pink = vec3(0.949, 0.722, 0.812);
    vec3 gold = vec3(0.914, 0.824, 0.627);

    vec3 col = mix(purple, midnight, smoothstep(0.0, 0.95, vUv.y));
    // soft lavender key light behind the subject
    vec2 a = c - vec2(0.0, 0.04);
    col += lav * exp(-dot(a, a) * 2.4) * (0.05 + 0.16 * uGlow);
    // drifting pink fill, lower left
    vec2 b = c - vec2(-0.52 * uAspect * 0.5 + 0.08 * sin(uTime * 0.11), -0.34);
    col += pink * exp(-dot(b, b) * 3.2) * (0.02 + 0.07 * uGlow);
    // champagne top light for the finale
    vec2 g = c - vec2(0.0, 0.46);
    col += gold * exp(-dot(g, g) * 2.0) * 0.13 * uGold;
    col += pink * exp(-dot(c, c) * 3.0) * 0.045 * uGold;
    // wish flash
    col += mix(lav, gold, 0.5) * exp(-dot(c, c) * 2.2) * uFlash * 0.3;
    // vignette + dither (no banding on dark gradients)
    col *= 1.0 - dot(c * 0.85, c * 0.85) * 0.55;
    col += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const PHOTO_VERT = /* glsl */`
  attribute vec3 aStart;
  attribute vec3 aColor;
  attribute vec3 aTint;
  attribute vec4 aRand;            // x = arrival delay, y = size, z = seed, w = "stays floating" flag
  uniform float uTime, uProgress, uScale, uReveal, uAlpha, uCell, uCamZ, uRefZ, uFade;
  uniform vec2 uTH;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vK;

  float smoother(float x) { return x * x * x * (x * (x * 6.0 - 15.0) + 10.0); }
  mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

  void main() {
    float seed = aRand.z * 6.2831853;
    float stay = aRand.w;

    // per-particle timeline: smooth acceleration + deceleration, staggered arrival
    float t = clamp((uProgress - aRand.x * 0.42) / 0.58, 0.0, 1.0);
    float e = smoother(t);

    // scattered start: fills the camera frustum at every depth
    float zs = mix(-7.0, uRefZ - 1.3, aStart.z * 0.5 + 0.5);
    float dist = uRefZ - zs;
    vec3 start = vec3(aStart.xy * dist * uTH * 1.08, zs);
    start += vec3(sin(uTime * 0.35 + seed * 3.0), cos(uTime * 0.28 + seed * 2.0), sin(uTime * 0.22 + seed)) * 0.14;

    vec3 target = position;
    target.z *= (1.0 - uReveal);                       // relief flattens as the photo resolves

    vec3 pos = mix(start, target, e);
    float ang = (1.0 - e) * (1.0 - e) * (aRand.z - 0.5) * 5.0;       // spiral inward
    pos.xy = target.xy + rot(ang) * (pos.xy - target.xy);
    pos.z += sin(3.14159265 * e) * (aRand.y - 0.5) * 1.4;            // depth swell in flight
    pos.xy += vec2(sin(uTime * 1.3 + seed * 5.0), cos(uTime * 1.1 + seed * 7.0)) * 0.0035 * e;

    // a few particles stay behind as drifting lights after the reveal
    float rv = uReveal * stay;
    vec2 outDir = normalize(target.xy + 1e-3);
    pos += rv * vec3(outDir * 0.22 + vec2(cos(uTime * 0.4 + seed * 4.0), sin(uTime * 0.33 + seed * 3.0)) * 0.16,
                     0.25 + 0.2 * sin(uTime * 0.3 + seed));

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = -mv.z;

    float size = uCell * mix(0.55 + aRand.y * 0.9, 1.6, e) * (1.0 + 0.7 * sin(3.14159265 * e));
    size *= mix(1.0, 2.8, rv);
    gl_PointSize = clamp(size * uScale / max(depth, 0.1), 1.0, 56.0);

    float cm = smoothstep(0.25, 0.95, e);              // colour resolves late → face appears progressively
    vec3 photo = aColor * 1.12 + vec3(0.04, 0.03, 0.07);
    vec3 col = mix(aTint, photo, cm);
    col = mix(col, aTint * 1.25, rv);
    col *= 1.0 + 0.9 * sin(3.14159265 * e) * (1.0 - cm);
    vColor = col;

    float tw = 0.78 + 0.22 * sin(uTime * (1.5 + aRand.z * 3.0) + seed * 9.0);
    float near = smoothstep(0.5, 2.0, depth);
    float far = clamp(1.0 - (depth / uCamZ - 1.0) * 0.18, 0.28, 1.0);
    float a = mix(0.9 * tw, 1.0, e) * near * far;
    a *= mix(1.0 - uReveal, 0.85, stay);
    vAlpha = a * uAlpha * uFade;
    vK = mix(e, 0.0, rv);                              // 0 = additive glow, 1 = solid pixel
  }
`;
const PHOTO_FRAG = /* glsl */`
  varying vec3 vColor;
  varying float vAlpha;
  varying float vK;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float r = length(uv) * 2.0;
    float glow = pow(smoothstep(1.0, 0.0, r), 1.6) * 0.8 + smoothstep(0.55, 0.0, r) * 0.6;
    vec2 q = abs(uv) * 2.0;
    float box = 1.0 - smoothstep(0.75, 1.05, max(q.x, q.y));
    float a = mix(glow, box, smoothstep(0.6, 1.0, vK)) * vAlpha;
    gl_FragColor = vec4(vColor * a, a * vK);
  }
`;

const DUST_VERT = /* glsl */`
  attribute vec3 aTint;
  attribute vec3 aVel;
  attribute vec4 aRand;
  uniform float uT, uTime, uScale, uPull, uGold, uAlpha, uCamZ, uRefZ, uScroll;
  uniform vec2 uTH;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec3 p = fract(position + aVel * uT + vec3(0.0, uScroll, 0.0)) - 0.5;
    vec2 q = p.xy * 2.0;
    float r = clamp(length(q), 0.0, 1.0);
    float ang = uPull * (0.6 + aRand.x) * 3.0 * (1.0 - r * 0.7);
    float c = cos(ang), s = sin(ang);
    q = mat2(c, -s, s, c) * q;
    q *= mix(1.0, 0.5 + 0.4 * aRand.y, uPull);

    float zs = mix(-7.0, uRefZ - 1.4, p.z + 0.5);
    float dist = uRefZ - zs;
    vec3 pos = vec3(q * dist * uTH * 1.08, zs);
    pos.xy += vec2(sin(uTime * 0.4 + aRand.z * 20.0), cos(uTime * 0.33 + aRand.z * 17.0)) * 0.05;

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = -mv.z;
    float tw = 0.6 + 0.4 * sin(uTime * (0.8 + aRand.y * 2.5) + aRand.z * 30.0);
    float size = 0.012 + aRand.y * 0.03;
    gl_PointSize = clamp(size * uScale / max(depth, 0.1), 1.2, 40.0);
    vColor = mix(aTint, vec3(0.914, 0.824, 0.627) * 1.1, uGold * 0.75);
    float zEdge = smoothstep(0.0, 0.1, 0.5 - abs(p.z));
    float near = smoothstep(0.6, 2.2, depth);
    vAlpha = uAlpha * tw * zEdge * near * (0.22 + 0.55 * aRand.w);
  }
`;
const DUST_FRAG = /* glsl */`
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float a = smoothstep(1.0, 0.0, r);
    gl_FragColor = vec4(vColor, a * a * vAlpha);
  }
`;

const PLANE_VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const PLANE_FRAG = /* glsl */`
  uniform sampler2D uMap;
  uniform float uOpacity, uRadius, uFade;
  uniform vec2 uSize;
  varying vec2 vUv;
  void main() {
    vec3 col = texture2D(uMap, vUv).rgb;
    vec2 p = (vUv - 0.5) * uSize;
    vec2 q = abs(p) - (uSize * 0.5 - uRadius);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
    float alpha = (1.0 - smoothstep(-0.003, 0.003, d)) * uOpacity * uFade;
    gl_FragColor = vec4(col, alpha);
  }
`;
const FRAME_FRAG = /* glsl */`
  uniform vec2 uSize, uOuter;
  uniform float uRadius, uFrame, uTime, uFade;
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - 0.5) * uOuter;
    vec2 q = abs(p) - (uSize * 0.5 - uRadius);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
    float out_ = step(0.0, d);
    float glow = exp(-max(d, 0.0) * 13.0) * 0.55;
    float ring = 1.0 - smoothstep(0.0, 0.007, abs(d - 0.010));
    float h = 0.5 + 0.5 * sin(atan(p.y, p.x) * 2.0 + uTime * 0.5);
    vec3 col = mix(vec3(0.914, 0.824, 0.627), vec3(0.788, 0.710, 0.957), h);
    float a = (glow * 0.6 + ring * 0.95) * out_ * uFrame * uFade;
    gl_FragColor = vec4(col * a, a);
  }
`;

/* ============================== 4. STAGE ============================== */

function computeLayout(w, h) {
  const mobile = w < 640 || w / h < 0.75;
  const stageSize = mobile ? Math.min(w * 0.84, h * 0.56) : Math.min(w * 0.62, h * 0.68);
  const greetSize = mobile ? Math.min(w * 0.72, h * 0.4) : Math.min(h * 0.44, w * 0.36);
  // centre the photo + greeting block vertically (slightly above middle)
  const block = greetSize + (mobile ? 18 : 26) + (mobile ? 190 : 250);
  const top = Math.max(h * 0.05, (h - block) * 0.38);
  return {
    stage: { size: stageSize, cy: h * 0.5 },
    greet: { size: greetSize, cy: top + greetSize / 2 },
  };
}

class Stage {
  constructor(canvas, img, quality) {
    this.canvas = canvas;
    this.quality = quality;
    this.dprScale = 1;
    this.tanHalf = Math.tan(THREE.MathUtils.degToRad(45) / 2);
    this.dustT = 0;

    const renderer = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // we feed raw sRGB values – no conversion
    renderer.setClearColor(0x100d19, 1);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 60);

    // Shared uniforms
    this.U = {
      uTime: { value: 0 }, uScale: { value: 1 }, uCamZ: { value: 5 }, uRefZ: { value: 5 },
      uTH: { value: new THREE.Vector2(1, 1) }, uFade: { value: 1 },
    };

    this.source = prepareSource(img);
    this.buildBackground();
    this.buildPhoto();
    this.buildDust();
    this.resize(innerWidth, innerHeight);
  }

  /* ---- background (full-screen gradient shader) ---- */
  buildBackground() {
    this.bgU = { uTime: this.U.uTime, uGlow: { value: 0.2 }, uGold: { value: 0 }, uAspect: { value: 1 }, uFlash: { value: 0 } };
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({ vertexShader: BG_VERT, fragmentShader: BG_FRAG, uniforms: this.bgU, depthTest: false, depthWrite: false }),
    );
    m.frustumCulled = false; m.renderOrder = -100;
    this.scene.add(m);
    this.bg = m;
  }

  /* ---- the photograph, sampled into thousands of particles ---- */
  buildPhoto() {
    const src = this.source;
    const aspect = src.width / src.height;
    const grid = this.quality.grid;
    const gw = aspect >= 1 ? grid : Math.max(8, Math.round(grid * aspect));
    const gh = aspect >= 1 ? Math.max(8, Math.round(grid / aspect)) : grid;
    const planeW = aspect >= 1 ? 2 : 2 * aspect;
    const planeH = aspect >= 1 ? 2 / aspect : 2;
    this.plane = { w: planeW, h: planeH };
    this.cellLocal = 2 / Math.max(gw, gh);

    const px = downsample(src, gw, gh);                 // ← real pixel data drives every particle
    const n = gw * gh;
    const pos = new Float32Array(n * 3), start = new Float32Array(n * 3), col = new Float32Array(n * 3);
    const tint = new Float32Array(n * 3), rnd = new Float32Array(n * 4);
    const cw = planeW / gw, ch = planeH / gh;

    for (let j = 0, k = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++, k++) {
        const p = k * 4, o3 = k * 3;
        const r = px[p] / 255, g = px[p + 1] / 255, b = px[p + 2] / 255;
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const nx = (i + 0.5) / gw - 0.5, ny = 0.5 - (j + 0.5) / gh;
        pos[o3]     = nx * planeW + (Math.random() - 0.5) * cw * 0.6;
        pos[o3 + 1] = ny * planeH + (Math.random() - 0.5) * ch * 0.6;
        pos[o3 + 2] = (lum - 0.5) * 0.05 + (Math.random() - 0.5) * 0.004;
        col[o3] = r; col[o3 + 1] = g; col[o3 + 2] = b;
        start[o3] = Math.random() * 2 - 1; start[o3 + 1] = Math.random() * 2 - 1; start[o3 + 2] = Math.random() * 2 - 1;

        const t = Math.random(), tone = rand(0.82, 1.2);
        const c = t < 0.5 ? PALETTE.gold : t < 0.8 ? PALETTE.lavender : PALETTE.pink;
        tint[o3] = c[0] * tone; tint[o3 + 1] = c[1] * tone; tint[o3 + 2] = c[2] * tone;

        const dc = Math.min(1, Math.hypot(nx, ny) * 1.6);          // centre arrives first → the face forms first
        const o4 = k * 4;
        rnd[o4]     = clamp(0.55 * Math.random() + 0.45 * dc);
        rnd[o4 + 1] = Math.random();
        rnd[o4 + 2] = Math.random();
        rnd[o4 + 3] = dc > 0.62 && Math.random() < 0.016 ? 1 : 0;
      }
    }

    const geo = this.photoGeo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aStart', new THREE.BufferAttribute(start, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aTint', new THREE.BufferAttribute(tint, 3));
    geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 4));

    this.PU = {
      uProgress: { value: 0 }, uReveal: { value: 0 }, uAlpha: { value: 0 }, uCell: { value: this.cellLocal },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: PHOTO_VERT, fragmentShader: PHOTO_FRAG,
      uniforms: { ...this.U, ...this.PU },
      transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false; this.points.renderOrder = 2; this.points.visible = false;

    // the actual photograph, shown sharp once the particles have settled
    const tex = this.texture = new THREE.CanvasTexture(src);
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    tex.colorSpace = THREE.NoColorSpace;
    const radius = 0.055;
    this.planeU = { uMap: { value: tex }, uOpacity: { value: 0 }, uRadius: { value: radius }, uSize: { value: new THREE.Vector2(planeW, planeH) }, uFade: this.U.uFade };
    this.planeMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(planeW, planeH),
      new THREE.ShaderMaterial({ vertexShader: PLANE_VERT, fragmentShader: PLANE_FRAG, uniforms: this.planeU, transparent: true, depthTest: false, depthWrite: false }),
    );
    this.planeMesh.renderOrder = 1;

    const outer = new THREE.Vector2(planeW + 0.9, planeH + 0.9);
    this.frameU = { uSize: { value: new THREE.Vector2(planeW, planeH) }, uOuter: { value: outer }, uRadius: { value: radius }, uFrame: { value: 0 }, uTime: this.U.uTime, uFade: this.U.uFade };
    this.frameMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(outer.x, outer.y),
      new THREE.ShaderMaterial({ vertexShader: PLANE_VERT, fragmentShader: FRAME_FRAG, uniforms: this.frameU, transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }),
    );
    this.frameMesh.renderOrder = 0;
    this.planeMesh.visible = this.frameMesh.visible = false;

    this.group = new THREE.Group();
    this.group.add(this.frameMesh, this.planeMesh, this.points);
    this.scene.add(this.group);
  }

  /* ---- ambient dust ---- */
  buildDust() {
    const n = this.quality.dust;
    const pos = new Float32Array(n * 3), vel = new Float32Array(n * 3), tint = new Float32Array(n * 3), rnd = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      pos[o] = Math.random(); pos[o + 1] = Math.random(); pos[o + 2] = Math.random();
      vel[o] = rand(-0.006, 0.006); vel[o + 1] = rand(0.004, 0.02); vel[o + 2] = rand(-0.004, 0.004);
      const t = Math.random(), c = t < 0.5 ? PALETTE.gold : t < 0.8 ? PALETTE.lavender : PALETTE.pink;
      tint[o] = c[0]; tint[o + 1] = c[1]; tint[o + 2] = c[2];
      rnd[i * 4] = Math.random(); rnd[i * 4 + 1] = Math.random(); rnd[i * 4 + 2] = Math.random(); rnd[i * 4 + 3] = Math.random();
    }
    const geo = this.dustGeo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aVel', new THREE.BufferAttribute(vel, 3));
    geo.setAttribute('aTint', new THREE.BufferAttribute(tint, 3));
    geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 4));
    this.DU = { uT: { value: 0 }, uPull: { value: 0 }, uGold: { value: 0 }, uAlpha: { value: 0 }, uScroll: { value: 0 } };
    this.dust = new THREE.Points(geo, new THREE.ShaderMaterial({
      vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, uniforms: { ...this.U, ...this.DU },
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.dust.frustumCulled = false; this.dust.renderOrder = 3;
    this.scene.add(this.dust);
  }

  resize(w, h) {
    this.vw = w; this.vh = h;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.dpr) * this.dprScale);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.layout = computeLayout(w, h);
    this.camZ0 = (h / this.layout.stage.size) / this.tanHalf;
    const buf = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.U.uScale.value = buf.y / (2 * this.tanHalf);
    this.U.uTH.value.set(this.tanHalf * (w / h), this.tanHalf);
    this.U.uRefZ.value = this.camZ0;
    this.bgU.uAspect.value = w / h;
  }

  /** Called every frame with the current animation state `S`. */
  render(dt, S, scrollY, pointer) {
    const U = this.U;
    U.uTime.value += dt;
    this.dustT += dt * S.boost;
    this.DU.uT.value = this.dustT;
    this.DU.uPull.value = S.pull;
    this.DU.uGold.value = S.gold;
    this.DU.uAlpha.value = S.dustA;
    this.DU.uScroll.value = (scrollY / this.vh) * 0.12;

    this.bgU.uGlow.value = S.glow;
    this.bgU.uGold.value = S.gold;
    this.bgU.uFlash.value = S.flash;

    // camera: dolly + subtle pointer parallax
    const camZ = this.camZ0 * S.camK;
    const cam = this.camera;
    cam.position.set(pointer.x * 0.16 * S.camK, pointer.y * 0.1 * S.camK, camZ);
    cam.lookAt(0, 0, 0);
    U.uCamZ.value = camZ;

    // photo group layout (stage centre → under-the-greeting position), follows page scroll
    const L = ease.inOutCubic(S.L), lay = this.layout;
    const sizePx = lerp(lay.stage.size, lay.greet.size, L);
    const cy = lerp(lay.stage.cy, lay.greet.cy, L);
    const wpp = 2 / lay.stage.size;
    const g = this.group;
    g.scale.setScalar(sizePx * wpp / 2);
    g.position.set(0, (this.vh / 2 - cy + scrollY) * wpp, 0);
    g.rotation.set(S.rotX, S.rotY + Math.sin(U.uTime.value * 0.25) * 0.02 * S.reveal, 0);

    U.uFade.value = 1 - smoothstep(this.vh * 0.55, this.vh * 1.0, scrollY);
    g.visible = S.photoOn && U.uFade.value > 0.002;
    this.points.visible = S.alpha > 0.001;
    this.planeMesh.visible = this.frameMesh.visible = S.reveal > 0.001;

    this.PU.uProgress.value = S.progress;
    this.PU.uReveal.value = S.reveal;
    this.PU.uAlpha.value = S.alpha;
    this.PU.uCell.value = this.cellLocal * g.scale.x;
    this.planeU.uOpacity.value = smoothstep(0.08, 0.9, S.reveal);
    this.frameU.uFrame.value = smoothstep(0.2, 1.0, S.reveal);

    this.renderer.render(this.scene, cam);
  }

  dispose() {
    this.photoGeo.dispose(); this.dustGeo.dispose(); this.texture.dispose();
    [this.points, this.dust, this.planeMesh, this.frameMesh, this.bg].forEach((m) => { m.geometry.dispose(); m.material.dispose(); });
    this.renderer.dispose();
  }
}

/* ============================== 5. FX (2D canvas) ============================== */

class FX {
  constructor(canvas, max) {
    this.c = canvas; this.ctx = canvas.getContext('2d');
    this.max = max; this.parts = []; this.emitters = []; this.dirty = false;
    this.sprites = CSS_COLORS.map((c) => this.makeSprite(c));
    this.resize(innerWidth, innerHeight);
  }
  makeSprite(color) {
    const s = document.createElement('canvas'); s.width = s.height = 48;
    const x = s.getContext('2d'); const g = x.createRadialGradient(24, 24, 0, 24, 24, 24);
    g.addColorStop(0, '#fff'); g.addColorStop(0.18, color); g.addColorStop(0.5, color + '55'); g.addColorStop(1, color + '00');
    x.fillStyle = g; x.fillRect(0, 0, 48, 48); return s;
  }
  resize(w, h) {
    this.w = w; this.h = h; this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.c.width = Math.round(w * this.dpr); this.c.height = Math.round(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }
  clear() { this.parts.length = 0; this.emitters.length = 0; this.ctx.clearRect(0, 0, this.w, this.h); }

  /** Gentle confetti drifting down from above. */
  rain(total, duration) { if (!reduced()) this.emitters.push({ left: total, rate: total / duration, acc: 0 }); }

  /** Confetti cannon: angle in degrees (0 = right, -90 = up). */
  cannon(x, y, angle, spread, count, power = 1) {
    if (reduced()) return;
    for (let i = 0; i < count; i++) {
      const a = THREE.MathUtils.degToRad(angle + rand(-spread, spread) / 2);
      const v = rand(380, 1050) * power;
      this.add({ kind: 'conf', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 620, drag: 1.6 });
    }
  }

  /** Magical particle explosion. */
  burst(x, y, count) {
    if (reduced()) return;
    this.parts.push({ kind: 'ring', x, y, life: 0, max: 1.1, r0: 6 });
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, v = rand(60, 760) * (Math.random() < 0.25 ? 1.45 : 1);
      this.parts.push({
        kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, life: 0, max: rand(1.1, 2.4),
        size: rand(7, 20), sprite: (Math.random() * this.sprites.length) | 0, tw: rand(6, 14), ph: Math.random() * 6.28,
      });
    }
    this.trim();
  }

  add(o) {
    const w = rand(6, 11);
    this.parts.push({
      life: 0, max: 14, w, h: w * rand(0.45, 0.8), color: pick(CSS_COLORS), ang: Math.random() * 6.28, vang: rand(-7, 7),
      flip: Math.random() * 6.28, vflip: rand(4, 11), sway: rand(10, 40), swf: rand(1.2, 3), swp: Math.random() * 6.28, circle: Math.random() < 0.25, ...o,
    });
    this.trim();
  }
  trim() { if (this.parts.length > this.max) this.parts.splice(0, this.parts.length - this.max); }

  update(dt) {
    if (!this.parts.length && !this.emitters.length) {
      if (this.dirty) { this.ctx.clearRect(0, 0, this.w, this.h); this.dirty = false; }
      return;
    }
    // emitters (rain)
    for (let i = this.emitters.length - 1; i >= 0; i--) {
      const e = this.emitters[i]; e.acc += e.rate * dt;
      while (e.acc >= 1 && e.left > 0) {
        e.acc -= 1; e.left -= 1;
        this.add({ kind: 'conf', x: rand(0, this.w), y: rand(-30, -8), vx: rand(-40, 40), vy: rand(40, 150), g: 150, drag: 0.35 });
      }
      if (e.left <= 0) this.emitters.splice(i, 1);
    }

    const ctx = this.ctx; ctx.clearRect(0, 0, this.w, this.h); this.dirty = true;
    const P = this.parts;
    for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i]; p.life += dt;
      if (p.kind === 'ring') {
        const k = p.life / p.max; if (k >= 1) { P[i] = P[P.length - 1]; P.pop(); continue; }
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = `rgba(233,210,160,${(1 - k) * 0.6})`; ctx.lineWidth = 2 + (1 - k) * 3;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r0 + k * Math.min(this.w, 700) * 0.55, 0, 6.283); ctx.stroke();
        continue;
      }
      if (p.kind === 'spark') {
        const k = p.life / p.max; if (k >= 1) { P[i] = P[P.length - 1]; P.pop(); continue; }
        const d = Math.exp(-1.9 * dt);
        p.vx *= d; p.vy = p.vy * d + 140 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
        const tw = 0.65 + 0.35 * Math.sin(p.ph + p.life * p.tw);
        const s = p.size * (1 - k * 0.7) * (k < 0.08 ? k / 0.08 : 1) * 2.2;
        ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = (1 - k) * tw;
        ctx.drawImage(this.sprites[p.sprite], p.x - s / 2, p.y - s / 2, s, s);
        continue;
      }
      // confetti
      const drag = Math.exp(-p.drag * dt);
      p.vy += p.g * dt; p.vx *= drag; p.vy = p.vy * (1 - (1 - drag) * 0.6);
      p.x += (p.vx + Math.sin(p.life * p.swf + p.swp) * p.sway) * dt; p.y += p.vy * dt;
      p.ang += p.vang * dt; p.flip += p.vflip * dt;
      if (p.y > this.h + 30 || p.life > p.max) { P[i] = P[P.length - 1]; P.pop(); continue; }
      const fade = p.y > this.h * 0.85 ? clamp((this.h + 30 - p.y) / (this.h * 0.15 + 30)) : 1;
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 0.92 * fade; ctx.fillStyle = p.color;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.ang); ctx.scale(1, Math.cos(p.flip));
      if (p.circle) { ctx.beginPath(); ctx.arc(0, 0, p.w * 0.38, 0, 6.283); ctx.fill(); } else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
}

/* ============================== 6. TIMELINE ENGINE ============================== */

const CANCEL = Symbol('cancelled');
const tweens = new Set();
const timeScale = () => (reduced() ? 0.35 : 1);

/** Animate numeric properties of `obj` to `to` over `dur` seconds. Resolves when done. */
function tween(obj, to, dur, easing = ease.inOutCubic, { delay = 0, raw = false } = {}) {
  const p = new Promise((resolve, reject) => {
    tweens.add({ obj, to, from: null, dur: Math.max(0.0001, raw ? dur : dur * timeScale()), t: -delay, easing, resolve, reject });
  });
  p.catch(() => {});          // a cancelled tween that nobody awaits must not log "unhandled rejection"
  return p;
}
const quiet = () => {};
const wait = (sec, raw = false) => tween({}, {}, sec, ease.linear, { raw });
function cancelAll() { tweens.forEach((t) => t.reject(CANCEL)); tweens.clear(); }
function stepTweens(dt) {
  for (const tw of tweens) {
    tw.t += dt;
    if (tw.t < 0) continue;
    if (!tw.from) { tw.from = {}; for (const k in tw.to) tw.from[k] = tw.obj[k]; }
    const k = clamp(tw.t / tw.dur), e = tw.easing(k);
    for (const key in tw.to) tw.obj[key] = lerp(tw.from[key], tw.to[key], e);
    if (k >= 1) { tweens.delete(tw); tw.resolve(); }
  }
}
/** Run an async scene function; swallow the cancellation raised by Replay. */
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { if (e !== CANCEL) console.error(e); } };

/* ============================== 7. SCENES ============================== */

const el = {
  body: document.body, hero: $('#hero'), intro: $('#intro'), introText: $('#introText'), openBtn: $('#openBtn'),
  fallback: $('#photoFallback'), greeting: $('#greeting'), greetTitle: $('#greetTitle'), heroHint: $('#heroHint'),
  story: $('#story'), cards: [...document.querySelectorAll('.msg-card')], dots: $('#dots'),
  cake: $('#cake'), cakeWrap: $('.cake-wrap'), cakeStage: $('.cake-stage'), cakeSvg: $('#cakeSvg'), wishBtn: $('#wishBtn'), wishText: $('#wishText'), cakeHint: $('#cakeHint'),
  finale: $('#finale'), finaleTitle: $('#finaleTitle'), finaleLines: [...document.querySelectorAll('.finale .fade-line')], replayBtn: $('#replayBtn'),
  sound: $('#sound'), curtain: $('#curtain'), floaters: $('#floaters'), notice: $('#notice'), gl: $('#gl'), fx: $('#fx'),
};

/** Animated scene state – tweened by the timeline, consumed by Stage.render() every frame. */
const S0 = { alpha: 0, progress: 0, reveal: 0, camK: 1.2, rotY: 0.6, rotX: -0.14, L: 0, glow: 0.18, gold: 0, pull: 0, boost: 1, flash: 0, dustA: 0, photoOn: true };
const S = { ...S0 };

let stage = null, fx = null, quality = null;
let scrollY = 0, storyIdx = -2, wished = false, finaleDone = false, floatersOn = false, floatAcc = 0;
const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

/* ---------- layout glue (keeps the greeting text under the photograph) ---------- */
function applyLayout() {
  const w = innerWidth, h = innerHeight, L = computeLayout(w, h);
  document.documentElement.style.setProperty('--greet-top', `${Math.round(L.greet.cy + L.greet.size / 2 + (w < 640 ? 18 : 26))}px`);
  if (!el.fallback.hidden) {
    el.fallback.style.width = el.fallback.style.height = `${L.greet.size}px`;
    el.fallback.style.top = `${L.greet.cy - L.greet.size / 2}px`;
  }
}

/** Pre-split the texts that appear later so their raw copy is never visible before its moment. */
function prepText() {
  splitLetters(el.greetTitle, 68, 1000);
  splitLetters(el.wishText, 42, 0);
  splitLetters(el.finaleTitle, 55, 0);
}

const lockScroll = () => { el.body.classList.add('locked'); window.scrollTo(0, 0); };
const unlockScroll = () => el.body.classList.remove('locked');

/* ---------- floating hearts & stars ---------- */
function spawnFloater() {
  if (el.floaters.childElementCount > 16) return;
  const f = document.createElement('span');
  f.className = 'floater';
  f.textContent = pick(['♥', '✦', '✧', '♡', '✦', '★']);
  f.style.left = `${rand(2, 98)}%`;
  f.style.fontSize = `${rand(10, 22)}px`;
  f.style.color = pick(CSS_COLORS.slice(0, 3));
  f.style.setProperty('--d', `${rand(10, 17)}s`);
  f.style.setProperty('--dx', `${rand(-50, 50)}px`);
  f.addEventListener('animationend', () => f.remove());
  el.floaters.append(f);
}

/* ---------- scene 1: opening ---------- */
const beginIntro = guard(async () => {
  tween(S, { dustA: 1 }, CONFIG.timing.dustIn, ease.inOutSine);
  const ms = splitLetters(el.introText, 62, 600);
  el.introText.classList.add('play');
  await wait(ms / 1000, true);
  el.openBtn.disabled = false;
  el.openBtn.classList.add('show');
});

/* ---------- scenes 2 + 3: reconstruction → greeting ---------- */
const startExperience = guard(async () => {
  const T = CONFIG.timing;
  el.openBtn.disabled = true;
  el.intro.classList.add('leaving');
  el.body.classList.add('cinema');

  // background particles get pulled into motion
  tween(S, { pull: 1, boost: 7, glow: 0.4 }, 1.8, ease.inOutSine).then(() => tween(S, { pull: 0, boost: 1.6 }, 3.4, ease.inOutSine)).catch(quiet);
  await wait(1.0);

  if (!stage) { await fallbackReveal(); return; }

  // Phase 1 – scattered particles emerge, photograph still hidden
  await tween(S, { alpha: 1 }, T.scatterIn, ease.inOutSine);
  await wait(T.hold);

  // Phases 2 + 3 – particles fly in from every direction and rebuild the photograph from its pixels
  const glowUp = wait(T.assemble * 0.5).then(() => tween(S, { glow: 0.85 }, T.assemble * 0.5, ease.inOutSine));
  await Promise.all([
    tween(S, { progress: 1 }, T.assemble, ease.linear),
    tween(S, { camK: 1.0, rotY: 0, rotX: 0 }, T.assemble, ease.inOutSine),
    glowUp,
  ]);

  // Phase 4 – the photograph resolves sharp inside a glowing frame, camera pushes in
  await Promise.all([
    tween(S, { reveal: 1 }, T.reveal, ease.inOutCubic),
    tween(S, { camK: 0.92 }, T.reveal + 0.7, ease.inOutSine),
  ]);
  await wait(T.pause);
  await greet();
});

async function fallbackReveal() {
  el.fallback.src = CONFIG.photo; el.fallback.hidden = false; applyLayout();
  await wait(0.1);
  el.fallback.classList.add('in');
  S.L = 1;
  await wait(2.6);
  await greet();
}

async function greet() {
  el.body.classList.remove('cinema');
  el.greeting.classList.add('show');
  const ms = splitLetters(el.greetTitle, 68, 1000);
  el.greetTitle.classList.add('play');
  floatersOn = !reduced();
  fx.rain(70, 6);
  await Promise.all([
    tween(S, { L: 1, camK: 1.0, glow: 0.6 }, CONFIG.timing.toGreeting, ease.inOutCubic),
    wait(ms / 1000, true),
  ]);
  unlockScroll();
  el.heroHint.classList.add('show');
}

/* ---------- scene 4: story cards (scroll-driven) ---------- */
function buildDots() {
  el.dots.innerHTML = el.cards.map(() => '<i></i>').join('');
}
function updateStory() {
  const r = el.story.getBoundingClientRect(), vh = innerHeight, N = el.cards.length;
  let idx;
  if (r.top > vh * 0.35) idx = -1;
  else if (r.bottom < vh * 0.7) idx = N;
  else idx = Math.min(N - 1, Math.max(0, Math.floor(clamp(-r.top / (r.height - vh)) * N)));
  if (idx === storyIdx) return;
  storyIdx = idx;
  el.cards.forEach((c, i) => { c.classList.toggle('active', i === idx); c.classList.toggle('past', i < idx); });
  [...el.dots.children].forEach((d, i) => d.classList.toggle('on', i === idx));
  if (idx > 0 && idx < N) el.heroHint.classList.remove('show');
}

/* ---------- scene 5: cake ---------- */
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function buildCake() {
  const rnd = mulberry32(11);
  const tiers = [
    { id: 'deco1', cx: 200, top: 255, bot: 330, rx: 130, ry: 26, pearls: 15, pr: 3.6, stars: 5, star: '#fff0cf' },
    { id: 'deco2', cx: 200, top: 190, bot: 255, rx: 96,  ry: 19, pearls: 11, pr: 3.1, stars: 4, star: '#fff4dc' },
    { id: 'deco3', cx: 200, top: 135, bot: 190, rx: 64,  ry: 13, pearls: 8,  pr: 2.7, stars: 3, star: '#a8874a' },
  ];
  for (const t of tiers) {
    let s = `<path d="M${t.cx - t.rx} ${t.top}A${t.rx} ${t.ry} 0 0 0 ${t.cx + t.rx} ${t.top}V${t.top + 7}A${t.rx} ${t.ry} 0 0 1 ${t.cx - t.rx} ${t.top + 7}Z" fill="#fbe3ee"/>`;
    const n = Math.round(t.rx / 13);
    for (let k = 0; k < n; k++) {
      const x = t.cx - t.rx * 0.9 + (k + 0.5) * (t.rx * 1.8 / n) + (rnd() - 0.5) * 4;
      const w = 6.5 + rnd() * 4, len = 9 + rnd() * (t.ry > 20 ? 24 : 17);
      const y0 = t.top + t.ry * Math.sqrt(Math.max(0, 1 - ((x - t.cx) / t.rx) ** 2)) - 1;
      s += `<rect x="${(x - w / 2).toFixed(1)}" y="${y0.toFixed(1)}" width="${w.toFixed(1)}" height="${(len + 4).toFixed(1)}" rx="${(w / 2).toFixed(1)}" fill="#fbe3ee"/>`;
    }
    for (let k = 0; k < t.stars; k++) {
      const dx = (k - (t.stars - 1) / 2) * (t.rx * 1.45 / t.stars);
      const x = t.cx + dx, y = t.top + (t.bot - t.top) * 0.62 + t.ry * 0.45 * Math.sqrt(1 - (dx / t.rx) ** 2);
      const sc = 0.8 + rnd() * 0.5;
      s += `<path transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${sc.toFixed(2)})" d="M0 -5L1.3 -1.3L5 0L1.3 1.3L0 5L-1.3 1.3L-5 0L-1.3 -1.3Z" fill="${t.star}" opacity=".9"/>`;
    }
    for (let k = 0; k < t.pearls; k++) {
      const th = Math.PI * (0.1 + 0.8 * (k / (t.pearls - 1)));
      const x = t.cx + (t.rx - 2) * Math.cos(th), y = t.bot + (t.ry - 1) * Math.sin(th) - 5;
      s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${t.pr}" fill="url(#gPearl)"/>`;
    }
    $('#' + t.id).innerHTML = s;
  }
  $('#candles').innerHTML = [172, 200, 228].map((x, i) => {
    const fd = (i * 0.35).toFixed(2);
    return `<g class="candle">
      <circle class="glow" style="--fd:${fd}s" cx="${x}" cy="80" r="32" fill="url(#gGlow)"/>
      <ellipse cx="${x}" cy="138" rx="4.8" ry="1.8" fill="#c995ad"/>
      <rect x="${x - 4.5}" y="98" width="9" height="40" rx="2" fill="url(#gCandle)"/>
      <path d="M${x - 4.5} 112l9-4M${x - 4.5} 124l9-4M${x - 4.5} 136l9-4" stroke="#e9d2a0" stroke-width="1.5" opacity=".85" fill="none"/>
      <ellipse cx="${x}" cy="98" rx="4.5" ry="1.6" fill="#fff"/>
      <path d="M${x} 92V98" stroke="#463636" stroke-width="1.6" stroke-linecap="round"/>
      <g class="flame" style="--fd:${fd}s">
        <path d="M${x} 56C${x + 3} 68 ${x + 9} 76 ${x + 8} 86C${x + 7} 94 ${x - 7} 94 ${x - 8} 86C${x - 9} 76 ${x - 3} 68 ${x} 56Z" fill="url(#gFlame)"/>
        <ellipse cx="${x}" cy="86" rx="3" ry="5.5" fill="#fffdf2" opacity=".92"/>
      </g></g>`;
  }).join('');
}

function flamesCenter() {
  const fl = [...el.cakeSvg.querySelectorAll('.flame')].map((f) => f.getBoundingClientRect());
  return { x: fl.reduce((a, r) => a + r.left + r.width / 2, 0) / fl.length, y: fl.reduce((a, r) => a + r.top + r.height * 0.55, 0) / fl.length };
}

const makeWish = guard(async () => {
  if (wished) return;
  wished = true;
  el.wishBtn.disabled = true; el.wishBtn.classList.add('done'); el.wishBtn.textContent = 'Wish made ✨';
  el.cakeSvg.classList.add('wished'); el.cakeStage.classList.add('wished');

  const c = flamesCenter(), big = innerWidth > 700;
  fx.burst(c.x, c.y, big ? 150 : 95);
  tween(S, { flash: 1, pull: 1, boost: 6 }, 0.35, ease.outCubic).then(() => tween(S, { flash: 0, pull: 0, boost: 1.3 }, 2.6, ease.inOutSine)).catch(quiet);
  wait(0.32).then(() => { const c2 = flamesCenter(); fx.burst(c2.x, c2.y - 10, big ? 80 : 50); }).catch(quiet);

  await wait(0.9);
  const ms = splitLetters(el.wishText, 42, 0);
  el.wishText.classList.add('play');
  await wait(ms / 1000, true);
  el.cakeHint.classList.add('show');
});

/* ---------- scene 6: finale ---------- */
const playFinale = guard(async () => {
  if (finaleDone) return;
  finaleDone = true;
  tween(S, { gold: 1, glow: 0.7 }, 3, ease.inOutSine);
  const ms = splitLetters(el.finaleTitle, 55, 0);
  el.finaleTitle.classList.add('play');
  const w = innerWidth, h = innerHeight;
  fx.cannon(0, h * 0.95, -62, 38, w > 700 ? 90 : 55, 1);
  fx.cannon(w, h * 0.95, -118, 38, w > 700 ? 90 : 55, 1);
  fx.rain(w > 700 ? 160 : 90, 9);
  floatersOn = !reduced();
  await wait(ms / 1000 * 0.7, true);
  el.finaleLines.forEach((l, i) => wait(i * 1.2, true).then(() => l.classList.add('in')).catch(quiet));
  await wait(2 + 1.2 * 3, true);
  fx.cannon(w * 0.5, h, -90, 70, w > 700 ? 80 : 50, 1.1);
});

/* ---------- replay ---------- */
const replay = guard(async () => {
  el.replayBtn.disabled = true;
  el.curtain.classList.add('on');
  await wait(0.8, true);
  cancelAll();
  Object.assign(S, S0);
  lockScroll();
  fx.clear();
  el.floaters.innerHTML = ''; floatersOn = false;
  el.body.classList.remove('cinema');
  el.intro.classList.remove('leaving');
  el.openBtn.classList.remove('show'); el.openBtn.disabled = true;
  el.greeting.classList.remove('show'); el.greetTitle.classList.remove('play');
  el.heroHint.classList.remove('show');
  el.fallback.classList.remove('in'); el.fallback.hidden = true;
  storyIdx = -2; el.cards.forEach((c) => c.classList.remove('active', 'past'));
  wished = false; finaleDone = false;
  el.cakeSvg.classList.remove('wished'); el.cakeStage.classList.remove('wished'); el.cakeWrap.classList.remove('in');
  el.wishBtn.disabled = false; el.wishBtn.classList.remove('done'); el.wishBtn.textContent = 'Make a Wish ✨';
  el.cakeHint.classList.remove('show');
  el.finaleLines.forEach((l) => l.classList.remove('in'));
  prepText();
  el.replayBtn.disabled = false;
  await wait(0.15, true);
  el.curtain.classList.remove('on');
  beginIntro();
});

/* ---------- optional music (only if the file exists) ---------- */
async function initAudio() {
  try { const r = await fetch(CONFIG.music, { method: 'HEAD' }); if (!r.ok) return; } catch { return; }
  const audio = new Audio(CONFIG.music);
  audio.loop = true; audio.preload = 'none'; audio.volume = 0;
  el.sound.hidden = false;
  let raf = 0;
  const fadeTo = (target, sec, done) => {
    cancelAnimationFrame(raf);
    const from = audio.volume, t0 = performance.now();
    const step = (now) => {
      const k = clamp((now - t0) / (sec * 1000));
      audio.volume = lerp(from, target, k);
      if (k < 1) raf = requestAnimationFrame(step); else done?.();
    };
    raf = requestAnimationFrame(step);
  };
  el.sound.addEventListener('click', async () => {
    const on = el.sound.getAttribute('aria-pressed') !== 'true';
    el.sound.setAttribute('aria-pressed', String(on));
    el.sound.setAttribute('aria-label', on ? 'Turn music off' : 'Turn music on');
    if (on) { try { await audio.play(); fadeTo(CONFIG.musicVolume, 2.5); } catch { el.sound.setAttribute('aria-pressed', 'false'); } }
    else fadeTo(0, 0.8, () => audio.pause());
  });
}

/* ============================== 8. BOOT ============================== */

let last = performance.now(), slowAcc = 0, slowN = 0, dprDrops = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const raw = Math.min(0.25, (now - last) / 1000); last = now;
  const dt = Math.min(0.05, raw);

  scrollY = window.scrollY || 0;
  stepTweens(dt);

  pointer.x = lerp(pointer.x, pointer.tx, 0.04); pointer.y = lerp(pointer.y, pointer.ty, 0.04);
  if (floatersOn) { floatAcc += dt; if (floatAcc > 0.9) { floatAcc = 0; spawnFloater(); } }
  updateStory();

  if (stage) {
    stage.render(dt, S, scrollY, reduced() ? { x: 0, y: 0 } : pointer);
    // adaptive resolution: if the device struggles, quietly lower the pixel ratio (max twice)
    if (document.visibilityState === 'visible' && dprDrops < 2) {
      slowAcc += raw; slowN++;
      if (slowN >= 90) {
        if (slowAcc / slowN > 0.032) { stage.dprScale *= 0.78; stage.resize(innerWidth, innerHeight); dprDrops++; }
        slowAcc = 0; slowN = 0;
      }
    }
  }
  fx.update(dt);
}

let resizeT = 0;
function onResize() {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => { stage?.resize(innerWidth, innerHeight); fx.resize(innerWidth, innerHeight); applyLayout(); }, 120);
}

async function boot() {
  quality = detectQuality();
  fx = new FX(el.fx, quality.dust > 600 ? 650 : 380);
  buildDots(); buildCake(); applyLayout(); prepText();

  let img = null;
  try { img = await loadImage(CONFIG.photo); }
  catch (e) { el.notice.hidden = false; el.notice.textContent = `Couldn't load the photograph (${CONFIG.photo}). Check that the file exists.`; }

  if (img) {
    try { stage = new Stage(el.gl, img, quality); }
    catch (e) { console.warn('WebGL unavailable – using the simple fallback.', e); stage = null; }
  }
  if (!stage) { el.gl.style.display = 'none'; document.documentElement.style.background = 'radial-gradient(ellipse at 50% 40%, #21152D, #100D19 70%)'; }

  // events
  addEventListener('resize', onResize, { passive: true });
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { pointer.tx = (e.clientX / innerWidth - 0.5) * 2; pointer.ty = (e.clientY / innerHeight - 0.5) * 2; } }, { passive: true });
  addEventListener('pagehide', () => stage?.dispose());
  el.gl.addEventListener('webglcontextlost', (e) => { e.preventDefault(); stage = null; el.gl.style.display = 'none'; });
  el.openBtn.addEventListener('click', startExperience);
  el.wishBtn.addEventListener('click', makeWish);
  el.replayBtn.addEventListener('click', replay);

  new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) el.cakeWrap.classList.add('in'); }), { threshold: 0.2 }).observe(el.cake);
  new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) playFinale(); }), { threshold: 0.55 }).observe(el.finale);

  initAudio();
  requestAnimationFrame((t) => { last = t; frame(t); });
  try { await document.fonts.ready; } catch { /* ignore */ }
  beginIntro();
}

boot();
