// Salvage Hour: a browser battle royale. Three.js r187 (WebGL2).
// Textures are generated in code unless scanned ones are in ./assets; characters are Quaternius' CC0 Universal Animation Library mannequin.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const $ = id => document.getElementById(id);
const V3 = THREE.Vector3;
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hash2 = (a, b, s = 0) => { const h = Math.sin(a * 127.1 + b * 311.7 + s * 74.7) * 43758.5453; return h - Math.floor(h); };
const isTouch = matchMedia('(pointer: coarse)').matches;
const nextFrame = () => new Promise(r => requestAnimationFrame(r));

// ---------- saved progress ----------
const store = {
  get() { try { return JSON.parse(localStorage.getItem('salvage-hour') || '{}'); } catch { return {}; } },
  set(v) { try { localStorage.setItem('salvage-hour', JSON.stringify(v)); } catch {} },
};
let save = Object.assign({ stash: 0, best: 0 }, window.claude?.hot?.data, store.get());
window.claude?.hot?.snapshot?.(() => save);

// ---------- settings (saved in this browser) ----------
const DEFAULT_KEYS = { forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space', sprint: 'ShiftLeft', use: 'KeyE', reload: 'KeyR', map: 'KeyM', fire: 'KeyF', view: 'KeyV', crouch: 'KeyC' };
const DEFAULT_CFG = { sens: 1, tsens: 1, invertY: false, fov: 72, master: 0.8, music: 0.35, sfxv: 0.9, hudScale: 1, quality: null, view: 'third', fpsCap: 0, mode: 'solo' };
const DEFAULT_PAD = { fire: 7, ads: 6, jump: 0, use: 2, reload: 3, crouch: 1, next: 5, prev: 4, sprint: 10, view: 11, map: 8, pause: 9 };
const DEFAULT_SKIN = { suit: '#4a5236', trim: '#2b2622', visor: '#c99a72', gun: '#1a1816' };
function loadCfg() { let c = {}; try { c = JSON.parse(localStorage.getItem('salvage-hour-settings') || '{}'); } catch {} return { ...DEFAULT_CFG, ...c, keys: { ...DEFAULT_KEYS, ...c.keys }, pad: { ...DEFAULT_PAD, ...c.pad }, skin: { ...DEFAULT_SKIN, ...c.skin } }; }
function cfgSave() { try { localStorage.setItem('salvage-hour-settings', JSON.stringify(cfg)); } catch {} }
let cfg = loadCfg();

// ---------- renderer ----------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.6;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
$('view').appendChild(renderer.domElement);
const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.12, 1500); // a near plane this far out keeps distant walls from z-fighting
scene.add(camera);

// ---------- seeded noise + procedural PBR textures ----------
function rng(seed) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function makeNoise(seed) {
  const r = rng(seed), p = new Float32Array(65536);
  for (let i = 0; i < p.length; i++) p[i] = r();
  return (x, y, px, py) => { // tiling value noise, period px by py
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const x0 = ((xi % px) + px) % px, y0 = ((yi % py) + py) % py, x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
    const a = p[(y0 & 255) * 256 + (x0 & 255)], b = p[(y0 & 255) * 256 + (x1 & 255)], c = p[(y1 & 255) * 256 + (x0 & 255)], d = p[(y1 & 255) * 256 + (x1 & 255)];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}
// fbm over u,v in [0,1), tiling; px,py are the base cell counts
function fbm(n, u, v, oct, px, py = px) {
  let s = 0, a = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) { s += a * n(u * px * f, v * py * f, px * f, py * f); norm += a; a *= 0.5; f *= 2; }
  return s / norm;
}
const N1 = makeNoise(11), N2 = makeNoise(23), N3 = makeNoise(37);

// fn(u,v) returns [height, r, g, b, roughness, metalness, (emissive r, g, b)]; builds albedo, normal, AO/rough/metal and emissive maps
function pbrTextures(size, fn, normalStrength = 2, emissive = false) {
  const n = size * size, H = new Float32Array(n);
  const alb = new ImageData(size, size), orm = new ImageData(size, size), nor = new ImageData(size, size), em = emissive ? new ImageData(size, size) : null;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, s = fn(x / size, y / size), j = i * 4;
    H[i] = s[0];
    alb.data[j] = clamp(s[1], 0, 1) * 255; alb.data[j + 1] = clamp(s[2], 0, 1) * 255; alb.data[j + 2] = clamp(s[3], 0, 1) * 255; alb.data[j + 3] = 255;
    orm.data[j + 1] = clamp(s[4], 0.02, 1) * 255; orm.data[j + 2] = clamp(s[5], 0, 1) * 255; orm.data[j + 3] = 255;
    if (em) { em.data[j] = (s[6] || 0) * 255; em.data[j + 1] = (s[7] || 0) * 255; em.data[j + 2] = (s[8] || 0) * 255; em.data[j + 3] = 255; }
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, j = i * 4;
    const l = H[y * size + (x - 1 + size) % size], r = H[y * size + (x + 1) % size];
    const t = H[((y - 1 + size) % size) * size + x], b = H[((y + 1) % size) * size + x];
    const k = normalStrength * size / 256;
    let nx = -(r - l) * k, ny = (b - t) * k, nz = 1; const len = Math.hypot(nx, ny, nz);
    nx /= len; ny /= len; nz /= len;
    nor.data[j] = (nx * 0.5 + 0.5) * 255; nor.data[j + 1] = (ny * 0.5 + 0.5) * 255; nor.data[j + 2] = (nz * 0.5 + 0.5) * 255; nor.data[j + 3] = 255;
    // cavity AO: crevices lower than their neighbours get darker
    orm.data[j] = clamp(1 - Math.max(0, (l + r + t + b) / 4 - H[i]) * 6, 0.35, 1) * 255;
  }
  const tex = (img, srgb) => {
    const c = document.createElement('canvas'); c.width = c.height = size; c.getContext('2d').putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = maxAniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return { map: tex(alb, true), normalMap: tex(nor), orm: tex(orm), em: em && tex(em, true) };
}
function pbrMaterial(t, extra = {}) {
  const m = new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, aoMap: t.orm, roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1, ...extra });
  if (t.em) { m.emissiveMap = t.em; m.emissive.set(0xffffff); m.emissiveIntensity = 2.2; }
  return m;
}

const concreteFn = (u, v) => {
  const big = fbm(N1, u, v, 5, 4), fine = fbm(N2, u, v, 3, 48);
  const streak = fbm(N3, u, v, 4, 24, 2); // vertical rain streaks
  const pv = v % 0.5, seam = Math.min(pv, 0.5 - pv) < 0.005 || Math.min(u, 1 - u) < 0.004 ? 1 : 0;
  const tie = (Math.hypot((u * 4 % 1) - 0.5, (v * 4 % 1) - 0.5) < 0.035) ? 1 : 0; // formwork tie holes
  const stain = smooth(0.5, 0.85, streak) * (0.3 + 0.7 * v) * smooth(0.35, 0.65, big);
  let c = 0.5 + 0.16 * (big - 0.5) - 0.1 * (fine - 0.5);
  c *= 1 - 0.3 * stain;
  const h = 0.45 * big + 0.25 * fine - seam * 0.5 - tie * 0.4;
  return [h, c * 1.02, c * 0.99, c * 0.94, 0.8 + 0.15 * fine - 0.25 * stain, 0];
};
const yardFloorFn = (u, v) => { // wet asphalt with puddles
  const a = fbm(N1, u, v, 5, 6), f = fbm(N2, u, v, 3, 64), pud = fbm(N3, u, v, 5, 3);
  const wet = smooth(0.64, 0.68, pud), damp = smooth(0.55, 0.66, pud);
  const dirt = smooth(0.45, 0.7, a);
  let r = 0.2 + 0.08 * f, g = 0.19 + 0.07 * f, b = 0.18 + 0.06 * f;
  r += dirt * 0.12; g += dirt * 0.08; b += dirt * 0.03;
  const dk = 1 - 0.45 * damp;
  const h = (0.5 * a + 0.25 * f) * (1 - wet) + 0.2 * wet;
  const rough = lerp(0.92 - 0.2 * f, 0.03, wet) - 0.25 * damp * (1 - wet);
  return [h, r * dk, g * dk, b * dk, rough, 0];
};
const terrainFn = (u, v) => { // dry grass with dirt patches
  const a = fbm(N1, u, v, 5, 4), f = fbm(N2, u, v, 4, 96), blades = fbm(N3, u, v, 2, 256);
  const dirt = smooth(0.55, 0.68, a);
  const gr = 0.7 + 0.6 * blades;
  let r = lerp(0.2 * gr, 0.33, dirt), g = lerp(0.25 * gr, 0.26, dirt), b = lerp(0.08 * gr, 0.17, dirt);
  r *= 0.85 + 0.3 * f; g *= 0.85 + 0.3 * f; b *= 0.85 + 0.3 * f;
  return [0.4 * f + 0.3 * blades * (1 - dirt) + 0.2 * a, r, g, b, 0.95, 0];
};
const roadFn = (u, v) => { // tile is 9 m square: lane line along u at v=.5, edge lines at the sides
  const f = fbm(N2, u, v, 3, 96), a = fbm(N1, u, v, 4, 4), crack = Math.abs(fbm(N3, u, v, 4, 6) - 0.5) < 0.008;
  let c = 0.11 + 0.06 * f + 0.03 * a;
  let r = c, g = c, b = c * 1.03, rough = 0.85 - 0.15 * f, h = 0.5 * f;
  const dash = Math.abs(v - 0.5) < 0.012 && (u * 2) % 1 < 0.5, edge = Math.abs(v - 0.07) < 0.008 || Math.abs(v - 0.93) < 0.008;
  const wear = 0.6 + 0.4 * smooth(0.3, 0.6, a);
  if (dash) { r = lerp(r, 0.75, wear); g = lerp(g, 0.58, wear); b = lerp(b, 0.15, wear); rough = 0.6; h += 0.1; }
  if (edge) { r = g = b = lerp(c, 0.75, wear); rough = 0.6; h += 0.1; }
  if (crack) { r *= 0.5; g *= 0.5; b *= 0.5; h -= 0.3; }
  return [h, r, g, b, rough, 0];
};
const pavementFn = (u, v) => { // 1 m slabs on a 4 m tile
  const sx = Math.floor(u * 4), sy = Math.floor(v * 4), fx = u * 4 % 1, fy = v * 4 % 1;
  const seam = fx < 0.02 || fy < 0.02;
  const tone = 0.52 + 0.08 * hash2(sx, sy) + 0.06 * (fbm(N2, u, v, 3, 48) - 0.5);
  const stain = smooth(0.55, 0.8, fbm(N1, u, v, 4, 2)) * 0.25;
  const c = seam ? 0.3 : tone * (1 - stain);
  return [seam ? 0 : 0.6 + 0.1 * hash2(sx, sy, 3), c, c * 0.98, c * 0.95, seam ? 0.95 : 0.75, 0];
};
const roofFn = (u, v) => { // tar and gravel
  const f = fbm(N2, u, v, 2, 192), a = fbm(N1, u, v, 4, 4);
  const c = 0.16 + 0.12 * f + 0.05 * a;
  return [f * 0.8, c, c * 0.97, c * 0.92, 0.95, 0];
};
const facadeFn = (style, seed) => { // 12 m tile: 4 window bays by 4 floors of 3 m
  const wall = { brick: [0.4, 0.19, 0.13], plaster: [0.66, 0.58, 0.47], panel: [0.47, 0.47, 0.45], glass: [0.16, 0.17, 0.18] }[style];
  const glassy = style === 'glass';
  return (u, v) => {
    const bx = u * 4, by = v * 4, bi = Math.floor(bx), fi = Math.floor(by), fx = bx - bi, fy = by - fi;
    const fine = fbm(N2, u, v, 3, 64), big = fbm(N1, u, v, 4, 4);
    const wx0 = glassy ? 0.03 : 0.22, wx1 = 1 - wx0, wy0 = glassy ? 0.05 : 0.24, wy1 = glassy ? 0.93 : 0.78;
    const inWin = glassy && fx > wx0 && fx < wx1 && fy > wy0 && fy < wy1;
    if (inWin) {
      if (glassy && Math.abs(fx - 0.5) < 0.008) return [0.5, 0.14, 0.14, 0.15, 0.35, 0.9]; // mullion
      const lit = hash2(bi, fi, seed) < 0.26, blind = hash2(bi, fi, seed + 9) < 0.4 && fy < wy0 + (wy1 - wy0) * 0.45;
      if (lit) { const k = 0.6 + 0.4 * hash2(fi, bi, seed + 3); return [0.1, 0.5, 0.42, 0.3, 0.3, 0, k, k * 0.72, k * 0.42]; }
      if (blind) return [0.15, 0.42, 0.4, 0.36, 0.7, 0];
      const g = 0.03 + 0.02 * fine;
      return [0.1, g, g * 1.1, g * 1.3, 0.04, 0];
    }
    if (glassy && fx > wx0 - 0.03 && fx < wx1 + 0.03 && fy > wy0 - 0.03 && fy < wy1 + 0.06) return [0.75, 0.13, 0.13, 0.14, 0.4, 0.7]; // frame and sill
    let [r, g, b] = wall, h = 0.6, rough = 0.85;
    if (style === 'brick') {
      const rowf = v * 12 * 14, row = Math.floor(rowf), bu = u * 12 * 4.3 + (row % 2) * 0.5;
      if (rowf % 1 < 0.14 || bu % 1 < 0.05) { r = g = b = 0.5; h = 0.45; rough = 0.95; }
      else { const t = 0.8 + 0.35 * hash2(row, Math.floor(bu)); r *= t; g *= t; b *= t; }
    } else if (style === 'panel' && (fx < 0.008 || fy < 0.008)) { r *= 0.5; g *= 0.5; b *= 0.5; h = 0.35; }
    else if (style === 'plaster') { h = 0.5 + 0.2 * fine; }
    const grime = (0.82 + 0.25 * big) * (1 - 0.25 * smooth(0.5, 0.9, fbm(N3, u, v, 4, 24, 2)) * fy);
    return [h + 0.1 * fine, r * grime, g * grime, b * grime, rough, glassy ? 0.3 : 0];
  };
};
const metalFn = (col, rustAmt, ribs) => (u, v) => {
  const rib = ribs ? clamp(Math.sin(u * Math.PI * 2 * ribs) * 1.8, -1, 1) * 0.5 + 0.5 : 0.5;
  const rn = fbm(N1, u, v, 5, 4) + 0.35 * v ** 4 * rustAmt; // more rust near the bottom
  const rust = smooth(0.62 - 0.12 * rustAmt, 0.7 - 0.12 * rustAmt, rn) * rustAmt;
  const fine = fbm(N2, u, v, 3, 32);
  const chip = smooth(0.7, 0.73, fbm(N3, u, v, 4, 16)) * (1 - rust);
  const grime = 0.85 + 0.15 * fbm(N3, u, v, 3, 2, 6);
  let r = col[0] * grime, g = col[1] * grime, b = col[2] * grime, rough = 0.5 + 0.2 * fine, metal = 0;
  if (rust > 0) { const rc = 0.6 + 0.4 * fine; r = lerp(r, 0.36 * rc, rust); g = lerp(g, 0.16 * rc, rust); b = lerp(b, 0.07 * rc, rust); rough = lerp(rough, 0.95, rust); }
  if (chip > 0) { r = lerp(r, 0.55, chip); g = lerp(g, 0.55, chip); b = lerp(b, 0.56, chip); rough = lerp(rough, 0.3, chip); metal = chip; }
  return [rib * 0.8 + 0.2 * fine - rust * 0.15 - chip * 0.05, r, g, b, rough, metal];
};

// ---------- world-scale box geometry (texture tiles every `ts` metres) ----------
function boxGeo(w, h, d, ts) {
  const m = Math.min(w, h, d); // props and furniture get bevelled edges that catch the light; big walls stay flat
  const g = Math.max(w, h, d) < 8 && m > 0.05 ? new RoundedBoxGeometry(w, h, d, 1, Math.min(0.045, m * 0.22)) : new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, per = uv.count / 6;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]]; // px nx py ny pz nz
  for (let f = 0; f < 6; f++) for (let k = 0; k < per; k++) { const i = f * per + k; uv.setXY(i, uv.getX(i) * dims[f][0] / ts, uv.getY(i) * dims[f][1] / ts); }
  return g;
}

// ---------- quality ----------
const Q = {
  high: { pr: Math.min(devicePixelRatio, 1.5), tex: 1024, shadow: 2048, ao: true, bloom: false, aa: true, lamps: 6 },
  medium: { pr: Math.min(devicePixelRatio, 1.25), tex: 512, shadow: 2048, ao: false, bloom: false, aa: true, lamps: 4 },
  low: { pr: 1, tex: 512, shadow: 1024, ao: false, bloom: false, aa: false, lamps: 2 },
};
let qName = cfg.quality || (isTouch ? 'low' : 'high');

// ---------- sky, sun, environment ----------
const sky = new Sky();
sky.scale.setScalar(1200);
const sunDir = new V3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(80), THREE.MathUtils.degToRad(215));
const su = sky.material.uniforms; if (su.showSunDisc) su.showSunDisc.value = 0.12; // a dim disc: the raw one blinds and blows out bloom
if (su.showSunDisc) su.showSunDisc.value = 0; // the HDR disc overflows bloom into black pixels
if (su.cloudCoverage) { su.cloudCoverage.value = 0.45; su.cloudDensity.value = 0.5; }
scene.add(sky);
scene.fog = new THREE.FogExp2(0x6e5446, 0.0045);
const sun = new THREE.DirectionalLight(0xffb27a, 3.2);
sun.castShadow = true;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 500;
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04; sun.shadow.radius = 3;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0x8fa6c8, 0x3a2a20, 0.35); scene.add(hemi);
// polar angle of the sun, sky settings, sun colour and strength, fog colour and density at ground level, exposure, sky light
const TOD = {
  day: { phi: 42, sky: [1.6, 0.9, 0.0015, 0.55], sun: [0xfff0dc, 4.2], fog: [0x8f9eab, 0.0018], exp: 0.36, env: 0.55, hemi: [0xa9c4e8, 0x4a4234, 0.5], night: 0 },
  sunset: { phi: 78, sky: [4, 2.2, 0.0025, 0.62], sun: [0xff9a66, 2.6], fog: [0x6b4a5e, 0.0032], exp: 0.62, env: 0.4, hemi: [0x9a7fb8, 0x3a2a20, 0.4], night: 0 },
  night: { phi: 55, sky: [0.6, 0.15, 0.001, 0.5], sun: [0xa8bcff, 1.1], fog: [0x1a2232, 0.0024], exp: 1.05, env: 0.38, hemi: [0x5a6e9a, 0x1c1812, 0.75], night: 1 },
};
let tod = TOD.sunset, lastSkyPhi = -1;
let litGlass = null; // lit windows glow at night
function setTimeOfDay(name) {
  tod = TOD[name] || TOD.sunset;
  sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(tod.phi), THREE.MathUtils.degToRad(215));
  const [tu, ra, mc, mg] = tod.sky; su.turbidity.value = tu; su.rayleigh.value = ra; su.mieCoefficient.value = mc; su.mieDirectionalG.value = mg;
  if (litGlass) litGlass.emissiveIntensity = tod.night ? 2.2 : 0.12;
  su.sunPosition.value.copy(sunDir); if (tod.night) su.sunPosition.value.set(sunDir.x, -0.08, sunDir.z); // a dark sky; the light becomes moonlight
  sun.color.set(tod.sun[0]); sun.intensity = tod.sun[1]; scene.fog.color.set(tod.fog[0]);
  hemi.color.set(tod.hemi[0]); hemi.groundColor.set(tod.hemi[1]); hemi.intensity = tod.hemi[2];
  renderer.toneMappingExposure = tod.exp; scene.environmentIntensity = tod.env;
  if (lastSkyPhi !== tod.phi + tod.night) { // rebuild the sky lighting only when it changes
    lastSkyPhi = tod.phi + tod.night;
    const envScene = new THREE.Scene(), sk = new Sky(); sk.scale.setScalar(1200); Object.assign(sk.material.uniforms.sunPosition.value, su.sunPosition.value);
    for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) sk.material.uniforms[k].value = su[k].value;
    if (sk.material.uniforms.showSunDisc) sk.material.uniforms.showSunDisc.value = 0;
    envScene.add(sk); const pm = new THREE.PMREMGenerator(renderer); scene.environment?.dispose(); scene.environment = pm.fromScene(envScene, 0, 0.1, 1500).texture; pm.dispose();
  }
}
setTimeOfDay('day');

// ---------- world building ----------
const boxes = [];           // collision AABBs (Box3)
const statics = new THREE.Group(); scene.add(statics);
const buckets = new Map();  // material -> geometries, merged into one mesh each
let M = {};
const lampSpots = [], lamps = [], ladders = [], navNodes = [], spawnPts = { loot: [], walkers: [], drones: [] };

function addGeo(geo, mat, cast = true) {
  const key = mat.uuid + cast;
  if (!buckets.has(key)) buckets.set(key, { mat, cast, list: [] });
  buckets.get(key).list.push(geo.index ? geo.toNonIndexed() : geo);
}
// ---------- scanned props (Poly Haven, CC0): loaded once, placed as instances ----------
const PROP_IDS = ['Barrel_01', 'wooden_crate_02', 'old_tyre', 'metal_trash_can', 'cardboard_box_01', 'exterior_aircon_unit', 'street_lamp_01', 'concrete_road_barrier_02', 'utility_box_02', 'rock_07', 'rock_09', 'shrub_03', 'covered_car', 'plastic_crate_02'];
const PROPS = {}, propInst = {};
async function loadProps() {
  if (Object.keys(PROPS).length) return;
  const L = new GLTFLoader(), keep = ['position', 'normal', 'uv'];
  await Promise.all(PROP_IDS.map(async id => {
    try {
      const g = await L.loadAsync(`models/props/${id}.glb`); g.scene.updateMatrixWorld(true);
      const byMat = new Map();
      g.scene.traverse(o => { if (!o.isMesh) return; let geo = o.geometry.clone().applyMatrix4(o.matrixWorld); for (const k in geo.attributes) if (!keep.includes(k)) geo.deleteAttribute(k); if (geo.index) geo = geo.toNonIndexed(); if (!byMat.has(o.material)) byMat.set(o.material, []); byMat.get(o.material).push(geo); });
      const box = new THREE.Box3().setFromObject(g.scene), size = box.getSize(new V3());
      PROPS[id] = { parts: [...byMat].map(([mat, list]) => ({ mat, geo: list.length > 1 ? mergeGeometries(list) : list[0] })), box, size };
    } catch (err) { console.warn('prop missing', id, err.message); }
  }));
}
const _q = new THREE.Quaternion(), _s = new V3(), _up = new V3(0, 1, 0);
const DYN_IDS = new Set(['Barrel_01', 'cardboard_box_01', 'plastic_crate_02', 'old_tyre', 'metal_trash_can', 'wooden_crate_02']);
const dynProps = []; // street clutter that Jolt simulates: { id, i (instance index), x, y, z, rot, sc, body }
function prop(id, x, z, y = 0, rot = 0, sc = 1, collide = true) { // returns false when the model isn't available, so callers can fall back
  const P = PROPS[id]; if (!P) return false;
  if (collide && DYN_IDS.has(id)) { dynProps.push({ id, i: (propInst[id] || []).length, x, y, z, rot, sc }); collide = false; } // physics props push around instead of blocking
  (propInst[id] ||= []).push(new THREE.Matrix4().compose(new V3(x, y, z), _q.setFromAxisAngle(_up, rot), _s.setScalar(sc)));
  if (collide) { const sw = Math.abs(Math.sin(rot)) > 0.7, hx = (sw ? P.size.z : P.size.x) * sc / 2, hz = (sw ? P.size.x : P.size.z) * sc / 2; boxes.push(new THREE.Box3(new V3(x - hx, y, z - hz), new V3(x + hx, y + P.size.y * sc, z + hz))); }
  return true;
}
function flushProps(parent = statics) {
  for (const id in propInst) {
    const list = propInst[id];
    PROPS[id].meshes = [];
    for (const { geo, mat } of PROPS[id].parts) { const im = new THREE.InstancedMesh(geo, mat, list.length); list.forEach((m, i) => im.setMatrixAt(i, m)); im.castShadow = true; im.receiveShadow = true; im.userData.shared = true; if (DYN_IDS.has(id)) im.frustumCulled = false; parent.add(im); PROPS[id].meshes.push(im); }
    delete propInst[id];
  }
}
function flushStatics() {
  for (const { mat, cast, list } of buckets.values()) {
    const m = new THREE.Mesh(mergeGeometries(list), mat);
    m.castShadow = cast; m.receiveShadow = true; m.matrixAutoUpdate = false;
    statics.add(m);
  }
  buckets.clear();
}
function addBox(x, z, w, d, h, mat, y0 = 0, ts = 3.5, collide = true) {
  addGeo(boxGeo(w, h, d, ts).translate(x, y0 + h / 2, z), mat);
  if (collide) boxes.push(new THREE.Box3(new V3(x - w / 2, y0, z - d / 2), new V3(x + w / 2, y0 + h, z + d / 2)));
}
function addPlane(x, z, w, d, mat, y, ts, alongZ = false, uvScaleV = 1) {
  const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2);
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / ts, uv.getY(i) * d / ts * uvScaleV);
  if (alongZ) g.rotateY(Math.PI / 2);
  addGeo(g.translate(x, y, z), mat, false);
}

// hollow building with door gaps; doors = [[start,end] gaps] for -z, +z, -x, +x walls
function shell(cx, cz, w, d, h, mat, doors, y0 = 0.15, roof = true) {
  const t = 0.4;
  const side = (x0, z0, len, horiz, gaps) => {
    let cur = 0;
    for (const [g0, g1] of [...gaps, [len, len]]) {
      if (g0 > cur) { const l = g0 - cur, mid = cur + l / 2; horiz ? addBox(x0 + mid, z0, l, t, h, mat, y0, 12) : addBox(x0, z0 + mid, t, l, h, mat, y0, 12); }
      if (g1 < len && g0 < len) addBox(horiz ? x0 + (g0 + g1) / 2 : x0, horiz ? z0 : z0 + (g0 + g1) / 2, horiz ? g1 - g0 : t, horiz ? t : g1 - g0, 0.6, mat, y0 + h - 0.6, 12); // lintel
      cur = g1;
    }
  };
  side(cx - w / 2, cz - d / 2, w, true, doors[0]);
  side(cx - w / 2, cz + d / 2, w, true, doors[1]);
  side(cx - w / 2, cz - d / 2 + t / 2, d - t, false, doors[2]);
  side(cx + w / 2, cz - d / 2 + t / 2, d - t, false, doors[3]);
  if (roof) addBox(cx, cz, w + 0.3, d + 0.3, 0.35, M.roof, y0 + h, 4);
}
function tower(x, z, w, d, h, mat, rand) { // solid building with roof, roof clutter and sometimes a ladder
  addBox(x, z, w, d, h, mat, 0.15, 12);
  if (mat !== M.facades[3]) facadeDetail(x, z, w, d, h, rand);
  const top = 0.15 + h;
  addBox(x, z, w + 0.4, d + 0.4, 0.4, M.roof, top, 4);
  for (let i = 0; i < 1 + rand() * 3; i++) addBox(x + (rand() - 0.5) * (w - 4), z + (rand() - 0.5) * (d - 4), 1.6, 1.2, 1.1, M.gunmetal, top + 0.4, 1);
  if (rand() < 0.75) {
    ladder(x + w / 2, z + (rand() - 0.5) * (d - 3), top + 0.4, 1, 0);
    spawnPts.loot.push({ p: new V3(x - 1, top + 0.4, z), tier: 0.45, crate: true }); // roof stash: better loot, harder to reach
  }
}
// real windows: recessed reflective glass in a frame, a stone sill and lintel, ledges between floors
const plainBox = (w, h, d, x, y, z, m) => addGeo(new THREE.BoxGeometry(w, h, d).translate(x, y, z), m, false);
function facadeDetail(x, z, w, d, h, rand) {
  M.winGlass ||= new THREE.MeshStandardMaterial({ color: 0x1c252c, metalness: 0.85, roughness: 0.07 });
  litGlass = M.litGlass ||= new THREE.MeshStandardMaterial({ color: 0x3a3226, metalness: 0.2, roughness: 0.2, emissive: 0xffc98a, emissiveIntensity: 0.15 });
  M.frame ||= new THREE.MeshStandardMaterial({ color: 0xcfc8ba, roughness: 0.55 });
  M.stone ||= new THREE.MeshStandardMaterial({ color: 0x9a948a, roughness: 0.8 });
  const floors = Math.floor((h - 0.6) / 3);
  for (const [nx, nz, len] of [[0, 1, w], [0, -1, w], [1, 0, d], [-1, 0, d]]) {
    const fx = x + nx * w / 2, fz = z + nz * d / 2, bays = Math.max(1, Math.floor(len / 3)), tx = nz ? 1 : 0, tz = nx ? 1 : 0; // face centre, along-wall axis
    const P = (a, out, y, bw, bh, bd, m) => plainBox(tx ? bw : bd, bh, tx ? bd : bw, fx + tx * a + nx * out, y, fz + tz * a + nz * out, m);
    for (let f = 0; f < floors; f++) {
      const y0 = 0.15 + f * 3;
      if (f > 0) P(0, 0.08, y0, len + 0.16, 0.16, 0.16, M.stone); // floor ledge
      for (let b = 0; b < bays; b++) {
        const a = (b - (bays - 1) / 2) * (len / bays), wy = y0 + 0.9, ww = 1.3, wh = 1.65;
        if (PROPS.exterior_aircon_unit && f > 0 && hash2(x + a, z + f, nx * 7 + nz) < 0.07) prop('exterior_aircon_unit', fx + tx * a + nx * 0.35, fz + tz * a + nz * 0.35, wy - 0.75, Math.atan2(nx, nz), 1, false);
        P(a, 0.02, wy + wh / 2, ww, wh, 0.04, hash2(x + a, z + f, nx + nz * 3) < 0.28 ? M.litGlass : M.winGlass);
        P(a, 0.07, wy + wh / 2, 0.07, wh, 0.14, M.frame); P(a - ww / 2, 0.07, wy + wh / 2, 0.08, wh + 0.08, 0.14, M.frame); P(a + ww / 2, 0.07, wy + wh / 2, 0.08, wh + 0.08, 0.14, M.frame);
        P(a, 0.07, wy + wh, ww + 0.08, 0.08, 0.14, M.frame); P(a, 0.11, wy - 0.05, ww + 0.3, 0.1, 0.22, M.stone); P(a, 0.06, wy + wh + 0.16, ww + 0.36, 0.22, 0.12, M.stone);
      }
    }
  }
}
function ladder(x, z, top, nx, nz) {
  const px = x + nx * 0.25, pz = z + nz * 0.25;
  for (const s of [-0.3, 0.3]) addBox(px + nz * s, pz + nx * s, 0.06, 0.06, top, M.gunmetal, 0, 1, false);
  for (let y = 0.4; y < top; y += 0.4) addBox(px, pz, nz ? 0.6 : 0.05, nx ? 0.6 : 0.05, 0.04, M.gunmetal, y, 1, false);
  ladders.push({ p: new V3(px + nx * 0.4, 0, pz + nz * 0.4), top, n: new V3(nx, 0, nz) });
}
// cars: extruded side profile with a sloped hood, windscreen and boot, bevelled all round
const carGeos = (() => {
  const body = new THREE.Shape(); // side view, x along the car (front = +x), y up
  body.moveTo(-2.2, 0.32); body.lineTo(2.1, 0.32); body.quadraticCurveTo(2.25, 0.34, 2.24, 0.62); body.quadraticCurveTo(2.2, 0.86, 1.95, 0.9);
  body.lineTo(0.9, 0.98); body.lineTo(0.25, 1.42); body.quadraticCurveTo(0, 1.48, -0.6, 1.47); body.lineTo(-1.35, 1.42); body.lineTo(-1.95, 1.0);
  body.quadraticCurveTo(-2.22, 0.95, -2.22, 0.7); body.lineTo(-2.2, 0.32);
  for (const wx of [1.38, -1.38]) { const h = new THREE.Path(); h.absarc(wx, 0.36, 0.43, 0, Math.PI, false); body.holes.push(h); } // wheel arches
  const bodyG = new THREE.ExtrudeGeometry(body, { depth: 1.62, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.07, bevelSegments: 3, curveSegments: 10 }).translate(0, 0, -0.81);
  const win = new THREE.Shape(); // the glasshouse, slightly proud of the body
  win.moveTo(0.82, 1.0); win.lineTo(0.22, 1.39); win.lineTo(-0.58, 1.43); win.lineTo(-1.3, 1.39); win.lineTo(-1.82, 1.02); win.lineTo(0.82, 1.0);
  const glassG = new THREE.ExtrudeGeometry(win, { depth: 1.68, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 2 }).translate(0, 0, -0.84);
  const wheelG = new THREE.CylinderGeometry(0.36, 0.36, 0.24, 20).rotateX(Math.PI / 2);
  const rimG = new THREE.CylinderGeometry(0.22, 0.22, 0.26, 12).rotateX(Math.PI / 2);
  const lightG = new THREE.BoxGeometry(0.06, 0.12, 0.38);
  for (const g of [bodyG, glassG]) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.3, uv.getY(i) * 0.3); }
  return { bodyG, glassG, wheelG, rimG, lightG };
})();
function car(x, z, alongX, colorIdx) {
  if (PROPS.covered_car && hash2(x, z, 7) < 0.35) { prop('covered_car', x, z, 0, alongX ? Math.PI / 2 : 0); return; }
  const [L, W] = alongX ? [4.4, 1.9] : [1.9, 4.4], m = new THREE.Matrix4().makeRotationY(alongX ? 0 : -Math.PI / 2).setPosition(x, 0, z), flip = hash2(x, z, 3) > 0.5;
  if (flip) m.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
  addGeo(carGeos.bodyG.clone().applyMatrix4(m), M.carPaint[colorIdx]);
  addGeo(carGeos.glassG.clone().applyMatrix4(m), M.glass);
  for (const a of [-1.38, 1.38]) for (const b of [-0.8, 0.8]) {
    const t = new THREE.Matrix4().makeTranslation(a, 0.36, b).premultiply(m);
    addGeo(carGeos.wheelG.clone().applyMatrix4(t), M.rubber); addGeo(carGeos.rimG.clone().applyMatrix4(t), M.pole);
  }
  M.headL ||= new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xfff2d8, emissiveIntensity: 1.2, roughness: 0.1 }); M.tailL ||= new THREE.MeshStandardMaterial({ color: 0x400806, emissive: 0xff2010, emissiveIntensity: 0.6, roughness: 0.2 });
  for (const b of [-0.6, 0.6]) { addGeo(carGeos.lightG.clone().applyMatrix4(new THREE.Matrix4().makeTranslation(2.3, 0.72, b).premultiply(m)), M.headL, false); addGeo(carGeos.lightG.clone().applyMatrix4(new THREE.Matrix4().makeTranslation(-2.3, 0.74, b).premultiply(m)), M.tailL, false); }
  boxes.push(new THREE.Box3(new V3(x - L / 2, 0, z - W / 2), new V3(x + L / 2, 1.5, z + W / 2)));
}
function tree(x, z, rand) {
  addGeo(new THREE.CylinderGeometry(0.16, 0.26, 3.4, 8).translate(x, 1.7, z), M.bark);
  for (let i = 0; i < 3; i++) {
    const r = 1.5 + rand() * 0.9, g = new THREE.IcosahedronGeometry(r, 1), p = g.attributes.position;
    for (let k = 0; k < p.count; k++) { const s = 0.8 + 0.35 * hash2(p.getX(k) * 3 + x, p.getY(k) * 3 + z, p.getZ(k)); p.setXYZ(k, p.getX(k) * s, p.getY(k) * s * 0.85, p.getZ(k) * s); }
    g.computeVertexNormals();
    addGeo(g.translate(x + (rand() - 0.5) * 1.6, 3.6 + i * 0.9 + rand() * 0.5, z + (rand() - 0.5) * 1.6), M.leaves);
  }
  boxes.push(new THREE.Box3(new V3(x - 0.25, 0, z - 0.25), new V3(x + 0.25, 3.4, z + 0.25)));
}
function lamp(x, z) {
  if (PROPS.street_lamp_01) { const h = PROPS.street_lamp_01.size.y; prop('street_lamp_01', x, z, 0, Math.PI / 2, 7 / h, false); boxes.push(new THREE.Box3(new V3(x - 0.15, 0, z - 0.15), new V3(x + 0.15, 7, z + 0.15))); lampSpots.push(new V3(x + 0.35, 6.6, z)); return; }
  addGeo(new THREE.CylinderGeometry(0.09, 0.12, 7, 8).translate(x, 3.5, z), M.pole);
  addBox(x + 0.35, z, 0.9, 0.4, 0.18, M.pole, 6.9, 1, false);
  addBox(x + 0.35, z, 0.7, 0.3, 0.05, M.lampBulb, 6.86, 1, false);
  boxes.push(new THREE.Box3(new V3(x - 0.15, 0, z - 0.15), new V3(x + 0.15, 7, z + 0.15)));
  lampSpots.push(new V3(x + 0.35, 6.6, z));
}

// ----- the town: 4x4 blocks on a 52 m street grid -----
const LINES = [-104, -52, 0, 52, 104], RW = 9, BH = (52 - RW) / 2; // block half-size 21.5
const BLOCKS = ['downtown', 'shops', 'park', 'houses', 'gas', 'downtown', 'tower', 'shops', 'houses', 'plaza', 'downtown', 'parking', 'parking', 'shops', 'office', 'houses'];
function buildTown(rand) {
  for (const L of LINES) for (let j = 0; j < 4; j++) {
    const a = LINES[j] + RW / 2, b = LINES[j + 1] - RW / 2, mid = (a + b) / 2;
    addPlane(mid, L, b - a, RW, M.road, 0.03, 9);
    addPlane(L, mid, b - a, RW, M.road, 0.03, 9, true);
  }
  for (const z of LINES) for (const x of LINES) { addPlane(x, z, RW, RW, M.road, 0.035, 9, false, 0.3); navNodes.push(new V3(x, 0, z)); }
  for (const [x, z, len, alongZ] of [[0, -190, 160, true], [0, 190, 160, true], [-190, 0, 160, false], [190, 0, 160, false]]) addPlane(x, z, len, RW, M.road, 0.03, 9, alongZ);
  for (const x of LINES) for (const z of LINES) if (hash2(x, z) < 0.7) lamp(x + 5.5, z + 5.5);

  BLOCKS.forEach((type, i) => {
    const cx = (LINES[i % 4] + LINES[i % 4 + 1]) / 2, cz = (LINES[Math.floor(i / 4)] + LINES[Math.floor(i / 4) + 1]) / 2;
    if (type === 'park') addBox(cx, cz, BH * 2, BH * 2, 0.15, M.terrain, 0, 8, true);
    else addBox(cx, cz, BH * 2, BH * 2, 0.15, M.pavement, 0, 4, true);
    const loot = (dx, dz, tier = 0, crate = false, y = 0.15) => spawnPts.loot.push({ p: new V3(cx + dx, y, cz + dz), tier, crate });
    const facade = () => M.facades[Math.floor(rand() * 3)];
    if (type !== 'houses' && type !== 'park') props(cx, cz, rand, 12);
    if (type === 'downtown' || type === 'tower') {
      for (const [qx, qz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const w = 15 + Math.floor(rand() * 2) * 3, d = 15 + Math.floor(rand() * 2) * 3;
        const h = type === 'tower' && qx === 1 && qz === -1 ? 45 : [9, 12, 15, 18, 24][Math.floor(rand() * 5)];
        tower(cx + qx * 10.5, cz + qz * 10.5, w - 3, d - 3, h, type === 'tower' && qx === 1 ? M.facades[3] : facade(), rand);
      }
      loot(0, 0, 0.1, true); loot(0, 14, 0); loot(-14, 0, 0);
      for (let k = 0; k < 2; k++) addBox(cx + (rand() - 0.5) * 6, cz + 18 - k * 36, 2, 1.2, 1.4, M.containers[3], 0.15, 2); // dumpsters
    } else if (type === 'shops') {
      for (const k of [-1, 0, 1]) {
        const sx = cx + k * 13;
        shell(sx, cz + 6, 12, 14, 6, M.facades[k === 0 ? 1 : 0], [[[4, 8]], [], [], []]);
        for (const r of [-2, 2]) addBox(sx + r, cz + 9, 0.6, 5, 1.8, M.gunmetal, 0.15, 1); // shelves
        addBox(sx + 3.5, cz + 2, 3, 0.8, 1.1, M.crateMat, 0.15, 1); // counter
        loot(k * 13, 9, 0.15, k === 0); loot(k * 13 - 4, 4, 0); loot(k * 13 + 4, 11, 0.05);
        if (k === 1) ladder(sx + 6, cz + 10, 6.5, 1, 0);
      }
      car(cx - 10, cz - 15, true, 0); car(cx + 8, cz - 15, true, 2);
      loot(0, -16, 0);
    } else if (type === 'park') {
      for (let k = 0; k < 9; k++) { const a = k / 9 * Math.PI * 2; tree(cx + Math.cos(a) * 14 + (rand() - 0.5) * 3, cz + Math.sin(a) * 14 + (rand() - 0.5) * 3, rand); }
      addGeo(new THREE.CylinderGeometry(4, 4.3, 0.7, 32).translate(cx, 0.5, cz), M.concrete);
      addGeo(new THREE.CylinderGeometry(3.6, 3.6, 0.1, 32).translate(cx, 0.8, cz), M.water, false);
      addGeo(new THREE.CylinderGeometry(0.4, 0.6, 2.6, 12).translate(cx, 1.5, cz), M.concrete);
      boxes.push(new THREE.Box3(new V3(cx - 3.6, 0, cz - 3.6), new V3(cx + 3.6, 0.85, cz + 3.6)));
      for (const [bx, bz] of [[-7, 0], [7, 0], [0, -7], [0, 7]]) addBox(cx + bx, cz + bz, bx ? 0.6 : 2.2, bx ? 2.2 : 0.6, 0.5, M.crateMat, 0.15, 1);
      loot(6, 6, 0.1); loot(-6, -8, 0); loot(10, -10, 0.2, true); loot(-12, 9, 0);
    } else if (type === 'houses') {
      props(cx, cz, rand, 6);
      for (const [qx, qz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const hx = cx + qx * 10, hz = cz + qz * 10;
        house(hx, hz, 12, 10, 1 + (qx + qz + 2) % 2 + (rand() < 0.3 ? 1 : 0), wallMats[Math.floor(rand() * wallMats.length)], rand, qz < 0 ? 0 : 2, 0.1);
      }
      car(cx, cz - 2, true, 1); loot(0, 2.5, 0);
    } else if (type === 'gas') {
      addBox(cx - 4, cz, 18, 12, 0.5, M.gunmetal, 5.2, 2);
      addBox(cx - 4, cz, 16, 10, 0.05, M.lampBulb, 5.15, 1, false);
      for (const [px, pz] of [[-11, -4], [3, -4], [-11, 4], [3, 4]]) addBox(cx + px, cz + pz, 0.5, 0.5, 5.1, M.concrete, 0.15, 1);
      for (const px of [-8, -4, 0]) { addBox(cx + px, cz, 0.8, 0.6, 1.6, M.containers[0], 0.15, 1); addBox(cx + px, cz + 0.31, 0.4, 0.02, 0.25, M.screen, 1.2, 1, false); }
      shell(cx + 12, cz + 8, 10, 10, 6, M.facades[1], [[], [], [[3, 6]], []]);
      loot(12, 8, 0.2, true); loot(-4, 3, 0); car(cx - 12, cz + 14, true, 3);
    } else if (type === 'plaza') {
      addBox(cx, cz, 2.4, 2.4, 1, M.concrete, 0.15, 2);
      addBox(cx, cz, 1.6, 1.6, 16, M.concrete, 1.15, 4);
      for (let k = 0; k < 4; k++) { // market stalls with fabric roofs
        const a = k * Math.PI / 2 + Math.PI / 4, sx = cx + Math.cos(a) * 11, sz = cz + Math.sin(a) * 11;
        addBox(sx, sz, 3, 1.4, 0.9, M.crateMat, 0.15, 1);
        addBox(sx, sz, 3.6, 2.4, 0.08, M.fabric[k % 2], 2.6, 2, false);
        for (const o of [-1.6, 1.6]) addBox(sx + o, sz, 0.08, 0.08, 2.5, M.pole, 0.15, 1, false);
        loot(sx - cx, sz - cz + 1.6, 0.25);
      }
      loot(0, 3, 0.4, true); // hot zone
      for (let k = 0; k < 6; k++) tree(cx + (k % 2 ? 17 : -17), cz - 15 + k * 6, rand);
    } else if (type === 'parking') {
      for (let k = 0; k < 10; k++) if (rand() < 0.75) car(cx - 14 + (k % 5) * 7, cz + (k < 5 ? -7 : 7), false, Math.floor(rand() * 4));
      shell(cx + 15, cz + 16, 5, 4, 3, M.facades[2], [[[1.5, 3.5]], [], [], []]);
      loot(0, 0, 0.05); loot(-10, 0, 0); loot(15, 16, 0.15, true);
    } else if (type === 'office') { // two floors with stairs
      const w = 24, d = 18, x0 = cx - w / 2, z0 = cz - d / 2;
      shell(cx, cz, w, d, 8, M.facades[2], [[[10, 13]], [[4, 7]], [], []], 0.15, false);
      const sw = 3; // stairwell along the +x wall
      addBox(cx - sw / 2, cz, w - sw - 0.8, d - 0.8, 0.3, M.concrete, 4.1, 4); // upper floor
      addBox(x0 + w - sw / 2 - 0.4, z0 + 3.85, sw, 6.9, 0.3, M.concrete, 4.1, 4);  // landing
      for (let s = 0; s < 12; s++) addBox(x0 + w - sw / 2 - 0.4, z0 + d - 1 - s * 0.85, sw, 0.85, 0.34 * (s + 1), M.concrete, 0.15, 2);
      addBox(cx, cz, w + 0.3, d + 0.3, 0.35, M.roof, 8.15, 4);
      addBox(cx - 6, cz, 0.3, 8, 3.8, M.concrete, 4.4, 4); // partition upstairs
      loot(-8, 0, 0.35, true, 4.4); loot(4, 4, 0.2, false, 4.4); loot(-6, -5, 0.05, true); loot(5, 3, 0);
      ladder(x0, cz + 6, 8.5, -1, 0);
    }
    spawnPts.walkers.push(new V3(cx, 0.15, cz - BH - 1));
  });
  // outskirts: wrecks and containers so the fields aren't empty
  for (let k = 0; k < 14; k++) {
    const a = rand() * Math.PI * 2, r = 135 + rand() * 60, x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (k % 2) car(x, z, rand() < 0.5, Math.floor(rand() * 4)); else addBox(x, z, 6.1, 2.44, 2.6, M.containers[k % 4], 0, 2.6);
    spawnPts.loot.push({ p: new V3(x + 4, 0, z + 4), tier: 0, crate: false });
  }
  for (const L of [-52, 0, 52]) spawnPts.drones.push(new V3(L, 15, -78), new V3(L + 26, 15, 26));
}

// ----- the yard: containers and ruins, walled with two gates -----
function buildYard(ox, oz) {
  addPlane(ox, oz, 140, 140, M.yardFloor, 0.02, 12);
  const W = 70, gate = 14;
  addBox(ox - W / 2 - gate / 4, oz - W, W + 1 - gate / 2, 1, 7, M.concrete); addBox(ox + W / 2 + gate / 4, oz - W, W + 1 - gate / 2, 1, 7, M.concrete);
  addBox(ox, oz + W, W * 2 + 1, 1, 7, M.concrete);
  addBox(ox - W, oz - W / 2 - gate / 4, 1, W - gate / 2, 7, M.concrete); addBox(ox - W, oz + W / 2 + gate / 4, 1, W - gate / 2, 7, M.concrete);
  addBox(ox + W, oz, 1, W * 2, 7, M.concrete);
  const C = [[-40, 40, 0, 1, 0], [-40, 33, 0, 0, 1], [-22, 52, 1, 0, 2], [-12, 30, 0, 1, 3], [6, 46, 1, 1, 0], [14, 46, 1, 0, 2], [40, 55, 0, 0, 1],
    [-55, 15, 1, 1, 2], [-48, -18, 0, 0, 3], [-10, 8, 1, 0, 1], [-4, 8, 1, 1, 0], [18, 0, 0, 0, 3], [18, -6, 0, 1, 2], [45, 5, 1, 0, 0],
    [52, -18, 0, 1, 1], [-12, -45, 0, 0, 2], [8, -40, 1, 1, 3], [30, -48, 0, 0, 0], [-52, -48, 1, 0, 1], [56, 30, 1, 1, 3], [-28, 10, 0, 0, 0], [32, -30, 1, 0, 2]];
  for (const [x, z, rot, stack, col] of C) {
    const [w, d] = rot ? [2.44, 6.1] : [6.1, 2.44];
    addBox(ox + x, oz + z, w, d, 2.6, M.containers[col], 0, 2.6);
    if (stack) addBox(ox + x + (rot ? 0 : 0.3), oz + z + (rot ? 0.3 : 0), w, d, 2.6, M.containers[(col + 1) % 4], 2.6, 2.6);
  }
  shell(ox - 30, oz - 24, 16, 12, 4.5, M.concrete, [[[6, 8.5]], [[10, 12]], [], [[4, 6.5]]], 0, false);
  addBox(ox - 33, oz - 24, 10, 12.3, 0.35, M.concrete, 4.5);
  shell(ox + 30, oz + 24, 14, 14, 4.5, M.concrete, [[[2, 4.5]], [[9, 11.5]], [[6, 8.5]], []], 0, false);
  addBox(ox + 27, oz + 24, 8, 14.3, 0.35, M.concrete, 4.5);
  addBox(ox + 2, oz - 14, 7, 7, 16, M.concrete);
  ladder(ox + 5.5, oz - 14, 16, 1, 0);
  spawnPts.loot.push({ p: new V3(ox + 2, 16, oz - 14), tier: 0.6, crate: true });
  for (const [x, z] of [[-35, 0], [0, 35], [35, -5], [0, -30], [-30, -45], [45, 40]]) lamp(ox + x, oz + z);
  for (let k = 0; k < 14; k++) spawnPts.loot.push({ p: new V3(ox + (hash2(k, 1) - 0.5) * 120, 0, oz + (hash2(k, 2) - 0.5) * 120), tier: 0.15, crate: k % 2 === 0 });
  for (let k = 0; k < 6; k++) spawnPts.drones.push(new V3(ox + (hash2(k, 5) - 0.5) * 100, 3, oz + (hash2(k, 6) - 0.5) * 100));
}

// ----- outposts still to be built out: one landmark each -----
const LOCATIONS = [
  { n: 'Ashford', x: 0, z: 0, built: true },
  { n: 'The Yard', x: 300, z: -260, built: true },
  { n: 'Radio Hill', x: -300, z: -290, built: true },
  { n: 'Saltflats', x: -310, z: 280, built: true },
  { n: 'Dry Dock', x: 300, z: 290, built: true },
  { n: 'Pine Farm', x: -330, z: 0, built: true, small: true },
  { n: 'Fuel Stop', x: 330, z: 10, built: true, small: true },
  { n: 'Millbrook', x: 0, z: -330, built: true, small: true },
  { n: 'Camp Willow', x: 10, z: 330, built: true, small: true },
];
function buildOutposts(rand) {
  const [, , radio, salt, dock] = LOCATIONS;
  addBox(radio.x, radio.z, 1.2, 1.2, 60, M.gunmetal, 0, 4);
  for (const [dx, dz] of [[-6, 0], [6, 0], [0, -6], [0, 6]]) { const g = new THREE.CylinderGeometry(0.04, 0.04, Math.hypot(58, dx + dz), 4); g.translate(0, Math.hypot(58, dx + dz) / 2, 0); g.rotateX(Math.atan2(-dz, 58)); g.rotateZ(Math.atan2(dx, 58)); addGeo(g.translate(radio.x + dx, 0, radio.z + dz), M.pole, false); }
  addBox(radio.x, radio.z, 0.6, 0.6, 0.6, M.redLight, 60, 1, false);
  shell(radio.x + 10, radio.z + 8, 8, 6, 3.5, M.facades[2], [[[3, 5]], [], [], []], 0);
  for (let k = 0; k < 6; k++) addBox(salt.x + (rand() - 0.5) * 50, salt.z + (rand() - 0.5) * 50, 6.1, 2.44, 2.6, M.containers[k % 4], 0, 2.6);
  addBox(dock.x, dock.z, 60, 14, 10, M.containers[1], 0, 2.6);   // beached hull
  addBox(dock.x - 18, dock.z, 12, 10, 7, M.containers[0], 10, 2.6); // bridge
  ladder(dock.x + 10, dock.z + 7, 10, 0, 1);
  village(radio.x + 20, radio.z + 40, rand, 7, 80, 2, 0.15);
  village(salt.x + 10, salt.z - 30, rand, 6, 70, 1, 0.1);
  village(dock.x - 10, dock.z - 45, rand, 6, 70, 2, 0.15);
  for (const k of [-1, 1]) shell(dock.x + k * 22, dock.z + 26, 18, 12, 7, M.containers[2], [[[6, 12]], [], [], []], 0); // warehouses
  for (const l of LOCATIONS.filter(l => l.small)) { village(l.x, l.z, rand, 4, 50, 2, 0.1); for (let k = 0; k < 6; k++) tree(l.x + (rand() - 0.5) * 70, l.z + (rand() - 0.5) * 70, rand); }
  for (const l of [radio, salt, dock]) for (let k = 0; k < 3; k++) spawnPts.loot.push({ p: new V3(l.x + (rand() - 0.5) * 30, 0, l.z + 18 + rand() * 10), tier: 0.2, crate: k === 0 });
  spawnPts.loot.push({ p: new V3(dock.x + 5, 10, dock.z), tier: 0.5, crate: true });
}

// ---------- spatial grid: collision only looks at boxes near you ----------
const GRID = 16, grid = new Map(), EMPTY = []; let gridN = -1;
function rebuildGrid() {
  grid.clear();
  for (const b of boxes) for (let i = Math.floor((b.min.x - 1) / GRID); i <= Math.floor((b.max.x + 1) / GRID); i++) for (let j = Math.floor((b.min.z - 1) / GRID); j <= Math.floor((b.max.z + 1) / GRID); j++) { const k = i * 4096 + j; let c = grid.get(k); if (!c) grid.set(k, c = []); c.push(b); }
  gridN = boxes.length;
}
function boxesNear(x, z) { if (gridN !== boxes.length) rebuildGrid(); return grid.get(Math.floor(x / GRID) * 4096 + Math.floor(z / GRID)) || EMPTY; }

// ---------- enterable houses: real doors, open windows, floors and stairs ----------
const FH = 3.2; // floor height
function house(cx, cz, w, d, floors, mat, rand, rot = 0, lootTier = 0.05) {
  // rot 0: door on -z. Built in local coords then rotated in 90 degree steps
  const R = (x, z) => rot === 0 ? [x, z] : rot === 1 ? [-z, x] : rot === 2 ? [-x, -z] : [z, -x];
  const B = (x, z, bw, bd, h, m, y0, ts = 4, col = true) => { const [X, Z] = R(x, z), sw = rot % 2 ? [bd, bw] : [bw, bd]; addBox(cx + X, cz + Z, sw[0], sw[1], h, m, y0, ts, col); };
  const t = 0.3;
  const wall = (x0, z0, len, horiz, y, opens) => { // opens: [start, end, bottom, top] relative to the wall and floor
    let cur = 0;
    const seg = (a, b, y1, y2) => { if (b - a < 0.05 || y2 - y1 < 0.05) return; const m = (a + b) / 2; horiz ? B(x0 + m, z0, b - a, t, y2 - y1, mat, y + y1) : B(x0, z0 + m, t, b - a, y2 - y1, mat, y + y1); };
    for (const [a, b, lo, hi] of [...opens, [len, len, 0, 0]]) { seg(cur, a, 0, FH); if (b > a) { seg(a, b, 0, lo); seg(a, b, hi, FH); } cur = Math.max(cur, b); }
  };
  const wins = len => { const o = []; for (let s = 1.2; s + 1.2 < len - 0.6; s += 3.2) o.push([s, s + 1.2, 1, 2.1]); return o; };
  for (let f = 0; f < floors; f++) {
    const y = 0.15 + f * FH;
    const front = wins(w).filter(o => f > 0 || Math.abs((o[0] + o[1]) / 2 - w / 2) > 1.6);
    if (f === 0) front.push([w / 2 - 0.7, w / 2 + 0.7, 0, 2.3]), front.sort((a, b) => a[0] - b[0]);
    wall(-w / 2, -d / 2, w, true, y, front);
    wall(-w / 2, d / 2, w, true, y, f === 0 ? [[1, 2.2, 0, 2.3], ...wins(w).filter(o => o[0] > 2.6)] : wins(w));
    wall(-w / 2, -d / 2 + t / 2, d - t, false, y, wins(d - t));
    wall(w / 2, -d / 2 + t / 2, d - t, false, y, f === 0 ? [] : wins(d - t).filter(o => o[1] < d - 4.2)); // stairs run along this wall
    if (f > 0) { // floor slab with a stair hole by the +x wall
      const hx = w / 2 - 1.6, hz0 = d / 2 - 4.1;
      B(-t / 2 + (hx - w / 2) / 2, 0, hx + w / 2 - t, d - t, 0.2, M.pavement, y - 0.2, 3);
      B((hx + w / 2 - t) / 2, (-d / 2 + hz0) / 2, w / 2 - t - hx, hz0 + d / 2 - t, 0.2, M.pavement, y - 0.2, 3);
    }
    if (f < floors - 1) for (let k = 0; k < 11; k++) B(w / 2 - 0.9, d / 2 - 4.1 + k * 0.34 + 0.17, 1.1, 0.34, (k + 1) * 0.29, M.concrete, y, 2); // stairs up
    // a little furniture and loot on each floor
    B(-w / 2 + 1.2, (rand() - 0.5) * (d - 4), 1.6, 0.7, 0.8, M.crateMat, y, 1);
    const [lx, lz] = R(-w / 4 + (rand() - 0.5) * 2, (rand() - 0.5) * (d / 3));
    spawnPts.loot.push({ p: new V3(cx + lx, y + 0.05, cz + lz), tier: lootTier + f * 0.1, crate: rand() < 0.35 });
  }
  const top = 0.15 + floors * FH;
  B(0, 0, w + 0.4, d + 0.4, 0.3, M.roof, top - 0.05, 4);
  for (const s of [-1, 1]) { B(0, s * (d / 2 + 0.1), w + 0.4, 0.2, 0.6, mat, top + 0.25); B(s * (w / 2 + 0.1), 0, 0.2, d, 0.6, mat, top + 0.25); }
}
let wallMats = [];
function makeWallMats() { wallMats = [0xd9cbb2, 0xb8a58c, 0x9fb2a6, 0xc7a38c, 0xa9a9b8].map(c => { const m = M.concrete.clone(); m.color.set(c); return m; }); }

// ---------- street clutter so no corner is empty ----------
function props(cx, cz, rand, n = 10) {
  for (let i = 0; i < n; i++) {
    const side = Math.floor(rand() * 4), along = (rand() - 0.5) * (BH * 2 - 6), off = BH - 1.2;
    const x = cx + (side < 2 ? along : (side === 2 ? -off : off)), z = cz + (side < 2 ? (side === 0 ? -off : off) : along), r = rand();
    if (blockedAt(new V3(x, 0, z), 0.8, 0.5)) continue;
    const rot = side < 2 ? 0 : Math.PI / 2;
    if (prop([r < 0.2 ? 'Barrel_01' : r < 0.32 ? 'metal_trash_can' : r < 0.44 ? 'cardboard_box_01' : r < 0.56 ? 'wooden_crate_02' : r < 0.66 ? 'plastic_crate_02' : r < 0.74 ? 'old_tyre' : r < 0.86 ? 'utility_box_02' : 'concrete_road_barrier_02'][0], x, z, 0.15, rot + (r * 31 % 1 - 0.5) * 0.6, 1, r < 0.66 || r > 0.74)) continue;
    if (r < 0.3) { addGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.95, 12).translate(x, 0.6, z), M.containers[Math.floor(r * 13) % 4]); boxes.push(new THREE.Box3(new V3(x - 0.32, 0, z - 0.32), new V3(x + 0.32, 1.1, z + 0.32))); } // barrel
    else if (r < 0.5) { addBox(x, z, side < 2 ? 1.8 : 0.5, side < 2 ? 0.5 : 1.8, 0.45, M.crateMat, 0.15, 1); } // bench
    else if (r < 0.65) addGeo(new THREE.ConeGeometry(0.2, 0.6, 10).translate(x, 0.45, z), M.containers[3]); // cone
    else if (r < 0.8) { addGeo(new THREE.CylinderGeometry(0.14, 0.16, 0.7, 10).translate(x, 0.5, z), M.containers[0]); } // hydrant
    else addBox(x, z, 1.1, 0.9, 1.2, M.containers[(i % 3) + 1], 0.15, 1); // bins
  }
}

// ---------- the other towns and small stops in between ----------
function village(ox, oz, rand, n, spread, floorsMax = 2, tier = 0.1) {
  const placed = [];
  for (let k = 0, tries = 0; k < n && tries < n * 8; tries++) {
    const x = ox + (rand() - 0.5) * spread, z = oz + (rand() - 0.5) * spread, w = 9 + Math.floor(rand() * 4), d = 8 + Math.floor(rand() * 3);
    if (placed.some(p => Math.abs(p[0] - x) < (p[2] + w) / 2 + 5 && Math.abs(p[1] - z) < (p[3] + d) / 2 + 5) || blockedAt(new V3(x, 0, z), 8, 1)) continue;
    placed.push([x, z, w, d]); k++;
    house(x, z, w, d, 1 + Math.floor(rand() * floorsMax), wallMats[Math.floor(rand() * wallMats.length)], rand, Math.floor(rand() * 4), tier);
    if (rand() < 0.5) car(x + w / 2 + 3, z, false, Math.floor(rand() * 4));
  }
  addPlane(ox, oz, spread + 20, 8, M.road, 0.03, 9); // a main street through it
}

function blockedAt(p, margin, y) {
  for (const b of boxes) if (p.x > b.min.x - margin && p.x < b.max.x + margin && p.z > b.min.z - margin && p.z < b.max.z + margin && y >= b.min.y - 0.5 && y <= b.max.y + 0.5) return true;
  return false;
}
function groundAt(x, z, y) { // highest surface under (x, z) that is no more than a step above y
  let g = 0;
  for (const b of boxesNear(x, z)) if (x >= b.min.x && x <= b.max.x && z >= b.min.z && z <= b.max.z && b.max.y <= y + 0.45 && b.max.y > g) g = b.max.y;
  return g;
}
function collide(p, R, feet, height) { // circle vs AABB on the ground plane
  for (const b of boxesNear(p.x, p.z)) {
    if (b.max.y < feet + 0.45 || b.min.y > feet + height) continue;
    const cx = clamp(p.x, b.min.x, b.max.x), cz = clamp(p.z, b.min.z, b.max.z);
    const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
    if (d2 >= R * R) continue;
    if (d2 > 1e-8) { const d = Math.sqrt(d2); p.x += dx / d * (R - d); p.z += dz / d * (R - d); }
    else {
      const o = [p.x - b.min.x, b.max.x - p.x, p.z - b.min.z, b.max.z - p.z], i = o.indexOf(Math.min(...o));
      if (i === 0) p.x = b.min.x - R; else if (i === 1) p.x = b.max.x + R; else if (i === 2) p.z = b.min.z - R; else p.z = b.max.z + R;
    }
  }
  p.x = clamp(p.x, -495, 495); p.z = clamp(p.z, -495, 495);
}
const ray = new THREE.Ray(), tmpV = new V3(), tmpV2 = new V3(), tmpV3 = new V3();
// shortcut: linear scans over ~700 boxes; add a spatial grid if the map grows past a few thousand
let segStamp = 0;
function segBlocked(a, b) { // walks the grid cells along the segment
  const len = a.distanceTo(b); ray.origin.copy(a); ray.direction.subVectors(b, a).divideScalar(len); segStamp++;
  for (let t = 0; t < len + 4; t += 4) { const u = Math.min(t, len);
    for (const bx of boxesNear(a.x + ray.direction.x * u, a.z + ray.direction.z * u)) { if (bx._s === segStamp) continue; bx._s = segStamp; if (ray.intersectBox(bx, tmpV) && tmpV.distanceTo(a) < len) return true; } }
  return false;
}

async function buildMaterials(q, progress) {
  const s = q.tex, steps = [
    ['concrete', () => pbrMaterial(pbrTextures(s, concreteFn, 2.2))],
    ['grass', () => pbrMaterial(pbrTextures(s, terrainFn, 1.2))],
    ['roads', () => pbrMaterial(pbrTextures(s, roadFn, 0.8))],
    ['pavement', () => pbrMaterial(pbrTextures(s / 2, pavementFn, 1.2))],
    ['roofs', () => pbrMaterial(pbrTextures(s / 2, roofFn, 1))],
    ['yard', () => pbrMaterial(pbrTextures(s, yardFloorFn, 0.5))],
    ['buildings', () => ['brick', 'plaster', 'panel', 'glass'].map((st, i) => pbrMaterial(pbrTextures(s, facadeFn(st, i * 13 + 1), 1.4, true)))],
    ['containers', () => [[0.45, 0.09, 0.06], [0.07, 0.2, 0.36], [0.1, 0.3, 0.28], [0.6, 0.36, 0.08]].map(c => pbrMaterial(pbrTextures(s / 2, metalFn(c, 1, 12), 3)))],
    ['crates', () => pbrMaterial(pbrTextures(s / 4, metalFn([0.16, 0.17, 0.15], 0.5, 6), 2.5))],
  ];
  const keys = { grass: 'terrain', roads: 'road', roofs: 'roof', yard: 'yardFloor', buildings: 'facades', crates: 'crateMat' };
  let n = 0;
  for (const [k, f] of steps) { progress(`Painting ${k}… ${Math.round(n++ / steps.length * 100)}%`); await nextFrame(); M[keys[k] || k] = f(); }
  M.gunmetal = new THREE.MeshStandardMaterial({ color: 0x141517, metalness: 0.5, roughness: 0.5 });
  M.lampBulb = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffa25a, emissiveIntensity: 14 });
  M.screen = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x6fe3ff, emissiveIntensity: 4 });
  M.redLight = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xff2010, emissiveIntensity: 20 });
  M.pole = new THREE.MeshStandardMaterial({ color: 0x2a2826, metalness: 0.8, roughness: 0.45 });
  M.carPaint = [0x7a1010, 0x1d3550, 0xc8c2b8, 0x23302a].map(c => new THREE.MeshPhysicalMaterial({ color: c, metalness: 0.5, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.06 }));
  M.glass = new THREE.MeshStandardMaterial({ color: 0x0b0e10, metalness: 0.2, roughness: 0.05 });
  M.rubber = new THREE.MeshStandardMaterial({ color: 0x101010, roughness: 0.9 });
  M.bark = new THREE.MeshStandardMaterial({ color: 0x3a2b20, roughness: 0.95 });
  M.leaves = new THREE.MeshStandardMaterial({ color: 0x4d5a22, roughness: 0.85, flatShading: true });
  M.water = new THREE.MeshStandardMaterial({ color: 0x0a1416, roughness: 0.02, metalness: 0.1 });
  M.medMat = new THREE.MeshStandardMaterial({ color: 0x0a1a0e, emissive: 0x4cff7a, emissiveIntensity: 3 });
  M.shieldMat = new THREE.MeshStandardMaterial({ color: 0x08121c, emissive: 0x45a8ff, emissiveIntensity: 3 });
  M.ammoMat = new THREE.MeshStandardMaterial({ color: 0x2b2a1a, emissive: 0xc9b45a, emissiveIntensity: 1.5 });
  M.fabric = [0x9a2f22, 0x2c5f7a].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, side: THREE.DoubleSide }));
}

// ---------- effects: sprites, sparks, dust ----------
function radialTex(inner = 'rgba(255,255,255,1)') {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, inner); gr.addColorStop(0.25, 'rgba(255,255,255,.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
}
const softTex = radialTex();
const SPARKS = 800;
const spark = { pos: new Float32Array(SPARKS * 3), col: new Float32Array(SPARKS * 3), vel: new Float32Array(SPARKS * 3), life: new Float32Array(SPARKS), base: new Float32Array(SPARKS * 3), next: 0 };
const sparkGeo = new THREE.BufferGeometry();
sparkGeo.setAttribute('position', new THREE.BufferAttribute(spark.pos, 3).setUsage(THREE.DynamicDrawUsage));
sparkGeo.setAttribute('color', new THREE.BufferAttribute(spark.col, 3).setUsage(THREE.DynamicDrawUsage));
const sparkPts = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ size: 0.09, map: softTex, vertexColors: true, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
sparkPts.frustumCulled = false; scene.add(sparkPts);
function burst(p, n, color, speed = 6, up = 2) {
  for (let k = 0; k < n; k++) {
    const i = spark.next = (spark.next + 1) % SPARKS, j = i * 3;
    spark.pos[j] = p.x; spark.pos[j + 1] = p.y; spark.pos[j + 2] = p.z;
    spark.vel[j] = (Math.random() - 0.5) * speed; spark.vel[j + 1] = Math.random() * speed * 0.6 + up; spark.vel[j + 2] = (Math.random() - 0.5) * speed;
    spark.base[j] = color[0]; spark.base[j + 1] = color[1]; spark.base[j + 2] = color[2];
    spark.life[i] = 0.3 + Math.random() * 0.5;
  }
}
function updateSparks(dt) {
  for (let i = 0; i < SPARKS; i++) {
    const j = i * 3;
    if (spark.life[i] <= 0) { spark.col[j] = spark.col[j + 1] = spark.col[j + 2] = 0; continue; }
    spark.life[i] -= dt; spark.vel[j + 1] -= 14 * dt;
    spark.pos[j] += spark.vel[j] * dt; spark.pos[j + 1] += spark.vel[j + 1] * dt; spark.pos[j + 2] += spark.vel[j + 2] * dt;
    if (spark.pos[j + 1] < 0.02) { spark.pos[j + 1] = 0.02; spark.vel[j + 1] *= -0.3; spark.vel[j] *= 0.6; spark.vel[j + 2] *= 0.6; }
    const f = Math.max(0, spark.life[i]) * 2;
    spark.col[j] = spark.base[j] * f; spark.col[j + 1] = spark.base[j + 1] * f; spark.col[j + 2] = spark.base[j + 2] * f;
  }
  sparkGeo.attributes.position.needsUpdate = sparkGeo.attributes.color.needsUpdate = true;
}
const DUST = 700, dustPos = new Float32Array(DUST * 3);
for (let i = 0; i < DUST; i++) { dustPos[i * 3] = (Math.random() - 0.5) * 60; dustPos[i * 3 + 1] = Math.random() * 8; dustPos[i * 3 + 2] = (Math.random() - 0.5) * 60; }
const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ size: 0.05, map: softTex, color: 0xffc89a, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }));
dust.frustumCulled = false; scene.add(dust);

// ---------- characters: one rig for the player (third person) and the enemy wardens ----------
// animated characters (falls back to the block figure if the model can't load)
let charBase = null; const charClips = {};
async function loadCharacter() {
  if (charBase) return;
  try {
    const g = await new GLTFLoader().loadAsync('models/human.glb');
    for (const c of g.animations) charClips[c.name] = c;
    g.scene.traverse(o => { // per-vertex mask from bone weights: x = head/neck (bare skin), y = hands (gloves)
      if (!o.isSkinnedMesh || o.material.name !== 'MI_Superhero_Male') return;
      const bones = o.skeleton.bones.map(b => /head|neck/i.test(b.name) ? 1 : /hand|thumb|index|middle|ring|pinky/i.test(b.name) ? 2 : 0);
      const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight, mask = new Float32Array(si.count * 2);
      for (let i = 0; i < si.count; i++) for (let k = 0; k < 4; k++) { const t = bones[si.getComponent(i, k)]; if (t) mask[i * 2 + t - 1] += sw.getComponent(i, k); }
      o.geometry.setAttribute('skinMask', new THREE.BufferAttribute(mask, 2));
    });
    const box = new THREE.Box3().setFromObject(g.scene); g.scene.scale.setScalar(1.8 / (box.max.y - box.min.y));
    charBase = g.scene;
  } catch (err) { console.warn('Character model missing, using block figures:', err.message); }
}
const SKIN_TONES = ['#f2d6c2', '#e0b896', '#c99a72', '#a87452', '#7e5338', '#5a3a26'];
const HAIR = [0x2a1d14, 0x120c08, 0x4a3018, 0x6b4a26, 0x0a0806];
// body shader: camo fabric everywhere except bare head/neck, dark gloves on the hands
function suitShader(m, suit, glove, tone) {
  const u = { uSuit: { value: new THREE.Color(suit) }, uGlove: { value: new THREE.Color(glove) }, uTone: { value: new THREE.Color(tone) } };
  m.customProgramCacheKey = () => 'suit';
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = 'attribute vec2 skinMask;\nvarying vec2 vSkinMask;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkinMask = skinMask;');
    sh.fragmentShader = `uniform vec3 uSuit, uGlove, uTone;\nvarying vec2 vSkinMask;
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + 1.), f.x), f.y); }
` + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  float sk = smoothstep(.3, .7, vSkinMask.x), gl = smoothstep(.3, .7, vSkinMask.y);
  vec2 cu = vMapUv * 16.;
  float n = vn(cu) * .65 + vn(cu * 2.7 + 3.1) * .35;
  vec3 camo = n < .45 ? uSuit : n < .62 ? uSuit * 1.45 + .02 : uSuit * .55;
  float lum = dot(diffuseColor.rgb, vec3(.3, .59, .11));
  camo *= clamp(lum * 1.7, .55, 1.15) * (.92 + .08 * vn(vMapUv * 700.));
  diffuseColor.rgb = mix(mix(camo, uGlove, gl), diffuseColor.rgb * uTone, sk);`).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = mix(.88, roughnessFactor, smoothstep(.3, .7, vSkinMask.x));`);
  };
  return u;
}
function makeHuman(suit, trim, visorCol, armed) {
  if (charBase) {
    const g = new THREE.Group(), m = SkeletonUtils.clone(charBase); g.add(m);
    const tone = SKIN_TONES.includes(visorCol) ? visorCol : SKIN_TONES[Math.floor(Math.random() * SKIN_TONES.length)];
    let main = null;
    m.traverse(o => {
      if (!o.isMesh) return; o.castShadow = true; o.frustumCulled = false; o.material = o.material.clone();
      if (o.material.name === 'MI_Superhero_Male') { main = o.material; suitShader(main, suit, trim, tone); main.emissive.set(0xff3020); main.emissiveIntensity = 0; }
      else if (o.material.name === 'MI_Hair_1') o.material.color.set(HAIR[Math.floor(Math.random() * HAIR.length)]).multiplyScalar(4);
    });
    const stub = () => new THREE.Object3D(), mixer = new THREE.AnimationMixer(m);
    const visor = { set emissiveIntensity(v) { if (main) main.emissiveIntensity = v > 6 ? 0.5 : 0; }, get emissiveIntensity() { return 0; } }; // hit flash
    let gun = null;
    if (armed) { gun = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, 0.62), M.gunmetal); gun.position.set(0.12, 1.22, 0.36); gun.castShadow = true; g.add(gun); }
    return { g, hips: stub(), head: stub(), armL: stub(), armR: stub(), legL: stub(), legR: stub(), visor, vis: stub(), gun, mixer, actions: {}, cur: '' };
  }
  const mat = new THREE.MeshStandardMaterial({ color: suit, roughness: 0.7, metalness: 0.1 });
  const armor = new THREE.MeshStandardMaterial({ color: trim, roughness: 0.45, metalness: 0.6 });
  const visor = new THREE.MeshStandardMaterial({ color: 0, emissive: visorCol, emissiveIntensity: 5 });
  const g = new THREE.Group(), hips = new THREE.Group(); hips.position.y = 0.95; g.add(hips);
  const box = (w, h, d, m, x, y, z, parent) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = true; parent.add(b); return b; };
  box(0.5, 0.62, 0.3, mat, 0, 0.36, 0, hips); box(0.54, 0.36, 0.34, armor, 0, 0.5, 0.01, hips);
  box(0.36, 0.42, 0.18, armor, 0, 0.42, -0.24, hips); // pack
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), armor); head.position.y = 0.84; head.castShadow = true; hips.add(head);
  const vis = box(0.24, 0.07, 0.1, visor, 0, 0.85, 0.12, hips);
  const limb = (x, y, w, h, m) => { const p = new THREE.Group(); p.position.set(x, y, 0); hips.add(p); box(w, h, w + 0.02, m, 0, -h / 2, 0, p); return p; };
  const armL = limb(-0.33, 0.62, 0.13, 0.62, mat), armR = limb(0.33, 0.62, 0.13, 0.62, mat);
  const legL = limb(-0.13, 0, 0.18, 0.92, mat), legR = limb(0.13, 0, 0.18, 0.92, mat);
  let gun = null;
  if (armed) { gun = box(0.07, 0.1, 0.7, M.gunmetal, 0.12, 0.35, 0.4, hips); armR.rotation.x = -1.25; armL.rotation.set(-1.35, 0, 0.45); }
  return { g, hips, head, armL, armR, legL, legR, visor, vis, gun };
}

function animRig(r, dt, mode, speed = 0) { // picks and blends the right animation for what the character is doing
  if (!r.mixer || (r.g.parent && r.g.getWorldPosition(tmpV2).distanceTo(camera.position) > 160)) return;
  const clip = mode === 'revive' ? 'Fixing_Kneeling' : mode === 'downed' ? (speed > 0.3 ? 'Crouch_Fwd_Loop' : 'Sitting_Idle_Loop') : mode === 'aim' && speed <= 0.3 ? 'Pistol_Aim_Neutral' : mode === 'dead' ? 'Death01' : mode === 'air' ? 'Jump_Loop' : mode === 'dance' ? 'Dance_Loop' : mode === 'lobby' ? 'Idle_Loop' : mode === 'crouch' ? (speed > 0.3 ? 'Crouch_Fwd_Loop' : 'Crouch_Idle_Loop') : speed > 6.5 ? 'Sprint_Loop' : speed > 2.8 ? 'Jog_Fwd_Loop' : speed > 0.3 ? 'Walk_Loop' : 'Pistol_Idle_Loop';
  if (r.cur !== clip && charClips[clip]) {
    const a = r.mixer.clipAction(charClips[clip]);
    if (clip === 'Death01') { a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; }
    a.reset().fadeIn(0.28).play(); r.actions[r.cur]?.fadeOut(0.28); r.actions[clip] = a; r.cur = clip;
  }
  const a = r.actions[clip]; if (a) a.timeScale = clip === 'Jog_Fwd_Loop' ? clamp(speed / 4.5, 0.7, 1.4) : clip === 'Walk_Loop' ? clamp(speed / 1.8, 0.6, 1.5) : clip === 'Sprint_Loop' ? clamp(speed / 7, 0.8, 1.25) : clip === 'Crouch_Fwd_Loop' ? clamp(speed / 2.4, 0.5, 1.3) : 1; // feet match ground speed
  r.mixer.update(dt);
}
// glider canopy for the descent
function makeGlider() {
  const geo = new THREE.BoxGeometry(6.4, 0.25, 2, 16, 1, 1), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setY(i, p.getY(i) - 0.07 * x * x); }
  geo.computeVertexNormals();
  const c = document.createElement('canvas'); c.width = 256; c.height = 8; const x = c.getContext('2d');
  for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#e8742c' : '#1f6f78'; x.fillRect(i * 32, 0, 32, 8); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const g = new THREE.Group(), wing = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: t, roughness: 0.8, side: THREE.DoubleSide }));
  wing.position.y = 3.4; wing.castShadow = true; g.add(wing);
  const pts = [];
  for (const sx of [-1, 1]) for (const ex of [0.6, 1.8, 3]) pts.push(new V3(sx * 0.3, 1.6, 0), new V3(sx * ex, 3.3 - 0.07 * ex * ex, 0));
  g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x222222 })));
  return g;
}

// drop aircraft: an original twin-rotor cargo carrier
function makeCarrier() {
  const paint = new THREE.MeshStandardMaterial({ color: 0x5b6150, metalness: 0.45, roughness: 0.5 });
  const g = new THREE.Group(), add = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
  add(new THREE.CylinderGeometry(2.2, 2.2, 20, 20).rotateX(Math.PI / 2), paint, 0, 0, 0);
  add(new THREE.SphereGeometry(2.2, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), paint, 0, 0, 10);
  add(new THREE.CylinderGeometry(2.2, 0.8, 8, 20).rotateX(-Math.PI / 2), paint, 0, 0.6, -13.5);
  add(new THREE.BoxGeometry(2.6, 0.9, 1.4), M.glass, 0, 1.2, 10.6);
  add(new THREE.BoxGeometry(30, 0.45, 3.6), paint, 0, 1.9, 1);
  add(new THREE.BoxGeometry(0.4, 5, 3.4), paint, 0, 3, -16);
  add(new THREE.BoxGeometry(9, 0.3, 2.4), paint, 0, 1.2, -16);
  const rotors = [];
  for (const sx of [-15, 15]) {
    add(new THREE.CylinderGeometry(0.9, 0.9, 4.5, 14).rotateX(Math.PI / 2), paint, sx, 1.9, 1.5);
    const r = new THREE.Group(); r.position.set(sx, 3.1, 1.5); g.add(r); rotors.push(r);
    for (let k = 0; k < 3; k++) { const b = new THREE.Mesh(new THREE.BoxGeometry(11, 0.08, 0.6), M.gunmetal); b.rotation.y = k * Math.PI / 1.5; r.add(b); }
    const nav = new THREE.Mesh(new THREE.SphereGeometry(0.2), new THREE.MeshBasicMaterial({ color: sx < 0 ? new THREE.Color(6, 0.3, 0.2) : new THREE.Color(0.3, 6, 0.6) })); nav.position.set(sx * 1.01, 1.9, 1); g.add(nav);
  }
  const ramp = add(new THREE.BoxGeometry(3.6, 0.2, 4), paint, 0, -2.2, -10.8); ramp.rotation.x = 0.5;
  const red = new THREE.PointLight(0xff3020, 30, 10, 2); red.position.set(0, -0.5, -8); g.add(red);
  g.userData.rotors = rotors;
  return g;
}

// ---------- weapon ----------
const gun = new THREE.Group();
const muzzle = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex('rgba(255,240,200,1)'), color: 0xffc070, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
muzzle.scale.setScalar(0.28); muzzle.position.set(0, 0.012, -0.4); muzzle.visible = false;
function buildGun(slot) { // the item in hand: a weapon model, a heal or shield item, or nothing
  gun.clear();
  if (!slot) return;
  if (slot.kind === 'heal') { const h = HEALS[slot.id]; const p = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.11, 0.2), h.sh && !h.hp ? M.shieldMat : M.medMat); p.position.x = -0.04; gun.add(p); return; }
  muzzle.position.copy(gunParts(gun, slot)); gun.add(muzzle);
  skinGun.color.set(cfg.skin.gun); for (const c of gun.children) if (c.material === M.gunmetal) c.material = skinGun;
}
// weapon models: side profiles extruded to thickness, lathed scopes and barrels, rails with teeth
const gunPoly = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.75, metalness: 0.05 });
function gunParts(gun, slot) { // builds the weapon model into a group; returns the muzzle position
  const def = WEAPONS[slot.id], kind = def.type, [bw, bh, L] = def.shape, hi = GUN_TYPES[kind].ids[1] === slot.id;
  const add = (geo, m, x = 0, y = 0, z = 0) => { const p = new THREE.Mesh(geo, m); p.position.set(x, y, z); p.castShadow = true; gun.add(p); return p; };
  // profile: [[u, v], ...] with u forward (towards the muzzle) and v up, extruded across width w
  const prof = (pts, w, m = M.gunmetal, bev = 0.004, holes = []) => {
    const sh = new THREE.Shape(pts.map(([u, v]) => new THREE.Vector2(u, v)));
    for (const h of holes) sh.holes.push(new THREE.Path(h.map(([u, v]) => new THREE.Vector2(u, v))));
    const g = new THREE.ExtrudeGeometry(sh, { depth: w - bev * 2, bevelEnabled: bev > 0, bevelThickness: bev, bevelSize: bev, bevelSegments: 2, curveSegments: 6 });
    g.translate(0, 0, -(w - bev * 2) / 2).rotateY(Math.PI / 2); return add(g, m); // u -> -z (forward)
  };
  const tube = (r0, r1, len, z, y = 0.012, m = M.gunmetal, seg = 16) => add(new THREE.CylinderGeometry(r1, r0, len, seg).rotateX(-Math.PI / 2), m, 0, y, z);
  const r = L / 2, top = bh / 2;
  if (kind === 'pistol') {
    prof([[-r, -0.01], [r, -0.01], [r, top], [-r + 0.01, top], [-r, top - 0.01]], bw, M.gunmetal, 0.005); // slide
    for (let k = 0; k < 6; k++) add(new THREE.BoxGeometry(bw + 0.004, bh * 0.5, 0.004), gunPoly, 0, top * 0.45, r * 0.75 - k * 0.009); // slide serrations
    prof([[-r * 0.95, -0.01], [r * 0.85, -0.01], [r * 0.85, -0.03], [-r * 0.2, -0.03], [-r * 0.55, -0.13], [-r * 1.05, -0.12], [-r * 0.9, -0.03]], bw * 0.92, gunPoly, 0.006); // frame and grip
    add(new THREE.TorusGeometry(0.022, 0.004, 6, 14, Math.PI).rotateY(Math.PI / 2).rotateX(Math.PI), gunPoly, 0, -0.03, -r * 0.05); // trigger guard
  } else {
    // receiver with an ejection port, pistol grip, magazine
    prof([[-r, -top], [r, -top], [r, top * 0.6], [r * 0.8, top], [-r * 0.9, top], [-r, top * 0.6]], bw, M.gunmetal, 0.005, [[[r * 0.1, top * 0.1], [r * 0.45, top * 0.1], [r * 0.45, top * 0.55], [r * 0.1, top * 0.55]]]);
    prof([[-r * 0.55, -top], [-r * 0.2, -top], [-r * 0.32, -top - 0.12], [-r * 0.62, -top - 0.11]], bw * 0.85, gunPoly, 0.006); // grip
    if (kind !== 'shotgun') {
      const mh = kind === 'smg' ? 0.2 : 0.17, curve = kind === 'ar' ? 0.06 : 0.02;
      prof([[r * 0.05, -top], [r * 0.35, -top], [r * 0.35 + curve, -top - mh], [r * 0.08 + curve, -top - mh * 0.95]], bw * 0.7, gunPoly, 0.004); // magazine
    }
    // handguard with vent slots
    const hgL = L * (kind === 'smg' ? 0.35 : 0.55), hz = -r - hgL / 2;
    const slots = []; for (let k = 0; k < 4; k++) { const u0 = -hgL / 2 + 0.03 + k * hgL / 4.5; slots.push([[u0, -0.004], [u0 + hgL / 9, -0.004], [u0 + hgL / 9, 0.012], [u0, 0.012]]); }
    prof([[-hgL / 2, -top * 0.8], [hgL / 2, -top * 0.8], [hgL / 2, top * 0.8], [-hgL / 2, top * 0.8]], bw * 0.95, kind === 'shotgun' ? gunPoly : M.gunmetal, 0.008, kind === 'shotgun' ? [] : slots).position.z = hz;
    if (kind === 'shotgun') { for (let k = 0; k < 7; k++) add(new THREE.BoxGeometry(bw + 0.006, bh * 1.65, 0.006), gunPoly, 0, -0.005, hz + hgL / 2 - 0.02 - k * hgL / 7.5); tube(0.016, 0.016, L * 0.9, -r - L * 0.4, -0.03); } // pump grooves, tube magazine
    // stock
    if (kind === 'ar' || kind === 'sniper') prof([[r, top * 0.5], [r + L * 0.42, top * 0.2], [r + L * 0.45, -top * 1.6], [r + L * 0.36, -top * 1.6], [r, -top * 0.6]], bw * 0.85, hi ? M.crateMat : gunPoly, 0.006, kind === 'ar' ? [[[r + L * 0.08, -top * 0.1], [r + L * 0.3, top * 0.05], [r + L * 0.3, -top * 0.9], [r + L * 0.08, -top * 0.5]]] : []);
    else if (kind === 'smg') prof([[r, 0.005], [r + L * 0.35, 0.0], [r + L * 0.36, -top * 1.3], [r + L * 0.32, -top * 1.3], [r + L * 0.3, -0.01], [r, -0.01]], bw * 0.5, gunPoly, 0.003);
    else prof([[r, top * 0.4], [r + L * 0.35, top * 0.1], [r + L * 0.4, -top * 1.7], [r + L * 0.3, -top * 1.6], [r, -top * 0.8]], bw * 0.85, M.crateMat, 0.008); // wooden shotgun stock
    // top rail with teeth
    add(new THREE.BoxGeometry(bw * 0.55, 0.008, L * 0.8), M.gunmetal, 0, top + 0.004, -r * 0.2);
    for (let k = 0; k < 12; k++) add(new THREE.BoxGeometry(bw * 0.62, 0.006, 0.008), M.gunmetal, 0, top + 0.01, r * 0.55 - k * L * 0.065);
  }
  if (def.scope) { // lathed scope: bells front and back, turret on top
    const sr = 0.016 + def.scope * 0.002, sl = 0.16 + def.scope * 0.025, pts = [[0.001, 0], [sr * 1.5, 0], [sr * 1.5, 0.03], [sr, 0.05], [sr, sl - 0.06], [sr * 1.8, sl - 0.02], [sr * 1.8, sl], [0.001, sl]].map(([x, y]) => new THREE.Vector2(x, y));
    add(new THREE.LatheGeometry(pts, 18).translate(0, -sl / 2, 0).rotateX(-Math.PI / 2), M.gunmetal, 0, top + sr * 1.8 + 0.012, -0.02);
    add(new THREE.CylinderGeometry(sr * 0.6, sr * 0.6, sr * 1.6, 10), M.gunmetal, 0, top + sr * 2.8 + 0.012, -0.02);
    for (const z of [0.03, -0.07]) add(new THREE.BoxGeometry(bw * 0.6, sr * 1.6, 0.012), M.gunmetal, 0, top + sr * 0.9 + 0.006, z);
  } else if (kind !== 'pistol') add(new THREE.BoxGeometry(0.008, 0.03, 0.01), M.gunmetal, 0, top + 0.02, -r * 0.9); // front sight
  if (hi) add(new THREE.BoxGeometry(bw * 1.04, 0.012, L * 0.35), tierMats[slot.t], 0, -top * 0.3, -r * 0.2); // tier accent stripe
  add(new THREE.BoxGeometry(0.004, 0.012, L * 0.4), tierMats[slot.t], bw / 2 + 0.003, 0, -r * 0.1);
  // barrel and muzzle device
  const thick = kind === 'shotgun' ? 0.02 : kind === 'sniper' ? 0.016 : 0.013, bl = kind === 'pistol' ? 0.02 : L * (kind === 'sniper' ? 0.9 : 0.55), bz = -r - (kind === 'pistol' ? 0 : L * (kind === 'smg' ? 0.35 : 0.55)) * 0.6;
  tube(thick, thick * 0.92, bl, bz - bl / 2);
  if (kind !== 'pistol') tube(thick * 1.5, thick * 1.5, 0.045, bz - bl - 0.02);
  // merge per material: a gun is ~40 parts, floor loot would cost thousands of draw calls otherwise
  const byMat = new Map();
  for (const c of [...gun.children]) { if (!c.isMesh) continue; c.updateMatrix(); const g = c.geometry.index ? c.geometry.toNonIndexed() : c.geometry.clone(); g.applyMatrix4(c.matrix); if (!byMat.has(c.material)) byMat.set(c.material, []); byMat.get(c.material).push(g); gun.remove(c); }
  for (const [m, list] of byMat) { const keep = ['position', 'normal', 'uv']; for (const g of list) for (const k in g.attributes) if (!keep.includes(k)) g.deleteAttribute(k); const mesh = new THREE.Mesh(mergeGeometries(list), m); mesh.castShadow = true; gun.add(mesh); }
  return new V3(0, 0.012, bz - bl - 0.045);
}
const skinGun = new THREE.MeshStandardMaterial({ metalness: 0.55, roughness: 0.4 });
const flashLight = new THREE.PointLight(0xffb060, 0, 12, 2); camera.add(flashLight); flashLight.position.set(0.2, -0.1, -0.8);
const boomLight = new THREE.PointLight(0xff7a3a, 0, 20, 2); scene.add(boomLight);

const tracerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3, 1.6), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
const tracerRed = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.8, 0.5), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
const tracers = Array.from({ length: 16 }, () => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 1), tracerMat); m.visible = false; m.userData.t = 0; scene.add(m); return m; });
let tracerIdx = 0;
function tracer(a, b, mat = tracerMat) {
  const m = tracers[tracerIdx = (tracerIdx + 1) % tracers.length];
  m.material = mat; m.position.lerpVectors(a, b, 0.5); m.scale.z = a.distanceTo(b); m.lookAt(b); m.visible = true; m.userData.t = 0.05;
}

// ---------- audio (synthesised, no files) ----------
let ac = null, noiseBuf = null, wind = null, hum = null, master, sfxBus, musicBus;
function applyVolumes() { if (!ac) return; master.gain.value = cfg.master; sfxBus.gain.value = cfg.sfxv; musicBus.gain.value = cfg.music * 0.5; }
function startMusic() { // slow two-chord pad, synthesised
  const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 800; lp.connect(musicBus);
  const chords = [[110, 164.8, 220, 261.6], [98, 146.8, 196, 246.9]];
  const oscs = chords[0].map(fq => { const o = ac.createOscillator(); o.type = 'triangle'; o.frequency.value = fq; const g = ac.createGain(); g.gain.value = 0.05; o.connect(g).connect(lp); o.start(); return o; });
  let i = 0; setInterval(() => { i ^= 1; oscs.forEach((o, k) => o.frequency.setTargetAtTime(chords[i][k], ac.currentTime, 1.5)); }, 8000);
}
addEventListener('pointerdown', audioInit, { once: true }); addEventListener('keydown', audioInit, { once: true });
function audioInit() {
  if (ac) return; try { ac = new AudioContext(); } catch { return; }
  master = ac.createGain(); master.connect(ac.destination); sfxBus = ac.createGain(); sfxBus.connect(master); musicBus = ac.createGain(); musicBus.connect(master); applyVolumes(); startMusic();
  noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const n = ac.createBufferSource(); n.buffer = noiseBuf; n.loop = true; const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 500; f.Q.value = 0.6;
  wind = ac.createGain(); wind.gain.value = 0; n.connect(f).connect(wind).connect(sfxBus); n.start();
  const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 38; const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180;
  hum = ac.createGain(); hum.gain.value = 0; o.connect(lp).connect(hum).connect(sfxBus); o.start();
}
function sfx(kind, vol = 1, pitch = 1, pan = 0) {
  if (!ac || vol <= 0.01) return; const t = ac.currentTime, out = ac.createGain();
  if (pan) { const p = ac.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); out.connect(p).connect(sfxBus); } else out.connect(sfxBus);
  if (kind === 'step') { // a gritty heel strike
    const n = ac.createBufferSource(); n.buffer = noiseBuf; n.playbackRate.value = pitch; const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 420 * pitch; f.Q.value = 0.9;
    out.gain.setValueAtTime(0.0001, t); out.gain.exponentialRampToValueAtTime(0.5 * vol, t + 0.008); out.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    n.connect(f).connect(out); n.start(t, Math.random() * 0.5); n.stop(t + 0.12); return;
  }
  if (kind === 'shot' || kind === 'boom') {
    const n = ac.createBufferSource(); n.buffer = noiseBuf; const f = ac.createBiquadFilter(); f.type = 'lowpass';
    const long = kind === 'boom' ? 0.6 : 0.16; f.frequency.setValueAtTime((kind === 'boom' ? 900 : 3800) * pitch, t); f.frequency.exponentialRampToValueAtTime(200, t + long);
    out.gain.setValueAtTime(0.5 * vol, t); out.gain.exponentialRampToValueAtTime(0.001, t + long);
    n.connect(f).connect(out); n.start(t); n.stop(t + long);
    const o = ac.createOscillator(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.12); const og = ac.createGain(); og.gain.setValueAtTime(0.5 * vol, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.14); o.connect(og).connect(sfxBus); o.start(t); o.stop(t + 0.15);
  } else if (kind === 'crack') { // glassy shield break
    const n = ac.createBufferSource(); n.buffer = noiseBuf; const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 3000;
    out.gain.setValueAtTime(0.5 * vol, t); out.gain.exponentialRampToValueAtTime(0.001, t + 0.25); n.connect(f).connect(out); n.start(t); n.stop(t + 0.25);
    for (const [a, b] of [[2600, 700], [3400, 1200]]) { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(a, t); o.frequency.exponentialRampToValueAtTime(b, t + 0.3); g.gain.setValueAtTime(0.18 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35); o.connect(g).connect(sfxBus); o.start(t); o.stop(t + 0.36); }
  } else {
    const o = ac.createOscillator(); const spec = { zap: ['sawtooth', 900, 120, 0.12, 0.12], hit: ['square', 1400, 1400, 0.04, 0.06], loot: ['sine', 660, 990, 0.25, 0.2], hurt: ['triangle', 220, 90, 0.2, 0.25], click: ['square', 300, 280, 0.03, 0.08], open: ['sine', 300, 600, 0.3, 0.2] }[kind];
    o.type = spec[0]; o.frequency.setValueAtTime(spec[1], t); o.frequency.exponentialRampToValueAtTime(spec[2], t + spec[3]);
    out.gain.setValueAtTime(spec[4] * vol, t); out.gain.exponentialRampToValueAtTime(0.001, t + spec[3] + 0.05);
    o.connect(out); o.start(t); o.stop(t + spec[3] + 0.06);
  }
}

// ---------- loot ----------
const TIERS = [
  { n: 'Common', c: '#c9ccd0', m: 1 }, { n: 'Uncommon', c: '#5fd35f', m: 1.6 }, { n: 'Rare', c: '#3fa2ff', m: 2.6 },
  { n: 'Epic', c: '#b65cff', m: 4 }, { n: 'Legendary', c: '#ffb020', m: 6.5 },
];
const VALUABLES = [{ n: 'Data core', v: 300, w: 1 }, { n: 'Fusion cell', v: 160, w: 2 }, { n: 'Optics module', v: 110, w: 3 }, { n: 'Scrap alloy', v: 45, w: 5 }];
// guns: damage per hit (per pellet for the shotgun), seconds between shots, magazine, spread, full-damage range in metres
const WEAPONS = {
  pistol: { type: 'pistol', n: 'Service pistol', s: 'PST', dmg: 24, rate: 0.25, mag: 12, spread: 0.012, range: 35, pellets: 1, auto: false, shape: [0.05, 0.08, 0.2] },
  cannon: { type: 'pistol', n: 'Hand cannon', s: 'HC', dmg: 46, rate: 0.5, mag: 7, spread: 0.008, range: 45, pellets: 1, auto: false, shape: [0.06, 0.1, 0.27] },
  smg: { type: 'smg', n: 'Pulse SMG', s: 'SMG', dmg: 12, rate: 0.075, mag: 30, spread: 0.024, range: 28, pellets: 1, auto: true, shape: [0.06, 0.08, 0.3] },
  viper: { type: 'smg', n: 'Viper SMG', s: 'VPR', dmg: 14, rate: 0.065, mag: 35, spread: 0.02, range: 30, pellets: 1, auto: true, shape: [0.065, 0.1, 0.33] },
  ar: { type: 'ar', n: 'Ranger AR', s: 'AR', dmg: 20, rate: 0.11, mag: 30, spread: 0.012, range: 60, pellets: 1, auto: true, shape: [0.07, 0.09, 0.42] },
  vanguard: { type: 'ar', n: 'Vanguard AR', s: 'VGD', dmg: 25, rate: 0.105, mag: 30, spread: 0.009, range: 70, pellets: 1, auto: true, scope: 2, shape: [0.075, 0.1, 0.46] },
  pump: { type: 'shotgun', n: 'Pump shotgun', s: 'PMP', dmg: 10, rate: 0.9, mag: 5, spread: 0.075, range: 12, pellets: 10, auto: false, shape: [0.08, 0.09, 0.48] },
  tactical: { type: 'shotgun', n: 'Tactical shotgun', s: 'TAC', dmg: 8, rate: 0.42, mag: 8, spread: 0.07, range: 13, pellets: 9, auto: false, shape: [0.085, 0.1, 0.44] },
  sniper: { type: 'sniper', n: 'Bolt sniper', s: 'SNP', dmg: 95, rate: 1.2, mag: 5, spread: 0.001, range: 200, pellets: 1, auto: false, scope: 4, shape: [0.06, 0.09, 0.6] },
  heavy: { type: 'sniper', n: 'Heavy sniper', s: 'HVY', dmg: 135, rate: 1.8, mag: 4, spread: 0.001, range: 250, pellets: 1, auto: false, scope: 5, shape: [0.075, 0.11, 0.68] },
};
const GUN_TYPES = { pistol: { w: 3, ids: ['pistol', 'cannon'] }, smg: { w: 3, ids: ['smg', 'viper'] }, ar: { w: 3, ids: ['ar', 'vanguard'] }, shotgun: { w: 2, ids: ['pump', 'tactical'] }, sniper: { w: 1, ids: ['sniper', 'heavy'] } };
// healing: hp and/or shield restored, cap it can heal up to, use time in seconds, stack size; t is its fixed rarity colour
const HEALS = {
  bandage: { n: 'Bandage', s: 'BND', hp: 15, cap: 75, time: 2, stack: 6, t: 0, w: 4, count: 3 },
  medkit: { n: 'Medkit', s: 'MED', hp: 100, cap: 100, time: 6, stack: 2, t: 1, w: 1, count: 1 },
  cell: { n: 'Shield cell', s: 'CEL', sh: 25, cap: 50, time: 1.5, stack: 6, t: 1, w: 4, count: 2 },
  canister: { n: 'Shield canister', s: 'CAN', sh: 50, cap: 100, time: 4, stack: 3, t: 2, w: 2, count: 1 },
  stim: { n: 'Field stim', s: 'STM', hp: 25, sh: 25, cap: 100, time: 2, stack: 4, t: 3, w: 1, count: 1 },
};
const pick = tbl => { const e = Object.entries(tbl); let r = Math.random() * e.reduce((s, [, d]) => s + d.w, 0); for (const [k, d] of e) if ((r -= d.w) < 0) return k; return e[0][0]; };
const weaponMul = t => 1 + 0.07 * t; // each rarity step adds 7% damage
function rollWeapon(bias) { const t = rollTier(bias), id = GUN_TYPES[pick(GUN_TYPES)].ids[t >= 3 ? 1 : 0]; return { kind: 'weapon', id, t, mag: WEAPONS[id].mag }; }
function rollHeal() { const id = pick(HEALS); return { kind: 'heal', id, t: HEALS[id].t, count: HEALS[id].count }; }
function rollTier(bias) { const r = Math.random() + bias; return r > 1.25 ? 4 : r > 1.05 ? 3 : r > 0.85 ? 2 : r > 0.55 ? 1 : 0; }
function rollValue(bias) { let r = Math.random() * 11, it = VALUABLES[3]; for (const l of VALUABLES) if ((r -= l.w) < 0) { it = l; break; } const t = rollTier(bias); return { kind: 'value', n: it.n, v: Math.round(it.v * TIERS[t].m), t }; }
function rollFloor(bias) { const r = Math.random(); return r < 0.35 ? rollWeapon(bias) : r < 0.65 ? rollHeal() : r < 0.85 ? rollValue(bias) : { kind: 'ammo', t: 0, count: 30 }; }
const itemName = it => it.kind === 'weapon' ? `${TIERS[it.t].n} ${WEAPONS[it.id].n}` : it.kind === 'heal' ? `${HEALS[it.id].n}${it.count > 1 ? ' ×' + it.count : ''}` : it.kind === 'value' ? `${TIERS[it.t].n} ${it.n}` : `Ammo ×${it.count}`;
const loots = [], enemies = [], bolts = [], pickups = [];
const tierMats = TIERS.map(t => new THREE.MeshStandardMaterial({ color: 0, emissive: t.c, emissiveIntensity: 4 }));
const offMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x221000, emissiveIntensity: 1 });
const healBox = new THREE.BoxGeometry(0.36, 0.22, 0.28);
const itemGeos = { weapon: new THREE.BoxGeometry(0.75, 0.1, 0.16), heal: new THREE.CylinderGeometry(0.12, 0.12, 0.3, 12), value: new THREE.OctahedronGeometry(0.2), ammo: new THREE.BoxGeometry(0.3, 0.2, 0.2) };
function makeLoot(spec) {
  const g = new THREE.Group(); g.position.copy(spec.p);
  const tier = rollTier(spec.tier);
  if (spec.crate) {
    g.rotation.y = Math.random() * Math.PI;
    const body = new THREE.Mesh(boxGeo(1.3, 0.6, 0.8, 1), M.crateMat); body.position.y = 0.3; body.castShadow = body.receiveShadow = true;
    const lid = new THREE.Group(); lid.position.set(0, 0.6, -0.4);
    const lidM = new THREE.Mesh(boxGeo(1.34, 0.12, 0.84, 1), M.crateMat); lidM.position.set(0, 0.06, 0.42); lidM.castShadow = true; lid.add(lidM);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.05, 0.82), tierMats[tier]); strip.position.y = 0.48;
    g.add(body, lid, strip); scene.add(g);
    boxes.push(new THREE.Box3().setFromCenterAndSize(new V3(spec.p.x, spec.p.y + 0.35, spec.p.z), new V3(1.2, 0.7, 1.2)));
    return { g, lid, strip, p: spec.p.clone(), crate: true, tier, bias: spec.tier + tier * 0.1, done: false, hold: 1.1 };
  }
  const it = spec.item || rollFloor(spec.tier);
  const mat = it.kind === 'heal' ? (HEALS[it.id].sh && !HEALS[it.id].hp ? M.shieldMat : M.medMat) : it.kind === 'ammo' ? M.ammoMat : tierMats[it.t];
  let gem;
  if (it.kind === 'weapon') { gem = new THREE.Group(); gunParts(gem, it); gem.scale.setScalar(1.7); gem.rotation.z = Math.PI / 2 * 0; }
  else gem = new THREE.Mesh(it.kind === 'heal' && HEALS[it.id].hp ? healBox : itemGeos[it.kind], mat);
  gem.position.y = 0.45;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTex, color: it.kind === 'heal' ? '#' + mat.emissive.getHexString() : TIERS[it.t].c, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55 }));
  glow.scale.setScalar(it.kind === 'weapon' ? 1.1 : 0.9); glow.position.y = 0.2; glow.material.opacity = 0.4;
  g.add(gem, glow); scene.add(g);
  return { g, gem, p: spec.p.clone(), crate: false, item: it, done: false, hold: 0 };
}

// extraction flare
const exfil = new THREE.Group(); scene.add(exfil); exfil.visible = false; // shortcut: extraction removed from the battle royale; the flare stays for a later mode
{
  const beamTex = (() => { const c = document.createElement('canvas'); c.width = 4; c.height = 128; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,1)'); g.fillStyle = gr; g.fillRect(0, 0, 4, 128); return new THREE.CanvasTexture(c); })();
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.6, 120, 24, 1, true), new THREE.MeshBasicMaterial({ map: beamTex, color: new THREE.Color(0.4, 2.2, 0.9), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  beam.position.y = 60;
  const ring = new THREE.Mesh(new THREE.RingGeometry(3.6, 4, 64), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 3, 1.2), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06;
  const flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTex, color: new THREE.Color(1, 4, 1.8), blending: THREE.AdditiveBlending, depthWrite: false })); flare.scale.setScalar(2); flare.position.y = 0.5;
  const L = new THREE.PointLight(0x4dff8a, 40, 18, 2); L.position.y = 1.5;
  exfil.add(beam, ring, flare, L); exfil.userData = { ring, L };
}
const EXFILS = [new V3(150, 0, 150), new V3(-150, 0, -150), new V3(300, 0, -260), new V3(-300, 0, -270), new V3(-150, 0, 160)];

// ---------- post-processing ----------
const LensShader = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, damage: { value: 0 }, aberr: { value: 0.002 } },
  vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `uniform sampler2D tDiffuse;uniform float time,damage,aberr;varying vec2 vUv;
  void main(){vec2 d=vUv-.5;float r2=dot(d,d);vec2 o=d*aberr*(1.+r2*4.);
  vec3 c=vec3(texture2D(tDiffuse,vUv+o).r,texture2D(tDiffuse,vUv).g,texture2D(tDiffuse,vUv-o).b);
  c=c*vec3(1.03,1.,.96)+vec3(-.008,.004,.014)*(1.-c);         // warm highs, cool lows
  float vig=smoothstep(.75,.15,r2*1.7);c*=mix(.62,1.,vig);
  c=mix(c,vec3(.55,0.,0.),damage*(1.-vig)*.85);
  float g=fract(sin(dot(vUv*vec2(1227.9898,778.233),vec2(12.9898,78.233)))*43758.5453);c+=(g-.5)*.008; // static grain: animated grain read as flicker
  gl_FragColor=vec4(c,1.);}`,
};
let composer, lensPass; const dbgPasses = [];
// flicker hunt: F6-F9 toggle effects one by one, F10 shadows, F11 is the browser's
addEventListener('keydown', e => {
  const i = ['F6', 'F7', 'F8', 'F9'].indexOf(e.code);
  if (i >= 0 && dbgPasses[i]) { e.preventDefault(); const [n, p] = dbgPasses[i]; p.enabled = !p.enabled; toast(`${n}: ${p.enabled ? 'on' : 'OFF'} (${e.code})`); }
  if (e.code === 'F10') { e.preventDefault(); sun.castShadow = !sun.castShadow; toast(`Shadows: ${sun.castShadow ? 'on' : 'OFF'} (F10)`); }
});
function buildComposer(q) {
  composer?.dispose();
  renderer.setPixelRatio(q.pr);
  composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth * q.pr, innerHeight * q.pr, { samples: q.aa ? 4 : 0, type: THREE.HalfFloatType })); // MSAA: edges stop crawling
  composer.setPixelRatio(q.pr);
  composer.addPass(new RenderPass(scene, camera));
  dbgPasses.length = 0;
  if (q.ao) { const ao = new GTAOPass(scene, camera, innerWidth, innerHeight); ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1, scale: 1.2 }); ao.blendIntensity = 0.9; composer.addPass(ao); dbgPasses.push(['Ambient occlusion', ao]); }
  if (q.bloom) { const b = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.22, 0.4, 2.4); composer.addPass(b); dbgPasses.push(['Bloom', b]); }
  composer.addPass(new OutputPass());
  if (q.aa) { const f = new FXAAPass(); composer.addPass(f); dbgPasses.push(['FXAA', f]); }
  composer.addPass(lensPass = new ShaderPass(LensShader)); dbgPasses.push(['Lens effect', lensPass]);
  resize();
}
function resize() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer?.setSize(innerWidth, innerHeight);
}
addEventListener('resize', resize);

// ---------- minimap ----------
const mapC = $('map'), mapX = mapC.getContext('2d'), mapBg = document.createElement('canvas');
const W2M = x => (x + 500) / 1000 * mapC.width;
function drawMapBg() {
  const S = mapC.width; mapBg.width = mapBg.height = S; const g = mapBg.getContext('2d');
  g.fillStyle = '#4a4630'; g.fillRect(0, 0, S, S);
  g.fillStyle = '#3b3b38'; g.fillRect(W2M(LOCATIONS[1].x - 70), W2M(LOCATIONS[1].z - 70), 140 / 1000 * S, 140 / 1000 * S);
  g.strokeStyle = '#2b2b2b'; g.lineWidth = Math.max(1.5, RW / 1000 * S);
  for (const L of LINES) { g.beginPath(); g.moveTo(W2M(-108), W2M(L)); g.lineTo(W2M(108), W2M(L)); g.moveTo(W2M(L), W2M(-108)); g.lineTo(W2M(L), W2M(108)); g.stroke(); }
  g.beginPath(); g.moveTo(W2M(-270), W2M(0)); g.lineTo(W2M(270), W2M(0)); g.moveTo(W2M(0), W2M(-270)); g.lineTo(W2M(0), W2M(270)); g.stroke();
  for (const b of boxes) { if (b.max.y < 1.5) continue; g.fillStyle = b.max.y > 12 ? '#d8c8ae' : '#9a907f'; g.fillRect(W2M(b.min.x), W2M(b.min.z), Math.max(1, (b.max.x - b.min.x) / 1000 * S), Math.max(1, (b.max.z - b.min.z) / 1000 * S)); }
  g.font = `600 ${Math.round(S / 24)}px "Chakra Petch", sans-serif`; g.textAlign = 'center';
  for (const l of LOCATIONS) { const y = W2M(l.z) - S / 14; g.font = `600 ${Math.round(S / (l.small ? 32 : 24))}px "Chakra Petch", sans-serif`; g.fillStyle = 'rgba(0,0,0,.6)'; g.fillText(l.n, W2M(l.x) + 1, y + 1); g.fillStyle = l.built ? '#fff' : '#cfc6b8'; g.fillText(l.n, W2M(l.x), y); }
}
let mapBig = false;
function drawMap() {
  const S = mapC.width, g = mapX;
  g.drawImage(mapBg, 0, 0);
  if (state === 'plane') { g.strokeStyle = 'rgba(255,255,255,.8)'; g.setLineDash([6, 6]); g.lineWidth = 2; g.beginPath(); g.moveTo(W2M(flight.a.x), W2M(flight.a.z)); g.lineTo(W2M(flight.b.x), W2M(flight.b.z)); g.stroke(); g.setLineDash([]); }
  if (zone.centers.length) { g.lineWidth = 2; g.strokeStyle = '#b07bff'; g.beginPath(); g.arc(W2M(zone.c.x), W2M(zone.c.z), zone.r / 1000 * S, 0, 7); g.stroke(); g.strokeStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(W2M(zone.to.x), W2M(zone.to.z), zone.toR / 1000 * S, 0, 7); g.stroke(); }
  g.fillStyle = '#7fb8ff'; for (const e of enemies) if (e.team === ME.team && e.kind === 'bot' && !e.dead && !e.hide) { g.beginPath(); g.arc(W2M(e.pos.x), W2M(e.pos.z), S / 70, 0, 7); g.fill(); }
  const p = state === 'plane' ? carrier.position : P.pos;
  g.save(); g.translate(W2M(p.x), W2M(p.z)); g.rotate(-P.yaw); g.fillStyle = '#ffb340'; g.strokeStyle = '#000'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, -S / 40); g.lineTo(S / 60, S / 55); g.lineTo(-S / 60, S / 55); g.closePath(); g.fill(); g.stroke(); g.restore();
}
function toggleMap() { mapBig = !mapBig; mapC.classList.toggle('big', mapBig); }
mapC.addEventListener('click', toggleMap);

// ---------- game state ----------
const RAID = 600; // fail-safe; the zone ends the match well before this
const P = { pos: new V3(), vel: new V3(), vy: 0, yaw: 0, pitch: 0, hp: 100, sh: 0, useT: 0, reserve: 60, reload: 0, nextShot: 0, kick: 0, bob: 0, ground: true, climb: null, airT: 0, sprintK: 0, eye: 1.65, dip: 0, slide: 0, swayX: 0, swayY: 0, ads: 0, pick: 0, down: false, out: false, bleed: 0, killer: null };
let state = 'menu', clock = 0, raidT = RAID, carried = [], kills = 0, searchT = 0, exT = 0, dmg = 0, shake = 0, paused = false;
let built = '', levelBoxes = 0, carrier, player, glider;
const flight = { a: new V3(), b: new V3(), dir: new V3(), t: 0, len: 0 };
const input = { f: 0, b: 0, l: 0, r: 0, sprint: false, fire: false, fireEdge: false, use: false, jump: false, jx: 0, jy: 0 };

async function build(q) {
  $('play').disabled = true; $('load').textContent = 'Loading models…'; $('load').classList.remove('hide');
  await Promise.all([loadCharacter(), loadProps()]);
  const load = $('load'); load.classList.remove('hide');
  await buildMaterials(q, t => load.textContent = t);
  load.textContent = 'Building Ashford…'; await nextFrame();
  for (const m of [...statics.children]) { if (!m.userData.shared) m.geometry.dispose(); statics.remove(m); }
  boxes.length = 0; dynProps.length = 0; lampSpots.length = 0; ladders.length = 0; navNodes.length = 0; spawnPts.loot = []; spawnPts.walkers = []; spawnPts.drones = [];
  const rand = rng(1234);
  addPlane(0, 0, 1200, 1200, M.terrain, 0, 16);
  makeWallMats(); buildTown(rand); buildYard(LOCATIONS[1].x, LOCATIONS[1].z); buildOutposts(rand);
  flushStatics(); flushProps(); buildFoliage(q);
  for (const l of lamps) scene.remove(l);
  lamps.length = 0;
  for (let i = 0; i < q.lamps; i++) { const L = new THREE.PointLight(0xff9a4a, 90, 26, 2); scene.add(L); lamps.push(L); }
  camera.add(gun); gun.scale.setScalar(0.8);
  if (carrier) scene.remove(carrier); carrier = makeCarrier(); carrier.visible = false; scene.add(carrier);
  if (player) scene.remove(player.g); player = makeHuman(cfg.skin.suit, cfg.skin.trim, cfg.skin.visor, true); player.g.visible = false; scene.add(player.g);
  glider = makeGlider(); glider.visible = false; player.g.add(glider);
  sun.shadow.mapSize.set(q.shadow, q.shadow); sun.shadow.map?.dispose(); sun.shadow.map = null;
  buildComposer(q);
  drawMapBg();
  built = qName; levelBoxes = boxes.length;
  load.classList.add('hide'); $('play').disabled = false;
  navQ = null; setTimeout(() => buildNav().then(buildPhysics), 300);
}

async function startRaid(nm) { // nm: the server's start message for an online match
  readyT = 0; $('play').textContent = 'Ready'; resetPose(player); if (partnerRig) partnerRig.g.visible = false;
  audioInit();
  if (built !== qName) await build(Q[qName]);
  boxes.length = levelBoxes; // drop crate colliders from the last raid
  for (const l of loots) scene.remove(l.g); loots.length = 0;
  for (const e of enemies) scene.remove(e.g); enemies.length = 0;
  for (const b of bolts) scene.remove(b.m); bolts.length = 0;
  for (const d of dmgNums) d.el.remove(); dmgNums.length = 0;
  net.remotes.clear(); lastHit = '';
  const R0 = Math.random; if (nm) Math.random = rng(nm.seed); // same loot for every online player
  let lid = 0; for (const s of spawnPts.loot) if (Math.random() < 0.85) { const l = makeLoot(s); l.id = `i${lid++}`; loots.push(l); }
  Math.random = R0; gridN = -1;
  // wardens and drones are kept for other modes; the 20-player drop uses bots (solo) or real players (online)
  exfil.position.copy(EXFILS[nm ? nm.exfil : Math.floor(Math.random() * EXFILS.length)]);
  setTimeOfDay(['day', 'sunset', 'night'][nm ? nm.seed % 3 : Math.floor(Math.random() * 3)]);
  // flight path: a straight line across the map that passes near town
  const ang = nm ? nm.ang : Math.random() * Math.PI * 2, off = nm ? nm.off : (Math.random() - 0.5) * 160;
  flight.dir.set(Math.cos(ang), 0, Math.sin(ang));
  const side = new V3(-flight.dir.z, 0, flight.dir.x).multiplyScalar(off);
  flight.a.copy(side).addScaledVector(flight.dir, -480).setY(210); flight.b.copy(side).addScaledVector(flight.dir, 480).setY(210);
  flight.t = 0; flight.len = 960;
  zoneStart(nm ? rng(nm.seed ^ 0x5eed) : Math.random); clearSquad(); pickups.length = 0; net.puppets.clear();
  lobbySkill = 0.2 + Math.random() * 0.25; // some lobbies are tougher than others
  net.host = nm ? nm.host : 0;
  const nBots = nm ? (nm.host === net.id ? nm.bots || 0 : 0) : 29;
  for (let i = 0; i < nBots; i++) { const b = makeBot(i); const N = teamSize(); b.team = nm ? 1000 + i : i < N - 1 ? 0 : 1 + Math.floor((i - (N - 1)) / N); if (b.team === 0) { if (N === 2) b.name = 'Partner'; b.skill = 0.55; } enemies.push(b); }
  carrier.position.copy(flight.a); carrier.rotation.set(0, Math.atan2(flight.dir.x, flight.dir.z), 0); carrier.visible = true;
  inv.fill(null); sel = 0; equip();
  Object.assign(P, { down: false, out: false, bleed: 0, killer: null, hp: 100, sh: 0, useT: 0, reserve: 60, reload: 0, vy: 0, kick: 0, climb: null, yaw: Math.atan2(-flight.dir.x, -flight.dir.z), pitch: -0.3 });
  P.vel.set(0, 0, 0);
  raidT = RAID; carried = []; kills = 0; searchT = exT = dmg = 0;
  state = 'plane'; player.g.visible = false;
  $('menu').classList.add('hide'); $('result').classList.add('hide'); $('hud').classList.remove('hide'); $('chat').classList.remove('hide'); $('chatLog').replaceChildren(); $('fsHud')?.classList.remove('hide');
  if (isTouch) { $('touch').classList.remove('hide'); document.body.classList.add('touchdev'); }
  banner(isTouch ? 'Tap JUMP to drop' : 'Press Space to drop', 4);
  lockPointer();
}

function endRaid(how) {
  if (state === 'over') return;
  state = 'over'; document.exitPointerLock?.();
  if (wind) { wind.gain.value = 0; hum.gain.value = 0; }
  const won = how === 'victory';
  const place = won ? 1 : Math.max(1, new Set(enemies.filter(e => (e.kind === 'bot' || e.kind === 'remote') && !e.dead && e.team !== ME.team).map(e => e.team ?? e.id)).size + 1);
  const value = carried.reduce((s, l) => s + (l.v || 0), 0) + kills * 50 + Math.max(0, 31 - place) * 10 + (won ? 500 : 0);
  save.stash += value; save.best = Math.max(save.best, value); save.games = (save.games || 0) + 1; if (how !== 'quit') { save.placeSum = (save.placeSum || 0) + place; save.placed = (save.placed || 0) + 1; if (place <= 5) save.top5 = (save.top5 || 0) + 1; save.bestKills = Math.max(save.bestKills || 0, kills); } save.kills = (save.kills || 0) + kills; if (won) save.wins = (save.wins || 0) + 1; store.set(save); cloudSave();
  if (net.on) { net.on = false; net.was = true; const ws = net.ws; net.ws = null; ws?.close(); }
  $('rTitle').textContent = won ? '#1 · Last team standing' : `#${place} of ${Math.ceil(30 / teamSize())}`;
  $('rTitle').style.color = won ? 'var(--sage)' : 'var(--ink)';
  $('rSub').textContent = won ? `You won with ${kills} kill${kills === 1 ? '' : 's'}.` : how === 'quit' ? 'You left the match.' : `${lastHit ? `Eliminated by ${lastHit}` : 'Eliminated'}. ${kills} kill${kills === 1 ? '' : 's'}.`;
  $('rLoot').innerHTML = '';
  for (const l of [{ n: `Placement #${place}`, v: Math.max(0, 31 - place) * 10 + (won ? 500 : 0) }, ...(kills ? [{ n: `Eliminations ×${kills}`, v: kills * 50 }] : []), ...carried]) {
    const li = document.createElement('li'); const a = document.createElement('span'), b = document.createElement('span');
    a.textContent = l.n; if (l.t !== undefined) a.style.color = TIERS[l.t].c; b.textContent = `${l.v} cr`; li.append(a, b); $('rLoot').append(li);
  }
  $('rVal').textContent = `+${value} cr`; $('rStash').textContent = `${save.stash} cr`;
  $('hud').classList.add('hide'); $('chat').classList.add('hide'); closeChat(); $('touch').classList.add('hide'); $('result').classList.remove('hide'); $('fsHud')?.classList.add('hide');
  player.g.visible = false; carrier.visible = false; zoneMesh.visible = false; zone.centers = [];
  showMenuStats();
}
function showMenuStats() {
  $('mStash').textContent = `${save.stash} cr`; $('mBest').textContent = String(save.kills || 0); $('mWins').textContent = String(save.wins || 0);
  const g = save.games || 0, rows = [['Matches', g], ['Wins', save.wins || 0], ['Top 5s', save.top5 || 0], ['Avg placement', save.placed ? `#${(save.placeSum / save.placed).toFixed(1)}` : '–'], ['Eliminations', save.kills || 0], ['Elims per match', g ? ((save.kills || 0) / g).toFixed(1) : '–'], ['Best match', `${save.bestKills || 0} elims`], ['Win rate', g ? `${Math.round((save.wins || 0) / g * 100)}%` : '–'], ['Credits', `${save.stash} cr`]];
  $('statsGrid').replaceChildren(...rows.map(([k, v]) => { const d = document.createElement('div'), i = document.createElement('i'), b = document.createElement('b'); i.textContent = k; b.textContent = String(v); d.append(i, b); return d; }));
}
// lobby tabs
document.querySelectorAll('#tabs button').forEach(b => b.addEventListener('click', () => {
  for (const x of document.querySelectorAll('#tabs button')) x.classList.toggle('on', x === b);
  for (const t of ['play', 'locker', 'stats', 'friends']) for (const el of document.querySelectorAll(`.tab-${t}`)) el.classList.toggle('hide', t !== b.dataset.tab);
}));
$('copyLink').addEventListener('click', () => navigator.clipboard?.writeText(location.href.split('#')[0]).then(() => toast('Invite link copied'), () => toast(location.href)));
// ---------- text chat: Enter opens it, team or whole lobby ----------
const MATE_REPLIES = ['Copy.', 'On it.', 'Got your back.', 'Moving.', 'Roger that.', 'Need shields.', 'Push with me.', 'Careful, heard shots.'];
function chatLine(from, text, to) {
  const d = document.createElement('div'), b = document.createElement('b'), t = document.createElement('span');
  b.className = to; b.textContent = `${to === 'team' ? '[Team] ' : ''}${from}:`; t.textContent = text; d.append(b, t);
  $('chatLog').append(d); while ($('chatLog').children.length > 8) $('chatLog').firstChild.remove();
}
function openChat() { $('chat').classList.add('open'); for (const k of ['f', 'b', 'l', 'r']) input[k] = 0; input.fire = input.use = input.sprint = false; $('chatIn').focus(); }
function closeChat() { $('chat').classList.remove('open'); $('chatIn').value = ''; $('chatIn').blur(); }
$('chatIn').addEventListener('keydown', e => { if (e.code === 'Escape') { e.preventDefault(); closeChat(); } });
$('chatForm').addEventListener('submit', e => {
  e.preventDefault(); const text = $('chatIn').value.trim().slice(0, 120), to = $('chatTo').value; closeChat(); if (!text) return;
  if (net.on && to === 'all') return net.send({ t: 'chat', text });
  chatLine(($('pname').value || 'You').slice(0, 16), text, to);
  const mate = to === 'team' && enemies.find(b => b.kind === 'bot' && b.team === ME.team && !b.dead);
  if (mate) setTimeout(() => chatLine(mate.name, MATE_REPLIES[Math.floor(Math.random() * MATE_REPLIES.length)], 'team'), 900 + Math.random() * 1200);
});

// ---------- HUD helpers ----------
function toast(t, color) { const d = document.createElement('div'); d.textContent = t; if (color) d.style.borderLeft = `4px solid ${color}`; $('toasts').append(d); setTimeout(() => d.remove(), 3300); }
let bannerT = 0; function banner(t, s = 2) { $('banner').textContent = t; bannerT = s; }
function hitMarker(head) { const h = $('hitm'); h.style.borderColor = head ? '#ff5040' : '#fff'; h.style.opacity = 1; setTimeout(() => h.style.opacity = 0, 90); }

// ---------- input ----------
function lockPointer() { if (isTouch) return; try { const r = renderer.domElement.requestPointerLock(); r?.catch?.(() => {}); } catch {} }
const locked = () => document.pointerLockElement === renderer.domElement;
const active = () => state === 'plane' || state === 'fall' || state === 'glide' || state === 'play';
let lockedOnce = false;
document.addEventListener('pointerlockchange', () => {
  if (locked() && !$('settings').classList.contains('hide')) document.exitPointerLock();
  else if (locked()) { lockedOnce = true; paused = false; $('pause').classList.add('hide'); }
  else if (lockedOnce && active()) { paused = true; $('pause').classList.remove('hide'); }
});
const ARROWS = { ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'left', ArrowRight: 'right' }, MOVE = { forward: 'f', back: 'b', left: 'l', right: 'r' };
const act = code => { for (const k in cfg.keys) if (cfg.keys[k] === code) return k; return ARROWS[code]; };
addEventListener('keydown', e => {
  if (document.activeElement === $('chatIn')) return; // typing in chat
  if (e.code === 'Enter' && active()) { e.preventDefault(); return openChat(); }
  const a = act(e.code);
  if (MOVE[a]) input[MOVE[a]] = 1;
  if (a === 'sprint') input.sprint = true;
  if (a === 'use') { if (!e.repeat) input.useEdge = true; input.use = true; }
  if (e.code === 'Escape' && !$('settings').classList.contains('hide')) { $('closeSettings').click(); return; }
  if (e.code === 'Escape' && active() && locked()) { document.exitPointerLock(); return; } // with keyboard lock in full screen, Esc reaches the page
  if (e.code === 'Escape' && active() && paused && !isTouch) { paused = false; $('pause').classList.add('hide'); lockPointer(); }
  else if (e.code === 'Escape' && active() && !locked()) { paused = true; $('pause').classList.remove('hide'); }
  if (a === 'crouch') input.crouch = true;
  if (a === 'reload') startReload();
  if (a === 'map' && active()) toggleMap();
  if (a === 'jump') { if (!e.repeat) input.jump = true; if (active()) e.preventDefault(); }
  if (a === 'fire' && !e.repeat) { input.fire = true; input.fireEdge = true; }
  if (a === 'view' && !e.repeat && active()) toggleView();
  if (/^Digit[1-5]$/.test(e.code) && state === 'play') select(+e.code[5] - 1);
});
addEventListener('wheel', e => { if (state === 'play' && !paused) select((sel + (e.deltaY > 0 ? 1 : 4)) % 5); }, { passive: true });
addEventListener('keyup', e => {
  const a = act(e.code);
  if (MOVE[a]) input[MOVE[a]] = 0;
  if (a === 'sprint') input.sprint = false;
  if (a === 'use') input.use = false;
  if (a === 'crouch') input.crouch = false;
  if (a === 'fire') input.fire = false;
});
addEventListener('blur', () => { for (const k of ['f', 'b', 'l', 'r']) input[k] = 0; input.fire = input.use = input.sprint = false; });
function look(dx, dy, s) { P.swayX = clamp((P.swayX || 0) + dx * 0.0004, -0.04, 0.04); P.swayY = clamp((P.swayY || 0) + dy * 0.0004, -0.04, 0.04); P.yaw -= dx * s; P.pitch = clamp(P.pitch - dy * s * (cfg.invertY ? -1 : 1), -1.45, 1.45); }
const menuOpen = () => paused || !$('settings').classList.contains('hide');
renderer.domElement.addEventListener('mousedown', e => {
  if (isTouch || !active() || menuOpen()) return;
  if (!locked()) lockPointer();
  if (e.button === 0) { input.fire = true; input.fireEdge = true; }
  if (e.button === 2) mouseAds = input.ads = true;
});
let mouseAds = false;
renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());
addEventListener('mouseup', e => { if (e.button === 0) input.fire = false; if (e.button === 2) mouseAds = input.ads = false; });
addEventListener('mousemove', e => {
  if (isTouch || !active() || paused) return;
  if (locked() || e.buttons) look(e.movementX, e.movementY, 0.0022 * cfg.sens * camera.fov / cfg.fov); // drag-to-look if pointer lock is refused
});
$('resume').addEventListener('click', () => { paused = false; $('pause').classList.add('hide'); lockPointer(); });

if (isTouch) {
  $('keys').textContent = 'Left thumb moves, right thumb aims. JUMP drops from the aircraft and opens the glider. Hold FIRE to shoot, hold USE to search or climb. Tap the map to enlarge it.';
  let stickId = null, lookId = null, sx = 0, sy = 0, lx = 0, ly = 0;
  const knob = $('knob');
  $('stick').addEventListener('pointerdown', e => { stickId = e.pointerId; sx = e.clientX; sy = e.clientY; knob.style.display = 'block'; knob.style.left = sx + 'px'; knob.style.top = sy + 'px'; e.target.setPointerCapture(e.pointerId); });
  $('look').addEventListener('pointerdown', e => { lookId = e.pointerId; lx = e.clientX; ly = e.clientY; e.target.setPointerCapture(e.pointerId); });
  addEventListener('pointermove', e => {
    if (e.pointerId === stickId) {
      const dx = clamp((e.clientX - sx) / 50, -1, 1), dy = clamp((e.clientY - sy) / 50, -1, 1);
      input.jx = dx; input.jy = dy; input.sprint = Math.hypot(dx, dy) > 0.95;
      knob.firstElementChild.style.transform = `translate(${dx * 30}px,${dy * 30}px)`;
    } else if (e.pointerId === lookId) { look(e.clientX - lx, e.clientY - ly, 0.005 * cfg.tsens); lx = e.clientX; ly = e.clientY; }
  });
  const up = e => { if (e.pointerId === stickId) { stickId = null; input.jx = input.jy = 0; input.sprint = false; knob.style.display = 'none'; } if (e.pointerId === lookId) lookId = null; };
  addEventListener('pointerup', up); addEventListener('pointercancel', up);
  const hold = (id, key) => { const b = $(id); b.addEventListener('pointerdown', e => { input[key] = true; if (key === 'fire') input.fireEdge = true; e.preventDefault(); }); if (key !== 'jump') for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => input[key] = false); };
  hold('bFire', 'fire'); hold('bUse', 'use'); hold('bJump', 'jump');
  $('bRel').addEventListener('pointerdown', startReload);
}

$('play').addEventListener('click', () => { // ready up
  if (cfg.online) return netConnect();
  if (readyT > 0) { readyT = 0; $('play').textContent = 'Ready'; return; }
  readyT = 1.2; $('play').textContent = 'Dropping in… (click to cancel)';
});
// full screen: only from a click, and some browsers (iPhone Safari) refuse it, so hide the buttons there
const fsEl = document.documentElement, canFs = !!(fsEl.requestFullscreen || fsEl.webkitRequestFullscreen);
function toggleFullscreen() {
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document)?.catch?.(() => {});
    else (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen).call(fsEl)?.then?.(() => { navigator.keyboard?.lock?.(['Escape']).catch(() => {}); if (active()) lockPointer(); }, () => {}); // keyboard lock: a tap of Esc pauses, holding it leaves full screen
  } catch {}
}
for (const id of ['fsMenu', 'fsHud']) { $(id).addEventListener('click', toggleFullscreen); if (!canFs) $(id).remove(); }
$('again').addEventListener('click', () => { if (net.was) { net.was = false; $('result').classList.add('hide'); netConnect(); } else startRaid(); });

// ---------- the drop ----------
function flyCarrier(dt) {
  flight.t += 45 * dt;
  carrier.position.lerpVectors(flight.a, flight.b, flight.t / flight.len);
  for (const r of carrier.userData.rotors) r.rotation.y += dt * 25;
  if (flight.t > flight.len + 200) carrier.visible = false;
}
function updatePlane(dt) {
  if (hum) hum.gain.value = 0.18;
  if (input.jump || flight.t >= flight.len - 40) {
    input.jump = false;
    state = 'fall'; P.airT = 0;
    P.pos.copy(carrier.position).addScaledVector(flight.dir, -12).add(new V3(0, -3, 0));
    P.vel.copy(flight.dir).multiplyScalar(12); P.vy = -2;
    player.g.visible = true; glider.visible = false;
    banner(isTouch ? 'JUMP opens the glider' : 'Space opens the glider. W dives, S slows.', 3);
    if (hum) hum.gain.value = 0.06;
  }
}
function updateAir(dt) {
  P.airT += dt;
  const fwd = tmpV.set(-Math.sin(P.yaw), 0, -Math.cos(P.yaw)), right = tmpV2.set(-fwd.z, 0, fwd.x);
  const mz = clamp(input.f - input.b - input.jy, -1, 1), mx = clamp(input.r - input.l + input.jx, -1, 1);
  const gliding = state === 'glide';
  const hs = gliding ? 15 + 5 * mz : (mz > 0 ? 6 + 20 * mz : 6 + 4 * mz);
  const want = tmpV3.copy(fwd).multiplyScalar(hs).addScaledVector(right, mx * (gliding ? 6 : 8));
  const vyT = gliding ? -(6 + 4 * mz) : -(40 + 22 * Math.max(mz, 0));
  P.vel.lerp(want, 1 - Math.exp(-(gliding ? 1.5 : 2) * dt));
  P.vy += (vyT - P.vy) * (1 - Math.exp(-1.5 * dt));
  P.pos.addScaledVector(P.vel, dt); P.pos.y += P.vy * dt;
  collide(P.pos, 0.5, P.pos.y, 2);
  const ground = groundAt(P.pos.x, P.pos.z, P.pos.y);
  if (!gliding && P.airT > 0.6 && (input.jump || P.pos.y - ground < 70)) { state = 'glide'; glider.visible = true; sfx('open'); }
  input.jump = false;
  // pose: belly-down freefall, hanging upright under the glider
  const pr = player;
  pr.g.position.copy(P.pos); pr.g.rotation.y = P.yaw + Math.PI;
  pr.hips.rotation.x = lerp(pr.hips.rotation.x, gliding ? 0.15 * mz : 1.25 + 0.25 * mz, 1 - Math.exp(-4 * dt));
  pr.hips.rotation.z = lerp(pr.hips.rotation.z, -mx * 0.3, 1 - Math.exp(-4 * dt));
  const arm = gliding ? 2.7 : 1.3 + Math.sin(clock * 9) * 0.05;
  pr.armL.rotation.set(0, 0, -arm); pr.armR.rotation.set(0, 0, arm); pr.gun.visible = false;
  pr.legL.rotation.x = gliding ? 0.1 : 0.3; pr.legR.rotation.x = gliding ? -0.1 : 0.4;
  glider.rotation.x = -pr.hips.rotation.x; animRig(pr, dt, 'air');
  const body = pr.g.children[0], k = 1 - Math.exp(-3 * dt); // tilt the whole body: belly-down dive, banking into turns under the glider
  if (body && pr.mixer) {
    body.rotation.x = lerp(body.rotation.x, gliding ? 0.12 * mz + Math.sin(clock * 1.3) * 0.03 : 1.2 + 0.3 * mz, k);
    body.rotation.z = lerp(body.rotation.z, -mx * (gliding ? 0.35 : 0.55), k);
    body.position.set(0, 0.95 * (1 - Math.cos(body.rotation.x)), -0.95 * Math.sin(body.rotation.x));
    glider.rotation.z = body.rotation.z * 0.8;
  }
  if (wind) wind.gain.value = gliding ? 0.06 : 0.12 + 0.1 * Math.max(mz, 0);
  if (P.pos.y <= ground + 0.01) land(ground);
}
function land(ground) {
  state = 'play'; P.pos.y = ground; P.vy = 0; P.vel.multiplyScalar(0.3); P.ground = true;
  player.g.visible = false; glider.visible = false; player.hips.rotation.set(0, 0, 0); player.g.children[0]?.rotation.set(0, 0, 0); player.g.children[0]?.position.set(0, 0, 0); glider.rotation.z = 0; player.armR.rotation.set(-1.25, 0, 0); player.armL.rotation.set(-1.35, 0, 0.45);
  shake = 0.35; burst(P.pos.clone().setY(ground + 0.1), 40, [0.6, 0.5, 0.4], 5, 0.5);
  banner('Loot up. Last team standing wins.', 3);
  if (wind) { wind.gain.value = 0; hum.gain.value = 0; }
  P.pitch = 0;
}

// ---------- on foot ----------
function startReload() { const s = inv[sel]; if (!s || s.kind !== 'weapon' || P.reload > 0 || s.mag >= WEAPONS[s.id].mag || P.reserve === 0 || state !== 'play') return; const ty = WEAPONS[s.id].type; P.reload = ty === 'shotgun' ? 2.4 : ty === 'sniper' ? 2.2 : 1.6; sfx('click'); }
const fwdV = new V3(), eye = new V3();
function hearShot(p, r) {
  for (const e of enemies) if (!e.dead && e.state !== 'combat' && e.pos.distanceTo(p) < r) { e.state = 'search'; e.searchT = 7; e.lastSeen.copy(p).add(new V3((Math.random() - 0.5) * 14, 0, (Math.random() - 0.5) * 14)); }
}
function fire(w, slot) {
  const def = WEAPONS[w], mul = weaponMul(slot.t);
  const ty = def.type;
  P.nextShot = clock + def.rate; slot.mag--; P.kick = ty === 'shotgun' || ty === 'sniper' ? 1.6 : 1; renderInv();
  sfx(ty === 'shotgun' ? 'boom' : 'shot', ty === 'shotgun' ? 0.7 : 0.8, ty === 'sniper' ? 2.2 : ty === 'smg' ? 1.5 : ty === 'pistol' ? 1.2 : 1);
  P.pitch = Math.min(1.45, P.pitch + (ty === 'sniper' ? 0.04 : ty === 'shotgun' ? 0.05 : 0.012) * (1 - 0.4 * (P.ads || 0))); P.yaw += (Math.random() - 0.5) * 0.006;
  muzzle.visible = true; muzzle.material.rotation = Math.random() * 6; flashLight.intensity = 30;
  hearShot(P.pos, 75);
  const spread = (def.spread + (input.sprint ? 0.04 : 0) + P.vel.length() * 0.002 + (P.ground ? 0 : 0.03)) * (1 - 0.6 * (P.ads || 0)) + (def.scope && P.ads < 0.9 ? 0.03 : 0);
  camera.getWorldDirection(fwdV);
  const sph = new THREE.Sphere();
  for (let k = 0; k < def.pellets; k++) {
    const d = tmpV3.copy(fwdV); d.x += (Math.random() - 0.5) * spread; d.y += (Math.random() - 0.5) * spread; d.z += (Math.random() - 0.5) * spread; d.normalize();
    ray.origin.copy(camera.position); ray.direction.copy(d);
    let best = 300, hitE = null, head = false;
    for (const b of boxes) if (ray.intersectBox(b, tmpV)) { const dd = tmpV.distanceTo(ray.origin); if (dd < best) best = dd; }
    if (d.y < 0) best = Math.min(best, -ray.origin.y / d.y);
    for (const e of enemies) {
      if (e.dead || e.hide || (e.kind === 'bot' && e.team === ME.team)) continue;
      for (const [c, r, h] of e.hitSpheres()) { sph.set(c, r); if (ray.intersectSphere(sph, tmpV)) { const dd = tmpV.distanceTo(ray.origin); if (dd < best) { best = dd; hitE = e; head = h; } } }
    }
    const ph = physHit(ray.origin, d, best);
    if (ph) { best = ph.t; hitE = null; physPush(ph.d, d, ray.at(best, new V3()), def.dmg * 0.9); }
    const hit = ray.at(best, new V3());
    if (k < 3) { muzzle.getWorldPosition(tmpV2); tracer(tmpV2, hit); if (net.on && k === 0) net.send({ t: 'fx', a: xyz(tmpV2), b: xyz(hit) }); }
    if (hitE) {
      const falloff = clamp(1 - (best - def.range) / (def.range * 2), 0.4, 1);
      damage(hitE, Math.round(def.dmg * mul * falloff * (head ? 1.75 : 1)), head, hit);
    } else if (best < 300) burst(hit, def.pellets > 1 ? 3 : 8, [2, 1.3, 0.5], 4, 1.5);
  }
}
function damage(e, n, head, at) {
  if (e.kind === 'remote') { net.send(e.isBot ? { t: 'bhit', i: e.i, dmg: n, head } : { t: 'hit', target: e.id, dmg: n, head }); hitMarker(head); sfx('hit', 0.4); dmgNumber(e, n, head ? '#ffd84a' : e.sh > 0 ? '#6cc4ff' : '#ffffff'); burst(at, 8, [1.2, 1.6, 2.2], 5, 1); return; }
  if (e.kind === 'bot' && !e.foe) { e.foe = ME; e.react = 0.3; }
  let shieldHit = false;
  if (e.sh > 0) { const a = Math.min(e.sh, n); e.sh -= a; shieldHit = true; if (e.sh <= 0) { sfx('crack', 0.7); burst(e.center(), 24, [0.6, 1.4, 3], 6, 1.5); } e.hp -= n - a; }
  else e.hp -= n;
  e.flash = 0.08; hitMarker(head); sfx('hit', 0.4);
  dmgNumber(e, n, head ? '#ffd84a' : shieldHit ? '#6cc4ff' : '#ffffff');
  if (e.state !== 'combat') { e.state = 'combat'; e.react = 0.3; e.lastSeen.copy(P.pos); e.seenAgo = 0; }
  burst(at, 8, shieldHit ? [0.6, 1.4, 3] : [1.2, 1.6, 2.2], 5, 1);
  if (e.hp <= 0) knockOrKill(e, 'You');
}
// damage numbers: hits on the same target within a second stack into one growing number
const dmgNums = [];
function dmgNumber(e, n, color) {
  let d = dmgNums.find(x => x.e === e && x.age < 1);
  if (!d) { const el = document.createElement('div'); el.className = 'dmg'; $('hud').append(el); d = { e, el, val: 0, age: 0, rise: 0, x: (Math.random() - 0.5) * 0.6 }; dmgNums.push(d); }
  d.val += n; d.age = 0; d.el.textContent = d.val; d.el.style.color = color;
  d.el.animate([{ transform: 'translate(-50%,-50%) scale(1.45)' }, { transform: 'translate(-50%,-50%) scale(1)' }], { duration: 160 });
}
function updateDmgNums(dt) {
  for (let i = dmgNums.length - 1; i >= 0; i--) {
    const d = dmgNums[i]; d.age += dt; if (d.age > 0.9) d.rise += dt * 1.2;
    const c = d.e.center(); proj.set(c.x + d.x, c.y + 0.8 + d.rise, c.z).project(camera);
    const vis = proj.z < 1 && d.age < 1.6;
    d.el.style.left = `${(proj.x * 0.5 + 0.5) * innerWidth / cfg.hudScale}px`; d.el.style.top = `${(-proj.y * 0.5 + 0.5) * innerHeight / cfg.hudScale}px`;
    d.el.style.opacity = vis ? clamp((1.6 - d.age) / 0.5, 0, 1) : 0;
    if (d.age >= 1.6) { d.el.remove(); dmgNums.splice(i, 1); }
  }
}
function kill(e, by = 'You') {
  e.dead = true; e.down = false; e.vy = 0; if (by === 'You') kills++;
  if (e.kind === 'bot') {
    e.rig.visor.emissiveIntensity = 0; sfx('boom', 0.4 * clamp(1 - e.pos.distanceTo(P.pos) / 150, 0, 1));
    toast(`${by} eliminated ${e.name}`, by === 'You' ? '#ffd84a' : undefined);
    if (net.on) net.send({ t: 'bkill', i: e.i, by });
    return drop(e.pos, [e.wpn, ...e.heals, ...e.bag].filter(Boolean).slice(0, 12));
  }
  burst(e.center(), e.kind === 'drone' ? 60 : 25, [3, 1.4, 0.4], 8, 3);
  if (e.kind === 'drone') { e.eyeM.emissiveIntensity = 0; boomLight.position.copy(e.g.position); boomLight.intensity = 120; sfx('boom', 0.8); }
  else { e.rig.visor.emissiveIntensity = 0; sfx('boom', 0.4); }
  toast(`${e.kind === 'drone' ? 'Drone' : 'Warden'} down  +120 cr`);
  spill(e.kind === 'drone' ? new V3(e.pos.x, groundAt(e.pos.x, e.pos.z, e.pos.y), e.pos.z) : e.pos, Math.random() < 0.5 ? [rollFloor(0.3), rollHeal()] : [rollFloor(0.3)]);
}
function spill(p, items, ids) { // drop items on the floor in a small fan around p
  items.forEach((it, i) => { const a = i / items.length * Math.PI * 2 + Math.random(); const q = new V3(p.x + Math.cos(a) * 1.3, 0, p.z + Math.sin(a) * 1.3); q.y = groundAt(q.x, q.z, p.y + 0.5); const l = makeLoot({ p: q, item: it }); if (ids) l.id = ids[i]; loots.push(l); });
}
function drop(p, items) { if (net.on) net.send({ t: 'spill', at: xyz(p), items }); else spill(p, items); } // online, the server hands out the ids
function openCrate(l, put = spill) { l.done = true; l.strip.material = offMat; l.lid.rotation.x = -1.9; put(l.p, [rollWeapon(l.bias + 0.15), rollHeal(), Math.random() < 0.6 ? rollValue(l.bias) : { kind: 'ammo', t: 0, count: 30 }]); }
function takeLoot(l, confirmed) {
  if (net.on && !confirmed) { if (!l.pending) { l.pending = true; net.send({ t: 'loot', id: l.id }); } return; } // first claim wins
  l.done = true; sfx('loot');
  if (l.crate) return openCrate(l, drop);
  pickups.push({ g: l.g, t: 0 }); P.pick = 0.08;
  const it = l.item, c = TIERS[it.t].c;
  if (it.kind === 'value') { carried.push(it); toast(`${itemName(it)}  ${it.v} cr`, c); }
  else if (it.kind === 'ammo') { P.reserve += it.count; toast(itemName(it), c); }
  else { toast(itemName(it), c); const old = addInv(it); if (old) drop(P.pos, [old]); }
}
// ---------- inventory: 5 slots for weapons and healing ----------
const inv = [null, null, null, null, null];
let sel = 0;
function addInv(it) {
  if (it.kind === 'heal') for (const s of inv) if (s && s.kind === 'heal' && s.id === it.id && s.count < HEALS[it.id].stack) {
    const add = Math.min(it.count, HEALS[it.id].stack - s.count); s.count += add; it.count -= add; if (!it.count) { renderInv(); return null; }
  }
  const empty = inv[sel] ? inv.indexOf(null) : sel;
  if (empty >= 0) { inv[empty] = it; if (empty === sel) equip(); renderInv(); return null; }
  const old = inv[sel]; inv[sel] = it; equip(); renderInv(); return old; // full: swap with the held item
}
function equip() { P.reload = 0; P.useT = 0; buildGun(inv[sel]); renderInv(); }
function select(i) { if (i === sel || i < 0 || i > 4) return; sel = i; equip(); sfx('click', 0.5); }
function renderInv() {
  $('inv').innerHTML = '';
  inv.forEach((s, i) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'slot' + (i === sel ? ' on' : '');
    b.setAttribute('aria-label', s ? itemName(s) : `Empty slot ${i + 1}`);
    const k = document.createElement('i'); k.textContent = i + 1; b.append(k);
    if (s) {
      b.style.borderColor = TIERS[s.t].c;
      const n = document.createElement('b'); n.textContent = s.kind === 'weapon' ? WEAPONS[s.id].s : HEALS[s.id].s;
      const c = document.createElement('small'); c.textContent = s.kind === 'weapon' ? s.mag : '×' + s.count;
      b.append(n, c);
    }
    b.addEventListener('pointerdown', e => { e.stopPropagation(); select(i); });
    $('inv').append(b);
  });
  const s = inv[sel];
  setText('held', s ? itemName(s) : 'Empty hands');
}
let lastHit = '';
function hurt(n, by, src) {
  if (state !== 'play' || P.out) return; if (by) lastHit = by; if (src) P.killer = src;
  if (P.down) { P.bleed -= n; dmg = 1; sfx('hurt', 0.4); if (P.bleed <= 0) playerOut(); return; }
  if (P.sh > 0) { const a = Math.min(P.sh, n); P.sh -= a; n -= a; if (P.sh <= 0) { sfx('crack'); toast('Shield broken', '#45a8ff'); } }
  P.hp -= n; dmg = 1; shake = 0.25; sfx('hurt', 0.6); P.useT = 0;
  if (P.hp <= 0) { P.hp = 0; teamUp(ME.team, ME) ? knockPlayer() : playerOut(); }
}
// ---------- duos: knocked players bleed out unless a teammate revives them; a team wipe finishes everyone ----------
const MODES = { solo: [1, 'Solo'], duo: [2, 'Duos'], trio: [3, 'Trios'], squad: [4, 'Squads'] };
const teamSize = () => net.on ? 1 : (MODES[cfg.mode] || MODES.solo)[0];
const canKnock = () => teamSize() > 1;
function teamUp(team, skip) { // is anyone on this team still standing?
  if (!canKnock()) return false;
  if (team === ME.team && skip !== ME && state === 'play' && !P.out && !P.down) return true;
  return enemies.some(b => b.kind === 'bot' && b !== skip && b.team === team && !b.dead && !b.down);
}
function downMate(e) { if (!canKnock()) return null; if (e.team === ME.team && P.down) return ME; return enemies.find(b => b.kind === 'bot' && b !== e && b.team === e.team && b.down && !b.dead) || null; }
function knockPlayer() { Object.assign(P, { down: true, bleed: 100, hp: 0, sh: 0, useT: 0, reload: 0, ads: 0 }); sfx('crack'); banner('Knocked! Crawl to your partner for a revive', 3); }
function revive(t) {
  if (t === ME) { P.down = false; P.hp = 30; banner('Revived', 2); sfx('loot'); }
  else { t.down = false; t.hp = 30; t.reviveT = 0; toast(`${t.name} is back up`, '#9cc5a1'); }
}
function playerOut() {
  P.down = false; P.hp = 0;
  const mate = enemies.find(b => b.kind === 'bot' && b.team === ME.team && !b.dead && !b.down);
  if (!mate) for (const b of enemies) if (b.kind === 'bot' && b.team === ME.team && b.down && !b.dead) kill(b, lastHit || 'The zone');
  startReplay(mate ? () => { P.out = true; banner(`Spectating ${mate.name}`, 3); } : () => endRaid('kia'));
}
function knockOrKill(e, by) {
  if (e.kind === 'bot' && !e.down && teamUp(e.team, e)) { Object.assign(e, { down: true, hp: 100, sh: 0, foe: null, reviveT: 0, knockBy: by }); toast(`${by} knocked ${e.name}`, by === 'You' ? '#ffd84a' : undefined); return; }
  kill(e, by);
  if (canKnock() && e.kind === 'bot' && !teamUp(e.team)) {
    for (const b of enemies) if (b.kind === 'bot' && b.team === e.team && b.down && !b.dead) kill(b, by);
    if (e.team === ME.team && P.down) playerOut();
  }
}
// ---------- elimination replay: the last 5 s from the killer's side ----------
const replayBuf = []; let replay = null, recT = 0;
function recordReplay(dt) {
  if ((recT -= dt) > 0) return; recT = 0.05;
  const b = [];
  for (const e of enemies) if (e.kind === 'bot' && !e.dead && e.mode === 'ground' && e.pos.distanceTo(P.pos) < 120) b.push([e, e.pos.x, e.pos.y, e.pos.z, e.yaw, e.down]);
  replayBuf.push({ x: P.pos.x, y: P.pos.y, z: P.pos.z, yaw: P.yaw, down: P.down, b }); if (replayBuf.length > 100) replayBuf.shift();
}
function startReplay(then) {
  if (net.on || replayBuf.length < 20) return then();
  replay = { i: 0, t: 0, then, frames: replayBuf.splice(0) };
  $('prompt').classList.add('hide'); gun.visible = false; $('scope').classList.add('hide');
  banner(`Replay · eliminated by ${lastHit || 'the zone'}`, 5);
}
function replayStep(dt) {
  const R = replay; R.t += dt * (R.i > R.frames.length - 20 ? 0.5 : 1); // slow motion for the last second
  const i = Math.min(R.frames.length - 1, Math.floor(R.t / 0.05)), f = R.frames[i], prev = R.frames[Math.max(0, i - 1)];
  R.i = i;
  player.g.visible = true; player.g.position.set(f.x, f.y, f.z); player.g.rotation.y = f.yaw + Math.PI;
  animRig(player, dt, f.down ? 'downed' : 'move', Math.hypot(f.x - prev.x, f.z - prev.z) / 0.05);
  let k = null;
  for (const [e, x, y, z, yaw, down] of f.b) {
    const p = prev.b.find(q => q[0] === e), sp = p ? Math.hypot(x - p[1], z - p[3]) / 0.05 : 0;
    e.g.visible = true; e.g.position.set(x, y, z); e.g.rotation.y = yaw; animRig(e.rig, dt, down ? 'crouch' : 'move', sp);
    if (e === P.killer) k = e.g.position;
  }
  const to = tmpV.set(f.x, f.y + 1, f.z);
  if (k) { fwdV.subVectors(to, k).setY(0).normalize(); camera.position.set(k.x, k.y + 2.1, k.z).addScaledVector(fwdV, -2.6).add(tmpV2.set(-fwdV.z, 0, fwdV.x).multiplyScalar(0.8)); }
  else camera.position.set(f.x + Math.sin(R.t * 0.4) * 7, f.y + 3.5, f.z + Math.cos(R.t * 0.4) * 7);
  camera.lookAt(to);
  if (R.t >= R.frames.length * 0.05 + 1 || input.useEdge) {
    replay = null; input.useEdge = false; player.g.visible = false;
    for (const e of enemies) if (e.kind === 'bot' && !e.hide) e.g.position.copy(e.pos);
    R.then();
  }
}

function updatePlayer(dt) {
  if (P.out) { input.fireEdge = false; return; }
  if (P.climb) { // ladder
    const L = P.climb; P.pos.x = L.p.x; P.pos.z = L.p.z; P.pos.y += 3.5 * dt; P.vel.set(0, 0, 0);
    if (P.pos.y >= L.top) { P.pos.y = L.top; P.pos.addScaledVector(L.n, -1.3); P.climb = null; }
    return;
  }
  camera.getWorldDirection(fwdV); fwdV.y = 0; fwdV.normalize();
  const right = tmpV2.set(-fwdV.z, 0, fwdV.x);
  let mx = input.r - input.l + input.jx, mz = input.f - input.b - input.jy;
  const ml = Math.hypot(mx, mz); if (ml > 1) { mx /= ml; mz /= ml; }
  const sprint = !P.down && input.sprint && mz > 0.3 && P.reload <= 0 && !input.crouch;
  if (input.crouch && !P.crouch && sprint === false && input.sprint && P.ground && P.vel.length() > 6) P.slide = 0.75; // slide out of a sprint
  P.crouch = input.crouch; P.slide = Math.max(0, (P.slide || 0) - dt);
  const speed = P.down ? 1.3 : P.slide > 0 ? 9.5 * P.slide / 0.75 + 3 : P.useT > 0 ? 2 : P.crouch ? 2.6 : sprint ? 7.6 : 4.6;
  P.sprintK = lerp(P.sprintK || 0, sprint ? 1 : 0, 1 - Math.exp(-6 * dt));
  P.eye = lerp(P.eye ?? 1.65, P.down ? 0.5 : P.crouch || P.slide > 0 ? 1.1 : 1.65, 1 - Math.exp(-12 * dt));
  const want = tmpV3.set(0, 0, 0).addScaledVector(fwdV, mz * speed).addScaledVector(right, mx * speed);
  P.vel.lerp(want, 1 - Math.exp(-(P.ground ? 12 : 3) * dt));
  P.pos.addScaledVector(P.vel, dt);
  if (input.jump && P.ground && !P.down) { P.vy = 6.2; P.ground = false; }
  input.jump = false;
  P.vy -= 18 * dt; P.pos.y += P.vy * dt;
  collide(P.pos, 0.38, P.pos.y, 1.8);
  const g = groundAt(P.pos.x, P.pos.z, P.pos.y);
  if (P.pos.y <= g) { if (!P.ground && P.vy < -7) { P.dip = Math.min(0.35, -P.vy * 0.025); sfx('hit', 0.25, 0.5); } P.pos.y = g; P.vy = 0; P.ground = true; } else if (P.pos.y - g > 0.05) P.ground = false;
  const ob = P.bob; P.bob += dt * P.vel.length() * 1.9 * (P.ground && P.vel.length() > 0.5 && !P.slide ? 1 : 0);
  if (Math.floor(ob / Math.PI) !== Math.floor(P.bob / Math.PI)) sfx('step', 0.35 + P.sprintK * 0.2, 0.9 + Math.random() * 0.2); // footsteps
  P.dip = Math.max(0, (P.dip || 0) - dt * 1.2);
  if (P.down) { input.fireEdge = false; return; }
  const slot = inv[sel];
  if (slot?.kind === 'weapon') {
    const def = WEAPONS[slot.id];
    if (P.reload > 0) { P.reload -= dt; if (P.reload <= 0) { const n = Math.min(def.mag - slot.mag, P.reserve); slot.mag += n; P.reserve -= n; renderInv(); } }
    const trigger = def.auto ? input.fire : input.fireEdge;
    if (trigger && P.reload <= 0 && clock >= P.nextShot) { if (slot.mag > 0) fire(slot.id, slot); else startReload(); }
  } else if (slot?.kind === 'heal') {
    const h = HEALS[slot.id], canUse = (h.hp && P.hp < h.cap) || (h.sh && P.sh < h.cap);
    if (input.fire && canUse) {
      P.useT += dt;
      if (P.useT >= h.time) {
        P.useT = 0; if (h.hp) P.hp = Math.max(P.hp, Math.min(h.cap, P.hp + h.hp)); if (h.sh) P.sh = Math.max(P.sh, Math.min(h.cap, P.sh + h.sh));
        sfx('loot'); if (net.on) net.send({ t: 'heal', id: slot.id }); if (--slot.count <= 0) { inv[sel] = null; equip(); } renderInv();
      }
    } else { if (input.fireEdge && !canUse) toast(h.sh && !h.hp ? 'Shield is full for this item' : 'Health is full for this item'); P.useT = 0; }
  }
  input.fireEdge = false;
}

function updateCamera(dt) {
  const s = shake > 0 ? shake * 0.04 : 0;
  const third = state === 'play' && cfg.view === 'third' && (P.ads || 0) < 0.5, scoped = !$('scope').classList.contains('hide');
  gun.visible = state === 'play' && !third && !scoped;
  if (state === 'play' && P.out) { // spectating your partner
    const m = enemies.find(b => b.kind === 'bot' && b.team === ME.team && !b.dead) || { pos: P.pos };
    const pitch = clamp(-P.pitch, -0.4, 1.1); gun.visible = false; player.g.visible = false;
    camera.position.set(m.pos.x + Math.sin(P.yaw) * Math.cos(pitch) * 5, m.pos.y + 1.6 + Math.sin(pitch) * 5, m.pos.z + Math.cos(P.yaw) * Math.cos(pitch) * 5);
    camera.lookAt(m.pos.x, m.pos.y + 1.4, m.pos.z); return;
  }
  if (state === 'play') {
    camera.rotation.set(P.pitch + (Math.random() - 0.5) * s, P.yaw + (Math.random() - 0.5) * s, 0, 'YXZ');
    camera.position.set(P.pos.x, P.pos.y + (P.eye ?? 1.65) - P.dip + Math.sin(P.bob * 2) * 0.035 * (1 + P.sprintK), P.pos.z);
    camera.rotation.z = Math.sin(P.bob) * 0.006 * P.sprintK - (P.slide > 0 ? 0.05 : 0);
    player.g.visible = third; player.gun.visible = !!inv[sel];
    if (third) { // over the right shoulder; shots still go where the crosshair points
      camera.getWorldDirection(fwdV); camera.position.addScaledVector(fwdV, -3.2).add(tmpV.set(-fwdV.z, 0, fwdV.x).normalize().multiplyScalar(0.75)); camera.position.y += 0.15;
      player.g.position.copy(P.pos); player.g.rotation.y = P.yaw + Math.PI;
      const sw = Math.sin(P.bob) * 0.6 * Math.min(1, P.vel.length() / 3); player.legL.rotation.x = sw; player.legR.rotation.x = -sw;
      animRig(player, dt, P.reviving ? 'revive' : P.down ? 'downed' : P.crouch || P.slide > 0 ? 'crouch' : 'move', P.vel.length());
    }
    P.kick = Math.max(0, P.kick - dt * 10);
    const a = P.ads || 0;
    gun.position.set(lerp(0.21, 0, a) + Math.cos(P.bob) * 0.012 * (1 - a), lerp(-0.2, -0.13, a) + Math.abs(Math.sin(P.bob)) * 0.012 * (1 - a) - (P.reload > 0 || P.climb ? 0.12 : 0) - (P.pick || 0), -0.44 + P.kick * 0.05);
    P.swayX = lerp(P.swayX || 0, 0, 1 - Math.exp(-8 * dt)); P.swayY = lerp(P.swayY || 0, 0, 1 - Math.exp(-8 * dt));
    gun.rotation.set(P.kick * 0.08 + (P.reload > 0 ? 0.6 : 0) + P.swayY * (1 - a), P.swayX * (1 - a), P.sprintK * 0.25 * (1 - a));
    return;
  }
  // third person orbit around the aircraft or the falling player
  const target = state === 'plane' ? carrier.position : P.pos, r = state === 'plane' ? 36 : state === 'glide' ? 8 : 6.5;
  const pitch = clamp(-P.pitch, -0.6, 1.2);
  camera.position.set(target.x + Math.sin(P.yaw) * Math.cos(pitch) * r, target.y + 1.2 + Math.sin(pitch) * r, target.z + Math.cos(P.yaw) * Math.cos(pitch) * r);
  camera.lookAt(target.x, target.y + (state === 'glide' ? 1.8 : 1), target.z);
  if (s) camera.rotation.z += (Math.random() - 0.5) * s;
}

// ---------- enemies ----------
const droneBody = new THREE.SphereGeometry(0.45, 32, 20), droneRing = new THREE.TorusGeometry(0.62, 0.06, 10, 40), droneEye = new THREE.SphereGeometry(0.14, 20, 12), finGeo = new THREE.BoxGeometry(0.06, 0.32, 0.5);
const boltGeo = new THREE.SphereGeometry(0.07, 8, 6), boltMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.6, 0.3) });
function baseEnemy(kind, p) {
  return { kind, pos: p.clone(), home: p.clone(), target: p.clone(), lastSeen: new V3(), hp: kind === 'drone' ? 70 : 100, sh: kind === 'drone' ? 0 : Math.random() < 0.6 ? 50 : 0, state: 'patrol', react: 0, seenAgo: 99, searchT: 0, vis: false, percT: Math.random() * 0.3, cool: 1 + Math.random(), shots: 0, shotT: 0, dead: false, vy: 0, phase: Math.random() * 9, flash: 0, strafe: 1, strafeT: 0, stuckT: 0, stuckPos: p.clone(), yaw: Math.random() * 6 };
}
function makeDrone(p) {
  const e = baseEnemy('drone', p), g = new THREE.Group();
  e.body = new THREE.MeshStandardMaterial({ color: 0x1c1d20, metalness: 1, roughness: 0.28, emissive: 0xffffff, emissiveIntensity: 0 });
  const ringM = new THREE.MeshStandardMaterial({ color: 0x8a8f96, metalness: 1, roughness: 0.2 });
  e.eyeM = new THREE.MeshStandardMaterial({ color: 0, emissive: 0xff2a1a, emissiveIntensity: 8 });
  const b = new THREE.Mesh(droneBody, e.body), r = new THREE.Mesh(droneRing, ringM), eyeMesh = new THREE.Mesh(droneEye, e.eyeM);
  r.rotation.x = Math.PI / 2; eyeMesh.position.z = 0.38;
  const f1 = new THREE.Mesh(finGeo, ringM), f2 = f1.clone(); f1.position.x = 0.55; f2.position.x = -0.55;
  for (const m of [b, r, f1, f2]) m.castShadow = true;
  g.add(b, r, eyeMesh, f1, f2); g.position.copy(p); scene.add(g);
  e.g = g; e.ring = r; e.range = 55;
  e.hitSpheres = () => [[g.position, 0.62, false]];
  e.center = () => g.position;
  return e;
}
function makeWarden(p, rig, kind = 'warden') {
  const e = baseEnemy(kind, p);
  e.rig = rig || makeHuman(0x2b2e33, 0x4a4f57, 0xff2a1a, true);
  e.g = e.rig.g; e.g.position.copy(p); scene.add(e.g);
  e.node = nearestNode(p); e.prevNode = -1; e.range = 70; e.walk = 0;
  const c = new V3(), c2 = new V3(), h = new V3();
  e.hitSpheres = () => [[c.set(e.pos.x, e.pos.y + 1.15, e.pos.z), 0.4, false], [c2.set(e.pos.x, e.pos.y + 0.55, e.pos.z), 0.3, false], [h.set(e.pos.x, e.pos.y + 1.79, e.pos.z), 0.18, true]];
  e.center = () => c.set(e.pos.x, e.pos.y + 1.1, e.pos.z);
  return e;
}
function nearestNode(p) { let bi = 0, bd = 1e9; navNodes.forEach((n, i) => { const d = n.distanceTo(p); if (d < bd) { bd = d; bi = i; } }); return bi; }
function neighbours(i) { const x = i % 5, z = Math.floor(i / 5), out = []; if (x > 0) out.push(i - 1); if (x < 4) out.push(i + 1); if (z > 0) out.push(i - 5); if (z < 4) out.push(i + 5); return out; }
function alertSquad(src) {
  for (const o of enemies) if (o !== src && !o.dead && o.state !== 'combat' && o.pos.distanceTo(src.pos) < 55) { o.state = 'search'; o.searchT = 8; o.lastSeen.copy(P.pos); }
}

function perceive(e, dt) {
  e.seenAgo += dt; e.percT -= dt;
  if (e.percT > 0) return;
  e.percT = 0.2 + Math.random() * 0.1;
  const from = e.kind === 'drone' ? e.g.position : tmpV3.set(e.pos.x, e.pos.y + 1.7, e.pos.z);
  const d = from.distanceTo(eye);
  let vis = state === 'play' && d < e.range && !segBlocked(from, eye);
  if (vis && e.kind === 'warden' && d > 10 && e.state === 'patrol') { // field of view while unaware
    const to = tmpV.subVectors(eye, from).setY(0).normalize();
    if (to.x * Math.sin(e.yaw) + to.z * Math.cos(e.yaw) < 0.4) vis = false;
  }
  e.vis = vis;
  if (vis) {
    e.lastSeen.copy(P.pos); e.seenAgo = 0;
    if (e.state !== 'combat') { e.state = 'combat'; e.react = 0.45 + Math.random() * 0.5; alertSquad(e); }
  }
}

function updateEnemies(dt) {
  eye.set(P.pos.x, P.pos.y + 1.5, P.pos.z);
  for (const e of enemies) {
    if (e.dead) { if (!e.hide) deadAnim(e, dt); continue; }
    if (e.kind === 'bot') { updateBot(e, dt); continue; }
    if (e.kind === 'remote') { updateRemote(e, dt); continue; }
    if (e.pos.distanceTo(P.pos) > 220) continue; // asleep when far away
    perceive(e, dt);
    if (e.state === 'combat' && e.seenAgo > 3) { e.state = 'search'; e.searchT = 8; }
    e.flash = Math.max(0, e.flash - dt);
    e.kind === 'drone' ? updateDrone(e, dt) : updateWarden(e, dt);
  }
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i]; b.m.position.addScaledVector(b.v, dt); b.life -= dt;
    const p = b.m.position;
    const inBody = Math.hypot(p.x - P.pos.x, p.z - P.pos.z) < 0.45 && p.y > P.pos.y && p.y < P.pos.y + 1.85;
    let dead = b.life <= 0 || p.y < 0;
    if (!dead) for (const bx of boxes) if (bx.containsPoint(p)) { dead = true; break; }
    if (inBody) { hurt(9); dead = true; }
    if (dead) { burst(p, 6, [2.4, 0.5, 0.3], 3, 1); scene.remove(b.m); bolts.splice(i, 1); }
  }
}
function deadAnim(e, dt) {
  if (e.rig?.mixer) return animRig(e.rig, dt, 'dead');
  if (e.kind === 'drone') { const g = e.g, fl = groundAt(g.position.x, g.position.z, g.position.y) + 0.45; if (g.position.y > fl) { e.vy -= 12 * dt; g.position.y = Math.max(fl, g.position.y + e.vy * dt); g.rotation.z += dt * 4; } }
  else if (e.rig.hips.rotation.x > -1.45) { e.fallZ ??= (Math.random() - 0.5) * 1.2; e.rig.hips.rotation.z = lerp(e.rig.hips.rotation.z, e.fallZ, dt * 4); e.rig.hips.rotation.x -= dt * 4; e.rig.hips.position.y = Math.max(0.25, e.rig.hips.position.y - dt * 2); }
}
function updateDrone(e, dt) {
  const g = e.g, dist = g.position.distanceTo(eye);
  e.body.emissiveIntensity = e.flash > 0 ? 2 : 0;
  let goal = null;
  if (e.state === 'combat') {
    g.lookAt(eye);
    const away = tmpV.subVectors(g.position, eye).setY(0).normalize();
    if (dist > 24) goal = tmpV2.copy(g.position).addScaledVector(away, -4 * dt);
    else if (dist < 10) goal = tmpV2.copy(g.position).addScaledVector(away, 4 * dt);
    else goal = tmpV2.copy(g.position).add(new V3(-away.z, 0, away.x).multiplyScalar(Math.sin(clock * 0.8 + e.phase) * 3 * dt));
    e.react -= dt; e.cool -= dt;
    if (e.cool <= 0 && e.vis && e.react <= 0) { e.shots = 3; e.cool = 1.6 + Math.random() * 0.9; }
    e.shotT -= dt;
    if (e.shots > 0 && e.shotT <= 0) {
      e.shots--; e.shotT = 0.14;
      const from = g.position.clone().add(new V3(0, 0, 0.5).applyQuaternion(g.quaternion));
      const aim = eye.clone().add(new V3((Math.random() - 0.5) * 1.4, (Math.random() - 0.5), (Math.random() - 0.5) * 1.4)).addScaledVector(P.vel, dist / 40 * 0.6);
      const m = new THREE.Mesh(boltGeo, boltMat); m.position.copy(from); m.scale.set(1, 1, 5); m.lookAt(aim); scene.add(m);
      bolts.push({ m, v: aim.sub(from).normalize().multiplyScalar(40), life: 2.5 });
      sfx('zap', clamp(1 - dist / 60, 0, 1));
    }
  } else {
    if (e.state === 'search') { e.target.set(e.lastSeen.x, e.home.y, e.lastSeen.z); if (g.position.distanceTo(e.target) < 3 && (e.searchT -= dt) <= 0) e.state = 'patrol'; }
    else if (g.position.distanceTo(e.target) < 1 || segBlocked(g.position, e.target)) {
      const t = e.home.clone().add(new V3((Math.random() - 0.5) * 40, 0, (Math.random() - 0.5) * 40));
      if (!segBlocked(g.position, t)) e.target.copy(t);
    }
    const dir = tmpV.subVectors(e.target, g.position); dir.y = 0;
    if (dir.lengthSq() > 0.01) { goal = tmpV2.copy(g.position).addScaledVector(dir.normalize(), (e.state === 'search' ? 5 : 3) * dt); g.lookAt(tmpV3.copy(g.position).add(dir)); }
  }
  if (goal && !blockedAt(goal, 0.7, goal.y)) { g.position.x = clamp(goal.x, -495, 495); g.position.z = clamp(goal.z, -495, 495); }
  e.ring.rotation.z += dt * 3;
  g.position.y = e.home.y + Math.sin(clock * 2 + e.phase) * 0.12;
  e.pos.copy(g.position);
}
function updateWarden(e, dt) {
  const rig = e.rig, dist = e.pos.distanceTo(P.pos);
  rig.visor.emissiveIntensity = e.flash > 0 ? 20 : 5;
  let goal = null, speed = 1.8, faceGoal = true;
  if (e.state === 'combat') {
    faceGoal = false;
    e.yaw = Math.atan2(P.pos.x - e.pos.x, P.pos.z - e.pos.z);
    const want = e.hp < 35 ? 34 : 17, away = tmpV.subVectors(e.pos, P.pos).setY(0).normalize();
    if ((e.strafeT -= dt) <= 0) { e.strafe *= -1; e.strafeT = 1.2 + Math.random() * 1.8; }
    if (dist > want + 6) { goal = P.pos; speed = 3.4; }
    else if (dist < want - 6) { goal = tmpV2.copy(e.pos).addScaledVector(away, 5); speed = 2.8; }
    else { goal = tmpV2.copy(e.pos).add(new V3(-away.z, 0, away.x).multiplyScalar(e.strafe * 4)); speed = 1.9; }
    e.react -= dt;
    if (e.shots > 0) { if ((e.shotT -= dt) <= 0) { e.shots--; e.shotT = 0.13; wardenShot(e, dist); } }
    else if ((e.cool -= dt) <= 0 && e.vis && e.react <= 0) { e.shots = 3 + Math.floor(Math.random() * 3); e.cool = 1.1 + Math.random() * 1.2; }
  } else if (e.state === 'search') {
    goal = e.lastSeen; speed = 3;
    if (e.pos.distanceTo(e.lastSeen) < 2) { goal = null; e.yaw += dt * 1.6; if ((e.searchT -= dt) <= 0) { e.state = 'patrol'; e.node = nearestNode(e.pos); } }
  } else {
    goal = navNodes[e.node];
    if (e.pos.distanceTo(goal) < 1.5) { const n = neighbours(e.node).filter(i => i !== e.prevNode); e.prevNode = e.node; e.node = n[Math.floor(Math.random() * n.length)]; }
  }
  let moving = 0;
  if (goal) {
    const dir = tmpV.subVectors(goal, e.pos).setY(0), len = dir.length();
    if (len > 0.3) {
      dir.divideScalar(len); e.pos.addScaledVector(dir, Math.min(len, speed * dt)); moving = speed;
      if (faceGoal) e.yaw = Math.atan2(dir.x, dir.z);
    }
  }
  collide(e.pos, 0.4, e.pos.y, 1.8);
  e.pos.y = groundAt(e.pos.x, e.pos.z, e.pos.y + 0.1);
  if ((e.stuckT += dt) > 1.5) { // stuck on a corner: try a different route
    if (moving && e.pos.distanceTo(e.stuckPos) < 0.5) {
      if (e.state === 'patrol') { e.prevNode = e.node; e.node = neighbours(nearestNode(e.pos))[Math.floor(Math.random() * 2)]; }
      else if (e.state === 'search') { e.state = 'patrol'; e.node = nearestNode(e.pos); }
      else e.strafe *= -1;
    }
    e.stuckT = 0; e.stuckPos.copy(e.pos);
  }
  e.g.position.copy(e.pos); e.g.rotation.y = e.yaw;
  e.walk += dt * moving * 3;
  const sw = Math.sin(e.walk) * 0.6 * Math.min(1, moving / 2);
  rig.legL.rotation.x = sw; rig.legR.rotation.x = -sw;
}
function wardenShot(e, dist) {
  const from = e.rig.gun.getWorldPosition(new V3()).add(new V3(Math.sin(e.yaw) * 0.4, 0, Math.cos(e.yaw) * 0.4));
  const chance = clamp(0.5 - dist * 0.007 - P.vel.length() * 0.035, 0.06, 0.55), hit = Math.random() < chance;
  const to = eye.clone().add(hit ? new V3() : new V3((Math.random() - 0.5) * 2.4, (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 2.4));
  tracer(from, to, tracerRed);
  burst(from, 3, [3, 1.5, 0.5], 1, 0);
  sfx('shot', clamp(0.6 - dist / 120, 0, 0.6));
  if (hit) hurt(6);
}

// ---------- world tick ----------
function updateWorld(dt) {
  for (let i = pickups.length - 1; i >= 0; i--) { const p = pickups[i]; p.t += dt * 5; p.g.position.lerp(tmpV.set(P.pos.x, P.pos.y + 1.1, P.pos.z), Math.min(1, p.t)); p.g.scale.setScalar(Math.max(0.01, 1 - p.t)); if (p.t >= 1) { scene.remove(p.g); pickups.splice(i, 1); } }
  P.pick = Math.max(0, (P.pick || 0) - dt * 0.4);
  updateZone(dt);
  if (P.down && (P.bleed -= 4 * dt) <= 0) return playerOut();
  if (P.out && !enemies.some(b => b.kind === 'bot' && b.team === ME.team && !b.dead)) return endRaid('kia');
  if (replay) return;
  const dm = !P.down && !P.out && canKnock() ? enemies.find(b => b.kind === 'bot' && b.down && !b.dead && b.team === ME.team && b.pos.distanceTo(P.pos) < 2.3) : null;
  const useE = input.useEdge; input.useEdge = false;
  let near = null, nd = 2.3;
  for (const l of loots) {
    if (l.done) continue;
    if (!l.crate) { l.gem.rotation.y += dt * 2; l.gem.position.y = 0.45 + Math.sin(clock * 2 + l.p.x) * 0.06; }
    const d = Math.hypot(l.p.x - P.pos.x, l.p.z - P.pos.z);
    if (d < nd && Math.abs(l.p.y - P.pos.y) < 1.2) { nd = d; near = l; }
  }
  let lad = null;
  if (!near && !P.climb) for (const L of ladders) if (Math.hypot(L.p.x - P.pos.x, L.p.z - P.pos.z) < 1.3 && P.pos.y < L.top - 1) { lad = L; break; }
  if (dm) {
    $('prompt').classList.remove('hide'); $('ptext').textContent = `Hold ${useKey()} to revive ${dm.name}`;
    if (input.use) { searchT += dt; if (searchT >= 5) { revive(dm); searchT = 0; } } else searchT = 0;
    P.reviving = input.use && searchT > 0; if (P.reviving) P.vel.multiplyScalar(0.5);
    $('pfill').style.width = `${(searchT / 5) * 100}%`;
  } else if ((near || lad) && state === 'play' && !P.climb && !P.down && !P.out) {
    $('prompt').classList.remove('hide');
    const k = useKey();
    $('ptext').textContent = lad ? `Hold ${k} to climb` : near.crate ? `Hold ${k} to open chest` : `Press ${k}: ${!inv.includes(null) && (near.item.kind === 'weapon' || near.item.kind === 'heal') ? 'swap for' : 'pick up'} ${itemName(near.item)}`;
    const need = lad ? 0.2 : near.hold;
    if (!lad && !near.crate) { if (useE) takeLoot(near); searchT = 0; }
    else if (input.use) { searchT += dt; if (searchT >= need) { if (lad) P.climb = lad; else takeLoot(near); searchT = 0; } } else searchT = 0;
    $('pfill').style.width = `${(searchT / need) * 100}%`;
  } else { $('prompt').classList.add('hide'); searchT = 0; }
  if (!dm) P.reviving = false;

  if (state === 'play' && !net.on && !enemies.some(b => b.kind === 'bot' && !b.dead && b.team !== ME.team)) return endRaid('victory');
  raidT -= dt; if (raidT <= 0) return endRaid('mia');

  for (const t of tracers) if (t.visible && (t.userData.t -= dt) <= 0) t.visible = false;
  if (muzzle.visible && clock > P.nextShot - 0.06) muzzle.visible = false;
  flashLight.intensity *= Math.exp(-dt * 40); boomLight.intensity *= Math.exp(-dt * 6);
  dmg = Math.max(0, dmg - dt * 1.6); shake = Math.max(0, shake - dt);
  for (let i = 0; i < DUST; i++) {
    const j = i * 3; dustPos[j] += dt * 0.25; dustPos[j + 1] = P.pos.y + (i % 80) / 10 + Math.sin(clock + i) * 0.3;
    for (const [k, c] of [[0, P.pos.x], [2, P.pos.z]]) { if (dustPos[j + k] - c > 30) dustPos[j + k] -= 60; if (dustPos[j + k] - c < -30) dustPos[j + k] += 60; }
  }
  dustGeo.attributes.position.needsUpdate = true;
}

const hudCache = {};
function setText(id, t) { if (hudCache[id] !== t) { hudCache[id] = t; $(id).textContent = t; } }
const proj = new V3();
function updateHud() {
  const m = Math.floor(Math.max(0, raidT) / 60), s = Math.floor(Math.max(0, raidT) % 60);
  setText('timer', `${m}:${String(s).padStart(2, '0')}`); $('timer').classList.toggle('low', raidT < 60);
  setText('loot', `${(MODES[cfg.mode] || MODES.solo)[1]} · ${carried.reduce((a, l) => a + l.v, 0)} cr in valuables`);
  setText('hpv', String(Math.ceil(P.hp))); $('hpfill').style.width = `${P.down ? P.bleed : P.hp}%`; $('hpfill').style.background = P.down ? 'var(--red)' : '';
  setText('shv', String(Math.ceil(P.sh))); $('shfill').style.width = `${P.sh}%`;
  const cur = inv[sel];
  $('ammo').firstChild.textContent = !cur ? '– ' : cur.kind === 'heal' ? (P.useT > 0 ? `Using ${(HEALS[cur.id].time - P.useT).toFixed(1)}s ` : `×${cur.count} `) : P.reload > 0 ? 'Reloading ' : `${cur.mag} `;
  $('ammo').lastChild.textContent = cur?.kind === 'weapon' ? `/ ${P.reserve}` : '';
  setText('alive', `${enemies.filter(e => (e.kind === 'bot' || e.kind === 'remote') && !e.dead).length + 1} alive`);
  updateSquad();
  setText('kills', `${kills} kill${kills === 1 ? '' : 's'}`);
  setText('alt', state === 'fall' || state === 'glide' ? `${state === 'glide' ? 'Gliding' : 'Freefall'} · ${Math.round(P.pos.y - groundAt(P.pos.x, P.pos.z, P.pos.y))} m` : state === 'plane' ? 'Pick your landing spot on the map' : Math.hypot(P.pos.x - zone.c.x, P.pos.z - zone.c.z) > zone.r ? 'Outside the zone: get inside!' : zoneText());
  bannerT -= 1 / 60; $('banner').style.opacity = bannerT > 0 ? 1 : 0;
  drawMap();
}

// sun shadow and street-lamp lights follow the camera
let lampT = 0;
const lsR = new V3(), lsUp = new V3(), lsC = new V3();
function updateLights(dt) {
  const c = camera.position, alt = clamp(c.y, 0, 220), size = alt < 25 ? 48 : Math.ceil((45 + alt * 0.5) / 25) * 25, step = size * 2 / sun.shadow.mapSize.x;
  const sc = sun.shadow.camera;
  if (sc.right !== size) { sc.left = sc.bottom = -size; sc.right = sc.top = size; sc.updateProjectionMatrix(); }
  // snap the shadow box to whole texels in light space so shadows don't shimmer as you move
  lsR.crossVectors(lsUp.set(0, 1, 0), sunDir).normalize(); lsUp.crossVectors(sunDir, lsR);
  const r = Math.round(c.dot(lsR) / step) * step, u = Math.round(c.dot(lsUp) / step) * step, f = c.dot(sunDir);
  lsC.copy(lsR).multiplyScalar(r).addScaledVector(lsUp, u).addScaledVector(sunDir, f);
  sun.target.position.copy(lsC); sun.position.copy(lsC).addScaledVector(sunDir, 250);
  scene.fog.density = lerp(tod.fog[1], tod.fog[1] * 0.35, alt / 220);
  if ((lampT -= dt) <= 0) { // the few real lights go to the nearest lamps; a light keeps its lamp while it stays near, new ones fade in
    lampT = 0.5;
    const near = [...lampSpots].sort((a, b) => a.distanceToSquared(c) - b.distanceToSquared(c)).slice(0, lamps.length);
    const free = near.filter(p => !lamps.some(L => L.spot === p));
    for (const L of lamps) if (!near.includes(L.spot)) { L.spot = free.shift() || null; if (L.spot) L.position.copy(L.spot); L.intensity = 0; }
  }
  for (const L of lamps) L.intensity = L.spot ? Math.min(90, L.intensity + dt * 120) : 0;
}

// ---------- birds: a few flocks wheeling over the map ----------
const birdGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.18, -0.55, 0.22, -0.05, 0, 0, -0.12, 0, 0, 0.18, 0, 0, -0.12, 0.55, 0.22, -0.05], 3));
birdGeo.computeVertexNormals();
const birdMat = new THREE.MeshBasicMaterial({ color: 0x1a1714, side: THREE.DoubleSide });
const flocks = Array.from({ length: 5 }, (_, f) => ({ c: new V3((f - 2) * 180, 45 + f * 8, (f % 2 ? 1 : -1) * 150), r: 40 + f * 12, sp: 0.12 + f * 0.02, birds: Array.from({ length: 9 }, (_, i) => { const m = new THREE.Mesh(birdGeo, birdMat); m.userData = { o: new V3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 14), ph: Math.random() * 6 }; scene.add(m); return m; }) }));
function updateBirds(dt) {
  for (const F of flocks) {
    const a = clock * F.sp + F.c.x;
    for (const b of F.birds) {
      const u = b.userData, aa = a + u.o.x * 0.01;
      b.position.set(F.c.x + Math.cos(aa) * (F.r + u.o.z), F.c.y + u.o.y + Math.sin(clock * 0.7 + u.ph) * 1.5, F.c.z + Math.sin(aa) * (F.r + u.o.z));
      b.rotation.set(0, -aa, 0); b.scale.y = Math.sin(clock * 9 + u.ph) > 0 ? 1 : -0.6; // flap
    }
  }
}

// ---------- main loop ----------
const timer = new THREE.Timer();
let lastT = 0;
function frame(t) {
  if (cfg.fpsCap && t - lastT < 1000 / cfg.fpsCap - 2) return; lastT = t;
  timer.update(t);
  const dt = Math.min(timer.getDelta(), 0.05);
  clock += dt;
  if (!built) return;
  pollPad(dt);
  if (state === 'menu' || state === 'over') {
    lobbyScene(dt);
    gun.visible = false;
  } else if (!paused) {
    if (replay) { replayStep(dt); updateSparks(dt); updateLights(dt); composer.render(dt); return; }
    if (state === 'play' && !net.on && !P.out) recordReplay(dt);
    if (carrier.visible) flyCarrier(dt);
    if (state === 'plane') updatePlane(dt);
    else if (state === 'fall' || state === 'glide') updateAir(dt);
    else updatePlayer(dt);
    aimUpdate(dt);
    updateCamera(dt);
    updateEnemies(dt);
    if (active()) updateWorld(dt);
    if (active()) updateHud();
    if (net.on && active() && (net.sendT -= dt) <= 0) netState();
    if (net.on && net.host === net.id && (net.botT = (net.botT || 0) - dt) <= 0) { net.botT = 0.1; botsPacket(); }
    updateDmgNums(dt);
    updatePhysics(dt);
  }
  updateSparks(dt); updateBirds(dt);
  if (su.time) su.time.value = clock;
  updateLights(dt);
  lensPass.uniforms.time.value = clock % 10; lensPass.uniforms.damage.value = dmg;
  composer.render(dt);
}

// ---------- solo: 19 bots that ride the aircraft, drop, loot and fight like players ----------
const BOT_NAMES = ['Rook', 'Vesper', 'Kilo', 'Marlow', 'Juno', 'Brask', 'Tally', 'Odin', 'Pike', 'Sable', 'Nyx', 'Corvid', 'Hale', 'Ember', 'Quill', 'Dune', 'Moss', 'Ratchet', 'Wren', 'Ash', 'Bishop', 'Cinder', 'Drift', 'Echo', 'Flint', 'Grim', 'Halo', 'Ivy', 'Jinx', 'Knox'];
let lobbySkill = 0.3;
const ME = { me: true, name: 'You', team: 0, pos: P.pos, get dead() { return state !== 'play' || P.out; }, get down() { return P.down; } };
const bA = new V3(), bB = new V3(), bC = new V3();
const dps = w => w ? WEAPONS[w.id].dmg * weaponMul(w.t) * WEAPONS[w.id].pellets / WEAPONS[w.id].rate : 0;
function makeBot(i) {
  const rig = makeHuman(SWATCH.suit[Math.floor(Math.random() * 7)], 0x2b2622, null, true);
  const e = makeWarden(flight.a, rig, 'bot');
  rig.gun.visible = false; e.g.visible = false; e.glider = makeGlider(); e.glider.visible = false; e.g.add(e.glider);
  // land near a loot spot the flight passes within reach of, and jump when the aircraft is closest to it
  // aim for ground-level chests near the flight line (no roofs: bots can't climb ladders)
  const ok = s => s.p.y < 1 && Math.abs(bA.subVectors(s.p, flight.a).setY(0).dot(new V3(-flight.dir.z, 0, flight.dir.x))) < 200;
  const near = spawnPts.loot.filter(s => ok(s) && (s.crate || Math.random() < 0.3)), all = near.length ? near : spawnPts.loot.filter(s => s.p.y < 1);
  let spot = all[Math.floor(Math.random() * all.length)].p;
  for (let k = 0; k < 6 && groundAt(spot.x, spot.z, 500) > 1; k++) spot = all[Math.floor(Math.random() * all.length)].p; // never aim at a roof
  const along = bA.subVectors(spot, flight.a).setY(0).dot(flight.dir);
  return Object.assign(e, { i, looted: 0, name: BOT_NAMES[i % BOT_NAMES.length], mode: 'plane', hide: true, sh: 0, wpn: null, heals: [], bag: [], foe: null, vis: false, skill: clamp(lobbySkill + Math.random() * 0.35, 0.15, 0.8), thinkT: Math.random(), goal: null, goalLoot: null, skip: new Set(), healT: 0, calm: 0, chase: 0, vel: new V3(), vy: 0, nextShot: 0, reload: 0, landAt: spot.clone().add(new V3((Math.random() - 0.5) * 8, 0, (Math.random() - 0.5) * 8)), jumpAt: clamp(along + (Math.random() - 0.5) * 80, 15, flight.len - 45), armZ: [rig.armL.rotation.z, rig.armR.rotation.z] });
}
function updateBot(e, dt) {
  const rig = e.rig;
  if (e.mode === 'plane') {
    if (e.team === ME.team ? state === 'plane' : flight.t < e.jumpAt) return; // your partner jumps with you
    if (e.team === ME.team) e.landAt.copy(P.pos).add(new V3(4 - e.i * 3, 0, 3 + e.i * 2)).setY(0);
    e.mode = 'air'; e.hide = false; e.g.visible = true;
    e.pos.copy(carrier.position).y -= 3; e.vel.copy(flight.dir).multiplyScalar(12); e.vy = -2;
    return;
  }
  if (e.mode === 'air') return botAir(e, dt);
  if (e.down) { // knocked: bleed out slowly, crawl toward a teammate
    if ((e.hp -= 4 * dt) <= 0) return knockOrKill(e, e.knockBy);
    const m = e.team === ME.team && !P.down && !P.out ? ME : enemies.find(b => b.kind === 'bot' && b.team === e.team && !b.dead && !b.down);
    let sp = 0;
    if (m) { const dir = bA.subVectors(m.pos, e.pos).setY(0), len = dir.length(); if (len > 1.5) { e.pos.addScaledVector(dir.divideScalar(len), 1.2 * dt); e.yaw = Math.atan2(dir.x, dir.z); sp = 1.2; } }
    collide(e.pos, 0.4, e.pos.y, 1.8); e.pos.y = groundAt(e.pos.x, e.pos.z, e.pos.y + 0.1);
    e.g.position.copy(e.pos); e.g.rotation.y = e.yaw; animRig(rig, dt, 'downed', sp); return;
  }
  e.flash = Math.max(0, e.flash - dt); rig.visor.emissiveIntensity = e.flash > 0 ? 20 : 5;
  if ((e.thinkT -= dt) <= 0) { e.thinkT = 0.3 + Math.random() * 0.15; botThink(e); }
  let goal = null, speed = 4.4, face = true;
  const f = e.foe;
  if (f && e.wpn) {
    const def = WEAPONS[e.wpn.id], d = e.pos.distanceTo(f.pos), away = bA.subVectors(e.pos, f.pos).setY(0).normalize();
    face = false; e.yaw = Math.atan2(f.pos.x - e.pos.x, f.pos.z - e.pos.z);
    if ((e.strafeT -= dt) <= 0) { e.strafe *= -1; e.strafeT = 0.8 + Math.random() * 1.5; }
    const want = Math.min(def.range * 0.7, e.hp < 40 ? 40 : 25);
    goal = d > want + 5 ? f.pos : d < want - 5 ? bB.copy(e.pos).addScaledVector(away, 5) : bB.copy(e.pos).add(bC.set(-away.z, 0, away.x).multiplyScalar(e.strafe * 4));
    speed = 3.4; e.react -= dt;
    if (e.reload > 0) { if ((e.reload -= dt) <= 0) e.wpn.mag = def.mag; }
    else if (e.wpn.mag <= 0) e.reload = WEAPONS[e.wpn.id].type === 'shotgun' ? 2.4 : 1.8;
    else if (e.vis && e.react <= 0 && clock >= e.nextShot) botShoot(e, f, d, def);
  } else if (e.healT > 0) { if ((e.healT -= dt) <= 0) botHeal(e); }
  else if ((e.dm = downMate(e)) && e.dm.pos.distanceTo(e.pos) < 60) { // go pick up a knocked teammate
    if (e.dm.pos.distanceTo(e.pos) > 1.6) { goal = e.dm.pos; e.reviving = false; } else { e.reviving = true; e.yaw = Math.atan2(e.dm.pos.x - e.pos.x, e.dm.pos.z - e.pos.z); if ((e.reviveT = (e.reviveT || 0) + dt) >= 5) { revive(e.dm); e.reviveT = 0; e.reviving = false; } }
  }
  else if (e.path && e.goal) { // follow the navmesh path corner by corner
    while (e.pathI < e.path.length - 1 && Math.hypot(e.path[e.pathI].x - e.pos.x, e.path[e.pathI].z - e.pos.z) < 0.8) e.pathI++;
    goal = e.path[e.pathI];
  } else goal = e.via && e.pos.distanceTo(e.via) > 1.5 ? e.via : e.goal;
  if (!f) speed = e.goalLoot || e.team === ME.team ? 5.6 : 4.4; // run between spots
  let moving = 0;
  if (goal) {
    const dir = bA.subVectors(goal, e.pos).setY(0), len = dir.length();
    if (len > 0.3) { dir.divideScalar(len); e.pos.addScaledVector(dir, Math.min(len, speed * dt)); moving = speed; if (face) e.yaw = Math.atan2(dir.x, dir.z); }
  }
  collide(e.pos, 0.4, e.pos.y, 1.8);
  const gy = groundAt(e.pos.x, e.pos.z, e.pos.y + 0.1); // gravity, so bots can step off roofs
  if (e.pos.y > gy + 0.05) { e.vy -= 18 * dt; e.pos.y = Math.max(gy, e.pos.y + e.vy * dt); } else { e.pos.y = gy; e.vy = 0; }
  if ((e.stuckT += dt) > 1.5) {
    if (moving && e.pos.distanceTo(e.stuckPos) < 0.6) {
      if (e.goalLoot) e.skip.add(e.goalLoot); e.goalLoot = null; e.goal = navNodes[Math.floor(Math.random() * navNodes.length)]; e.strafe *= -1;
      if (e.pos.y > groundAt(e.pos.x, e.pos.z, 0.5) + 1.5 && e.vy === 0) { e.vy = 7; const a = Math.random() * 6.283; e.pos.x += Math.cos(a) * 0.8; e.pos.z += Math.sin(a) * 0.8; } // hop the roof edge
    }
    e.stuckT = 0; e.stuckPos.copy(e.pos);
  }
  if (!e.dm) e.reviving = false;
  e.g.position.copy(e.pos); e.g.rotation.y = turnTo(e.g.rotation.y, e.yaw, dt * 10); // turn smoothly instead of snapping
  if (moving > 2 && e.team !== ME.team && state === 'play' && (e.stepT = (e.stepT || 0) + dt * moving * 0.5) > 1) { e.stepT = 0; enemyStep(e.pos); }
  e.walk += dt * moving * 3; const sw = Math.sin(e.walk) * 0.6 * Math.min(1, moving / 2);
  rig.legL.rotation.x = sw; rig.legR.rotation.x = -sw;
  animRig(rig, dt, e.reviving ? 'revive' : f ? 'aim' : 'move', moving);
}
// enemy footsteps: heard within 35 m, panned to their side, and shown as a marker around the crosshair
function enemyStep(p) {
  const dx = p.x - P.pos.x, dz = p.z - P.pos.z, d = Math.hypot(dx, dz); if (d > 35 || d < 1) return;
  const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw), side = dx * Math.cos(P.yaw) - dz * Math.sin(P.yaw), ang = Math.atan2(side, dx * fx + dz * fz);
  sfx('step', 0.5 * (1 - d / 35) ** 1.5, 0.8 + Math.random() * 0.15, Math.sin(ang) * 0.8);
  const el = document.createElement('div'); el.style.transform = `translate(-50%,-50%) rotate(${ang}rad) translateY(-150px)`; el.style.opacity = String(0.35 + 0.65 * (1 - d / 35));
  $('steps').append(el); setTimeout(() => el.remove(), 700);
}
function turnTo(a, b, k) { const d = Math.atan2(Math.sin(b - a), Math.cos(b - a)); return a + d * Math.min(1, k); }
function botAir(e, dt) {
  const rig = e.rig, to = bA.subVectors(e.landAt, e.pos).setY(0), dist = to.length(), gl = e.glider.visible;
  to.normalize().multiplyScalar(gl ? clamp(dist / 3, 0, 18) : clamp(dist / 4, 4, 26));
  e.vel.lerp(to, 1 - Math.exp(-2 * dt)); e.vy += ((gl ? -7 : -45) - e.vy) * (1 - Math.exp(-1.5 * dt));
  e.pos.addScaledVector(e.vel, dt); e.pos.y += e.vy * dt;
  const ground = groundAt(e.pos.x, e.pos.z, e.pos.y);
  if (!gl && e.pos.y - ground < 70) e.glider.visible = true;
  rig.hips.rotation.x = gl ? 0.1 : 1.3; rig.armL.rotation.z = gl ? -2.7 : -1.3; rig.armR.rotation.z = gl ? 2.7 : 1.3; e.glider.rotation.x = -rig.hips.rotation.x;
  e.g.position.copy(e.pos); e.g.rotation.y = Math.atan2(e.vel.x, e.vel.z); animRig(rig, dt, 'air');
  const body = e.g.children[0]; if (body && rig.mixer) { body.rotation.x = lerp(body.rotation.x, gl ? 0.1 : 1.25, 1 - Math.exp(-3 * dt)); body.position.set(0, 0.95 * (1 - Math.cos(body.rotation.x)), -0.95 * Math.sin(body.rotation.x)); }
  if (e.pos.y <= ground + 0.01) {
    e.pos.y = ground; e.mode = 'ground'; e.glider.visible = false; e.stuckPos.copy(e.pos); e.g.children[0]?.rotation.set(0, 0, 0); e.g.children[0]?.position.set(0, 0, 0);
    rig.hips.rotation.x = 0; rig.armL.rotation.z = e.armZ[0]; rig.armR.rotation.z = e.armZ[1];
  }
}
function botThink(e) {
  if (e.foe?.dead) e.foe = null;
  // nearest foe in sight: the player or another bot on the ground
  let best = null, bd = e.wpn ? (e.looted < 2 ? 30 : 60) : 0; // early on they loot first and only fight what's close
  const from = bA.set(e.pos.x, e.pos.y + 1.6, e.pos.z);
  for (const o of [ME, ...enemies]) {
    if (o === e || o.dead || o.hide || o.team === e.team || (o.kind === 'bot' && o.mode !== 'ground') || (o.kind && o.kind !== 'bot' && !(o.kind === 'remote' && !o.isBot))) continue;
    const d = o.pos.distanceTo(e.pos);
    if (d < bd && !segBlocked(from, bB.set(o.pos.x, o.pos.y + 1.5, o.pos.z))) { best = o; bd = d; }
  }
  e.vis = !!best;
  if (best) { if (best !== e.foe) e.react = 0.6 + (1 - e.skill) * 1.2; e.foe = best; e.calm = 0; return; }
  if (e.foe) { e.goal = e.foe.pos.clone(); e.goalLoot = null; e.foe = null; e.chase = 4; } // go to where it was last seen
  e.calm += 0.35; if ((e.chase -= 0.35) > 0) return;
  if (e.healT <= 0 && e.calm > 3 && (e.hp < 75 || e.sh < 50)) {
    const h = e.heals.find(x => { const H = HEALS[x.id]; return (H.hp && e.hp < H.cap) || (H.sh && e.sh < H.cap); });
    if (h) { e.healing = h; e.healT = HEALS[h.id].time; return; }
  }
  if (zone.centers.length && Math.hypot(e.pos.x - zone.to.x, e.pos.z - zone.to.z) > zone.toR * 0.85 + 2 && zone.t > ZONE[zone.stage][0] * 0.5) { // get into the next circle
    e.goalLoot = null; e.goal = bC.subVectors(zone.to, e.pos).setY(0).setLength(Math.min(30, zone.toR * 0.5 + 25)).add(e.pos).clone(); return;
  }
  // squadmates play their own game (loot, fight) but on a leash: same area as you, regroup when far
  const mate = e.team === ME.team && state === 'play' && !P.out, near = p => !mate || p.distanceTo(P.pos) < 50;
  if (mate && e.pos.distanceTo(P.pos) > 55) { e.goalLoot = null; e.goal = P.pos.clone(); botRoute(e); return; }
  if (e.wpn && (e.looted >= 3 || e.calm > 25)) { // geared up: go hunting for the nearest fight
    let t = null, td = 260;
    for (const o of [ME, ...enemies]) { if (o === e || o.dead || o.hide || o.team === e.team || !near(o.pos) || (o.kind === 'bot' && o.mode !== 'ground') || (o.kind && o.kind !== 'bot' && !(o.kind === 'remote' && !o.isBot))) continue; const d = o.pos.distanceTo(e.pos); if (d < td) { t = o; td = d; } }
    if (t) { e.goalLoot = null; e.goal = t.pos.clone(); return; }
  }
  const gl = e.goalLoot;
  if (gl && !gl.done && Math.hypot(gl.p.x - e.pos.x, gl.p.z - e.pos.z) < 1.6 && Math.abs(gl.p.y - e.pos.y) < 1.5) { botTake(e, gl); e.goalLoot = null; }
  if (!e.goalLoot || e.goalLoot.done) {
    let pick = null, pd = 90;
    for (const l of loots) {
      if (l.done || l.pending || e.skip.has(l) || l.p.y - e.pos.y > 1.5 || !near(l.p)) continue;
      const d = l.p.distanceTo(e.pos);
      if (d < pd && (l.crate || (l.item.kind === 'weapon' ? dps(l.item) > dps(e.wpn) * 1.1 : l.item.kind === 'heal' ? e.heals.length < 6 : l.item.kind === 'value'))) { pick = l; pd = d; }
    }
    e.goalLoot = pick; e.goal = pick ? pick.p : (e.goal && e.pos.distanceTo(e.goal) > 3 && near(e.goal) ? e.goal : mate ? (e.pos.distanceTo(P.pos) < 12 ? null : P.pos.clone()) : navNodes[Math.floor(Math.random() * navNodes.length)]);
  }
  botRoute(e);
}
// ---------- physics (Jolt via JoltPhysics.js): street clutter you can shoot and shove ----------
let J = null, jolt = null, bodyI = null, playerBody = null;
async function buildPhysics() {
  try {
    if (!J) J = await (await import('jolt-physics/wasm')).default();
    if (jolt) { J.destroy(jolt); jolt = null; }
    const st = new J.JoltSettings(), NONMOVING = 0, MOVING = 1;
    const of = new J.ObjectLayerPairFilterTable(2); of.EnableCollision(NONMOVING, MOVING); of.EnableCollision(MOVING, MOVING);
    const bp = new J.BroadPhaseLayerInterfaceTable(2, 2); bp.MapObjectToBroadPhaseLayer(NONMOVING, new J.BroadPhaseLayer(0)); bp.MapObjectToBroadPhaseLayer(MOVING, new J.BroadPhaseLayer(1));
    st.mObjectLayerPairFilter = of; st.mBroadPhaseLayerInterface = bp; st.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(bp, 2, of, 2);
    jolt = new J.JoltInterface(st); J.destroy(st); bodyI = jolt.GetPhysicsSystem().GetBodyInterface();
    const add = (shape, x, y, z, q, motion, layer, extra) => { const c = new J.BodyCreationSettings(shape, new J.RVec3(x, y, z), q || new J.Quat(0, 0, 0, 1), motion, layer); if (extra) extra(c); const b = bodyI.CreateBody(c); J.destroy(c); bodyI.AddBody(b.GetID(), motion === J.EMotionType_Static ? J.EActivation_DontActivate : J.EActivation_Activate); return b; };
    add(new J.BoxShape(new J.Vec3(600, 1, 600), 0.05, null), 0, -1, 0, null, J.EMotionType_Static, NONMOVING);
    for (const b of boxes.slice(0, levelBoxes)) { const hx = (b.max.x - b.min.x) / 2, hy = (b.max.y - b.min.y) / 2, hz = (b.max.z - b.min.z) / 2; if (hx < 0.06 || hy < 0.06 || hz < 0.06) continue; add(new J.BoxShape(new J.Vec3(hx, hy, hz), 0.05, null), b.min.x + hx, b.min.y + hy, b.min.z + hz, null, J.EMotionType_Static, NONMOVING); }
    for (const d of dynProps) {
      const S = PROPS[d.id].size, hx = S.x * d.sc / 2, hy = S.y * d.sc / 2, hz = S.z * d.sc / 2, round = d.id === 'Barrel_01' || d.id === 'metal_trash_can' || d.id === 'old_tyre';
      const shape = round ? new J.CylinderShape(hy, Math.max(hx, hz), 0.03) : new J.BoxShape(new J.Vec3(hx, hy, hz), 0.03, null);
      d.hy = hy; d.r = Math.max(hx, hy, hz);
      d.body = add(shape, d.x, d.y + hy, d.z, new J.Quat(0, Math.sin(d.rot / 2), 0, Math.cos(d.rot / 2)), J.EMotionType_Dynamic, MOVING, c => { c.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia; c.mMassPropertiesOverride.mMass = d.id === 'cardboard_box_01' ? 4 : d.id === 'plastic_crate_02' ? 6 : 25; c.mFriction = 0.6; c.mRestitution = 0.15; });
      bodyI.DeactivateBody(d.body.GetID()); // asleep until something hits it
    }
    playerBody = add(new J.CapsuleShape(0.55, 0.38), 0, -50, 0, null, J.EMotionType_Kinematic, MOVING);
    console.info(`physics ready: ${dynProps.length} props`); window.__physReady = true;
  } catch (err) { console.warn('Physics unavailable:', err.message); jolt = null; }
}
const _m4 = new THREE.Matrix4(), _p3 = new V3(), _q4 = new THREE.Quaternion(), _sc3 = new V3(), _off = new THREE.Matrix4();
function updatePhysics(dt) {
  if (!jolt) return;
  if (state === 'play' && !P.out) bodyI.MoveKinematic(playerBody.GetID(), new J.RVec3(P.pos.x, P.pos.y + 0.93, P.pos.z), new J.Quat(0, 0, 0, 1), Math.max(dt, 1 / 120)); // you shove things as you walk
  jolt.Step(Math.min(dt, 1 / 30), 1);
  const touched = new Set();
  for (const d of dynProps) {
    if (!bodyI.IsActive(d.body.GetID())) continue;
    const p = d.body.GetPosition(), q = d.body.GetRotation();
    _m4.compose(_p3.set(p.GetX(), p.GetY(), p.GetZ()), _q4.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW()), _sc3.setScalar(d.sc)).multiply(_off.makeTranslation(0, -d.hy / d.sc, 0));
    for (const im of PROPS[d.id].meshes) { im.setMatrixAt(d.i, _m4); touched.add(im); }
  }
  for (const im of touched) im.instanceMatrix.needsUpdate = true;
}
function physHit(origin, dir, maxD) { // nearest physics prop along a shot
  if (!jolt) return null; let best = null;
  for (const d of dynProps) { const p = d.body.GetPosition(); _p3.set(p.GetX() - origin.x, p.GetY() - origin.y, p.GetZ() - origin.z); const t = _p3.dot(dir); if (t < 0 || t > maxD) continue; if (_p3.lengthSq() - t * t < d.r * d.r * 0.7 && (!best || t < best.t)) best = { d, t }; }
  return best;
}
function physPush(d, dir, at, power) { bodyI.AddImpulse(d.body.GetID(), new J.Vec3(dir.x * power, dir.y * power + power * 0.2, dir.z * power), new J.RVec3(at.x, at.y, at.z)); bodyI.ActivateBody(d.body.GetID()); }

// ---------- navmesh (Recast/Detour via recast-navigation-js): real paths through doors, round buildings and up stairs ----------
let navQ = null;
async function buildNav() {
  try {
    const [{ init, NavMeshQuery }, { generateTiledNavMesh }] = await Promise.all([import('@recast-navigation/core'), import('@recast-navigation/generators')]);
    await init();
    const pos = [], idx = [], quad = (a, b, c, d) => { const o = pos.length / 3; pos.push(...a, ...b, ...c, ...d); idx.push(o, o + 2, o + 1, o, o + 3, o + 2); };
    quad([-600, 0, -600], [600, 0, -600], [600, 0, 600], [-600, 0, 600]);
    for (const b of boxes.slice(0, levelBoxes)) { // every collider becomes a solid: tops are walkable, sides block
      const [x0, y0, z0, x1, y1, z1] = [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z];
      quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]); quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
      quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]); quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    }
    const cs = 0.35, t = performance.now();
    const r = generateTiledNavMesh(new Float32Array(pos), new Uint32Array(idx), { cs, ch: 0.2, tileSize: Math.round(48 / cs), walkableSlopeAngle: 50, walkableHeight: 9, walkableClimb: 2, walkableRadius: 1, maxEdgeLen: 40, maxSimplificationError: 1.3, minRegionArea: 8, mergeRegionArea: 20, maxVertsPerPoly: 6, detailSampleDist: 6, detailSampleMaxError: 1 });
    if (!r.success) throw new Error(r.error || 'navmesh failed');
    navQ = new NavMeshQuery(r.navMesh); window.__navReady = true; console.info(`navmesh ready in ${Math.round(performance.now() - t)} ms`);
  } catch (err) { console.warn('Navmesh unavailable, bots use simple routing:', err.message); }
}
const navExt = { x: 2, y: 4, z: 2 };
function botRoute(e) {
  if (navQ && e.goal) {
    if (!e.path || !e.pathGoal || e.pathGoal.distanceToSquared(e.goal) > 4 || (e.pathT -= 0.35) <= 0) {
      const r = navQ.computePath(e.pos, e.goal, { halfExtents: navExt });
      if (r.success && r.path.length > 1) { e.path = r.path.map(p => new V3(p.x, p.y, p.z)); e.pathI = 1; e.pathGoal = e.goal.clone(); e.pathT = 3; e.via = null; return; }
      e.path = null;
    } else return;
  }
  botRouteSimple(e);
}
function botRouteSimple(e) { // a wall in the way: go via the street corner that is visible and closest to the goal
  e.via = null; if (!e.goal || e.pos.distanceTo(e.goal) < 4) return;
  const a = bA.set(e.pos.x, e.pos.y + 1, e.pos.z), b = bB.set(e.goal.x, e.goal.y + 1, e.goal.z);
  if (!segBlocked(a, b)) return;
  let best = null, bd = 1e9;
  for (const n of navNodes) { const d = n.distanceTo(e.pos) + n.distanceTo(e.goal); if (d < bd && n.distanceTo(e.pos) > 2 && !segBlocked(a, bC.set(n.x, n.y + 1, n.z))) { bd = d; best = n; } }
  e.via = best;
}
function botTake(e, l, confirmed) {
  if (net.on && !confirmed) { if (!l.pending) { l.pending = true; net.send({ t: 'loot', id: l.id, bot: e.i }); } return; }
  e.looted++;
  if (l.crate) { const n = loots.length; openCrate(l, drop); if (!net.on) for (const x of loots.slice(n)) if (x.item.kind !== 'ammo' && (x.item.kind !== 'weapon' || dps(x.item) > dps(e.wpn))) botTake(e, x); return; } // grab the good stuff straight away
  l.done = true; scene.remove(l.g);
  const it = l.item;
  if (it.kind === 'weapon') { if (e.wpn) drop(e.pos, [e.wpn]); e.wpn = it; e.rig.gun.visible = true; e.reload = 0; }
  else if (it.kind === 'heal') e.heals.push(it); else if (it.kind === 'value') e.bag.push(it);
}
function botHeal(e) {
  const h = e.healing, H = HEALS[h.id];
  if (H.hp) e.hp = Math.max(e.hp, Math.min(H.cap, e.hp + H.hp)); if (H.sh) e.sh = Math.max(e.sh, Math.min(H.cap, e.sh + H.sh));
  if (--h.count <= 0) e.heals.splice(e.heals.indexOf(h), 1);
}
function botShoot(e, f, d, def) {
  e.nextShot = clock + def.rate * (def.auto ? 1.6 : 1.8); e.wpn.mag--;
  const speed = f.me ? P.vel.length() : 2;
  const chance = clamp(e.skill * (1 - d / (def.range * 2.5)) * (f.me || f.kind === 'remote' ? 0.6 : 0.45) - speed * 0.03, 0.04, 0.8), fall = clamp(1 - (d - def.range) / (def.range * 2), 0.4, 1);
  let n = 0; for (let k = 0; k < def.pellets; k++) if (Math.random() < chance) n += def.dmg * weaponMul(e.wpn.t) * fall;
  const cd = camera.position.distanceTo(e.pos);
  if (cd < 160) {
    const to = bC.set(f.pos.x, f.pos.y + 1.3, f.pos.z); if (!n) to.add(bB.set((Math.random() - 0.5) * 2.4, (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 2.4));
    tracer(e.rig.gun.getWorldPosition(bA), to, tracerRed); sfx('shot', clamp(0.6 - cd / 160, 0, 0.6), WEAPONS[e.wpn.id].type === 'sniper' ? 2.2 : 1);
  }
  if (!n) return;
  n = Math.round(n);
  if (f.me) return net.on ? net.send({ t: 'bdmg', target: net.id, dmg: n, by: e.name }) : hurt(n, e.name, e);
  if (f.kind === 'remote') return net.send({ t: 'bdmg', target: f.id, dmg: n, by: e.name });
  botHurt(f, n, e.name, e);
}
function botHurt(f, n, by, src) {
  if (f.sh > 0) { const a = Math.min(f.sh, n); f.sh -= a; n -= a; }
  f.hp -= n; f.flash = 0.08; if (!f.foe && src) { f.foe = src; f.react = 0.3; }
  if (f.hp <= 0) knockOrKill(f, by);
}

// ---------- online: talks to server/server.mjs on the same host ----------
const net = { ws: null, on: false, was: false, id: 0, host: 0, sendT: 0, remotes: new Map(), puppets: new Map(), send(m) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); } };
const xyz = v => ({ x: +v.x.toFixed(2), y: +v.y.toFixed(2), z: +v.z.toFixed(2) });
const ST = { plane: 0, fall: 1, glide: 2, play: 3 };
function netConnect() {
  $('menu').classList.add('hide'); $('online').classList.remove('hide');
  if (net.ws) return;
  $('netStatus').textContent = 'Checking for the game server…'; $('joinOnline').disabled = true; $('lobby').innerHTML = '';
  let ws; try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`); } catch { return netFail(); }
  net.ws = ws;
  ws.onopen = () => { $('netStatus').textContent = 'Connected. Pick a name and join the lobby.'; $('joinOnline').disabled = false; };
  ws.onclose = () => { if (net.ws !== ws) return; net.ws = null; if (net.on) { toast('Lost the server'); endRaid('mia'); } netFail(); };
  ws.onmessage = ev => { try { onNet(JSON.parse(ev.data)); } catch (err) { console.warn(err); } };
}
function netFail() { $('netStatus').textContent = 'No game server here. Online play runs from your computer for now: run npm start in the game folder, then open http://localhost:2567'; $('joinOnline').disabled = true; $('startOnline').classList.add('hide'); }
function netState() {
  net.sendT = 0.05; const s = inv[sel], p = state === 'plane' ? carrier.position : P.pos;
  net.send({ t: 'state', x: p.x, y: p.y, z: p.z, yaw: P.yaw, pitch: P.pitch, st: ST[state], w: s?.kind === 'weapon' ? s.id : '', wt: s?.t || 0 });
}
const nameOf = id => id === net.id ? 'You' : id === -1 ? 'The zone' : net.remotes.get(id)?.name || 'Someone';
function onNet(m) {
  const r = net.remotes.get(m.target ?? m.id);
  switch (m.t) {
    case 'welcome': net.id = m.id; break;
    case 'lobby': {
      $('lobby').innerHTML = '';
      for (const p of m.players) { const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span'); a.textContent = p.name + (p.id === net.id ? ' (you)' : ''); b.textContent = p.id === m.host ? 'host' : ''; li.append(a, b); $('lobby').append(li); }
      $('netStatus').textContent = m.startsIn ? `Match starts in ${m.startsIn}s` : `${m.players.length} of 30 in the lobby. Empty places are filled with bots when the timer runs out.`;
      $('startOnline').classList.toggle('hide', m.host !== net.id); break;
    }
    case 'start': net.on = true; $('online').classList.add('hide'); startRaid(m); break;
    case 'snap': for (const a of m.p) netSnap(a); break;
    case 'dmg':
      if (m.target === net.id) { if (P.sh > 0 && m.sh <= 0) { sfx('crack'); toast('Shield broken', '#45a8ff'); } P.hp = m.hp; P.sh = m.sh; dmg = 1; shake = 0.25; sfx('hurt', 0.6); P.useT = 0; }
      else if (r) { r.hp = m.hp; r.sh = m.sh; r.flash = 0.08; }
      break;
    case 'kill':
      toast(`${m.byName || nameOf(m.by)} eliminated ${nameOf(m.target) === 'You' ? 'you' : nameOf(m.target)}`, m.by === net.id ? '#ffd84a' : undefined);
      if (m.by === net.id) kills++;
      if (m.target === net.id) { lastHit = m.byName || nameOf(m.by); P.hp = 0; endRaid('kia'); } else if (r) { r.dead = true; r.rig.visor.emissiveIntensity = 0; }
      break;
    case 'fx': if (r && !r.hide && camera.position.distanceTo(r.pos) < 200) { tracer(new V3(m.a.x, m.a.y, m.a.z), new V3(m.b.x, m.b.y, m.b.z), tracerRed); sfx('shot', clamp(0.6 - camera.position.distanceTo(r.pos) / 200, 0, 0.6)); } break;
    case 'bots': botPuppets(m.b); break;
    case 'bhit': { const e = enemies.find(x => x.kind === 'bot' && x.i === m.i); if (e && !e.dead) botHurt(e, m.dmg, nameOf(m.by), net.remotes.get(m.by)); break; }
    case 'bkill': { const r2 = net.puppets.get(m.i); toast(`${m.by === nameOf(net.id) ? 'You' : m.by} eliminated ${r2?.name || 'a bot'}`); if (r2) { r2.dead = true; r2.rig.visor.emissiveIntensity = 0; } break; }
    case 'looted': { const l = loots.find(x => x.id === m.id); if (!l || l.done) break; if (m.bot !== undefined && net.host === net.id) { const b = enemies.find(x => x.kind === 'bot' && x.i === m.bot); if (b) { botTake(b, l, true); break; } } if (m.by === net.id && m.bot === undefined) takeLoot(l, true); else if (l.crate) { l.done = true; l.strip.material = offMat; l.lid.rotation.x = -1.9; } else { l.done = true; scene.remove(l.g); } break; }
    case 'denied': { const l = loots.find(x => x.id === m.id); if (l) { l.pending = false; if (m.bot !== undefined) for (const b of enemies) if (b.i === m.bot) b.skip.add(l); } break; }
    case 'spill': spill(new V3(m.at.x, m.at.y, m.at.z), m.items.map(x => x.item), m.items.map(x => x.id)); break;
    case 'vitals': P.hp = m.hp; P.sh = m.sh; break;
    case 'left': if (r) { toast(`${r.name} ${m.why}`); r.dead = r.hide = true; r.g.visible = false; net.remotes.delete(m.id); } break;
    case 'chat': chatLine(m.from, m.text, 'all'); break;
    case 'end': if (active()) endRaid(m.winner === net.id ? 'victory' : 'mia'); break;
  }
}
function netSnap([id, x, y, z, yaw, , st, , , hp, sh, name]) {
  if (id === net.id) return;
  let r = net.remotes.get(id);
  if (!r) {
    r = makeWarden(new V3(x, y, z), makeHuman(0x3b4a5c, 0x2e8fd9, 0x66e0ff, true), 'remote');
    Object.assign(r, { id, name, to: new V3(x, y, z), glider: makeGlider() }); r.g.add(r.glider); enemies.push(r); net.remotes.set(id, r);
  }
  r.to.set(x, y, z); r.yawTo = yaw; r.st = st; r.hp = hp; r.sh = sh;
  r.hide = st === 0 || st === 5; r.g.visible = !r.hide;
  if (st === 4 && !r.dead) { r.dead = true; r.rig.visor.emissiveIntensity = 0; }
}
function updateRemote(r, dt) {
  const before = bA.copy(r.pos); r.pos.lerp(r.to, 1 - Math.exp(-12 * dt));
  const v = before.distanceTo(r.pos) / Math.max(dt, 1e-3), air = r.st === 1 || r.st === 2, rig = r.rig;
  r.g.position.copy(r.pos); r.g.rotation.y = r.yawTo + Math.PI; r.glider.visible = r.st === 2;
  rig.hips.rotation.x = r.st === 1 ? 1.3 : r.st === 2 ? 0.1 : 0;
  r.walk += dt * (air ? 0 : v) * 3; const sw = Math.sin(r.walk) * 0.6 * Math.min(1, v / 2);
  rig.legL.rotation.x = sw; rig.legR.rotation.x = -sw; rig.visor.emissiveIntensity = r.flash > 0 ? 20 : 5; r.flash = Math.max(0, r.flash - dt);
  animRig(rig, dt, air ? 'air' : 'move', air ? 0 : v);
}

// ---------- home, settings and online screens ----------
const RANGES = { sens: v => `${(+v).toFixed(2)}×`, tsens: v => `${(+v).toFixed(2)}×`, fov: v => `${v}°`, master: v => `${Math.round(v * 100)}%`, music: v => `${Math.round(v * 100)}%`, sfxv: v => `${Math.round(v * 100)}%`, hudScale: v => `${Math.round(v * 100)}%` };
const OUT = { sfxv: 'o-sfx', hudScale: 'o-hud' };
const BIND_LABELS = { forward: 'Move forward', back: 'Move back', left: 'Strafe left', right: 'Strafe right', jump: 'Jump, drop, glider', sprint: 'Sprint', use: 'Use, search, climb', reload: 'Reload', map: 'Big map', fire: 'Fire (left mouse too)', view: 'First/third person', crouch: 'Crouch, slide' }; // aim is the right mouse button
const keyName = c => c === 'Space' ? 'Space' : c.replace(/^Key|^Digit/, '').replace(/(Left|Right)$/, ' $1');
let rebinding = null, backTo = 'menu';
function applyCfg() {
  for (const k in RANGES) { $(k).value = cfg[k]; $(OUT[k] || 'o-' + k).textContent = RANGES[k](cfg[k]); }
  $('invertY').checked = cfg.invertY; $('quality').value = qName;
  camera.fov = cfg.fov; camera.updateProjectionMatrix();
  document.documentElement.style.setProperty('--hud', cfg.hudScale);
  applyVolumes();
  const b = $('binds'); b.innerHTML = '';
  for (const k in BIND_LABELS) {
    const s = document.createElement('span'), btn = document.createElement('button');
    s.textContent = BIND_LABELS[k]; btn.type = 'button'; btn.textContent = keyName(cfg.keys[k]);
    btn.addEventListener('click', () => { rebinding = k; btn.textContent = 'Press a key'; btn.classList.add('wait'); });
    b.append(s, btn);
  }
  const pb = $('padBinds'); pb.innerHTML = '';
  for (const k in PAD_LABELS) {
    const s = document.createElement('span'), btn = document.createElement('button');
    s.textContent = PAD_LABELS[k]; btn.type = 'button'; btn.textContent = padName(cfg.pad[k]);
    btn.addEventListener('click', () => { padRebind = k; btn.textContent = 'Press a button'; btn.classList.add('wait'); });
    pb.append(s, btn);
  }
  $('camView').value = cfg.view; $('padLayout').value = cfg.padLayout || 'ps'; $('fpsCap').value = String(cfg.fpsCap);
  const K = cfg.keys;
  if (!isTouch) $('keys').textContent = `${[K.forward, K.left, K.back, K.right].map(keyName).join(' ')} move · Mouse aims, click fires · ${keyName(K.jump)} jumps, drops and opens the glider · ${keyName(K.use)} search or climb · ${keyName(K.reload)} reload · 1–5 or wheel switch slots · Right mouse aims · ${keyName(K.view)} first/third person · ${keyName(K.map)} map`;
  cfgSave();
}
addEventListener('keydown', e => { // capture: a key pressed while rebinding never reaches the game
  if (!rebinding) return; e.preventDefault(); e.stopImmediatePropagation();
  if (e.code !== 'Escape') { for (const k in cfg.keys) if (cfg.keys[k] === e.code) cfg.keys[k] = cfg.keys[rebinding]; cfg.keys[rebinding] = e.code; }
  rebinding = null; applyCfg();
}, true);
for (const k in RANGES) $(k).addEventListener('input', () => { cfg[k] = +$(k).value; applyCfg(); });
$('camView').addEventListener('change', () => { cfg.view = $('camView').value; cfgSave(); });
$('padLayout').addEventListener('change', () => { cfg.padLayout = $('padLayout').value; cfgSave(); applyCfg(); });
$('fpsCap').addEventListener('change', () => { cfg.fpsCap = +$('fpsCap').value; cfgSave(); });
$('winMode').addEventListener('change', () => { const fs = !!(document.fullscreenElement || document.webkitFullscreenElement); if (($('winMode').value === 'full') !== fs) toggleFullscreen(); });
document.addEventListener('fullscreenchange', () => { $('winMode').value = document.fullscreenElement ? 'full' : 'window'; });
$('invertY').addEventListener('change', () => { cfg.invertY = $('invertY').checked; cfgSave(); });
$('quality').addEventListener('change', () => { qName = cfg.quality = $('quality').value; cfgSave(); });
$('resetSettings').addEventListener('click', () => { cfg = { ...DEFAULT_CFG, keys: { ...DEFAULT_KEYS }, pad: { ...DEFAULT_PAD }, skin: cfg.skin }; qName = isTouch ? 'low' : 'high'; applyCfg(); });
function openSettings(from) { backTo = from; $(from).classList.add('hide'); $('settings').classList.remove('hide'); }
$('openSettings').addEventListener('click', () => openSettings('menu'));
$('pauseSettings').addEventListener('click', () => openSettings('pause'));
$('closeSettings').addEventListener('click', () => { rebinding = null; $('settings').classList.add('hide'); $(backTo).classList.remove('hide'); });
function goHome() { setTimeOfDay('day'); resetPose(player); for (const id of ['result', 'pause', 'online', 'settings']) $(id).classList.add('hide'); $('menu').classList.remove('hide'); showMenuStats(); }
$('home').addEventListener('click', goHome);
$('quit').addEventListener('click', () => { paused = false; endRaid('quit'); goHome(); });

$('pname').value = localStorage.getItem('salvage-hour-name') || '';
$('joinOnline').addEventListener('click', () => { const n = $('pname').value.trim() || 'Player'; try { localStorage.setItem('salvage-hour-name', n); } catch {} net.send({ t: 'hello', name: n }); $('joinOnline').disabled = true; });
$('startOnline').addEventListener('click', () => net.send({ t: 'start' }));
$('closeOnline').addEventListener('click', () => { const ws = net.ws; net.ws = null; ws?.close(); goHome(); });

// ---------- closing zone: shrinks in stages and ends on the exfil ----------
const ZONE = [[60, 40, 320, 1], [45, 35, 180, 2], [40, 30, 95, 4], [30, 25, 40, 7], [25, 30, 0, 10]]; // wait s, shrink s, end radius, damage per second outside
const zone = { stage: 0, t: 0, c: new V3(), r: 650, from: new V3(), fromR: 650, to: new V3(), toR: 650, centers: [], tick: 0 };
const zoneMesh = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 420, 96, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.25, 2.2), transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
zoneMesh.position.y = 160; zoneMesh.visible = false; scene.add(zoneMesh);
function zoneStart(rand) {
  const a0 = rand() * 6.283, cs = []; let c = new V3(Math.cos(a0), 0, Math.sin(a0)).multiplyScalar(rand() * 220); // the final circle
  for (let i = ZONE.length - 1; i >= 0; i--) { cs[i] = c.clone(); const room = (i ? ZONE[i - 1][2] : 650) - ZONE[i][2], a = rand() * 6.283, d = rand() * room * 0.8; c = c.clone().add(new V3(Math.cos(a) * d, 0, Math.sin(a) * d)); }
  Object.assign(zone, { stage: 0, t: 0, r: 650, fromR: 650, centers: cs, tick: 0 }); zone.c.set(0, 0, 0); zone.from.set(0, 0, 0); zone.to.copy(cs[0]); zone.toR = ZONE[0][2];
  zoneMesh.visible = true;
}
function updateZone(dt) {
  const s = ZONE[zone.stage]; if (!s) return;
  zone.t += dt;
  if (zone.t > s[0]) { const k = Math.min(1, (zone.t - s[0]) / s[1]); zone.c.lerpVectors(zone.from, zone.to, k); zone.r = lerp(zone.fromR, zone.toR, k); }
  if (Math.abs(zone.t - s[0]) < dt && state === 'play') banner('The zone is closing in', 3);
  if (zone.t >= s[0] + s[1] && zone.stage < ZONE.length - 1) { zone.stage++; zone.t = 0; zone.from.copy(zone.c); zone.fromR = zone.r; zone.to.copy(zone.centers[zone.stage]); zone.toR = ZONE[zone.stage][2]; }
  zoneMesh.position.x = zone.c.x; zoneMesh.position.z = zone.c.z; zoneMesh.scale.set(Math.max(zone.r, 0.5), 1, Math.max(zone.r, 0.5));
  if ((zone.tick += dt) < 1) return; zone.tick = 0;
  const out = p => Math.hypot(p.x - zone.c.x, p.z - zone.c.z) > zone.r, d = s[3];
  if (state === 'play' && !P.out && out(P.pos)) {
    if (net.on) net.send({ t: 'zone', dmg: d });
    else if (P.down) P.bleed -= d;
    else { P.hp -= d; dmg = 0.6; sfx('hurt', 0.3); if (P.hp <= 0) { P.hp = 0; lastHit = 'the zone'; P.killer = null; teamUp(ME.team, ME) ? knockPlayer() : playerOut(); } }
  }
  for (const e of enemies) if (e.kind === 'bot' && !e.dead && e.mode === 'ground' && out(e.pos)) { e.hp -= d; if (e.hp <= 0) knockOrKill(e, 'The zone'); }
}
const zoneText = () => { const s = ZONE[zone.stage]; if (!s) return ''; const w = s[0] - zone.t; return w > 0 ? `Zone closes in ${Math.floor(w / 60)}:${String(Math.floor(w % 60)).padStart(2, '0')}` : zone.r > zone.toR + 0.5 ? 'Zone closing' : ''; };

// ---------- trees, bushes and rocks everywhere outside the town ----------
const foliage = new THREE.Group(); scene.add(foliage);
function buildFoliage(q) {
  for (const m of [...foliage.children]) { if (!m.userData.shared) m.geometry.dispose(); foliage.remove(m); }
  const rand = rng(99), k = q.lamps >= 6 ? 1 : q.lamps >= 4 ? 0.7 : 0.45, pts = [];
  const free = (x, z) => !(Math.abs(x) < 140 && Math.abs(z) < 140) && !LOCATIONS.some(l => Math.hypot(x - l.x, z - l.z) < (l.small ? 45 : l.n === 'Ashford' ? 0 : 75)) && !boxes.some(b => x > b.min.x - 1 && x < b.max.x + 1 && z > b.min.z - 1 && z < b.max.z + 1);
  for (let i = 0; i < 3600 * k && pts.length < 2600 * k; i++) { const x = (rand() - 0.5) * 980, z = (rand() - 0.5) * 980; if (free(x, z)) pts.push([x, z, rand()]); }
  const lumpy = (r, det, sq) => { const g = new THREE.IcosahedronGeometry(r, det), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const s = 0.75 + 0.45 * hash2(p.getX(i) * 2.3, p.getY(i) * 2.3, p.getZ(i) * 2.3); p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * sq, p.getZ(i) * s); } g.computeVertexNormals(); return g; };
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x6d6a64, roughness: 0.95, flatShading: true }), bushMat = new THREE.MeshStandardMaterial({ color: 0x3f4d1c, roughness: 0.9, flatShading: true });
  const kinds = [[new THREE.CylinderGeometry(0.2, 0.32, 4, 7).translate(0, 2, 0), M.bark, 0.3], [lumpy(2.2, 1, 1.1).translate(0, 5, 0), M.leaves, 0.3], [lumpy(0.9, 1, 0.75).translate(0, 0.5, 0), bushMat, 0.45], [lumpy(1, 1, 0.6).translate(0, 0.2, 0), rockMat, 0.25]];
  const dummy = new THREE.Object3D(), split = [[], [], []]; // trees, bushes, rocks
  for (const p of pts) split[p[2] < 0.3 ? 0 : p[2] < 0.75 ? 1 : 2].push(p);
  const scanned = { 2: 'shrub_03', 3: 'rock_07' };
  kinds.forEach(([geo, mat], ki) => {
    const list = split[ki < 2 ? 0 : ki - 1];
    if (PROPS[scanned[ki]]) { // real scanned models, normalised to the size the old shapes had
      list.forEach(([x, z, r], i) => { const id = ki === 3 && i % 2 ? 'rock_09' : scanned[ki], P = PROPS[id]; if (!P || (ki === 2 && i % 2)) return; /* half as many bushes: the scanned ones are much fuller */ const want = ki === 3 ? 0.8 + r * 3 : 1.4 + (r * 7 % 1); prop(id, x, z, 0, r * 40, want / Math.max(P.size.x, P.size.z), false); });
      return flushProps(foliage);
    }
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach(([x, z, r], i) => { const s = ki === 3 ? 0.6 + r * 3 : 0.8 + (r * 7 % 1) * 0.7; dummy.position.set(x, 0, z); dummy.rotation.set(0, r * 40, 0); dummy.scale.setScalar(s); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    im.castShadow = ki !== 2; im.receiveShadow = true; foliage.add(im);
  });
  // shortcut: foliage has no colliders (players walk through it); add boxes for big rocks if it feels wrong
}

// ---------- aim down sights, first/third person ----------
let fovNow = 0;
function aimUpdate(dt) {
  const s = inv[sel], def = s?.kind === 'weapon' ? WEAPONS[s.id] : null;
  P.ads = lerp(P.ads || 0, input.ads && def && state === 'play' && P.reload <= 0 && !P.climb ? 1 : 0, 1 - Math.exp(-14 * dt));
  const zoom = lerp(1, def?.scope || 1.35, P.ads), f = cfg.fov / zoom + (P.sprintK || 0) * 6;
  if (Math.abs(f - fovNow) > 0.01) { fovNow = f; camera.fov = f; camera.updateProjectionMatrix(); }
  $('scope').classList.toggle('hide', !(def?.scope && P.ads > 0.9));
  return zoom;
}
function toggleView() { cfg.view = cfg.view === 'third' ? 'first' : 'third'; $('camView').value = cfg.view; cfgSave(); }

// ---------- controller (standard gamepad mapping) ----------
const PAD_XBOX = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →'];
const PAD_PS = ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Create', 'Options', 'L3', 'R3', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →'];
const padName = i => (cfg.padLayout === 'xbox' ? PAD_XBOX : PAD_PS)[i] || `Button ${i}`;
// the prompt shows whichever input you're using right now
function useKey() { return isTouch ? 'USE' : padOn ? padName(cfg.pad.use) : keyName(cfg.keys.use); }
const PAD_LABELS = { fire: 'Fire', ads: 'Aim', jump: 'Jump, drop, glider', use: 'Use, search, climb', reload: 'Reload', crouch: 'Crouch, slide', next: 'Next slot', prev: 'Previous slot', sprint: 'Sprint', view: 'First/third person', map: 'Big map', pause: 'Pause' };
let padPrev = [], padOn = false, padBase = null, padRebind = null;
// the last thing you touched wins: keyboard/mouse switches prompts back from the controller
for (const ev of ['keydown', 'mousedown']) addEventListener(ev, () => { padOn = false; }, true);
addEventListener('mousemove', e => { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 4) padOn = false; }, true);
function pollPad(dt) {
  const gp = [...(navigator.getGamepads?.() || [])].find(Boolean); if (!gp) return;
  const pr = i => !!(gp.buttons[i]?.pressed || gp.buttons[i]?.value > 0.5), K = cfg.pad;
  const now = gp.buttons.map((_, i) => pr(i));
  if (padRebind) { const i = now.findIndex((v, j) => v && !padPrev[j]); if (i >= 0) { for (const a in K) if (K[a] === i) K[a] = K[padRebind]; K[padRebind] = i; padRebind = null; applyCfg(); } padPrev = now; return; }
  const edge = a => now[K[a]] && !padPrev[K[a]], dz = v => Math.abs(v) < 0.15 ? 0 : v;
  if (!padBase || padBase.length !== gp.axes.length) padBase = [...gp.axes]; // resting axes: some devices idle at ±1
  if (now.some((v, i) => v && !padPrev[i]) || gp.axes.some((v, i) => Math.abs(v - padBase[i]) > 0.5)) padOn = true;
  if (state === 'menu' && edge('pause') && !$('menu').classList.contains('hide')) startRaid();
  if (padOn && active()) { // the pad is in use: it drives the input
    if (edge('pause')) { paused = !paused; $('pause').classList.toggle('hide', !paused); }
    if (!paused) {
      input.jx = dz(gp.axes[0]); input.jy = dz(gp.axes[1]);
      look(dz(gp.axes[2]) * 950 * dt, dz(gp.axes[3]) * 950 * dt, 0.0022 * cfg.sens / (camera.fov < cfg.fov ? cfg.fov / camera.fov : 1));
      input.fire = now[K.fire]; if (edge('fire')) input.fireEdge = true;
      input.ads = now[K.ads] || mouseAds; input.use = now[K.use]; if (edge('use')) input.useEdge = true; input.crouch = now[K.crouch];
      input.sprint = now[K.sprint] || Math.hypot(gp.axes[0], gp.axes[1]) > 0.95;
      if (edge('jump')) input.jump = true; if (edge('reload')) startReload();
      if (state === 'play' && edge('next')) select((sel + 1) % 5); if (state === 'play' && edge('prev')) select((sel + 4) % 5);
      if (edge('view')) toggleView(); if (edge('map')) toggleMap();
    }
  }
  padPrev = now;
}
addEventListener('gamepadconnected', e => { $('padStatus').textContent = `Controller connected: ${e.gamepad.id.slice(0, 40)}`; });

// ---------- online bots: the room host runs them, everyone else sees puppets ----------
function botsPacket() {
  const b = enemies.filter(e => e.kind === 'bot').map(e => [e.i, +e.pos.x.toFixed(2), +e.pos.y.toFixed(2), +e.pos.z.toFixed(2), +e.yaw.toFixed(2), e.dead ? 4 : e.mode === 'plane' ? 0 : e.mode === 'air' ? (e.glider.visible ? 2 : 1) : 3, Math.round(e.hp), Math.round(e.sh)]);
  net.send({ t: 'bots', alive: b.filter(x => x[5] !== 4).length, b });
}
function botPuppets(list) {
  for (const [i, x, y, z, yaw, st, hp, sh] of list) {
    let r = net.puppets.get(i);
    if (!r) { r = makeWarden(new V3(x, y, z), makeHuman(SWATCH.suit[i % 7], 0x2b2622, SKIN_TONES[i % 6], true), 'remote'); Object.assign(r, { i, isBot: true, name: BOT_NAMES[i % BOT_NAMES.length], to: new V3(x, y, z), glider: makeGlider() }); r.g.add(r.glider); enemies.push(r); net.puppets.set(i, r); }
    r.to.set(x, y, z); r.yawTo = yaw - Math.PI; r.st = st; r.hp = hp; r.sh = sh; r.hide = st === 0; r.g.visible = !r.hide;
    if (st === 4 && !r.dead) { r.dead = true; r.rig.visor.emissiveIntensity = 0; }
  }
}

// ---------- lobby: you (and your partner) in the street, a locker for colours, ready up ----------
let readyT = 0; const mateRigs = [];
const partnerRig = { g: { set visible(v) { for (const r of mateRigs) r.g.visible = v; } } };
const LOBBY_A = -2.53, lobbyAt = (x, z) => new V3(x * Math.cos(LOBBY_A) + z * Math.sin(LOBBY_A), 0, -x * Math.sin(LOBBY_A) + z * Math.cos(LOBBY_A)); // camera looks away from the sun
function resetPose(r) { r.hips.rotation.set(0, 0, 0); r.hips.position.y = 0.95; r.armR.rotation.set(-1.25, 0, 0); r.armL.rotation.set(-1.35, 0, 0.45); r.legL.rotation.x = r.legR.rotation.x = 0; }
function lobbyScene(dt) {
  const show = state === 'menu' && !$('menu').classList.contains('hide');
  player.g.visible = show; glider.visible = false;
  if (!show) { partnerRig.g.visible = false; const a = clock * 0.04; camera.position.set(Math.sin(a) * 150, 70, Math.cos(a) * 150); camera.lookAt(0, 10, 0); return; }
  player.g.position.set(0, 0, 0); player.g.rotation.y = LOBBY_A + 0.3 + Math.sin(clock * 0.4) * 0.08; player.gun.visible = true;
  player.hips.position.y = 0.95 + Math.sin(clock * 1.8) * 0.012; player.head.rotation.y = Math.sin(clock * 0.7) * 0.2; animRig(player, dt, 'lobby');
  while (mateRigs.length < 3) { const r = makeHuman(SWATCH.suit[mateRigs.length + 1], 0x2b2622, null, true); scene.add(r.g); mateRigs.push(r); }
  mateRigs.forEach((r, i) => { // your squad stands beside you
    r.g.visible = i < teamSize() - 1; if (!r.g.visible) return;
    r.g.position.copy(lobbyAt([-1.5, 1.6, -2.8][i], [-1, -1.2, -2.2][i])); r.g.rotation.y = LOBBY_A + [0.5, -0.5, 0.3][i]; animRig(r, dt, i === 0 ? 'dance' : 'lobby');
  });
  camera.position.copy(lobbyAt(-0.9 + Math.sin(clock * 0.15) * 0.15, 4.8)).setY(1.5); camera.lookAt(lobbyAt(-1.3, 0).setY(1.05));
  if (readyT > 0 && (readyT -= dt) <= 0) startRaid();
}
function rebuildPlayer() {
  scene.remove(player.g); player = makeHuman(cfg.skin.suit, cfg.skin.trim, cfg.skin.visor, true); player.g.add(glider); scene.add(player.g);
}
const SWATCH = { suit: ['#4a5236', '#5e5440', '#3e4a52', '#6a5a3c', '#2d2d2d', '#4f4636', '#56604a', '#8a8070'], trim: ['#2b2622', '#3a3a3a', '#4a3a2a', '#3e4632', '#6b5a43', '#1a1a1a', '#5a4a3a', '#8a7a62'], visor: SKIN_TONES, gun: ['#1a1816', '#5b4a3a', '#c9b38f', '#3c4a3a', '#7a2f2f', '#2f3f5c', '#d8d2c6', '#6b5a8a'] };
const SWATCH_NAMES = { suit: 'Camo', trim: 'Gloves', visor: 'Skin tone', gun: 'Weapon finish' };
function renderLocker() {
  const L = $('locker'); L.innerHTML = '';
  for (const k in SWATCH) {
    const h = document.createElement('div'); h.className = 'lk'; const t = document.createElement('span'); t.textContent = SWATCH_NAMES[k]; h.append(t);
    const row = document.createElement('div'); row.className = 'sw';
    for (const c of SWATCH[k]) { const b = document.createElement('button'); b.type = 'button'; b.style.background = c; b.ariaLabel = `${SWATCH_NAMES[k]} ${c}`; b.classList.toggle('on', cfg.skin[k] === c); b.addEventListener('click', () => { cfg.skin[k] = c; cfgSave(); cloudSave(); if (k !== 'gun') rebuildPlayer(); renderLocker(); }); row.append(b); }
    h.append(row); L.append(h);
  }
}
function renderModes() {
  for (const b of document.querySelectorAll('#modeSeg button')) b.classList.toggle('on', b.dataset.mode === cfg.mode);
  for (const b of document.querySelectorAll('#netSeg button')) b.classList.toggle('on', b.dataset.net === (cfg.online ? 'online' : 'bots'));
  $('modeHint').textContent = cfg.online ? 'Online matches are solo for now. Empty places are filled with bots after a minute.' : teamSize() > 1 ? `${Math.ceil(30 / teamSize())} teams of ${teamSize()}. Your squad drops with you and fights beside you. Knocked players can be revived.` : '30 players, every one for themselves. Last one standing wins.';
}
document.querySelectorAll('#modeSeg button').forEach(b => b.addEventListener('click', () => { cfg.mode = b.dataset.mode; cfgSave(); renderModes(); }));
document.querySelectorAll('#netSeg button').forEach(b => b.addEventListener('click', () => { cfg.online = b.dataset.net === 'online'; cfgSave(); renderModes(); }));
renderLocker(); renderModes();

// ---------- accounts: Supabase keeps your profile (guest login first, real login later) ----------
// shortcut: credits and stats are written by the client; move rewards to a server function before anything can be bought
const SUPA_URL = 'https://nnmsrdayahjwviubqgna.supabase.co', SUPA_KEY = 'sb_publishable_dg3uCuvlEvJ4kCccL4Supg_-YqcwtHe';
const cloud = { db: null, uid: null };
async function cloudInit() {
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm');
    const db = createClient(SUPA_URL, SUPA_KEY);
    let { data: { session } } = await db.auth.getSession();
    if (!session) ({ data: { session } } = await db.auth.signInAnonymously());
    if (!session) return;
    cloud.db = db; cloud.uid = session.user.id;
    const { data } = await db.from('profiles').select('*').eq('id', cloud.uid).maybeSingle();
    if (data) { // the cloud copy wins where it is ahead
      save.stash = Math.max(save.stash, data.credits); save.wins = Math.max(save.wins || 0, data.wins); save.kills = Math.max(save.kills || 0, data.kills); save.games = Math.max(save.games || 0, data.games);
      if (data.skin?.suit) { cfg.skin = { ...cfg.skin, ...data.skin }; rebuildPlayer(); renderLocker(); }
      if (data.name) $('pname').value = data.name;
      store.set(save); showMenuStats();
    }
    cloudSave();
  } catch (err) { console.warn('Profiles are offline:', err.message); } // the game works without them
}
function cloudSave() {
  if (!cloud.db) return;
  cloud.db.from('profiles').upsert({ id: cloud.uid, name: ($('pname').value || 'Player').slice(0, 16), skin: cfg.skin, credits: save.stash, wins: save.wins || 0, kills: save.kills || 0, games: save.games || 0, updated_at: new Date().toISOString() }).then(({ error }) => error && console.warn('Profile save failed:', error.message));
}
if (!window.claude) cloudInit(); // the artifact preview can't reach Supabase; the hosted build can

// ---------- squad panel and teammate markers ----------
const TEAM_COLORS = ['#9cc5a1', '#7fb8ff', '#ffd36a', '#ff9ad6'];
const mateEls = new Map(), tagEls = new Map();
function updateSquad() {
  $('myName').textContent = ($('pname').value || 'You').slice(0, 16);
  const mates = enemies.filter(e => e.kind === 'bot' && e.team === ME.team);
  mates.forEach((m, i) => {
    let el = mateEls.get(m);
    if (!el) { el = document.createElement('div'); el.className = 'mate'; el.innerHTML = '<div class="nm"><i class="dot"></i><b></b><span></span></div><div class="sh" style="height:4px;background:rgba(0,0,0,.5);margin-top:4px"><div style="height:100%;background:#7fb8ff"></div></div><div style="height:6px;background:rgba(0,0,0,.5);margin-top:2px"><div style="height:100%;background:var(--sage)"></div></div>'; el.querySelector('.dot').style.background = TEAM_COLORS[(i + 1) % 4]; el.querySelector('b').textContent = m.name; $('squad').append(el); mateEls.set(m, el); }
    const [shB, hpB] = el.querySelectorAll('div > div'); el.classList.toggle('down', m.dead);
    el.querySelector('span').textContent = m.dead ? 'Eliminated' : m.down ? 'Knocked' : `${Math.max(0, Math.ceil(m.hp))} · ${Math.ceil(m.sh)}`;
    el.children[1].firstChild.style.width = `${m.sh}%`; el.children[2].firstChild.style.width = `${Math.max(0, m.hp)}%`;
    // marker over their head, visible through walls
    let tag = tagEls.get(m);
    if (!tag) { tag = document.createElement('div'); tag.style.color = TEAM_COLORS[(i + 1) % 4]; tag.textContent = m.name; $('tags').append(tag); tagEls.set(m, tag); }
    proj.set(m.pos.x, m.pos.y + 2.2, m.pos.z).project(camera);
    const on = !m.dead && !m.hide && proj.z < 1 && Math.abs(proj.x) < 1.1 && Math.abs(proj.y) < 1.1;
    tag.style.display = on ? 'block' : 'none';
    if (on) { tag.style.left = `${(proj.x * 0.5 + 0.5) * innerWidth / cfg.hudScale}px`; tag.style.top = `${(-proj.y * 0.5 + 0.5) * innerHeight / cfg.hudScale}px`; }
  });
}
function clearSquad() { $('squad').innerHTML = ''; $('tags').innerHTML = ''; mateEls.clear(); tagEls.clear(); }

showMenuStats();
applyCfg();
renderer.setAnimationLoop(frame);
build(Q[qName]);
window.__game = { inv, select, damage, get state() { return state; }, P, enemies, loots, ladders, startRaid, input, endRaid, land, boxes, cfg, net, onNet, flight, step(n) { for (let i = 0; i < n; i++) { clock += 0.05; if (carrier.visible) flyCarrier(0.05); updateEnemies(0.05); updateZone(0.05); } }, zone, WEAPONS, rollWeapon, aimUpdate, hurt, get replay() { return replay; }, get info() { return renderer.info.render; }, dynProps, physPush };
