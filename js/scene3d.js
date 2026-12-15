// ============================================================
// FIND IT! — scene3d.js
// Mesa 3D (Three.js, gratuito/MIT) com as cartas do jogo.
//
// Regras de ouro do layout:
//  • cada símbolo tem um círculo próprio que NUNCA encosta em outro
//    (posições calculadas com folga, inclusive no "zoom" do mouse);
//  • a câmera enquadra sozinha a carta central, a sua carta e os
//    adversários para que nada fique cortado ou coberto pela interface;
//  • só os símbolos da SUA carta (ou da carta gigante no Madness) são
//    clicáveis — o clique usa raycast no círculo exato do símbolo.
// ============================================================
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildAtlas, symbolIndex, ATLAS_COLS, SYMBOL_POOL } from './symbols.js';

const R = 1;            // raio da carta
const T = 0.07;         // espessura da carta
const COARSE = matchMedia('(pointer: coarse)').matches;
const LOW_END = COARSE && (navigator.hardwareConcurrency || 4) <= 4;
const BG = 0x0b0518;
const GOLD = 0xe2b24a;
const FACE_EMI = new THREE.Color(0.3, 0.3, 0.3); // deixa a face clarinha e legível

// ─── utilidades ──────────────────────────────────────────────
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a, b, k) => a + (b - a) * k;

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed || 1;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function texFrom(cv, srgb = true) {
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ─── posição dos símbolos numa carta redonda ─────────────────
// 8 símbolos: 1 no meio + 7 em anel. Distâncias conferidas para que,
// mesmo com o efeito de "crescer" ao passar o mouse (8%), os círculos
// clicáveis nunca se toquem nem saiam da borda.
//   anel: raio 0.68 → distância entre vizinhos 0.59 ≥ 0.26+0.24+folga (0.09)
//   meio: 0.34 → folga de 0.08 até o anel
const RING_SIZES = [0.26, 0.23, 0.25, 0.22, 0.26, 0.23, 0.24];
function discLayout(symbols) {
  const n = symbols.length;
  const rnd = rng(hashStr(symbols.join('|')));
  const order = symbols.map((s, i) => [s, rnd()]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  const out = [];
  if (n === 0) return out;
  out.push({ sym: order[0], x: 0, z: 0, s: n === 1 ? 0.5 : 0.34, rot: (rnd() - 0.5) * 0.6 });
  const k = n - 1;
  if (!k) return out;
  const off = rnd() * Math.PI * 2;
  // anel genérico: tamanho limitado pela distância entre vizinhos
  const d = 0.68;
  const chord = 2 * d * Math.sin(Math.PI / k);
  for (let i = 0; i < k; i++) {
    const a = off + (i / k) * Math.PI * 2;
    let s = k === 7 ? RING_SIZES[i] : Math.min(0.26, chord / 2 - 0.05);
    out.push({ sym: order[i + 1], x: Math.cos(a) * d, z: Math.sin(a) * d, s, rot: (rnd() - 0.5) * 0.6 });
  }
  return out;
}

// ─── texturas desenhadas na hora (sem downloads) ─────────────
function makeFaceTexture() {
  const S = 1024, c = canvas(S), g = c.getContext('2d'), m = S / 2;
  const grad = g.createRadialGradient(m, m * 0.85, 40, m, m, m);
  grad.addColorStop(0, '#fffefb'); grad.addColorStop(0.7, '#fbf6ff'); grad.addColorStop(1, '#efe3ff');
  g.fillStyle = grad; g.fillRect(0, 0, S, S);
  // estrelinhas bem clarinhas (não atrapalham a leitura)
  const rnd = rng(7);
  g.fillStyle = 'rgba(162, 89, 255, .07)';
  for (let i = 0; i < 70; i++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * m * 0.9;
    star(g, m + Math.cos(a) * r, m + Math.sin(a) * r, 6 + rnd() * 10);
  }
  // anéis da borda
  g.lineWidth = 14; g.strokeStyle = '#d9a93f';
  g.beginPath(); g.arc(m, m, m - 16, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 3; g.strokeStyle = 'rgba(124, 58, 237, .55)';
  g.beginPath(); g.arc(m, m, m - 34, 0, Math.PI * 2); g.stroke();
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    g.fillStyle = i % 4 ? 'rgba(217,169,63,.5)' : 'rgba(124,58,237,.6)';
    g.beginPath(); g.arc(m + Math.cos(a) * (m - 25), m + Math.sin(a) * (m - 25), i % 4 ? 2.2 : 3.4, 0, Math.PI * 2); g.fill();
  }
  return texFrom(c);
}

function star(g, x, y, r) {
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const rr = i % 2 ? r * 0.38 : r, a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath(); g.fill();
}

// verso: a arte da sua carta (carta.png) recortada em círculo + aro dourado
function makeBackTexture(img) {
  const S = 1024, c = canvas(S), g = c.getContext('2d'), m = S / 2;
  const grad = g.createRadialGradient(m, m, 30, m, m, m);
  grad.addColorStop(0, '#7c3aed'); grad.addColorStop(0.6, '#3b0f7a'); grad.addColorStop(1, '#16052e');
  g.fillStyle = grad; g.fillRect(0, 0, S, S);
  if (img) {
    g.save(); g.beginPath(); g.arc(m, m, m - 10, 0, Math.PI * 2); g.clip();
    // centraliza no globo de cristal da arte
    const sc = (S * 1.22) / img.width;
    const w = img.width * sc, h = img.height * sc;
    g.drawImage(img, m - w / 2, m - h * 0.47, w, h);
    g.restore();
  }
  g.lineWidth = 22; g.strokeStyle = '#e2b24a';
  g.beginPath(); g.arc(m, m, m - 12, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 4; g.strokeStyle = '#fff1c2';
  g.beginPath(); g.arc(m, m, m - 26, 0, Math.PI * 2); g.stroke();
  return texFrom(c);
}

function makeEdgeTexture() {
  const c = canvas(16, 64), g = c.getContext('2d');
  for (let y = 0; y < 64; y += 4) {
    g.fillStyle = (y / 4) % 2 ? '#f6efe0' : '#efe4cf'; g.fillRect(0, y, 16, 3);
    g.fillStyle = '#b08a3a'; g.fillRect(0, y + 3, 16, 1);
  }
  const t = texFrom(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

function makeTableTexture() {
  const S = LOW_END ? 1024 : 2048, c = canvas(S), g = c.getContext('2d'), m = S / 2;
  const grad = g.createRadialGradient(m, m, S * 0.02, m, m, m);
  grad.addColorStop(0, '#3d1880'); grad.addColorStop(0.35, '#26104f'); grad.addColorStop(0.75, '#140830'); grad.addColorStop(1, '#0b0518');
  g.fillStyle = grad; g.fillRect(0, 0, S, S);
  // textura de veludo (ruído fino)
  const N = 256, nc = canvas(N), ng = nc.getContext('2d'), id = ng.createImageData(N, N), rnd = rng(42);
  for (let i = 0; i < N * N; i++) {
    const v = rnd();
    id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v > 0.5 ? 255 : 0;
    id.data[i * 4 + 3] = Math.floor(rnd() * 14);
  }
  ng.putImageData(id, 0, 0);
  g.fillStyle = g.createPattern(nc, 'repeat'); g.fillRect(0, 0, S, S);
  // poeira dourada
  for (let i = 0; i < 900; i++) {
    const a = rnd() * Math.PI * 2, r = Math.pow(rnd(), 0.7) * m;
    g.fillStyle = `rgba(255, ${200 + rnd() * 55 | 0}, 120, ${0.05 + rnd() * 0.18})`;
    g.beginPath(); g.arc(m + Math.cos(a) * r, m + Math.sin(a) * r, rnd() * 2.2 + 0.4, 0, Math.PI * 2); g.fill();
  }
  return texFrom(c);
}

// círculo "mágico" dourado que gira devagar embaixo das cartas
function makeRuneTexture() {
  const S = 1024, c = canvas(S), g = c.getContext('2d'), m = S / 2;
  g.strokeStyle = 'rgba(245, 200, 66, 1)'; g.fillStyle = 'rgba(245, 200, 66, 1)';
  const ring = (r, w, dash) => { g.lineWidth = w; g.setLineDash(dash || []); g.beginPath(); g.arc(m, m, r, 0, Math.PI * 2); g.stroke(); };
  ring(m - 6, 4); ring(m - 26, 1.5); ring(m - 60, 2, [4, 10]); ring(m * 0.62, 1.5); ring(m * 0.58, 3, [30, 12]);
  g.setLineDash([]);
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2, r1 = m - 26, r2 = m - (i % 6 ? 40 : 56);
    g.lineWidth = i % 6 ? 1.5 : 3;
    g.beginPath(); g.moveTo(m + Math.cos(a) * r1, m + Math.sin(a) * r1); g.lineTo(m + Math.cos(a) * r2, m + Math.sin(a) * r2); g.stroke();
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    star(g, m + Math.cos(a) * (m - 92), m + Math.sin(a) * (m - 92), 14);
  }
  // hexagrama
  g.lineWidth = 2;
  for (let k = 0; k < 2; k++) {
    g.beginPath();
    for (let i = 0; i <= 3; i++) { const a = k * Math.PI / 3 + (i / 3) * Math.PI * 2 - Math.PI / 2; g.lineTo(m + Math.cos(a) * m * 0.58, m + Math.sin(a) * m * 0.58); }
    g.stroke();
  }
  const t = texFrom(c); return t;
}

function makeDotTexture() {
  const c = canvas(64), g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,240,200,.8)'); gr.addColorStop(1, 'rgba(255,200,120,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return texFrom(c);
}

function roundRectPath(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function roundRectShape(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

// ─── a mesa ──────────────────────────────────────────────────
export class Board3D {
  constructor(stage, labels, handlers) {
    this.stage = stage; this.labelsEl = labels; this.h = handlers;
    this.active = false; this.mode = null;
    this.tweens = new Set();
    this.targets = [];         // meshes clicáveis
    this.hovered = null;
    this.labelMap = new Map();
    this.normal = null; this.mad = null;
    this.bursts = [];
    this.clock = new THREE.Clock();
  }

  async init(backImg) {
    const renderer = new THREE.WebGLRenderer({ antialias: !LOW_END, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, LOW_END ? 1.5 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = !LOW_END;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = renderer;
    this.stage.appendChild(renderer.domElement);
    renderer.domElement.className = 'board-canvas';

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BG);
    scene.fog = new THREE.Fog(BG, 16, 34);
    this.scene = scene;
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 80);
    this.camera.position.set(0, 14, 6);
    this.camera.lookAt(0, 0, 0);

    scene.add(new THREE.HemisphereLight(0xd9c8ff, 0x1a0b33, 0.95));
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.3);
    sun.position.set(3, 10, 5);
    sun.castShadow = !LOW_END;
    sun.shadow.mapSize.set(COARSE ? 1024 : 2048, COARSE ? 1024 : 2048);
    Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 30 });
    sun.shadow.bias = -0.0004; sun.shadow.radius = 4;
    scene.add(sun);
    const rim = new THREE.PointLight(0xa259ff, 18, 14, 2);
    rim.position.set(-4, 2.5, -3);
    scene.add(rim);

    // mesa
    const table = new THREE.Mesh(new THREE.PlaneGeometry(26, 26),
      new THREE.MeshStandardMaterial({ map: makeTableTexture(), roughness: 0.95, metalness: 0 }));
    table.rotation.x = -Math.PI / 2; table.receiveShadow = true;
    scene.add(table);
    const rune = new THREE.Mesh(new THREE.PlaneGeometry(9, 9),
      new THREE.MeshBasicMaterial({ map: makeRuneTexture(), transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending }));
    rune.rotation.x = -Math.PI / 2; rune.position.y = 0.004;
    scene.add(rune); this.rune = rune;

    // purpurina brilhando NA mesa (abaixo da superfície das cartas → nunca cobre símbolo)
    const GN = LOW_END ? 140 : 280, gp = new Float32Array(GN * 3), gc = new Float32Array(GN * 3);
    const rr = rng(99);
    for (let i = 0; i < GN; i++) {
      const a = rr() * Math.PI * 2, r = 1.5 + Math.pow(rr(), 0.6) * 9;
      gp.set([Math.cos(a) * r, 0.012 + rr() * 0.02, Math.sin(a) * r], i * 3);
    }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(gp, 3));
    gg.setAttribute('color', new THREE.BufferAttribute(gc, 3));
    this.glitter = new THREE.Points(gg, new THREE.PointsMaterial({ size: 0.09, map: makeDotTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.glitterPhase = Float32Array.from({ length: GN }, () => rr() * Math.PI * 2);
    scene.add(this.glitter);

    // recursos compartilhados das cartas
    const atlas = await buildAtlas(LOW_END ? 1024 : 2048);
    this.atlasTex = texFrom(atlas.canvas);
    this.atlasTex.generateMipmaps = true;
    this.atlasTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.symMat = new THREE.MeshBasicMaterial({ map: this.atlasTex, transparent: true, depthWrite: false, toneMapped: false });
    this.symGeo = new Map();
    this.faceTex = makeFaceTexture();
    this.backTex = makeBackTexture(backImg);
    this.edgeTex = makeEdgeTexture();
    this.goldMat = new THREE.MeshStandardMaterial({ color: GOLD, metalness: 0.85, roughness: 0.28, envMapIntensity: 1.2 });
    this.backMat = new THREE.MeshStandardMaterial({ map: this.backTex, roughness: 0.5, metalness: 0.1 });

    const prof = [];
    const b = T / 2;
    prof.push(new THREE.Vector2(0.0, -T / 2));
    for (let i = 0; i <= 10; i++) {
      const a = -Math.PI / 2 + (i / 10) * Math.PI;
      prof.push(new THREE.Vector2(R - b + Math.cos(a) * b, Math.sin(a) * b));
    }
    prof.push(new THREE.Vector2(0.0, T / 2));
    this.bodyGeo = new THREE.LatheGeometry(prof, 72);
    this.faceGeo = new THREE.CircleGeometry(R - 0.012, 96).rotateX(-Math.PI / 2).translate(0, T / 2 + 0.002, 0);
    this.backGeo = new THREE.CircleGeometry(R - 0.012, 96).rotateX(Math.PI / 2).translate(0, -T / 2 - 0.002, 0);

    // fagulhas (acertos)
    this.dotTex = makeDotTexture();

    // interação
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    const el = renderer.domElement;
    el.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    el.addEventListener('pointermove', (e) => this.onPointerMove(e));
    el.addEventListener('pointerleave', () => this.setHover(null));
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.stage);
    this.camTarget = new THREE.Vector3();
    this.resize();
    renderer.setAnimationLoop(() => this.frame());
  }

  // move o canvas para outro palco (menus ↔ partida)
  attach(stage, labels) {
    if (this.stage === stage) return;
    this.stage = stage; this.labelsEl = labels;
    stage.insertBefore(this.renderer.domElement, stage.firstChild);
    for (const el of this.labelMap.values()) labels.appendChild(el);
    this.ro.disconnect(); this.ro.observe(stage);
    this.resize();
  }

  // vitrine dos menus: cartas flutuando e girando sobre a mesa
  showShowcase() {
    this.clear();
    this.mode = 'showcase';
    const rnd = rng((Math.random() * 1e9) | 0);
    const spots = [[-4.6, -2.2], [4.7, -1.8], [-3.6, 1.6], [3.9, 1.9], [0.3, -4.2], [-7, 0.2], [7.2, -0.2]];
    this.showcase = spots.map(([x, z], i) => {
      const pool = [...SYMBOL_POOL].sort(() => rnd() - 0.5).slice(0, 8);
      const g = this.makeCard(pool);
      const c = { g, x, z, y: 0.9 + rnd() * 1.3, ph: rnd() * 6.28, spin: (rnd() - 0.5) * 0.5, tilt: 0.55 + rnd() * 0.35, s: 0.85 + rnd() * 0.3 };
      g.position.set(x, c.y, z); g.scale.setScalar(c.s);
      return c;
    });
    this.camera.position.set(0, 7, 11.5);
    this.camTarget.set(0, 0.6, 0);
    this.camera.lookAt(this.camTarget);
  }

  // ── ciclo ──
  setActive(on) {
    this.active = on;
    this.renderer.setAnimationLoop(on ? () => this.frame() : null);
    if (on) this.resize();
  }

  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    const now = performance.now();
    for (const tw of this.tweens) {
      const k = Math.min(1, (now - tw.start) / tw.dur);
      if (k >= 0) tw.fn(tw.ease(k));
      if (k >= 1) { this.tweens.delete(tw); tw.done(); }
    }
    this.rune.rotation.z += dt * 0.03;
    if (this.mode === 'showcase' && this.showcase) {
      for (const c of this.showcase) {
        c.g.position.y = c.y + Math.sin(t * 0.8 + c.ph) * 0.18;
        c.g.rotation.x = c.tilt + Math.sin(t * 0.5 + c.ph) * 0.08;
        c.g.rotation.y += dt * c.spin;
      }
    }
    if (this.camMoving) this.placeLabels();
    // purpurina piscando
    const col = this.glitter.geometry.attributes.color;
    for (let i = 0; i < col.count; i++) {
      const v = Math.max(0, Math.sin(t * 1.6 + this.glitterPhase[i])) ** 6;
      col.array[i * 3] = v; col.array[i * 3 + 1] = v * 0.85; col.array[i * 3 + 2] = v * 0.55;
    }
    col.needsUpdate = true;
    this.updateBursts(dt);
    this.renderer.render(this.scene, this.camera);
  }

  tween(dur, fn, ease = easeOut, delay = 0) {
    return new Promise((done) => {
      this.tweens.add({ start: performance.now() + delay, dur, fn, ease, done });
    });
  }

  resize() {
    const w = this.stage.clientWidth, h = this.stage.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.w = w; this.h2 = h;
    if (this.mode === 'normal' && this.normal) this.relayoutNormal(false);
    if (this.mode === 'madness' && this.mad) this.relayoutMadness();
  }

  // ── câmera: enquadra todos os pontos com margem em pixels ──
  fitCamera(points, animate) {
    const cam = this.camera, tilt = 0.24;
    const dir = new THREE.Vector3(0, Math.cos(tilt), Math.sin(tilt));
    const mx = 1 - (2 * 14) / this.w, my = 1 - (2 * 14) / this.h2;
    let cx = 0, cz = 0;
    { let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
      for (const p of points) { a = Math.min(a, p.x); b = Math.max(b, p.x); c = Math.min(c, p.z); d = Math.max(d, p.z); }
      cx = (a + b) / 2; cz = (c + d) / 2; }
    const v = new THREE.Vector3(), tgt = new THREE.Vector3();
    const place = (dist) => {
      tgt.set(cx, 0, cz);
      cam.position.copy(tgt).addScaledVector(dir, dist);
      cam.lookAt(tgt); cam.updateMatrixWorld(true);
    };
    let dist = 10;
    for (let pass = 0; pass < 3; pass++) {
      let lo = 2, hi = 60;
      for (let i = 0; i < 28; i++) {
        const mid = (lo + hi) / 2; place(mid);
        let ok = true;
        for (const p of points) { v.copy(p).project(cam); if (Math.abs(v.x) > mx || Math.abs(v.y) > my) { ok = false; break; } }
        if (ok) hi = mid; else lo = mid;
      }
      dist = hi; place(dist);
      // recentraliza pela projeção (a inclinação puxa o conteúdo)
      let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
      for (const p of points) { v.copy(p).project(cam); a = Math.min(a, v.x); b = Math.max(b, v.x); c = Math.min(c, v.y); d = Math.max(d, v.y); }
      const ox = (a + b) / 2, oy = (c + d) / 2;
      const span = dist * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
      cx += ox * span * cam.aspect; cz -= oy * span / Math.cos(tilt);
    }
    place(dist);
    const endPos = cam.position.clone(), endTgt = tgt.clone();
    if (animate && this.prevCam) {
      const startPos = this.prevCam.pos, startTgt = this.prevCam.tgt, q = new THREE.Vector3(), lt = new THREE.Vector3();
      cam.position.copy(startPos); cam.lookAt(startTgt);
      const tok = {}; this.camMoving = tok;
      this.tween(950, (k) => {
        if (this.camMoving !== tok) return;
        cam.position.copy(q.lerpVectors(startPos, endPos, k)); cam.lookAt(lt.lerpVectors(startTgt, endTgt, k));
      }, easeInOut).then(() => { if (this.camMoving === tok) { this.camMoving = null; this.placeLabels(); } });
    } else this.camMoving = null;
    this.camTarget.copy(endTgt);
  }

  project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x + 1) / 2 * this.w, y: (1 - v.y) / 2 * this.h2 };
  }

  // ── rótulos HTML (nítidos, por cima do canvas, sem bloquear clique) ──
  setLabel(key, pos, html, cls) {
    let el = this.labelMap.get(key);
    if (!el) { el = document.createElement('div'); this.labelsEl.appendChild(el); this.labelMap.set(key, el); }
    el.className = 'b-label ' + (cls || '');
    if (el._html !== html) { el.innerHTML = html; el._html = html; }
    el._pos = pos;
  }
  dropLabels(prefix) {
    for (const [k, el] of this.labelMap) if (!prefix || k.startsWith(prefix)) { el.remove(); this.labelMap.delete(k); }
  }
  placeLabels() {
    for (const el of this.labelMap.values()) {
      if (!el._pos) continue;
      const p = this.project(el._pos.x, el._pos.y || 0, el._pos.z);
      el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
      if (el._pos.maxW) {
        const a = this.project(el._pos.x - el._pos.maxW / 2, 0, el._pos.z), b = this.project(el._pos.x + el._pos.maxW / 2, 0, el._pos.z);
        el.style.maxWidth = Math.max(40, b.x - a.x) + 'px';
      }
    }
  }

  // ── fábrica de cartas ──
  symbolGeo(sym) {
    let g = this.symGeo.get(sym);
    if (g) return g;
    const idx = Math.max(0, symbolIndex(sym));
    const col = idx % ATLAS_COLS, row = Math.floor(idx / ATLAS_COLS), cs = 1 / ATLAS_COLS;
    g = new THREE.CircleGeometry(1, 40);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, col * cs + uv.getX(i) * cs, 1 - (row + 1) * cs + uv.getY(i) * cs);
    g.rotateX(-Math.PI / 2);
    this.symGeo.set(sym, g);
    return g;
  }

  addSymbol(parent, sym, x, z, s, rot, y) {
    const m = new THREE.Mesh(this.symbolGeo(sym), this.symMat);
    m.position.set(x, y, z);
    m.rotation.y = rot;
    m.scale.setScalar(s);
    m.renderOrder = 2;
    m.userData = { sym, base: s };
    parent.add(m);
    return m;
  }

  makeCard(symbols) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(this.bodyGeo, this.goldMat); body.castShadow = true; body.receiveShadow = true;
    const faceMat = new THREE.MeshStandardMaterial({ map: this.faceTex, emissiveMap: this.faceTex, emissive: FACE_EMI, roughness: 0.6, metalness: 0 });
    const face = new THREE.Mesh(this.faceGeo, faceMat); face.receiveShadow = true;
    const back = new THREE.Mesh(this.backGeo, this.backMat);
    g.add(body, face, back);
    g.userData = { key: symbols.join('|'), faceMat, syms: [] };
    for (const p of discLayout(symbols)) {
      g.userData.syms.push(this.addSymbol(g, p.sym, p.x, p.z, p.s, p.rot, T / 2 + 0.004));
    }
    this.scene.add(g);
    return g;
  }

  disposeCard(g) {
    if (!g) return;
    this.scene.remove(g);
    g.userData.faceMat && g.userData.faceMat.dispose();
  }

  makeStack(radius) {
    const tex = this.edgeTex.clone(); tex.needsUpdate = true;
    const side = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 });
    const geo = new THREE.CylinderGeometry(radius, radius, 1, 64, 1, false);
    geo.translate(0, 0.5, 0);
    const m = new THREE.Mesh(geo, [side, this.backMat, this.backMat]);
    m.castShadow = true; m.receiveShadow = true;
    m.userData = { tex, side, h: 0.02 };
    this.scene.add(m);
    return m;
  }
  setStackHeight(m, h) {
    h = Math.max(0.002, h);
    m.userData.h = h;
    m.scale.y = h;
    m.userData.tex.repeat.set(1, Math.max(1, h / 0.016));
    m.visible = h > 0.003;
  }
  disposeStack(m) {
    if (!m) return;
    this.scene.remove(m); m.geometry.dispose(); m.userData.side.dispose(); m.userData.tex.dispose();
  }

  setTargets(list) { this.targets = list; if (this.hovered && !list.includes(this.hovered)) this.setHover(null); }

  // ── NORMAL / TEMPO ───────────────────────────────────────────
  layoutNormal(nOpp) {
    const aspect = this.w / this.h2;
    const L = { opp: [] };
    if (aspect < 1.05) {
      const gz = R + 0.1;
      L.portrait = true;
      L.center = { x: 0, z: -gz }; L.mine = { x: 0, z: gz };
      L.deck = { x: -1.06, z: 0, r: 0.27 };
      L.centerLabel = { x: 0, z: -gz - R - 0.13 }; L.mineLabel = { x: 0, z: gz + R + 0.13 };
      const H = 4.6 + (nOpp ? 1.1 : 0);
      const Wrow = Math.max(2.4, H * aspect * 0.96);
      const sp = nOpp ? Math.min(1.1, Wrow / nOpp) : 1;
      const ro = Math.min(0.36, sp * 0.33);
      const labelZ = L.centerLabel.z - 0.24;
      const zo = labelZ - 0.13 - ro;
      for (let i = 0; i < nOpp; i++) L.opp.push({ x: (i - (nOpp - 1) / 2) * sp, z: zo, r: ro, labelZ, w: sp });
    } else {
      const gx = R + 0.27;
      L.center = { x: -gx, z: 0 }; L.mine = { x: gx, z: 0 };
      L.deck = { x: 0, z: 0.5, r: 0.25 };
      L.centerLabel = { x: -gx, z: R + 0.15 }; L.mineLabel = { x: gx, z: R + 0.15 };
      const sp = nOpp ? Math.min(1.25, 5.0 / nOpp) : 1;
      const ro = Math.min(0.4, sp * 0.33);
      const labelZ = -R - 0.2;
      const zo = labelZ - 0.13 - ro;
      for (let i = 0; i < nOpp; i++) L.opp.push({ x: (i - (nOpp - 1) / 2) * sp, z: zo, r: ro, labelZ, w: sp });
    }
    // pontos que precisam caber na tela
    const pts = [];
    const ring = (x, z, r, y = 0) => { for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; pts.push(new THREE.Vector3(x + Math.cos(a) * r, y, z + Math.sin(a) * r)); } };
    ring(L.center.x, L.center.z, R, 0.1); ring(L.mine.x, L.mine.z, R, 0.45);
    ring(L.deck.x, L.deck.z, L.deck.r + 0.05, 0.3);
    const lab = (x, z, w) => { pts.push(new THREE.Vector3(x - w / 2, 0, z - 0.09), new THREE.Vector3(x + w / 2, 0, z + 0.09)); };
    lab(L.centerLabel.x, L.centerLabel.z, 1.1); lab(L.mineLabel.x, L.mineLabel.z, 1.1);
    for (const o of L.opp) { ring(o.x, o.z, o.r, 0.4); lab(o.x, o.labelZ, o.w * 0.9); }
    L.points = pts;
    return L;
  }

  /**
   * v = { center:[], mine:[], opponents:[{id,name,score,color}], deck, myScore, winnerId, tempo }
   */
  showNormal(v) {
    const first = this.mode !== 'normal' || !this.normal;
    if (this.mode !== 'normal') this.clear();
    this.mode = 'normal';
    const N = this.normal || (this.normal = { center: null, mine: null, opp: new Map(), deckStack: null, myStack: null });
    this.lastV = v;
    if (!N.deckStack) { N.deckStack = this.makeStack(0.27); N.myStack = this.makeStack(R * 0.985); }

    // pilhas dos adversários
    for (const [id, o] of N.opp) if (!v.opponents.find((p) => p.id === id)) { this.disposeStack(o.stack); N.opp.delete(id); this.dropLabels('opp:' + id); }
    for (const p of v.opponents) if (!N.opp.has(p.id)) N.opp.set(p.id, { stack: this.makeStack(1) });

    const L = this.layoutNormal(v.opponents.length);
    this.L = L;
    this.fitCamera(L.points, first);
    this.applyStatics(v, L);

    const cKey = (v.center || []).join('|'), mKey = (v.mine || []).join('|');
    const oldC = N.center, oldM = N.mine;
    const myH = this.myStackH(v.myScore);
    const deckTop = { x: L.deck.x, y: N.deckStack.userData.h + T / 2, z: L.deck.z };

    // carta central nova
    if (!oldC || oldC.userData.key !== cKey) {
      if (oldC && mKey === oldC.userData.key) {
        // EU ganhei: a carta central vem para a minha pilha
        N.mine = oldC;
        this.flyCard(oldC, { x: L.mine.x, y: myH + T / 2, z: L.mine.z, s: 1, flip: 0 }, 420, 0.9);
        if (oldM) this.flyCard(oldM, { x: L.mine.x, y: myH - T / 2, z: L.mine.z, s: 1, flip: 0 }, 300, 0).then(() => this.disposeCard(oldM));
      } else if (oldC) {
        const o = v.winnerId && N.opp.get(v.winnerId), slot = o && L.opp[v.opponents.findIndex((p) => p.id === v.winnerId)];
        if (slot) {
          this.flyCard(oldC, { x: slot.x, y: o.stack.userData.h + 0.03, z: slot.z, s: slot.r / R, flip: Math.PI }, 480, 1.2)
            .then(() => this.disposeCard(oldC));
        } else {
          this.tween(250, (k) => oldC.scale.setScalar(1 - k)).then(() => this.disposeCard(oldC));
        }
      }
      if (v.center && v.center.length) {
        const nc = this.makeCard(v.center);
        N.center = nc;
        if (first || oldC) {
          this.place(nc, { ...deckTop, s: L.deck.r / R, flip: Math.PI });
          this.flyCard(nc, { x: L.center.x, y: T / 2, z: L.center.z, s: 1, flip: 0 }, first ? 650 : 360, 0.7, first ? 350 : 60);
        } else this.place(nc, { x: L.center.x, y: T / 2, z: L.center.z, s: 1, flip: 0 });
      } else N.center = null;
    } else if (!first && !oldC.userData.flying) {
      this.place(oldC, { x: L.center.x, y: T / 2, z: L.center.z, s: 1, flip: 0 });
    }

    // minha carta (início de jogo / reconexão)
    if (!N.mine || N.mine.userData.key !== mKey) {
      if (N.mine && N.mine !== N.center) this.disposeCard(N.mine);
      if (v.mine && v.mine.length) {
        const nm = this.makeCard(v.mine); N.mine = nm;
        this.place(nm, { ...deckTop, s: L.deck.r / R, flip: Math.PI });
        this.flyCard(nm, { x: L.mine.x, y: myH + T / 2, z: L.mine.z, s: 1, flip: 0 }, 650, 0.8, first ? 600 : 0);
      } else N.mine = null;
    } else if (N.mine !== oldC && !N.mine.userData.flying) {
      this.place(N.mine, { x: L.mine.x, y: myH + T / 2, z: L.mine.z, s: 1, flip: 0 });
    }
    this.setTargets(N.mine ? N.mine.userData.syms : []);
    this.placeLabels();
  }

  myStackH(score) { return Math.min(score || 0, 30) * 0.014; }

  applyStatics(v, L) {
    const N = this.normal;
    N.deckStack.position.set(L.deck.x, 0, L.deck.z);
    this.setStackHeight(N.deckStack, v.tempo ? 0.3 : Math.min(v.deck || 0, 55) * 0.009);
    N.deckStack.scale.x = N.deckStack.scale.z = L.deck.r / 0.27;
    N.myStack.position.set(L.mine.x, 0, L.mine.z);
    this.setStackHeight(N.myStack, this.myStackH(v.myScore));
    v.opponents.forEach((p, i) => {
      const o = N.opp.get(p.id), s = L.opp[i];
      o.stack.position.set(s.x, 0, s.z);
      o.stack.scale.x = o.stack.scale.z = s.r;
      this.setStackHeight(o.stack, 0.03 + Math.min(p.score || 0, 30) * 0.016);
      this.setLabel('opp:' + p.id, { x: s.x, z: s.labelZ, maxW: s.w * 0.95 },
        `<span class="bl-dot" style="background:${p.color}"></span><span class="bl-name">${p.nameHtml}</span><span class="bl-pts">${p.score || 0}</span>`, 'opp' + (p.id === v.winnerId ? ' flash' : ''));
    });
    this.setLabel('deck', { x: L.deck.x, z: L.deck.z + L.deck.r + 0.14 }, v.tempo ? '∞' : String(v.deck ?? ''), 'deck');
    this.setLabel('lc', L.centerLabel, 'Carta central', 'tag');
    this.setLabel('lm', L.mineLabel, 'Sua carta', 'tag me');
  }

  relayoutNormal() {
    if (!this.lastV) return;
    const v = this.lastV, N = this.normal;
    const L = this.layoutNormal(v.opponents.length); this.L = L;
    this.fitCamera(L.points, false);
    this.applyStatics(v, L);
    if (N.center) this.place(N.center, { x: L.center.x, y: T / 2, z: L.center.z, s: 1, flip: 0 });
    if (N.mine) this.place(N.mine, { x: L.mine.x, y: this.myStackH(v.myScore) + T / 2, z: L.mine.z, s: 1, flip: 0 });
    this.placeLabels();
  }

  place(g, p) {
    g.userData.flying = null;
    g.position.set(p.x, p.y, p.z); g.scale.setScalar(p.s); g.rotation.set(p.flip, 0, 0);
  }

  flyCard(g, to, dur, arc, delay = 0) {
    const from = { x: g.position.x, y: g.position.y, z: g.position.z, s: g.scale.x, flip: g.rotation.x };
    const token = {}; g.userData.flying = token;
    return this.tween(dur, (k) => {
      if (g.userData.flying !== token) return;
      g.position.set(lerp(from.x, to.x, k), lerp(from.y, to.y, k) + Math.sin(k * Math.PI) * arc, lerp(from.z, to.z, k));
      g.scale.setScalar(lerp(from.s, to.s, k));
      g.rotation.x = lerp(from.flip, to.flip, k);
      g.rotation.z = Math.sin(k * Math.PI) * 0.12;
    }, easeInOut, delay).then(() => { if (g.userData.flying === token) g.userData.flying = null; });
  }

  // ── MADNESS: carta gigante com grade sem sobreposição ──────────
  layoutMadness(n) {
    const aspect = this.w / this.h2;
    let best = null;
    for (let cols = 4; cols <= 14; cols++) {
      const rows = Math.ceil(n / cols);
      const W = cols + 0.5, H = rows + 0.5;
      const cell = Math.min(aspect / W, 1 / H);
      if (!best || cell > best.cell) best = { cols, rows, cell };
    }
    return best;
  }

  showMadness(v) {
    // v = { symbols:[...57 na ordem], remaining:Set }
    const first = this.mode !== 'madness' || !this.mad || this.mad.sig !== v.symbols.join('|');
    if (first) {
      this.clear();
      this.mode = 'madness';
      this.mad = { sig: v.symbols.join('|'), symbols: v.symbols, meshes: new Map(), group: null, gridKey: '' };
      this.buildMadness(true);
    }
    const M = this.mad;
    for (const [sym, m] of M.meshes) {
      const alive = v.remaining.has(sym);
      if (!alive && m.visible && !m.userData.dying) {
        m.userData.dying = true;
        const p = m.getWorldPosition(new THREE.Vector3());
        this.burst(p, 26);
        const s0 = m.scale.x;
        this.tween(320, (k) => m.scale.setScalar(s0 * (1 + 0.4 * Math.sin(k * Math.PI)) * (1 - k))).then(() => { m.visible = false; });
      } else if (alive) { m.visible = true; m.userData.dying = false; m.scale.setScalar(m.userData.base); }
    }
    this.setTargets([...M.meshes.values()].filter((m) => v.remaining.has(m.userData.sym)));
  }

  buildMadness(animate) {
    const M = this.mad;
    const n = M.symbols.length;
    const G = this.layoutMadness(n);
    M.gridKey = G.cols + 'x' + G.rows;
    if (M.group) { this.scene.remove(M.group); M.group.traverse((o) => { if (o.geometry && o.userData.own) o.geometry.dispose(); }); }
    const cell = 1, W = G.cols * cell + 0.6, H = G.rows * cell + 0.6;
    const grp = new THREE.Group();
    // corpo dourado com borda arredondada
    const shape = roundRectShape(W, H, 0.45);
    const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: T, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.05, bevelSegments: 3, curveSegments: 10 });
    bodyGeo.rotateX(-Math.PI / 2); bodyGeo.translate(0, 0, 0);
    const body = new THREE.Mesh(bodyGeo, this.goldMat); body.castShadow = true; body.receiveShadow = true; body.userData.own = true;
    // face (textura própria no formato da carta)
    const PX = 160, cw = Math.round(W * PX), ch = Math.round(H * PX);
    const cv = canvas(Math.min(cw, 2400), Math.min(ch, 2400)), g = cv.getContext('2d');
    const k = cv.width / W;
    const grad = g.createRadialGradient(cv.width / 2, cv.height / 2, 10, cv.width / 2, cv.height / 2, Math.max(cv.width, cv.height) / 1.4);
    grad.addColorStop(0, '#fffefb'); grad.addColorStop(1, '#efe3ff');
    g.fillStyle = grad; g.fillRect(0, 0, cv.width, cv.height);
    g.lineWidth = 0.09 * k; g.strokeStyle = '#d9a93f'; roundRectPath(g, 0.1 * k, 0.1 * k, cv.width - 0.2 * k, cv.height - 0.2 * k, 0.4 * k); g.stroke();
    g.lineWidth = 0.02 * k; g.strokeStyle = 'rgba(124,58,237,.5)'; roundRectPath(g, 0.2 * k, 0.2 * k, cv.width - 0.4 * k, cv.height - 0.4 * k, 0.32 * k); g.stroke();
    // casinhas sutis atrás de cada símbolo
    g.fillStyle = 'rgba(162, 89, 255, .06)';
    const cells = [];
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / G.cols);
      const inRow = Math.min(G.cols, n - row * G.cols);
      const col = i % G.cols;
      const x = (col - (inRow - 1) / 2) * cell, z = (row - (G.rows - 1) / 2) * cell;
      cells.push({ x, z });
      g.beginPath(); g.arc((x + W / 2) * k, (z + H / 2) * k, 0.44 * k, 0, Math.PI * 2); g.fill();
    }
    const faceTex = texFrom(cv);
    const faceGeo = new THREE.ShapeGeometry(roundRectShape(W - 0.02, H - 0.02, 0.44));
    const uv = faceGeo.attributes.uv, pos = faceGeo.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + W / 2) / W, (pos.getY(i) + H / 2) / H);
    faceGeo.rotateX(-Math.PI / 2); faceGeo.translate(0, T + 0.031, 0);
    const face = new THREE.Mesh(faceGeo, new THREE.MeshStandardMaterial({ map: faceTex, emissiveMap: faceTex, emissive: FACE_EMI, roughness: 0.6 }));
    face.receiveShadow = true; face.userData.own = true;
    grp.add(body, face);
    const rnd = rng(hashStr(M.sig));
    const old = M.meshes; M.meshes = new Map();
    M.symbols.forEach((sym, i) => {
      const c = cells[i];
      // tremidinha leve DENTRO da casinha: o círculo (0.40) + zoom nunca chega no vizinho
      const jx = (rnd() - 0.5) * 0.08, jz = (rnd() - 0.5) * 0.08;
      const m = this.addSymbol(grp, sym, c.x + jx, c.z + jz, 0.4, (rnd() - 0.5) * 0.5, T + 0.036);
      const prev = old.get(sym);
      if (prev && !prev.visible) m.visible = false;
      M.meshes.set(sym, m);
    });
    M.group = grp; M.W = W; M.H = H;
    this.scene.add(grp);
    const pts = [];
    for (const [x, z] of [[-W / 2, -H / 2], [W / 2, -H / 2], [-W / 2, H / 2], [W / 2, H / 2]]) pts.push(new THREE.Vector3(x * 1.02, 0, z * 1.02), new THREE.Vector3(x * 1.02, 0.2, z * 1.02));
    this.fitCamera(pts, animate);
    if (animate) {
      grp.position.y = 1.5; grp.rotation.x = 0.6; grp.scale.setScalar(0.6);
      this.tween(800, (q) => { grp.position.y = 1.5 * (1 - q); grp.rotation.x = 0.6 * (1 - q); grp.scale.setScalar(0.6 + 0.4 * q); }, easeOut, 150);
    }
  }

  relayoutMadness() {
    const M = this.mad;
    const G = this.layoutMadness(M.symbols.length);
    if (G.cols + 'x' + G.rows !== M.gridKey) {
      const vis = new Set([...M.meshes].filter(([, m]) => m.visible).map(([s]) => s));
      this.buildMadness(false);
      this.setTargets([...M.meshes.values()].filter((m) => vis.has(m.userData.sym)));
    } else {
      const W = M.W, H = M.H, pts = [];
      for (const [x, z] of [[-W / 2, -H / 2], [W / 2, -H / 2], [-W / 2, H / 2], [W / 2, H / 2]]) pts.push(new THREE.Vector3(x * 1.02, 0, z * 1.02), new THREE.Vector3(x * 1.02, 0.2, z * 1.02));
      this.fitCamera(pts, false);
    }
  }

  clear() {
    this.prevCam = { pos: this.camera.position.clone(), tgt: this.camTarget.clone() };
    if (this.showcase) { this.showcase.forEach((c) => this.disposeCard(c.g)); this.showcase = null; }
    const N = this.normal;
    if (N) {
      this.disposeCard(N.center); if (N.mine !== N.center) this.disposeCard(N.mine);
      this.disposeStack(N.deckStack); this.disposeStack(N.myStack);
      for (const o of N.opp.values()) this.disposeStack(o.stack);
      // cartas em voo
      this.scene.children.filter((c) => c.userData && c.userData.key).forEach((c) => this.disposeCard(c));
      this.normal = null; this.lastV = null;
    }
    if (this.mad) { if (this.mad.group) this.scene.remove(this.mad.group); this.mad = null; }
    this.tweens.clear();
    this.dropLabels();
    this.setTargets([]);
    this.mode = null;
  }

  // ── interação ──
  pick(e) {
    if (!this.targets.length) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hit = this.raycaster.intersectObjects(this.targets, false)[0];
    return hit ? hit.object : null;
  }

  onPointerDown(e) {
    if (e.button && e.button !== 0) return;
    const m = this.pick(e);
    if (m) { e.preventDefault(); this.h.onSymbol(m.userData.sym, m); }
  }

  onPointerMove(e) {
    if (e.pointerType !== 'mouse') return;
    this.setHover(this.pick(e));
  }

  setHover(m) {
    if (m === this.hovered) return;
    const prev = this.hovered; this.hovered = m;
    if (prev && !prev.userData.dying) this.scaleTo(prev, prev.userData.base);
    if (m) { this.scaleTo(m, m.userData.base * 1.08); this.h.onHover && this.h.onHover(); }
    this.renderer.domElement.style.cursor = m ? 'pointer' : 'default';
  }

  scaleTo(m, s) {
    const s0 = m.scale.x, tok = {}; m.userData.sc = tok;
    this.tween(120, (k) => { if (m.userData.sc === tok && !m.userData.dying) m.scale.setScalar(lerp(s0, s, k)); });
  }

  // ── efeitos ──
  wrong(mesh) {
    const g = this.mode === 'normal' && this.normal ? this.normal.mine : null;
    if (g) {
      const fm = g.userData.faceMat;
      this.tween(500, (k) => {
        g.rotation.z = Math.sin(k * Math.PI * 6) * 0.05 * (1 - k);
        fm.emissive.setRGB(0.3 + 0.6 * (1 - k), 0.3 * k, 0.3 * k);
      }, (t) => t).then(() => { fm.emissive.copy(FACE_EMI); g.rotation.z = 0; });
    } else if (mesh) {
      const r0 = mesh.rotation.y;
      this.tween(400, (k) => { mesh.rotation.y = r0 + Math.sin(k * Math.PI * 6) * 0.3 * (1 - k); }, (t) => t);
    }
  }

  claim(mesh) {
    if (!mesh) return;
    const p = mesh.getWorldPosition(new THREE.Vector3());
    p.y += 0.05;
    this.burst(p, 40);
    const s = mesh.userData.base;
    this.tween(300, (k) => { if (!mesh.userData.dying) mesh.scale.setScalar(s * (1 + 0.35 * Math.sin(k * Math.PI))); });
  }

  burst(pos, n = 36) {
    const geo = new THREE.BufferGeometry();
    const P = new Float32Array(n * 3), V = [];
    for (let i = 0; i < n; i++) {
      P.set([pos.x, pos.y, pos.z], i * 3);
      const a = Math.random() * Math.PI * 2, sp = 1.2 + Math.random() * 2.2;
      V.push([Math.cos(a) * sp, 1.5 + Math.random() * 2.5, Math.sin(a) * sp]);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    const mat = new THREE.PointsMaterial({ size: 0.12, map: this.dotTex, color: Math.random() > 0.5 ? 0xffd34d : 0xd9a6ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const pts = new THREE.Points(geo, mat);
    pts.renderOrder = 5;
    this.scene.add(pts);
    this.bursts.push({ pts, V, life: 0 });
  }

  updateBursts(dt) {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i]; b.life += dt;
      const P = b.pts.geometry.attributes.position;
      for (let j = 0; j < b.V.length; j++) {
        const v = b.V[j]; v[1] -= 6 * dt;
        P.array[j * 3] += v[0] * dt; P.array[j * 3 + 1] = Math.max(0.02, P.array[j * 3 + 1] + v[1] * dt); P.array[j * 3 + 2] += v[2] * dt;
      }
      P.needsUpdate = true;
      b.pts.material.opacity = Math.max(0, 1 - b.life / 0.8);
      if (b.life > 0.8) { this.scene.remove(b.pts); b.pts.geometry.dispose(); b.pts.material.dispose(); this.bursts.splice(i, 1); }
    }
  }
}
